# Chem Factory

A cozy chemistry sandbox game: mix ingredients in owned mixers to discover new
materials, track them in slot-based inventory, trade on a shared market, and
watch a robot keep the workshop running. This monorepo holds the Go REST API
(Gin + GORM + MySQL, JWT auth, economy v2) and the React 19 / Vite 8 / Three.js
3D hub frontend, plus the generated pixel-art and 3D assets and the tools that
build and verify them.

## Repository layout

```
chem-factory/
├── backend/            # Go API (module chem-factory): main.go (serve|migrate|seed),
│                       #   cmd/{server,migration,seed,assets}, .env(.example)
├── frontend/           # Vite 8 + React 19 + TypeScript + Tailwind v4 + pnpm
│                       #   dev proxy /api → http://127.0.0.1:8090
├── assets/             # generated game/ + landing/ pixel art and 3D models
│                       #   (uploaded to MinIO via backend cmd/assets)
├── tools/
│   ├── asset-gen/      # Python pixel-art generators + verifiers (stdlib only)
│   └── asset3d/        # Node 3D model generator + verifier
├── bruno/              # Bruno OpenCollection covering every HTTP endpoint
├── docs/
│   ├── backend.md      # backend reference: API overview, config, MinIO runbook, dev notes
│   ├── design/         # design docs 01–04 + frontend docs (HUB-VISUAL-RULES, cozy-gameplay-ux)
│   └── superpowers/    # plans and specs
├── .agents/            # agent skills
├── docker-compose.yml  # Dev stack: mysql (:3306), adminer (:8080), minio (:9000 API / :9001 console)
├── AGENTS.md           # repo rules for agents (API collection sync, docs sync, Tests: no committed *_test.go, graphify tooling, Git: no commit/push without user ask)
├── Makefile            # shortcut targets (see `make help`)
└── README.md
```

## Prerequisites

- **Go 1.25.3+** (matches the `go` directive in `backend/go.mod`)
- **Node.js 20.19+ or 22.12+** and **pnpm** (frontend uses Vite 8 / React 19)
- **Docker** with the Compose plugin — runs the dev MySQL database, Adminer, and optional MinIO via `docker-compose.yml`. The backend requires MySQL; no SQLite/local file fallback exists. You can also point `DB_*` at another reachable MySQL 8 server.
- **Python 3** (optional) — only for the asset generators/verifiers in `tools/asset-gen/`
- **Node.js** — for `tools/asset3d/` scripts (same Node install as the frontend)

## Quick start (from the repo root)

### 1. Backend environment

```bash
cd backend
cp .env.example .env
openssl rand -hex 32   # paste the output as SECRET_KEY in backend/.env
```

Then edit `backend/.env`:

- `SECRET_KEY=<the 32+ char hex string>` — required; the placeholder in `.env.example` is rejected at startup, and `migrate` / `seed` validate it too.
- `CORS_ALLOWED_ORIGINS=http://localhost:5173,http://127.0.0.1:5173` — comma-separated exact origins; empty denies all cross-origin browser requests.
- MySQL settings already set for the dev Compose stack: `DB_HOST=127.0.0.1`, `DB_PORT=3306`, `DB_USER=chem_factory`, `DB_PASSWORD=chem_factory`, `DB_NAME=chem_factory`.
- Other defaults already set: `PORT=8090`, `HOST=127.0.0.1`, plus working `MINIO_*` development values (`minioadmin`), so the game server does not need MinIO.

### 2. Start the dev database stack (MySQL, optional Adminer/MinIO)

From the repo root, before `migrate`/`seed`/`serve`:

```bash
make up          # or: docker compose -f docker-compose.yml up -d
```

This starts the whole dev stack from `docker-compose.yml` (Compose project `chem-factory`):
`mysql` (`mysql:8.0.30`, `127.0.0.1:3306`, db/user/password `chem_factory`, root password `root`),
`adminer` (`http://127.0.0.1:8080`), and `minio` (S3 API `:9000`, console `:9001`). All ports bind
loopback only. `make up-minimal` starts only `mysql` and `minio`; `docker compose -f docker-compose.yml up -d mysql`
starts just MySQL.

