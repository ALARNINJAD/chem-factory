# Backend API

This document covers `backend/` in the `chem-factory` monorepo. Run commands from `backend/` unless stated otherwise.

A modular Go REST API for a chemistry game engine — manage materials, mix them in mixers into new discoveries, track slot-based inventory, trade on a market where the Workshop buys unsold listings, and receive robot events when your listings sell out.

## Overview

Chem-Factory is a backend service that models a sandbox chemistry world. Players can:

- **Register and authenticate** via JWT bearer tokens (a new player starts with 500 coins, 10 empty inventory slots, 10 market spaces, and one free Woody mixer)
- **Mix** two ingredients in owned mixers to discover new materials
- **Track inventory** in physical slots, buy shelves, and upgrade slot capacity
- **Buy and sell** materials on a shared market with listing caps and expandable market spaces; player listings not bought by another player within 20 seconds are automatically bought by the **Workshop** at the material's price
- **Discover and favorite** known materials and inspect their type, logo, global sold count, and price
- **Name discoveries** with a recipe-based fair price range (`suggested_price` … `max_price`) and earn naming XP
- **Receive robot events** when a player-owned market listing sells out — to another player or to the Workshop

The service is built with [Gin](https://github.com/gin-gonic/gin), [GORM](https://gorm.io), and MySQL (`gorm.io/driver/mysql`). A separate asset CLI uploads static game and landing assets to MinIO; the game server never talks to MinIO.

## Features

- JWT-based authentication (register + login, HS256, 1h TTL)
- Material mixing with discovery, per-user favorites, material types (`solid` / `gas` / `liquid`), deterministic 10×10 color logos, global `sold_count`, and fair naming price bounds (`1..max_price`)
- Slot-based per-user inventory: 10–30 slots, capacity 10 or 20, shelves and slot upgrades, legacy grandfathering
- Up to 4 mixers per player across 8 tiers (`woody` … `rainbow_magician`) with speed factors from ×1 to ×5
- Shared market with atomic buy/sell, 10-unit listing caps, 10 → 20 market spaces, overflow-safe balances, and the **Workshop NPC buyer** (auto-buys player listings 20 s after the last listing upload)
- Economy v2 XP: Workshop buyouts (seller + discoverer share), naming (`NamingXP`) and picking only — player-to-player trades grant no XP
- Robot events for sellers whose player-owned listings are emptied by a purchase or bought by the Workshop (at-least-once delivery, idempotent ack)
- Ordered SQL-file schema migrations (embedded `backend/internal/migration/migrations/*.sql`, tracked in `schema_migrations`) with additive Go data backfill of legacy data and idempotent seeding (materials + admin shop listings); the SQL files include the nullable `market.npc_buy_at` column
- MinIO asset tooling (repo-root `docker-compose.yml`, `cmd/assets`) with no game-server dependency
- Modular architecture (domain, core, adapter, bootstrap per feature)
- Validated configuration, exact-origin CORS, request body limit, graceful shutdown

## Quick start

### Prerequisites

- **Go 1.25.3+** (matches the toolchain directive in `go.mod`)
- **MySQL 8** — required; there is no SQLite/local-file fallback. The repo-root `docker-compose.yml` provides it (`mysql:8.0.30` on `127.0.0.1:3306`, db/user/password `chem_factory`, root password `root`), together with Adminer (`http://127.0.0.1:8080`) and optional MinIO. You can also point `DB_*` at another reachable MySQL 8 server.
- **Docker** with the Compose plugin — runs the dev MySQL database, Adminer, and MinIO from the monorepo root (`docker compose -f docker-compose.yml up -d` or `make up`); MinIO is optional for the API (see [Assets (MinIO)](#assets-minio)).

Run all backend commands from `backend/` (this directory): `.env` and the seed data file are resolved relative to the working directory. Database connection settings come from the `DB_*` environment variables (see [Configuration](#configuration)). The Compose commands run from the monorepo root (one level up) where `docker-compose.yml` lives.

### Setup

```bash
# Clone and enter the backend directory
git clone <repo-url> && cd chem-factory/backend

# Create your local environment file
cp .env.example .env

# Generate a SECRET_KEY and put it in .env
openssl rand -hex 32
```

The `SECRET_KEY` placeholder shipped in `.env.example` (`replace-with-openssl-rand-hex-32`) is rejected at startup by `config.Load()`, as are keys shorter than 32 characters or common placeholder values. Set `CORS_ALLOWED_ORIGINS` if your frontend runs on another origin (for example `http://localhost:5173`); leave it empty to deny all cross-origin browser requests. The `DB_*` defaults in `.env.example` (`DB_HOST=127.0.0.1`, `DB_PORT=3306`, `DB_USER=chem_factory`, `DB_PASSWORD=chem_factory`, `DB_NAME=chem_factory`) match the Compose MySQL service.

Start MySQL from the monorepo root before migrating, seeding, or running the server:

```bash
# whole dev stack: MySQL + Adminer + MinIO
make up
# or only MySQL (also `make up-minimal` for MySQL + MinIO)
docker compose -f docker-compose.yml up -d mysql
```

Adminer is at `http://127.0.0.1:8080`: System **MySQL/MariaDB**, Server `mysql`, Username `chem_factory`, Password `chem_factory`, Database `chem_factory` (`root` / `root` also works). MinIO ports 9000/9001 can conflict with other local stacks; start only MySQL in that case.

Every command below loads and validates the configuration, so `migrate` and `seed` also require a valid `SECRET_KEY` and a reachable MySQL server. The MinIO variables have working development defaults, so you do not need MinIO to run the game server. `make up-minimal` starts only MySQL and MinIO; `make up` also starts Adminer.

### Migrate the database

```bash
go run main.go migrate
```

Applies pending SQL migration files to the MySQL database configured by `DB_*` (`DB_NAME`, default `chem_factory` on `DB_HOST:DB_PORT` = `127.0.0.1:3306`), then runs the Go data backfill. `cmd/migration` loads config, opens `utils/mysql`, and calls `migration.Run(ctx, db)`; schema management is SQL files, not GORM tags.

**SQL migrations.** Files live in `backend/internal/migration/migrations/` and are embedded into the binary with `//go:embed migrations/*.sql`. The schema source of truth is these files (GORM model tags no longer create the schema):

- `0001_initial_schema.sql` — `CREATE TABLE IF NOT EXISTS` for the 10 application tables (`users`, `materials`, `inventory`, `market`, `mixes`, `inventory_slots`, `material_favorites`, `market_slots`, `mixers`, `robot_events`), matching the current schema (columns, defaults, indexes, unique keys, CHECK constraints).
- `0002_upgrade_legacy_schema.sql` — idempotent guarded upgrades for the legacy five-table baseline (`users`, `materials`, `inventory`, `market`, `mixes`). Each statement is guarded by `information_schema` checks, so it no-ops on a fresh database and preserves legacy rows and indexes.

**Runner** (`runner.go` + `sqlsplit.go`): creates the tracking table `schema_migrations` (`id`, unique `migration` filename, `applied_at`) if missing; loads applied filenames; applies pending files in filename order on one dedicated database connection; splits each file into statements on top-level `;` (semicolons inside strings/backticks and comments do not split). A file's filename is recorded in `schema_migrations` only after all of its statements succeed. Re-running is idempotent: applied files are skipped and only new files run. A failing statement stops the run and that file is not recorded, so it is retried on the next run. Running all statements of a file on one connection lets session variables and `PREPARE`/`EXECUTE` guards work across statements.

**Backfill** (`backfill.go`, steps B1–B5) runs in one transaction after the SQL migrations. It assigns built-in material types and default logos, provisions each existing user's game state (10 inventory slots, 10 market spaces, mixer slot 1), copies legacy `inventory` holdings into slots unchanged, and backfills legacy mix durations (backfill inserts use MySQL `INSERT IGNORE`). The old `inventory` table is kept as a read-only archive and no longer drives the API. The nullable, indexed `market.npc_buy_at` column is part of the SQL files: existing listings keep `NULL` and are never auto-bought until a player uploads units to them.

Additive and idempotent: no migration drops tables/columns or deletes rows. The database has the 10 application tables plus `schema_migrations`.

**Adding a migration:** create the next numbered file, for example `backend/internal/migration/migrations/0003_<description>.sql`, with SQL statements terminated by `;`. The next `migrate` run (or `make migrate`) applies it and records its filename. Never edit a file that has already been applied; add a new numbered file instead.

### Seed the database

```bash
go run main.go seed
```

Populates the 9 default materials (with their types — `water` is `liquid`, `warm_air` is `gas`, the rest `solid` — and deterministic 10×10 default logos) and the 5 admin shop listings. Run it after `migrate`. Seeding is idempotent: existing materials and admin listings are skipped, so running it again leaves the same rows. `go run ./cmd/seed` runs the same seed step directly (as do `go run ./cmd/migration` for migrate and `go run ./cmd/server` for serve).

### Start the server

```bash
go run main.go serve
```

The API is now running at `http://localhost:8090`.

`serve` also starts the **Workshop NPC buyer worker**: a background ticker that runs every 1 second and settles player market listings whose 20-second Workshop timer has expired (`SettleWorkshopBuys`, at most 50 listings per tick, each in its own transaction). The worker runs only in `cmd/server` (never in tests); it logs settled counts and errors and is canceled and waited on before the database is closed on every exit path.

`main.go` is a small wrapper around `serve`, `migrate`, and `seed`. The direct commands work too: `go run ./cmd/server`, `go run ./cmd/migration`, `go run ./cmd/seed`. The asset uploader is a separate binary: `go run ./cmd/assets` (see [Assets (MinIO)](#assets-minio)).

### Verify

Real end-to-end flow (register → login → protected request → rejected request):

```bash
# 1. Register a user (201 Created)
curl -i -X POST http://localhost:8090/api/auth/register \
  -H 'Content-Type: application/json' \
  -d '{"username":"alice","password":"secret-password"}'
# {"message":"registration successful"}

# 2. Log in (200 OK) and copy the "token" from the response
curl -s -X POST http://localhost:8090/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"alice","password":"secret-password"}'
# {"user_id":1,"token":"<jwt>","message":"login successful"}

# 3. Call a protected endpoint with the Bearer token (200 OK)
TOKEN='<paste token here>'
curl -s http://localhost:8090/api/mixer -H "Authorization: Bearer $TOKEN"
# {"mixes":null}

# 4. Without the header the request is rejected (401 Unauthorized)
curl -i http://localhost:8090/api/mixer
# {"error":"missing token","message":"authorization token is required"}
```

The newly registered user is provisioned atomically with balance 500, 10 empty inventory slots (`slot_index` 1..10, capacity 10), 10 market spaces, and mixer slot 1 (Woody tier). `GET /api/mixers` therefore returns four entries: slot 1 owned and idle, slots 2–4 locked with purchase costs 800 / 1600 / 3200.

The [bruno/](../bruno/) Bruno collection supports the same flow: **Login** saves the returned token into `{{access_token}}` via an after-response script, and every protected request sends `Authorization: Bearer {{access_token}}`.

## Configuration

Environment variables are loaded from `.env` (optional; variables already set in the process environment win) and validated by `internal/config`. The only place in the codebase that reads the environment is `internal/config`.

| Variable | Default | Required | Meaning |
| --- | --- | --- | --- |
| `HOST` | `127.0.0.1` | No | Listen host; non-empty, no whitespace. |
| `PORT` | `8090` | No | Listen port; integer `1..65535`. |
| `GIN_MODE` | `release` | No | Gin mode: `debug`, `test`, or `release`. |
| `SECRET_KEY` | — | **Yes** | JWT HS256 signing secret. At least 32 characters, must not be a placeholder value, and is never logged. Generate with `openssl rand -hex 32`. |
| `DB_HOST` | `127.0.0.1` | No | MySQL host; non-empty, no whitespace (`config: DB_HOST must not be empty or contain whitespace`). `127.0.0.1` reaches the Compose `mysql` service from the host. |
| `DB_PORT` | `3306` | No | MySQL TCP port; base-10 integer `1..65535`. Invalid values fail with `config: DB_PORT must be an integer between 1 and 65535 (got %q)`. |
| `DB_USER` | `chem_factory` | No | MySQL user; non-empty, no whitespace. |
| `DB_PASSWORD` | `chem_factory` | No | MySQL password; local development default matches the Compose service. Never logged (redacted in `Config.String()`). |
| `DB_NAME` | `chem_factory` | No | MySQL database name; non-empty, no whitespace. Must exist (the Compose `mysql` service creates `chem_factory` on first start). |
| `CORS_ALLOWED_ORIGINS` | empty | No | Comma-separated list of exact origins allowed for cross-origin browser requests (e.g. `http://localhost:5173,https://app.example.com`). Empty denies all cross-origin requests. |
| `SHUTDOWN_TIMEOUT` | `10s` | No | Graceful shutdown budget; positive Go duration. |
| `APP_ENV` | `development` | No | `development` or `production`. In production the MinIO settings below are fail-closed for every binary. |
| `MINIO_ENDPOINT` | `http://localhost:9000` | Prod: **Yes** | MinIO S3 API base URL: `http`/`https` URL with a host and no path, query, fragment, or userinfo. Must be explicitly set and non-empty in production. |
| `MINIO_ACCESS_KEY` | `minioadmin` | Prod: **Yes** | MinIO access key; non-empty, no whitespace. In production it must be explicitly set and must not equal the development default (`minioadmin`, case-insensitive). Redacted in `Config.String()`. |
| `MINIO_SECRET_KEY` | `minioadmin` | Prod: **Yes** | MinIO secret key; non-empty. In production it must be explicitly set and must not equal the development default (`minioadmin`, case-insensitive). Never logged and redacted in `Config.String()`. |
| `MINIO_BUCKET` | `chem-factory` | No | Asset bucket name: 3–63 characters of `[a-z0-9-]`, starting and ending with a lowercase letter or digit. |
| `MINIO_PUBLIC_URL` | `http://localhost:9000/chem-factory` | Prod: **Yes** | Public base URL that serves bucket objects: `http`/`https` URL with a host, no query/fragment/userinfo; trailing slashes are stripped. Must be explicitly set and non-empty in production. |
| `MINIO_API_CORS_ALLOW_ORIGIN` | `http://localhost:5173,http://127.0.0.1:5173` | No | Comma-separated origins MinIO allows for browser API requests. Read only by the repo-root `docker-compose.yml` (compose substitutes it into the MinIO service); **not** read by the Go config. |

Invalid configuration fails startup with a list of all violations (no partial startup).

**MinIO settings and the game server:** the Go config validates and holds the `MINIO_*` fields for every binary, but the game server (`cmd/server`) and all game modules never import `minio-go` or connect to MinIO. Only `cmd/assets` uses them, and `MINIO_API_CORS_ALLOW_ORIGIN` is used only by the repo-root `docker-compose.yml`. Development defaults keep `serve`, `migrate`, and `seed` working without any `MINIO_*` values in `.env`.

**Production credentials guard:** when `APP_ENV=production`, `MINIO_ENDPOINT` and `MINIO_PUBLIC_URL` must be explicitly provided, and `MINIO_ACCESS_KEY` / `MINIO_SECRET_KEY` must be explicitly provided and must not be `minioadmin` (case-insensitive). This check runs in `config.Load()` for every binary, including the game server, even if you never run `cmd/assets`; error messages never echo secret values.

## API Overview

All endpoints are under `/api`. Endpoints marked 🔒 require a valid bearer token. Success responses use `201 Created` for register and `200 OK` for everything else. There is no pagination.

**Material metadata:** every material-bearing item (inventory slots, `inventory_list` entries, market listings, mix responses, naming responses, and robot events) embeds these fields:

| Field | Meaning |
| --- | --- |
| `material_type` | `solid`, `gas`, or `liquid`. |
| `material_logo` | 10×10 grid of lowercase `#rrggbb` colors (`[[...10], ...10 rows]`), or `null` when there is no material (empty slot, unnamed mix). |
| `favorite` | Whether the **requesting user** has favorited the material. |
| `sold_count` | Global number of units sold through the market (incremented by every successful Buy and by every Workshop buyout). |
| `material_price` | Unit price of the material (the price used by Buy, seller payouts and the Workshop buyer); `0` when there is no material. |

Empty slots and unnamed mixes (`is_new: true`) carry zero metadata: `material_type: ""`, `material_logo: null`, `favorite: false`, `sold_count: 0`, `material_price: 0`.

### Auth

| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| POST | `/auth/register` | | Register a new user (201) and provision starting balance, slots, market spaces, and mixer slot 1 |
| POST | `/auth/login` | | Log in and get a JWT |

### User 🔒

| Method | Endpoint | Description |
| --- | --- | --- |
| GET | `/user/profile` | Get the authenticated user's profile (`id`, `username`, `balance`, `xp`, `level`) |

### Mixer 🔒

| Method | Endpoint | Description |
| --- | --- | --- |
| POST | `/mixer` | Start a mix: `first_ingredient_id`, `second_ingredient_id` (> 0; same id allowed, consuming `2 × amount`), `amount` (`1..10`), optional `mixer_id` (omitted or `0` picks the lowest-slot idle owned mixer). 404 `mixer not found` (explicit `mixer_id` missing or not owned), 409 `mixer busy` / `no idle mixer`. Response is a `MixResponse` with `mixer_id`, `duration_seconds`, `ready_at`, `material_id`, material metadata, and — for an unnamed recipe (`is_new: true`) — `suggested_price` and `max_price`. |
| POST | `/mixer/check` | Check a mix by `id` without picking it; response is a `MixResponse` (with empty `message`; unnamed recipes include `suggested_price` / `max_price`). |
| GET | `/mixer` | List all the caller's mixes across all mixers plus legacy mixes (ordered by `id` asc; `{"mixes": null}` when none). Legacy mixes have `mixer_id: null`. Entries for unnamed recipes (`is_new: true`) include `suggested_price` and `max_price`. |
| PATCH | `/mixer/new` | Name a discovered mix: `id`, `name` (1–50 chars), `price` (`1..max_price`, where `max_price = clamp((priceA + priceB) × 3 + mix_time × 2, 25, 100000)` for the recipe's ingredient prices and the submitted `mix_time`), `mix_time` (`1..3600` s), optional `type` (`solid`/`gas`/`liquid`, default `solid`), optional `logo` (10×10 `#rrggbb` grid; omitted/`null` uses the deterministic default logo for the name), optional `favorite` (default `false`; `true` favorites it for the caller). `price: 0` and prices above the recipe maximum are rejected with 400 `invalid material price`. Duplicate name or already-named recipe → 409 `material name already taken` / `mix already named`. Grants naming XP `min(5000, mix_time × 5 + floor((priceA + priceB) / 2))` (water 5 + dirt 15, 30 s → 160 XP). Does not free the mixer. |
| PATCH | `/mixer` | Pick up a completed mix by `id`; deletes the mix, frees its mixer, adds the material to inventory slots, and grants `+material.MixTime` XP. Can fail with 409 `inventory full` (mix stays ready, mixer stays occupied). |

`MixResponse` fields: `id`, `user_id`, `first_ingredient_id`, `second_ingredient_id`, `username`, `material_name`, `first_ingredient_name`, `second_ingredient_name`, `amount`, `date_time`, `remaining_seconds`, `is_new`, `mixer_id` (nullable), `duration_seconds`, `ready_at` (`date_time + duration_seconds`), `material_id` (`0` for unnamed mixes), `suggested_price` and `max_price` (only when `is_new: true`, computed with the 30 s discovery mix time), `material_type`, `material_logo`, `favorite`, `sold_count`, `material_price`, and `message` (when applicable). Named mixes and naming responses omit `suggested_price` / `max_price`.

### Mixers 🔒

| Method | Endpoint | Description |
| --- | --- | --- |
| GET | `/mixers` | List the caller's four mixer slots ordered 1..4: owned slots with `mixer_id`, `tier`, `tier_key`, `tier_name`, `speed_factor`, `next_tier`, `upgrade_cost`, `active_mix`; locked slots with `purchase_cost`. Always four entries. |
| POST | `/mixers/slots` | Buy the next mixer slot (no body): slots 2/3/4 cost 800 / 1600 / 3200 coins, new slot starts at tier 0. Returns `message`, `mixer` (new slot state), `balance`. 409 `max mixers reached` / `insufficient balance`. |
| POST | `/mixers/:id/upgrade` | Upgrade an owned idle mixer by one tier (no body; `:id` is `mixer_id`). Returns `message`, `mixer`, `cost`, `balance`. 400 `invalid mixer id`, 404 `mixer not found`, 409 `mixer already at max tier` / `mixer busy` / `insufficient balance`. |

A mixer is **occupied** from the moment a mix starts until that mix is **picked**: a ready mix still occupies its mixer, and naming a mix does not free it. Upgrade requires the mixer to be idle (both `mixing` and `ready` return 409 `mixer busy`).

`active_mix` is `null` for idle and locked slots; for an occupied mixer it is `{mix_id, status, ready_at, remaining_seconds}` where `status` is `"mixing"` while `remaining_seconds > 0` and `"ready"` once it reaches 0. Legacy mixes (`mixer_id: null`) never appear as `active_mix`.

#### Mixer tiers

| Tier | Key | Name | Speed | Upgrade cost (to next tier) |
| --- | --- | --- | --- | --- |
| 0 | `woody` | Woody | ×1.0 | 200 |
| 1 | `rocky` | Rocky | ×1.25 | 400 |
| 2 | `iron` | Iron | ×1.6 | 800 |
| 3 | `bronze` | Bronze | ×2.0 | 1500 |
| 4 | `silver` | Silver | ×2.5 | 2500 |
| 5 | `golden` | Golden | ×3.2 | 4000 |
| 6 | `diamond` | Diamond | ×4.0 | 6000 |
| 7 | `rainbow_magician` | Rainbow Magician | ×5.0 | — (max tier) |

- A new player owns mixer slot 1 at tier 0 (Woody) for free; slots 2, 3, and 4 cost 800, 1600, and 3200 coins and start at tier 0.
- A mix's duration is `max(1s, ceil(base_seconds / speed_factor))`, computed with exact integer arithmetic. `base_seconds` is the named recipe's `mix_time` when the recipe is already named and its `mix_time > 0`; otherwise it is the 30-second discovery time for an unnamed recipe.
- At tier 7 (`rainbow_magician`), `next_tier` and `upgrade_cost` are `null`.
- `remaining_seconds` for a mix uses its stored `duration_seconds` (legacy mixes fall back to the legacy rule); `ready_at` is `date_time + duration_seconds`.

### Inventory 🔒

| Method | Endpoint | Description |
| --- | --- | --- |
| GET | `/inventory/export` | Export the caller's inventory. Returns `slots` (always an array, one entry per owned slot, ordered by `slot_index` asc), `slots_total`, `slots_used`, `shelves_owned`, `next_shelf_cost` (`null` at 30 slots), `slot_upgrade_cost` (150), `balance`, and `inventory_list` (aggregated per material; `null` when nothing is owned). |
| POST | `/inventory/shelves` | Buy the next shelf of 10 empty slots (no body): slots 11–20 cost 300, slots 21–30 cost 600; max 30 slots. Returns `message`, `slots_added`, `slots_total`, `shelves_owned`, `cost`, `balance`, `next_shelf_cost`. 409 `max inventory shelves reached` / `insufficient balance`. |
| POST | `/inventory/slots/:slot_index/upgrade` | Upgrade one owned slot from capacity 10 to 20 for 150 coins (no body). Works on empty, partial, full, and overfull legacy slots. Returns `message`, `slot` (same `SlotItem` shape as in export), `cost`, `balance`. 400 `invalid slot index`, 404 `slot not found`, 409 `slot already upgraded` / `insufficient balance`. |

**Slot rules:**

- A new user has 10 slots (`slot_index` 1..10) of capacity 10. Each owned row is one physical slot with a nullable material and an `amount`.
- Adding to inventory (Buy, Pick) is all-or-nothing inside the transaction: it fills matching partial slots in `slot_index` order first, then empty slots. If it cannot fit, nothing is written and the request fails with 409 `inventory full`.
- Consuming (Mix, Set For Sell) is all-or-nothing and drains the highest `slot_index` first; a slot emptied to 0 becomes empty (`material_id: null`, `amount: 0`) but keeps its row, capacity, and `date_time`.
- **Legacy grandfathering:** migration copies each legacy `inventory` row unchanged into the next slot (ordered by `material_id` asc) — amounts are never truncated. A migrated slot with `amount > capacity` stays valid (`is_legacy_overfull: true`, `capacity: 10`): it is full for additions but can be consumed from. Legacy users with more than 10 (or 30) rows get extra 10-slot blocks; slots beyond 30 remain owned and consumable but shelves cannot grow the inventory past 30.
- `inventory_list` is the backward-compatible aggregate: one entry per distinct material owned, with `id` and `date_time` from the lowest `slot_index` slot holding that material, `amount` summed across slots, and embedded material metadata (including `material_price`; empty slots carry `material_price: 0`). It is `null` when no material is owned.

### Market 🔒

| Method | Endpoint | Description |
| --- | --- | --- |
| GET | `/market/export` | List all market listings plus the requesting user's market space usage. Top-level fields describe the **caller**: `market_slots_used`, `market_slots_total` (10 or 20), `market_expansion_cost` (500 when total is 10, `null` when 20). `market_list` is `null` when empty and includes admin listings (`user_id: 0`, `username: ""`) with embedded material metadata (including `material_price`). The internal Workshop due time (`npc_buy_at`) is never exposed. |
| POST | `/market/buy` | Buy from a listing: `market_id` (> 0), `amount` (`1..10`). Returns `message`, `material_id`, `amount`, `sold_count` (after the increment), and `favorite` (buyer's favorite flag). Player-to-player buys move balance and goods only — **no seller or discoverer XP is granted**. Buying all remaining units of a player-owned listing (player or Workshop) creates a robot event for the seller. 400 `invalid market amount` (`amount must be between 1 and 10`), 404 `market not found` / `material not found`, 409 `cannot buy own item` / `insufficient items` / `insufficient balance` / `inventory full`. |
| POST | `/market/set-for-sell` | List inventory for sale: `material_id` (> 0), `amount` (`1..10`). Consumes the items from slots and adds to the caller's listing for that material (capped at 10 units), and (re)starts the **20-second Workshop timer** for the whole listing — adding units to an existing listing resets it. Returns `{"message": "item listed for sale successfully"}`. 400 `invalid market amount` (`amount must be between 1 and 10`), 404 `material not found`, 409 `insufficient items` / `listing limit reached` / `no free market spaces`. |
| POST | `/market/expand` | Expand the caller's market from 10 to 20 spaces for 500 coins (no body). Returns `message`, `market_slots_used`, `market_slots_total` (20), `cost` (500), `balance`. 409 `market already expanded` / `insufficient balance`. |

**Market rules:**

- A new user has 10 market spaces; they can be expanded once to 20 spaces for 500 coins. Selling into a material the caller does not currently list requires a free space; increasing an existing listing does not. A player listing that sells out is deleted and frees its space; partial listings stay.
- Each seller can list at most 10 units of a given material (`listing limit reached`); admin listings (`user_id: 0`) are exempt from space and cap rules.
- **Workshop NPC buyer (Economy v2):** a player listing not bought by another player within **20 seconds** of its last upload is automatically bought by the Workshop at `material.Price`; adding units resets the 20-second timer. Player-to-player buys take priority. Admin listings and legacy listings with `npc_buy_at IS NULL` are never auto-bought. The Workshop buys the whole listing: the seller is credited `amount × price`, gains `amount × (MixTime + Price)` XP, the discoverer (if any) gains `gain / 10` XP (floored), `sold_count += amount`, and a robot event is created for the seller. No buyer is debited and no inventory is created. The background worker in `cmd/server` settles due listings every second, each in its own transaction.
- Buy and Set For Sell amounts are both `1..10` per request. A Buy of a player-owned listing that empties it creates a robot event for the seller; partial sales and admin listings create no event. A Workshop buyout always creates one robot event (full listing amount) and can happen with no second human buyer.
- `sold_count` is incremented atomically inside every successful Buy transaction and every Workshop buyout; `favorite` in market/export is the requesting user's favorite state, not the seller's.
- Player-to-player `Buy` grants **no XP** to the seller or the material's discoverer; XP comes only from Workshop buyouts, naming, and picking (see [Economy and XP](#economy-and-xp)).

### Materials 🔒

| Method | Endpoint | Description |
| --- | --- | --- |
| PUT | `/materials/:id/favorite` | Add a material to the caller's favorites (no body; idempotent). Returns `{"material_id", "favorite": true, "message": "favorite added successfully"}`. 400 `invalid material id`, 404 `material not found`. |
| DELETE | `/materials/:id/favorite` | Remove a material from the caller's favorites (no body; idempotent). Returns `{"material_id", "favorite": false, "message": "favorite removed successfully"}`. 400 `invalid material id`, 404 `material not found`. |

Favorites are per user (`material_favorites` unique `(user_id, material_id)`): adding or removing the same favorite twice returns 200 unchanged, and one user's favorites never affect another user's `favorite` flags.

### Robot events 🔒

| Method | Endpoint | Description |
| --- | --- | --- |
| GET | `/robot-events` | List the caller's robot events ordered by `id` asc. By default only unacknowledged events are returned; `?include_acknowledged=true` includes acknowledged ones (any other value, trimmed and case-insensitive, means false — no 400). `{"events": null}` when empty. Each event carries `id`, `material_id`, `material_name`, `material_type`, `material_logo`, `favorite`, `sold_count`, `material_price`, `amount`, `price`, `market_id`, `created_at`, `acknowledged_at`. |
| PATCH | `/robot-events/:id/ack` | Acknowledge one of the caller's own events (no body). Returns `message`, `id`, `acknowledged_at`. Idempotent: acking again returns 200 with the stored timestamp unchanged. 400 `invalid event id`; a missing or another user's event returns 404 `robot event not found`. |

**Delivery semantics:** an event is created in the same transaction as the sale that empties a player-owned listing — either a player `Buy` of all remaining units or a **Workshop buyout** after the 20-second timer (rolled-back transactions create nothing; admin listings and partial player sales create no event) — is never deleted, and `GET /api/robot-events` never marks or deletes anything. Delivery is therefore **at-least-once**: clients should dedupe by `id` and acknowledge after playing the robot animation. `amount` is the number of units in the sale that emptied the listing (for a Workshop buyout, the full listing amount) and `price` is the material's unit price at sale time. Events can now appear for a seller without any other human buyer (Workshop buyout); there is no cleanup endpoint and events are retained forever.

### Authentication contract

- Protected endpoints accept exactly `Authorization: Bearer <token>`. The scheme is matched case-insensitively, followed by a single ASCII space and a non-empty token. Raw tokens without the `Bearer ` scheme, other schemes, extra spaces/segments, and multiple `Authorization` headers are rejected. Tokens are never read from query parameters, cookies, or other headers.
- Missing header (or empty value) → `401 {"error":"missing token","message":"authorization token is required"}`.
- Malformed header, bad signature, expired token, wrong algorithm, missing `exp`, or missing/empty `user_id`/`username` claims → `401 {"error":"invalid token","message":"invalid or expired token"}`.
- Tokens are JWT HS256 signed with `SECRET_KEY`, carry `user_id`, `username`, and a required `exp`, and live for **1 hour**. There is no refresh or rotation endpoint.

### Errors

All errors from routed endpoints use one JSON envelope written by the HTTP gateway:

```json
{ "error": "<error name>", "message": "<human-readable message>" }
```

`message` is omitted when empty. Unexpected failures return only the generic `500 {"error":"unexpected error","message":"an unexpected error occurred"}`; the cause is logged server-side and never sent to the client. Unknown routes and unsupported methods keep Gin's default plain-text 404/405 responses.

| Status | Meaning |
| --- | --- |
| 400 | Invalid input (validation failure) or unreadable request body (`error: "invalid request body"`). Includes `invalid market amount` (`amount must be between 1 and 10`), `invalid material type`, `invalid material logo`, `invalid slot index`, `invalid mixer id`, `invalid event id`, `invalid mix amount`, and invalid IDs/names/prices/mix times. |
| 401 | Missing/invalid/expired token, or bad login credentials (`error: "invalid credentials"` for both unknown username and wrong password). |
| 403 | Forbidden: non-owned mix (Check, Pick, New Material) or registering a username that already exists (`user already exists`). |
| 404 | Resource not found: `user not found`, `material not found`, `market not found`, `mix not found`, `mixer not found`, `slot not found`, `robot event not found`. Missing and foreign-owned mixers/robot events both return 404. |
| 409 | State conflict: `insufficient items`, `insufficient balance`, `cannot buy own item`, `material name already taken`, `mix already named`, `inventory full`, `max inventory shelves reached`, `slot already upgraded`, `listing limit reached`, `no free market spaces`, `market already expanded`, `no idle mixer`, `mixer busy`, `mixer already at max tier`, `max mixers reached`. |
| 500 | Unexpected server error; generic envelope only. |

### Behavior notes

- **Malformed JSON** (syntax errors, empty body, wrong field types, or a body over the 1 MiB limit) → `400 {"error":"invalid request body","message":"request body is missing or malformed"}`. Raw binding errors are never echoed. Endpoints documented as "no body" ignore any body sent.
- **Mix and Set For Sell** with not enough items in inventory slots → `409 insufficient items` (includes having no units of the material).
- **Check / Pick / New Material** on a mix owned by another user → `403 forbidden` (previously a 500).
- **Login** returns the same `401 invalid credentials` for an unknown username and a wrong password. Duplicate registration → `403 user already exists`; registration provisions the user, 10 slots, market row, and mixer slot 1 in one transaction, so a failed registration leaves no half-created player.
- **Amount and ID bounds**: IDs must be positive; Buy and Set For Sell `amount` must be `1..10`; Mix `amount` must be `1..10`; New Material `name` must be 1–50 characters, `price` `1..max_price` where `max_price = clamp((priceA + priceB) × 3 + mix_time × 2, 25, 100000)` for the recipe's two ingredient prices and the submitted `mix_time` (`price: 0` and prices above the recipe maximum are rejected with 400 `invalid material price`), `mix_time` `1..3600` seconds, optional `type` one of `solid`/`gas`/`liquid` (default `solid`), optional `logo` exactly 10 rows × 10 columns of `#rrggbb` (case-insensitive input, stored lowercase; omitted or `null` uses the default logo). Unnamed mix responses suggest `suggested_price = clamp((priceA + priceB) × 2 + mix_time × 2, 10, max_price)` with the 30 s discovery mix time; the frontend uses `suggested_price` / `max_price` as the naming default and limit.
- **Naming, picking and XP**: naming a new material grants `NamingXP = min(5000, mix_time × 5 + floor((priceA + priceB) / 2))` (ingredient prices of the recipe; water 5 + dirt 15, 30 s → 160 XP). Picking grants `+material.MixTime` XP. Player-to-player market buys grant no XP; see [Economy and XP](#economy-and-xp).
- **Mix result is normalized** so `first_ingredient_id <= second_ingredient_id` in stored mixes and responses.
- **New Material** names the discovered recipe without consuming the mix or freeing its mixer; the mix remains until picked. The naming response reports the new material's metadata (including `material_price` = the chosen price) and `favorite: true` when the creator requested `favorite: true` (or had already favorited it); it omits `suggested_price` / `max_price`.
- **Picking** deletes the mix, frees its mixer, adds the material to inventory slots, and grants XP once the mix timer has elapsed. If inventory cannot hold the result, the transaction rolls back: the mix stays ready, the mixer stays occupied, and nothing is lost or granted.
- **CORS** allows only exact origins listed in `CORS_ALLOWED_ORIGINS` (never `*`); allowed methods are `GET, POST, PATCH, PUT, DELETE, OPTIONS`; preflight requests are answered with `204` (and `Access-Control-Allow-Methods` / `Access-Control-Allow-Headers` only for allowed origins).
- **Request bodies** are capped at 1 MiB. Path/query parsing happens before service calls (e.g. `slot_index`, `mixer_id`, `event id`, `material id`).
- **Direct-insert users**: provisioning is the API's responsibility for API-created users. Users inserted manually into the database have no slots/market row/mixer until `go run main.go migrate` backfills them.

### Economy and XP

Economy v2 (full spec: [design/04-economy-v2.md](design/04-economy-v2.md)) defines three XP sources and the Workshop NPC buyer:

| Source | Who | Formula |
| --- | --- | --- |
| Naming (`PATCH /api/mixer/new`) | Namer | `NamingXP = min(5000, max(0, mix_time × 5 + floor((priceA + priceB) / 2)))` (ingredient prices; e.g. water 5 + dirt 15, 30 s → 160 XP) |
| Picking (`PATCH /api/mixer`) | Picker | `+material.MixTime` |
| Workshop buyout (after 20 s) | Seller | `amount × (material.MixTime + material.Price)`; discoverer (if `material.UserID != 0`) `+= gain / 10`, rounded down |

- **Player-to-player `Buy` grants no XP** (seller or discoverer). XP is only granted by Workshop buyouts, naming, and picking.
- **Workshop NPC buyer:** player listings not bought by another player within 20 s (`WorkshopBuyDelaySeconds`) are bought by the Workshop at `material.Price` for the full listing amount. Uploading or adding units resets the 20 s timer. Admin listings (`user_id: 0`) and legacy listings with `npc_buy_at IS NULL` are never auto-bought. Settlement credits the seller `amount × price`, grants seller/discoverer XP, increments `sold_count` by `amount`, deletes the listing, and creates a robot event for the seller — no buyer balance is debited and no inventory is created. The `cmd/server` worker ticks every 1 s and settles each due listing in its own atomic transaction; player buys take priority, and a partial player buy leaves the remainder due at the same time.
- **Naming price bounds:** `max_price = clamp((priceA + priceB) × 3 + mix_time × 2, 25, 100000)` and `suggested_price = clamp((priceA + priceB) × 2 + mix_time × 2, 10, max_price)`. A new material's `price` must be `1..max_price`; `0` and values above the maximum are rejected with 400 `invalid material price` (legacy material rows are unaffected). Unnamed mix responses (`is_new: true`) include `suggested_price` and `max_price` (computed with the 30 s discovery mix time); named mixes and naming responses omit them.
- **`material_price`** is exposed on every material-bearing item (inventory slots/list, market listings, named/mix responses, robot events; `0` for empty slots and unnamed mixes). `POST /api/market/buy` keeps its existing response shape (`message`, `material_id`, `amount`, `sold_count`, `favorite`). No new endpoints were added; the frontend uses `suggested_price` / `max_price` as the naming default and limit.
- **Frontend-visible effect:** "Sold N times" (`sold_count`) can increase, and robot events can appear, when the Workshop buys a listing without another player being involved.

### Intentional breaking changes and legacy compatibility

The gameplay backend changed these behaviors deliberately; clients and tests keyed to the old shapes must be updated:

1. **Buy / Set For Sell amount bounds** are now **`1..10`** (the previous upper limit was much larger). Both return 400 `invalid market amount` with message `amount must be between 1 and 10`.
2. **Inventory export shape:** `inventory_list` remains but is now an aggregate per material built from slots (amounts summed, `id`/`date_time` from the lowest slot holding that material), and top-level `slots`, `slots_total`, `slots_used`, `shelves_owned`, `next_shelf_cost`, `slot_upgrade_cost`, and `balance` were added. `slots` is always an array (never `null`). The legacy `inventory` table rows no longer drive the export.
3. **Slot-limited inventory:** Buy and Pick (and therefore anything that adds items to inventory) can now fail with 409 `inventory full` where they previously always succeeded. Stacking above 10 (or 20 on an upgraded slot) requires free slots.
4. **Mixer list and mix:** `POST /api/mixer` can now return 404 `mixer not found` and 409 `no idle mixer` / `mixer busy`; `GET /api/mixer` can show multiple mixes for the same recipe at once (one per mixer); `remaining_seconds` follows each mix's stored `duration_seconds`; mix responses gained `mixer_id`, `duration_seconds`, `ready_at`, `material_id`, and metadata fields.
5. **Market:** Set For Sell can now fail with 409 `listing limit reached`, `no free market spaces`, or `insufficient items`; market export gained top-level space fields and metadata; Buy responses gained `material_id`, `amount`, `sold_count`, and `favorite`.
6. **Additive fields:** material-bearing items, mix responses, and Buy responses gained fields. Clients that ignore unknown JSON fields are unaffected; exact-key tests/clients must be updated.
7. **New routes:** `POST /api/inventory/shelves`, `POST /api/inventory/slots/:slot_index/upgrade`, `POST /api/market/expand`, `GET /api/mixers`, `POST /api/mixers/slots`, `POST /api/mixers/:id/upgrade`, `PUT`/`DELETE /api/materials/:id/favorite`, `GET /api/robot-events`, `PATCH /api/robot-events/:id/ack`.
8. **Legacy data stays valid:** migrated legacy mixes keep `mixer_id: null`, occupy no mixer, and remain pickable — `GET /api/mixer` returns both legacy and new mixes. Overfull migrated slots (`amount > capacity`) and slots beyond 30 (only for users with more than 30 legacy rows) are grandfathered: usable/consumable, never truncated, and never grown beyond the normal limits. Legacy pending mixes do not block starting a new mix on an owned mixer. Legacy material prices are not re-validated. Legacy market listings (`npc_buy_at IS NULL`) are never auto-bought.
9. **Economy v2 — P2P trades no longer grant XP:** `POST /api/market/buy` of a player listing no longer grants the seller `amount × (MixTime + Price)` XP or the discoverer `gain / 10` XP (tests, README and collection text describing seller/discoverer XP on Buy were updated). XP now comes only from Workshop buyouts, naming, and picking.
10. **Economy v2 — Workshop auto-buyout after 20 s:** player listings not bought by a player within 20 s are auto-purchased by the Workshop at `material.Price` (full listing). Adding units resets the 20 s timer; player buys take priority. Sellers may see a listing sold out and a robot event with no second human buyer, and `sold_count` increments from the Workshop purchase. The `market` table gains an internal, non-exposed nullable `npc_buy_at` column through the SQL migrations (`0001_initial_schema.sql` fresh schema; `0002_upgrade_legacy_schema.sql` legacy upgrade; additive, no data loss).
11. **Economy v2 — new material price rules:** `price: 0` is now rejected for newly named materials, and so is any `price` above the recipe's `max_price`; the error stays 400 `invalid material price` (`material price is not valid`). The old `0..1,000,000` bound no longer applies.
12. **Economy v2 — naming XP formula changed:** naming now grants `NamingXP = min(5000, mix_time × 5 + floor((priceA + priceB) / 2))` instead of `mix_time × price`. Pick XP remains `+material.MixTime`.
13. **Economy v2 — additive response fields:** `material_price` on all material metadata, and `suggested_price` / `max_price` on unnamed mix responses (`is_new: true`) from `GET /api/mixer`, `POST /api/mixer`, and `POST /api/mixer/check`. Named mixes and naming responses omit `suggested_price` / `max_price`. No new routes.

## Assets (MinIO)

Static game and landing assets live in MinIO. This is **optional** for running the game API and has **no game-server dependency**: the server never imports the MinIO client or talks to MinIO, and asset hosting can be down without affecting gameplay API calls. Only `cmd/assets` (via `internal/assets`) connects to MinIO.

### Runbook

```bash
# 1. Start the dev stack / MinIO from the monorepo root (Compose project "chem-factory", file docker-compose.yml)
cd ..                     # chem-factory/ — where docker-compose.yml lives
docker compose -f docker-compose.yml up -d minio   # or `make up` / `make up-minimal` for the full stack
docker compose -f docker-compose.yml ps

# 2. Upload generated assets from backend/ (idempotent; creates the bucket and applies the public-read policy)
cd backend
go run ./cmd/assets sync ../assets

# 3. Optional: re-apply the bucket policy only
go run ./cmd/assets policy
```

- **Endpoints:** MinIO S3 API at `http://localhost:9000`, web console at `http://localhost:9001`. Both ports are published on loopback only (`127.0.0.1`), not on external interfaces. Data is stored in the named volume `minio_data`; from the monorepo root, `docker compose -f docker-compose.yml down` stops the containers and `docker compose -f docker-compose.yml down -v` (or `make clean`) also deletes the stored objects.
- **Image:** the compose file pins the MinIO image by digest (`cgr.dev/chainguard/minio@sha256:16b824a0…5a16d322`) and sets an explicit project name `chem-factory`, so it does not collide with other Compose projects. The same `docker-compose.yml` also defines `mysql` (`mysql:8.0.30`, `127.0.0.1:3306`) and `adminer` (Adminer 4.8.1, `http://127.0.0.1:8080`, default server `mysql`); `make up` starts all three services.
- **Adminer:** open `http://127.0.0.1:8080` and log in with System `MySQL/MariaDB`, Server `mysql`, Username `chem_factory`, Password `chem_factory`, Database `chem_factory` (`root` / `root` also works).
- **Development credentials:** the compose service and the config defaults use `minioadmin` / `minioadmin` (user and password). The `.env.example` defaults for `APP_ENV=development` and `MINIO_*` work out of the box.
- **Asset directory:** generated assets live in `assets/` at the monorepo root (`assets/game/...` and `assets/landing/...`), produced by the tools in `tools/`. Pass any directory to `sync` that contains them (for example `go run ./cmd/assets sync ../assets` from `backend/`). Object keys are the slash-separated paths relative to that directory, for example `game/materials/water.glb` or `landing/hero.png`. Dotfiles and dot-directories are skipped.
- **Prefixes:** only files under `game/` and `landing/` are accepted. A file outside those two prefixes aborts the collection with `assets: file "<key>" is not under game/ or landing/` before anything is uploaded, keeping uploads aligned with the public policy.
- **Idempotent sync:** for each file, `sync` compares the remote object's size and ETag (MD5) with the local file and skips it when they match; `--force` re-uploads everything (`go run ./cmd/assets sync ../assets --force`). It prints the upload/skip counts (`uploaded N, skipped M`) and the public base URL only, never credentials. Content-Type is chosen from the file extension (glb, gltf, png, jpg/jpeg, webp, svg, json, mp3, wav, ogg, woff2; otherwise `application/octet-stream`) and objects are uploaded with `Cache-Control: public, max-age=3600`.
- **Per-call timeout:** every MinIO call (bucket check/creation, policy application, object stat/upload) has a 15-second timeout. A slow or unreachable MinIO fails the command with a bounded error rather than hanging.
- **Bucket policy (public read-only):** applied by every `sync` and by `policy`. It replaces any previous policy on the bucket and grants anonymous `s3:GetObject` only for `<bucket>/game/*` and `<bucket>/landing/*`. There is no anonymous list (`s3:ListBucket`), put, or delete. **Caveat:** anything under `game/` or `landing/` is publicly readable by anyone who knows the URL — never put secrets or private assets there; use a private bucket/credentials for those. Writes still require the access/secret key, and the policy is derived from `MINIO_BUCKET`, so changing the bucket requires re-running `sync` or `policy`.
- **Frontend:** point the frontend at the public bucket URL, e.g. `VITE_ASSET_BASE_URL=http://localhost:9000/chem-factory` (matching `MINIO_PUBLIC_URL`), and load objects as `${VITE_ASSET_BASE_URL}/<key>` (for example `http://localhost:9000/chem-factory/game/materials/water.glb`). `MINIO_PUBLIC_URL` is normalized without a trailing slash.
- **CORS:** browser requests from the frontend origin to MinIO need MinIO-side CORS. Set `MINIO_API_CORS_ALLOW_ORIGIN` (default `http://localhost:5173,http://127.0.0.1:5173`) in your environment (or the root `.env` read by Compose from the monorepo root) before `docker compose -f docker-compose.yml up -d`; Compose passes it to the MinIO service. It is read only by the root `docker-compose.yml`, not by the Go config, and is separate from the API server's `CORS_ALLOWED_ORIGINS`.
- **Production credentials guard:** with `APP_ENV=production`, every binary's config load rejects `minioadmin`/empty credentials and requires explicit `MINIO_ENDPOINT`, `MINIO_PUBLIC_URL`, `MINIO_ACCESS_KEY`, and `MINIO_SECRET_KEY`. Set strong values in the deployment environment; never commit them.

### Tests

No Go `*_test.go` files are committed in this repository (see the **Tests** bullet under [Development](#development) below): add them temporarily while working and delete them when finished. A temporary MinIO integration test can use the Compose MinIO, `MINIO_ENDPOINT`, `MINIO_ACCESS_KEY`, `MINIO_SECRET_KEY`, and `MINIO_BUCKET` (development values in `.env.example`) and should sync twice, check anonymous GET works, and check anonymous list/write are denied.

## Project structure

```
main.go                 CLI runner: serve | migrate | seed
cmd/
  server/               HTTP server entrypoint (config, MySQL connection pool, JWT manager, timeouts, graceful shutdown, Workshop NPC buyer worker ticking every 1 s)
  migration/            Schema migration + backfill entrypoint
  seed/                 Seeds default materials (types + logos) and admin shop listings
  assets/               Asset uploader CLI: sync <dir> [--force] | policy
internal/
  config/               Env/.env loading and validation (the only place env is read)
  assets/               MinIO syncer + public-read bucket policy (only importer of minio-go)
  gateway/http/         Server assembly, route table, middleware chain
    middleware/         Bearer auth, CORS allowlist, 1 MiB body limit
    respond/            Error envelope and status mapping (only package that maps statuses)
  migration/            Ordered SQL-file schema runner + legacy data backfill
    runner.go           Embedded SQL runner: schema_migrations tracking, filename order, single connection
    sqlsplit.go         Multi-statement SQL splitter (respects quotes/backticks/comments)
    migrate.go          exported Run(ctx, db): SQL migrations then backfill
    backfill.go         Idempotent backfill of legacy data (types, logos, slots, mixer durations)
    migrations/
      0001_initial_schema.sql         Fresh schema: CREATE TABLE IF NOT EXISTS for 10 app tables
      0002_upgrade_legacy_schema.sql  Idempotent information_schema-guarded legacy upgrades
  modules/
    auth/               Registration, login, token issuing
    user/               User profile + transactional user provisioning
    inventory/          Slot-based inventory: export, shelves, slot upgrade
    market/             Market export, buy, set for sell, expand, Workshop NPC buyout settlement
    mixer/              Mix, check, list, pick, new material
    mixers/             Mixer slots, tiers, purchase, upgrade, active-mix state
    robotevents/        Sell-out robot events: list, ack
    material/           Material domain, MySQL repo, favorites, HTTP/core layers
    <module>/domain/    Domain models and rules
    <module>/core/dto/  Request/response DTOs and JSON tags
    <module>/core/port/ Repository/service interfaces
    <module>/core/usecase/ Business logic and validation
    <module>/adapter/http/handler/ Gin handlers (bind + delegate)
    <module>/adapter/mysql/  GORM MySQL repositories
    <module>/bootstrap/ Module wiring
pkg/
  apperr/               HTTP-free application error kinds
  constants/            Shared constants
  dto/                  Shared message DTOs + material.go (LogoGrid, MaterialMeta)
  gameconfig/           Economy constants, mixer tier table, ShelfCost/SlotCost/MixDuration helpers
  hash/                 bcrypt password hashing
  help/                 Overflow-safe integer helpers
  jwt/                  HS256 token generation and verification
  lang/                 Single table of error names and messages
  material/             default_materials.json seed data
utils/
  mysql/                MySQL connection/pool, transactions (WithTx), `mysql:` errors
  mysql/mysqltest/      Test helper: creates/drops isolated cf_test_* databases
```

Monorepo neighbours: `../docker-compose.yml` (dev stack: `mysql`, `adminer`, `minio`; project `chem-factory`), `../bruno/` (Bruno OpenCollection), `../assets/` (generated `game/` and `landing/` assets uploaded by `cmd/assets`), `design/` (architecture and behavior design documents: 01, 02, 03-gameplay-backend, 04-economy-v2), `../frontend/` (React app), and `../tools/` (asset generation tools).

## Development

- **Run with live reload** (if [air](https://github.com/air-verse/air) is installed):

  ```bash
  air
  ```

  Air builds `./cmd/server` and runs `./tmp/main` from `backend/` (see [.air.toml](../backend/.air.toml)); `.env` (including `DB_*`) is resolved from that directory.

- **Commands**: `go run main.go {serve|migrate|seed}` or directly `go run ./cmd/{server|migration|seed}`; assets use `go run ./cmd/assets sync <dir> [--force]` / `policy`. `migrate` applies pending SQL files in `internal/migration/migrations/` in filename order (tracked in `schema_migrations`), then backfills legacy data; additive and idempotent. `seed` is idempotent.

- **API collection**: [bruno/](../bruno/) is a Bruno OpenCollection. Open it in Bruno to exercise every endpoint; protected requests send `Authorization: Bearer {{access_token}}`. Keep it updated when the HTTP API changes.

- **Design docs**: [design/01-foundation.md](design/01-foundation.md), [design/02-behavior-data.md](design/02-behavior-data.md), [design/03-gameplay-backend.md](design/03-gameplay-backend.md), and [design/04-economy-v2.md](design/04-economy-v2.md) describe the architecture, error contract, and endpoint behavior (03 covers slots, market spaces, mixers, robot events, MinIO, and legacy migration; 04 is the binding Economy v2 spec — Workshop NPC buyer, fair price bounds, naming XP, XP rules, and response fields — and supersedes economy/XP/sell-out parts of 03). Note: 03's §4.3 (Buy), §4.4 (MixResponse), §4.6 (robot events) and §5.3 (Buy tx) still describe pre-v2 behavior (XP on Buy, no Workshop buyer, old metadata/price rules), and `02-behavior-data.md` has the old `price 0..1,000,000` / `mix_time*price` naming rules; where 03/02 and 04 differ, 04 wins.

- **Tests**: the repository keeps **no committed Go `*_test.go` files** (`AGENTS.md` rule): add temporary `*_test.go` files while working and delete them when finished. `go test ./...` / `make test-backend` therefore currently finds no Go tests. Temporary DB tests require a running MySQL server: start it with `docker compose -f docker-compose.yml up -d mysql` (or `make up-minimal` / `make up`). The helper `backend/utils/mysql/mysqltest` (non-test file, kept in the repo) connects as an admin, creates an isolated `cf_test_*` database per call, and drops it on cleanup; if MySQL is unreachable it fails the test (no skip). Admin connection env vars: `TEST_DB_HOST` (default `127.0.0.1`), `TEST_DB_PORT` (default `3306`), `TEST_DB_USER` (default `root`), `TEST_DB_PASSWORD` (default `root`). Frontend tests (Vitest, `make test-frontend`) are unaffected by this rule.

## License

TODO: Add license