Adminer login at `http://127.0.0.1:8080`: System **MySQL/MariaDB**, Server `mysql`, Username
`chem_factory`, Password `chem_factory`, Database `chem_factory` (the server dropdown defaults to
`mysql`; `root` / `root` also works).

MinIO ports 9000/9001 can conflict with other local stacks; if they do, start only MySQL with the
command above. Stop the stack with `make down` (`make clean` also deletes the `mysql_data` and
`minio_data` volumes).

Without MinIO the game still works: the frontend falls back to procedural
pixel art for missing assets. The API server never talks to MinIO.

### 3. Assets (optional — MinIO)

With the dev stack running (or any MinIO on `MINIO_ENDPOINT`):

```bash
# from the repo root, upload the generated assets (idempotent; creates the bucket + public-read policy)
(cd backend && go run ./cmd/assets sync ../assets)
```

MinIO serves the S3 API at `http://localhost:9000` and a web console at
`http://localhost:9001` (both on loopback only; dev credentials `minioadmin` / `minioadmin`).
Re-run sync with `--force` to re-upload everything, or `go run ./cmd/assets policy` (from
`backend/`) to re-apply the bucket policy only.

### 4. Migrate, seed, serve the API

From the repo root:

```bash
cd backend
go run main.go migrate
go run main.go seed
go run main.go serve
```

- `migrate` applies pending SQL migration files from `backend/internal/migration/migrations/*.sql` in filename order (each filename is tracked in the `schema_migrations` table; add a new `NNNN_<description>.sql` file when the schema changes), then runs the Go data backfill. Additive and idempotent: re-running skips applied migrations and requires MySQL running.
- `seed` inserts the 9 default materials and 5 admin shop listings (idempotent).
- `serve` listens on `http://127.0.0.1:8090` and starts the Workshop NPC buyer worker.

### 5. Run the frontend

In a second terminal, from the repo root:

```bash
cd frontend
pnpm install
pnpm dev
```

The app is served at **http://127.0.0.1:5173** (also reachable as
`http://localhost:5173`) and the Vite dev proxy forwards `/api` to
`http://127.0.0.1:8090`. If the API is not running, the UI still loads but
registration/login and data requests fail with a 502 from the proxy.

Optional overrides live in `frontend/.env.local` (see `frontend/.env.example`):
`VITE_API_BASE_URL`, `VITE_ASSET_BASE_URL`, `VITE_ROBOT_POLL_MS`.

Frontend scripts (run from `frontend/`): `pnpm dev`, `pnpm build`, `pnpm preview`,
`pnpm lint`, `pnpm format`, `pnpm typecheck`, `pnpm test`, `pnpm e2e` — the same
commands the Make targets wrap.

### shadcn/ui

Configuration lives in `frontend/components.json` (`base-nova` style with Base UI,
CSS variables, `@/*` alias → `src/*`, Lucide icons); theme tokens are in
`frontend/src/index.css`. Add components from `frontend/` with
`pnpm dlx shadcn@latest add <component>`.

## Makefile shortcuts

Run `make help` at the repo root to list every target with a short description.

| Area | Targets |
| --- | --- |
| Setup | `install` (`pnpm install`) |
| Test | `test` (`test-backend` + `test-frontend`), `test-backend` (`go test ./...`; no committed `*_test.go` files per `AGENTS.md`), `test-frontend` (`pnpm test`, Vitest suite) |
| Quality | `typecheck`, `lint`, `format` (frontend) |
| Build | `build` (`build-backend` + `build-frontend`), `build-backend` (`go build ./...`), `build-frontend` (`pnpm build`) |
| Dev Docker | `up` (MySQL + Adminer + MinIO), `up-minimal` (MySQL + MinIO), `down`, `restart`, `logs`, `clean` (`down -v`), `ps`, `status`, `mysql-shell`, `mysql-logs`, `minio-logs`, `adminer-logs` |
| Assets | `assets-sync`, `assets-policy`, `assets-verify` |
| Database | `migrate` (pending SQL migrations + data backfill), `seed` (both need MySQL up; additive/idempotent) |
| Dev | `dev-backend`, `dev-frontend` |

The repository keeps no committed Go `*_test.go` files (`AGENTS.md` rule): add them temporarily
while working and delete them when finished. `make test-backend` (`go test ./...`) therefore
currently finds no Go tests; the frontend Vitest suite (`make test-frontend`) remains in place.

Temporary backend tests need MySQL running. The helper `backend/utils/mysql/mysqltest` creates and
drops isolated `cf_test_*` databases via an admin connection. Start MySQL first with
`make up-minimal` or `docker compose -f docker-compose.yml up -d mysql`. Override the admin
connection with `TEST_DB_HOST`, `TEST_DB_PORT`, `TEST_DB_USER`, `TEST_DB_PASSWORD` (defaults
`127.0.0.1`, `3306`, `root`, `root`).

`dev-backend` and `dev-frontend` are long-running; run them in separate terminals.
Backend live reload with [air](https://github.com/air-verse/air) is also available
(`cd backend && air`, configured by `backend/.air.toml`; it loads `backend/.env`).

## Adminer and dev tools

- **Adminer** (`http://127.0.0.1:8080`) — web DB browser started by `make up` / `docker compose -f docker-compose.yml up -d`. Login: System `MySQL/MariaDB`, Server `mysql`, Username `chem_factory`, Password `chem_factory`, Database `chem_factory` (`root` / `root` also works).
- **MySQL shell** — `make mysql-shell` (`mysql -u chem_factory -pchem_factory chem_factory` inside the container). Logs: `make mysql-logs`, `make adminer-logs`, `make minio-logs`.
- **Service URLs** — `make status` prints MySQL, Adminer, MinIO, and MinIO Console URLs; `make ps` lists containers.
- **MinIO** — optional asset host on `:9000` (console `:9001`); see [Assets (MinIO)](docs/backend.md#assets-minio).

## Asset tooling

Generated assets are committed under `assets/game/` and `assets/landing/`. They
are deterministic and stdlib-only to regenerate:

```bash
# from the repo root
python3 tools/asset-gen/verify_assets.py       # P0 pixel-art gate
python3 tools/asset-gen/verify_p1_missing.py   # P1 live-hub gate
node tools/asset3d/verify_assets.mjs           # v2 GLB models + PNG textures gate
```

See [tools/asset-gen/README.md](tools/asset-gen/README.md) for the generators,
options, and output mapping. Asset uploads use `go run ./cmd/assets sync ../assets`
(from `backend/`); see the [MinIO runbook](docs/backend.md#assets-minio) for
buckets, policy, CORS, and production credential rules.

## Documentation

- [docs/backend.md](docs/backend.md) — backend API overview, configuration table, MinIO runbook, project structure, development notes
- [bruno/](bruno/) — Bruno OpenCollection covering every endpoint (protected requests use `Authorization: Bearer {{access_token}}`)
- [docs/design/](docs/design/) — architecture and behavior design docs:
  [01-foundation.md](docs/design/01-foundation.md),
  [02-behavior-data.md](docs/design/02-behavior-data.md),
  [03-gameplay-backend.md](docs/design/03-gameplay-backend.md),
  [04-economy-v2.md](docs/design/04-economy-v2.md) (binding economy spec),
  [04-gameplay-frontend.md](docs/design/04-gameplay-frontend.md),
  [HUB-VISUAL-RULES.md](docs/design/HUB-VISUAL-RULES.md),
  [cozy-gameplay-ux.md](docs/design/cozy-gameplay-ux.md)
- [AGENTS.md](AGENTS.md) — repo rules for agents (keep `bruno/` in sync on API changes)
- `frontend/design-previews/` — Three.js design directions and the asset manifest

## Git

The repository is git-managed on branch `main`. The root `.gitignore` covers both apps (`.env*`
except `.env.example`, local DB artifacts such as legacy `.db` files, `node_modules`, `dist`, `tmp`,
`graphify-out`, logs, editor files, `.superpowers`). There is one root `.gitignore`; `backend/` and
`frontend/` have no per-app ignore files. Ignored files are not secret protection: never commit
real credentials, and check `git status` before staging. Do not commit or push unless the user
asks for it in that turn (see [AGENTS.md](AGENTS.md)).
