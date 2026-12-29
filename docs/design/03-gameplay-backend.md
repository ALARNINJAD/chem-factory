# 03 — Cozy Factory Gameplay Backend Design (SE-3)

> **Current implementation note:** the backend now uses MySQL (`utils/mysql`, `<module>/adapter/mysql`, `DB_*` env vars) instead of SQLite, and the root `docker-compose.yml` now runs the dev stack (`mysql`, `adminer`, `minio`). Schema management uses ordered SQL migration files embedded from `backend/internal/migration/migrations/` (`0001_initial_schema.sql`, `0002_upgrade_legacy_schema.sql`) tracked in the `schema_migrations` table, followed by the Go data backfill; GORM tags no longer create the schema (no `AutoMigrate`). Current paths and storage notes below are updated; the SQLite-specific DDL/backfill notes and historical task table describe the original SE-3 design.

Status: design for developers, database specialist and devops. Binding inputs: `01-foundation.md`,
`02-behavior-data.md`, the PO requirements A–I and the frozen PO decisions in the SE-3 brief.
Where this doc and `02` differ, this doc wins; everything not mentioned here is unchanged.
Conventions from `02`: error envelope `{ "error": <Name>, "message": <Message> }` written only by
`respond.Error`/`respond.BindError`; "bind" = `ShouldBindJSON` failure → 400 `invalid request body`;
pure input validation before DB access; DB order existence (404) → ownership (403) → state (409);
all repository access via `db.Extract(ctx)`; every transaction starts with a write and runs on the
single-connection `BEGIN IMMEDIATE` pool; no `net/http` in core/domain/pkg; no test-only branches.

## 0. Decisions at a glance

| # | Topic | Decision |
|---|---|---|
| D1 | Material extras | `materials.type` (`solid\|gas\|liquid`), `materials.logo` (TEXT, canonical JSON 10×10 `#rrggbb`), `materials.sold_count` (int ≥ 0). No global favorite column. |
| D2 | Favorites | New `material_favorites(user_id, material_id, created_at)` unique pair; `PUT`/`DELETE /api/materials/:id/favorite`; exposed as `favorite` for the requesting user. |
| D3 | Inventory storage | New `inventory_slots` table is the **only** runtime inventory. Old `inventory` table is kept as a read-only archive (never dropped, never written after migration). |
| D4 | Slots | Each owned row is one physical slot: `slot_index`, `capacity` (10 or 20), nullable material, amount. New user = 10 empty rows (1..10). Shelf purchase appends 10 rows (11..20 cost 300, 21..30 cost 600). Slot upgrade 10→20 cost 150. |
| D5 | Legacy holdings | Migrated 1:1 from `inventory` rows into slots with `amount` unchanged (may exceed `capacity` → "overfull" slot, full for adds, consumable). No truncation. |
| D6 | Slot add/consume | Add-to-slots and consume-across-slots are all-or-nothing inside the caller's tx. Add fills matching partial slots (slot_index asc) then empty slots. Consume drains highest slot_index first. Failure names: `inventory full` (add) / `insufficient items` (consume). |
| D7 | Market spaces | New `market_slots(user_id PK, total)` (10 default, 20 after `POST /api/market/expand`, cost 500). Listing cap 10 units per seller+material. Buy and sell amount bounds both 1..10. Admin rows (`user_id NULL`) exempt. |
| D8 | Mixers | New `mixers(id, user_id, slot_index 1..4, tier 0..7)`; owned rows only, missing slots returned as locked. New user gets slot 1 tier 0. Costs 800/1600/3200 for slots 2/3/4; tier upgrades 200/400/800/1500/2500/4000/6000. |
| D9 | Mixes | `mixes.mixer_id` nullable + partial unique index (one active mix per mixer) + `mixes.duration_seconds`. Legacy mixes stay `mixer_id NULL` and occupy no mixer. Pick deletes the mix row → frees mixer. |
| D10 | Robot events | New `robot_events`; created in the Buy tx only when a player-owned listing is emptied by that purchase. Poll `GET /api/robot-events`, ack `PATCH /api/robot-events/:id/ack` (own only, idempotent). At-least-once, never deleted. |
| D11 | Economy config | New `pkg/gameconfig` (consts + pure helpers). No literal costs/limits in usecases. |
| D12 | MinIO | Root `docker-compose.yml` (service `minio`, project `chem-factory`), Go CLI `cmd/assets sync ../assets`, `internal/config` additions. The game server never imports MinIO. |
| D13 | User provisioning | Registration atomically creates the user + 10 inventory slots + `market_slots` row + mixer slot 1 (inside one `WithTx` in `UserRepo.Add`). |

## 1. `pkg/gameconfig` (task G0a)

`pkg/gameconfig/gameconfig.go` (package `gameconfig`, imports nothing from `internal/`, no `net/http`):

```go
const (
    StartingBalance = 500 // replaces initialBalance in user/domain; XP formulas untouched

    InventoryBaseSlots     = 10
    InventorySlotsPerShelf = 10
    InventoryMaxSlots      = 30
    SlotBaseCapacity       = 10
    SlotUpgradedCapacity   = 20
    SlotUpgradeCost        = 150

    MarketBaseSlots       = 10
    MarketMaxSlots        = 20
    MarketExpansionCost   = 500
    MarketListingMaxUnits = 10 // per seller+material listing
    MarketBuyMaxUnits     = 10 // per Buy request
    MarketSellMaxUnits    = 10 // per SetForSell request

    MixerMaxSlots                = 4
    MixerMaxTier                 = 7
    MixerDiscoverySeconds        = 30 // duration of an unnamed recipe (old defaultDiscoveryMixTimeSeconds)
    MixerMinDurationSeconds      = 1

    MaterialTypeSolid  = "solid"
    MaterialTypeGas    = "gas"
    MaterialTypeLiquid = "liquid"
)

// Indexed by slot order / tier index.
var InventoryShelfCosts = [...]int{300, 600}       // shelf #1 → slots 11..20, shelf #2 → slots 21..30
var MixerSlotCosts = [...]int{800, 1600, 3200}      // mixer slot 2, 3, 4
var MaterialTypes = [...]string{"solid", "gas", "liquid"}

type MixerTier struct {
    Key         string // "woody" ... "rainbow_magician"
    Name        string // display name
    SpeedNum    int    // speed factor = SpeedNum / SpeedDen (exact, no float drift)
    SpeedDen    int
    UpgradeCost int    // cost to reach the NEXT tier; 0 for the last tier
}

var MixerTiers = [...]MixerTier{
    {"woody", "Woody", 1, 1, 200},
    {"rocky", "Rocky", 5, 4, 400},
    {"iron", "Iron", 8, 5, 800},
    {"bronze", "Bronze", 2, 1, 1500},
    {"silver", "Silver", 5, 2, 2500},
    {"golden", "Golden", 16, 5, 4000},
    {"diamond", "Diamond", 4, 1, 6000},
    {"rainbow_magician", "Rainbow Magician", 5, 1, 0},
}
```

Pure helpers (tested against the table values in the brief: ×1.0, ×1.25, ×1.6, ×2.0, ×2.5, ×3.2,
×4.0, ×5.0):

```go
func ValidMaterialType(s string) bool                       // one of MaterialTypes
func ShelfCost(ownedSlots int) (cost int, ok bool)          // 10→(300,true), 20→(600,true), else (0,false)
func MixerSlotCost(ownedMixers int) (cost int, ok bool)     // ownedMixers 1→800, 2→1600, 3→3200, 4→(0,false)
func Tier(index int) (MixerTier, bool)
func MixDuration(baseSeconds, tier int) int // max(1, ceil(base*SpeedDen/SpeedNum)) using int64 math
                                            // = (base*den + num - 1) / num, then clamped to >= 1
```

`MixDuration` uses only integer arithmetic (`int64` intermediate; `base` ≤ 3600 by naming rules, so no
overflow). Tier index out of range → treat as 0 only via `Tier` bool; usecases never pass an invalid
tier. `user/domain.User.New` uses `gameconfig.StartingBalance`; the `30` constant and the old
`maxMarketAmount`/`discovererXPDivisor` locations change: `discovererXPDivisor = 10` stays a local
const in `market/usecase` (XP formula unchanged, not economy config).

## 2. `pkg/lang` additions (task G0b)

All existing constants stay, except the **text** of `MessageInvalidMarketAmount` becomes
`"amount must be between 1 and 10"` (error name `invalid market amount` unchanged). New pairs:

| Name pair | `Error*` | `Message*` |
|---|---|---|
| InvalidMaterialType | `invalid material type` | `material type must be solid, gas or liquid` |
| InvalidMaterialLogo | `invalid material logo` | `material logo must be a 10x10 grid of #rrggbb colors` |
| InvalidSlotIndex | `invalid slot index` | `slot index must be a positive number` |
| SlotNotFound | `slot not found` | `inventory slot not found` |
| SlotAlreadyUpgraded | `slot already upgraded` | `this slot is already upgraded` |
| InventoryFull | `inventory full` | `not enough space in inventory slots` |
| MaxInventoryShelves | `max inventory shelves reached` | `inventory already has the maximum number of shelves` |
| MaxMarketSlots | `max market slots reached` | `market already has the maximum number of spaces` |
| MarketAlreadyExpanded | `market already expanded` | `market is already fully expanded` |
| MarketSlotsFull | `no free market spaces` | `all market spaces are in use` |
| ListingLimitReached | `listing limit reached` | `listing amount cannot exceed 10 units` |
| MixerNotFound | `mixer not found` | `mixer not found` |
| MixerBusy | `mixer busy` | `this mixer is already mixing` |
| NoIdleMixer | `no idle mixer` | `no idle mixer available` |
| MixerAlreadyAtMaxTier | `mixer already at max tier` | `this mixer is already at the maximum tier` |
| MaxMixerSlots | `max mixers reached` | `all mixer slots are already owned` |
| RobotEventNotFound | `robot event not found` | `robot event not found` |
| InvalidMixerID | `invalid mixer id` | `mixer id must be a positive number` |
| InvalidEventID | `invalid event id` | `event id must be a positive number` |

New success messages: `MessageSlotUpgradedSuccessfully = "slot upgraded successfully"`,
`MessageShelfPurchasedSuccessfully = "shelf purchased successfully"`,
`MessageMarketExpandedSuccessfully = "market expanded successfully"`,
`MessageMixerSlotPurchasedSuccessfully = "mixer purchased successfully"`,
`MessageMixerUpgradedSuccessfully = "mixer upgraded successfully"`,
`MessageFavoriteAddedSuccessfully = "favorite added successfully"`,
`MessageFavoriteRemovedSuccessfully = "favorite removed successfully"`,
`MessageRobotEventAcknowledged = "robot event acknowledged"`. Error name for a nonexistent slot
index inside the owned range uses `SlotNotFound` (404). `ErrorSlotNotEmpty` is not needed (upgrade
works on empty or filled slots).

## 3. Data model

All tables below are created by the ordered SQL migration files in
`backend/internal/migration/migrations/` (`0001_initial_schema.sql` fresh schema,
`0002_upgrade_legacy_schema.sql` idempotent legacy upgrades; tracked in `schema_migrations`). The
SQL files are the schema source of truth; GORM tags shown on models document the current columns,
indexes and CHECKs but no longer create them. To add a migration, add the next numbered file (for
example `0003_<description>.sql`) with statements terminated by `;`.
No foreign-key constraints (consistent with the existing schema; ownership is enforced in repos).
"DB-1 verifies" notes are historical SE-3 remarks about GORM/AutoMigrate behaviour (originally
verified against SQLite); the current DDL lives explicitly in the SQL migration files.

### 3.1 `materials` — new columns (material module model)

```go
Type      string `gorm:"not null;default:'solid';check:type IN ('solid','gas','liquid')"`
Logo      string `gorm:"not null;default:''"` // canonical JSON: 10 rows × 10 cols, lowercase #rrggbb
SoldCount int    `gorm:"not null;default:0;check:sold_count >= 0"`
```

Domain `materialdomain.Material` gains `Type string`, `Logo dto.LogoGrid`, `SoldCount int`.
`pkg/dto/material.go` (new, zero imports):

```go
type LogoGrid [10][10]string // JSON: [[ "#rrggbb", ... 10 ], ... 10 rows]

type MaterialMeta struct { // embedded (anonymous) in material-bearing response DTOs
    MaterialType string    `json:"material_type"`
    MaterialLogo *LogoGrid `json:"material_logo"` // null only when no material exists (unnamed mix)
    Favorite     bool      `json:"favorite"`
    SoldCount    int       `json:"sold_count"`
}
```

**Logo validation + default** (`material/domain/logo.go`, pure):
- `ParseLogo(raw json.RawMessage) (dto.LogoGrid, error)`: strict JSON decode into `[10][10]string`
  via a helper that first requires *exactly* 10 rows and each row exactly 10 elements (Go array
  decoding silently zero-fills missing entries — use `[][]string` first and check lengths). Input
  size is bounded implicitly by the 1 MiB body limit; a grid is ≈ 800 bytes when canonical.
  If the JSON value is `null` or absent, the field counts as "not provided" (usecase decision).
- `ValidateLogo(g dto.LogoGrid) error`: every cell matches `^#[0-9a-f]{6}$` after normalization,
  where normalization = accept `[0-9a-fA-F]` then lowercase (`strings.ToLower` on the hex digits);
  any other cell length/content → `apperr.BadRequest(lang.ErrorInvalidMaterialLogo, ...)`.
- `DefaultLogo(name string) dto.LogoGrid`: deterministic. `h := fnv1a64(name)` (offset basis
  `14695981039346656037`, prime `1099511628211`); palette = `{"#7c5cff","#33c3a6","#f4b942","#ef6f6c",
  "#4d9de0","#b8e986","#f78fb3"}`; for i in 0..99 row-major: `h ^= h << 13; h ^= h >> 7; h ^= h << 17`
  (uint64 wrap), `g[r][c] = palette[h % 7]`; then overlay the outline: row 0, row 9, col 0, col 9
  become `palette[0]`. Pure, no map iteration, test vector for `"water"` pinned in domain tests.
- `CanonicalLogoJSON(g) (string, error)` = `json.Marshal(g)` (canonical because lowercase).

The repo marshals/unmarshals `Logo`; a stored value that fails to decode is `apperr.Internal`.

### 3.2 `material_favorites` (material module model, `favorite.repository.go`)

```go
type MaterialFavorite struct {
    ID         uint      `gorm:"primaryKey;autoIncrement;not null;unique"`
    UserID     uint      `gorm:"not null;index;uniqueIndex:idx_favorites_user_material,priority:1"`
    MaterialID uint      `gorm:"not null;index;uniqueIndex:idx_favorites_user_material,priority:2"`
    CreatedAt  time.Time `gorm:"not null;default:CURRENT_TIMESTAMP"`
}
func (MaterialFavorite) TableName() string { return "material_favorites" }
```

Repo methods: `Add(ctx, userID, materialID uint, now time.Time) error` (upsert
`ON CONFLICT (user_id, material_id) DO NOTHING`, then `RETURNING` is not needed; second call is a
no-op success), `Remove(ctx, userID, materialID uint) error` (plain delete, 0 rows is success),
`IsFavorite(ctx, userID, materialID uint) (bool, error)`, `FindFavoriteIDs(ctx, userID uint) (map[uint]bool, error)`
(one `SELECT material_id WHERE user_id = ?` per export → avoids N+1 for `favorite`).

### 3.3 `inventory_slots` (inventory module model, replaces `InventoryRepo` runtime use)

```go
type InventorySlot struct {
    ID         uint      `gorm:"primaryKey;autoIncrement;not null;unique"`
    UserID     uint      `gorm:"not null;index;uniqueIndex:idx_inventory_slots_user_slot,priority:1"`
    SlotIndex  int       `gorm:"not null;uniqueIndex:idx_inventory_slots_user_slot,priority:2;check:slot_index >= 1"`
    Capacity   int       `gorm:"not null;default:10;check:capacity IN (10,20)"`
    MaterialID *uint     `gorm:"index"` // NULL = empty slot
    Amount     int       `gorm:"not null;default:0;check:amount >= 0"`
    DateTime   time.Time `gorm:"not null;default:CURRENT_TIMESTAMP"`
}
func (InventorySlot) TableName() string { return "inventory_slots" }
```

- Invariants: every user owns rows `slot_index = 1..N` with no gaps (N ∈ {10,20,30}; legacy
  migration may create N > 30 only when a legacy user had more rows — those extra slots are
  owned, consumable, and never grow because only the game buys shelves up to 30). Empty slot =
  `material_id IS NULL AND amount = 0`. Overfull legacy slot = `amount > capacity` (allowed;
  no CHECK against `capacity` on purpose).
- Pair invariant `(material_id IS NULL AND amount = 0) OR (material_id IS NOT NULL AND amount >= 1)`:
  GORM `check:` tag `check:(material_id IS NULL AND amount = 0) OR (material_id IS NOT NULL AND amount >= 1)`
  on `Amount` (keep `amount >= 0` merged into the same expression: `check:(material_id IS NULL AND
  amount = 0) OR (material_id IS NOT NULL AND amount >= 1)`). Current implementation: this CHECK is
  explicit DDL in the SQL migration files (`0001_initial_schema.sql` fresh schema,
  `0002_upgrade_legacy_schema.sql` legacy upgrade). Historical SE-3 note: DB-1 was to verify that
  AutoMigrate emitted this CHECK on fresh and existing DBs, with explicit DDL in `migration.Run` as
  fallback; AutoMigrate is gone.
- No row is ever deleted at runtime. Consuming a slot to 0 sets `material_id = NULL, amount = 0`
  (keeps `slot_index`, `capacity`, `date_time` unchanged). Adding to an empty slot sets
  `material_id`, `amount`, `date_time = now`; stacking keeps the existing `date_time`.
- Old `inventory` table: model stays in `inventory/adapter/mysql` **only** for migration/tests
  (rename file `legacy_inventory.model.go` or keep `Inventory` struct unchanged); the archive is
  never selected or written by runtime code. `InventoryRepo` is deleted; `domain.Inventory` stays
  for the archive model mapping. Historical SE-3 test-harness note (no `*_test.go` files are kept
  per `AGENTS.md`; temporary tests only): the original `harness_test.go` `insertInventory` helper
  was replaced by `insertSlot` (see §9).

### 3.4 `market_slots` (market module model)

```go
type MarketSlot struct {
    UserID uint `gorm:"primaryKey;not null"`
    Total  int  `gorm:"not null;default:10;check:total IN (10,20)"`
}
func (MarketSlot) TableName() string { return "market_slots" }
```

### 3.5 `mixers` (new module `internal/modules/mixers` model) and `mixes` additions (mixer module)

```go
type Mixer struct {
    ID         uint      `gorm:"primaryKey;autoIncrement;not null;unique"`
    UserID     uint      `gorm:"not null;index;uniqueIndex:idx_mixers_user_slot,priority:1"`
    SlotIndex  int       `gorm:"not null;uniqueIndex:idx_mixers_user_slot,priority:2;check:slot_index >= 1 AND slot_index <= 4"`
    Tier       int       `gorm:"not null;default:0;check:tier >= 0 AND tier <= 7"`
    CreatedAt  time.Time `gorm:"not null;default:CURRENT_TIMESTAMP"`
    UpgradedAt *time.Time
}
func (Mixer) TableName() string { return "mixers" }
```

`mixes` model gains:

```go
MixerID         *uint `gorm:"index;uniqueIndex:idx_mixes_mixer_active,where:mixer_id IS NOT NULL"`
DurationSeconds int   `gorm:"not null;default:0;check:duration_seconds >= 0"`
```

`idx_mixes_mixer_active` is `CREATE UNIQUE INDEX ... ON mixes(mixer_id) WHERE mixer_id IS NOT NULL`
(the second partial unique index besides `idx_market_user_material`). `mixer_id` has no FK. Rows
are deleted by Pick, so "one active mix per mixer" = the index. "Active" means the row exists
(mixing or ready); picked = row gone = idle. `DurationSeconds = 0` means "legacy row not yet
backfilled"; read path falls back to the legacy rule (§5.4).

### 3.6 `robot_events` (new module `internal/modules/robotevents` model)

```go
type RobotEvent struct {
    ID             uint       `gorm:"primaryKey;autoIncrement;not null;unique"`
    UserID         uint       `gorm:"not null;index:idx_robot_events_user_ack,priority:1"` // seller
    MaterialID     uint       `gorm:"not null;index"`
    MarketID       uint       `gorm:"not null"` // listing id at the time of sale (row is deleted)
    Amount         int        `gorm:"not null;check:amount >= 1"` // units in the purchase that emptied the listing
    Price          int        `gorm:"not null;check:price >= 0"`  // unit price used for that purchase
    CreatedAt      time.Time  `gorm:"not null;default:CURRENT_TIMESTAMP"`
    AcknowledgedAt *time.Time `gorm:"index:idx_robot_events_user_ack,priority:2"`
}
func (RobotEvent) TableName() string { return "robot_events" }
```

## 4. HTTP API contracts

Route table after this change (all under `/api`, all 🔒 = `middleware.Auth`, success `200` except
register `201`; handlers use the `02` §2 pattern `ShouldBindJSON → respond.BindError → return`):

| Method | Route | Module | New/Changed |
|---|---|---|---|
| GET | `/inventory/export` | inventory | changed shape (+`slots`, meta, totals) |
| POST | `/inventory/shelves` | inventory | **new** |
| POST | `/inventory/slots/:slot_index/upgrade` | inventory | **new** |
| GET | `/market/export` | market | additive fields |
| POST | `/market/buy` | market | amount 1..10, new 409s, additive response |
| POST | `/market/set-for-sell` | market | amount 1..10, new 409s |
| POST | `/market/expand` | market | **new** |
| POST | `/mixer` | mixer | optional `mixer_id`; new 409s; additive response |
| POST | `/mixer/check` | mixer | additive response |
| GET | `/mixer` | mixer | additive response; mixes across mixers |
| PATCH | `/mixer/new` | mixer | optional `type`,`logo`,`favorite`; additive response |
| PATCH | `/mixer` | mixer | 409 `inventory full`; additive? (unchanged body) |
| GET | `/mixers` | mixers | **new** |
| POST | `/mixers/slots` | mixers | **new** |
| POST | `/mixers/:id/upgrade` | mixers | **new** |
| PUT | `/materials/:id/favorite` | material | **new** |
| DELETE | `/materials/:id/favorite` | material | **new** |
| GET | `/robot-events` | robotevents | **new** |
| PATCH | `/robot-events/:id/ack` | robotevents | **new** |

### 4.1 Material meta exposure (single rule)

`pkg/dto.MaterialMeta` fields (`material_type`, `material_logo`, `favorite`, `sold_count`) are
embedded in every **material-bearing item**: inventory slot item, `inventory_list` item, market
item, mix response (the result material), naming response, robot-event item. `favorite` is always
the requesting user's favorite state (`FindFavoriteIDs`). For an unnamed mix (`is_new = true`) the
meta is zero: `material_type: ""`, `material_logo: null`, `favorite: false`, `sold_count: 0`, and
the mix response also carries `material_id: 0`. Mixer slot state and profile do not embed meta.
Success message-only responses (`set-for-sell`, shelf, expand, upgrade, favorites, ack) are not
"material-bearing items" except where listed below.

### 4.2 Inventory

**`GET /api/inventory/export`** → 200:

```json
{
  "slots": [
    { "slot_index": 1, "capacity": 10, "material_id": 5, "material_name": "paper", "amount": 1,
      "material_type": "solid", "material_logo": [["#7c5cff","#33c3a6","..."], "..."],
      "favorite": false, "sold_count": 3, "date_time": "2026-12-21T14:18:38.22588+03:30",
      "is_legacy_overfull": false },
    { "slot_index": 2, "capacity": 10, "material_id": null, "material_name": "", "amount": 0,
      "material_type": "", "material_logo": null, "favorite": false, "sold_count": 0,
      "date_time": "2026-12-21T14:18:00Z", "is_legacy_overfull": false }
  ],
  "slots_total": 10,
  "slots_used": 1,
  "shelves_owned": 0,
  "next_shelf_cost": 300,
  "slot_upgrade_cost": 150,
  "balance": 370,
  "inventory_list": [
    { "id": 41, "user_id": 2, "material_id": 5, "material_name": "paper", "amount": 1,
      "material_type": "solid", "material_logo": [["#7c5cff","..."]], "favorite": false,
      "sold_count": 3, "date_time": "2026-12-21T14:18:38.22588+03:30" }
  ]
}
```

Rules: `slots` is always an array with one entry per owned slot (10, 20, 30, or more only for
grandfathered legacy users), ordered by `slot_index` asc, **never null**; `slots_total = len(slots)`;
`slots_used` = slots with `material_id != null`; `shelves_owned = (slots_total - 10) / 10` when
`slots_total >= 10` else 0; `next_shelf_cost` = `ShelfCost(slots_total)` or `null` at 30;
`slot_upgrade_cost = 150`; `balance` = current user balance. Empty slot: `material_id: null`,
`material_name: ""`, zero meta. `is_legacy_overfull = amount > capacity`; `capacity` stays 10 even
for overfull legacy slots. `inventory_list` = backward-compatible aggregate: one
entry per distinct material owned, `amount` = sum across slots, `id` = database `id` of the lowest
`slot_index` slot holding that material, `date_time` = that slot's `date_time`; `null` when no
material is owned (never `[]`). Each item embeds `MaterialMeta`. Missing material row for a slot →
404 `material not found` (unchanged postcondition). Provisioning happens at registration/migration
(§5.1); reads never create rows. Export for a user without slot rows (direct-insert fixtures)
returns `{"slots": [], "slots_total": 0, ..., "slots_used": 0,
"shelves_owned": 0, "next_shelf_cost": 300, "inventory_list": null}` (defensive, no 500).

**`POST /api/inventory/shelves`** — no body (body ignored; empty body is fine because the handler
does not bind). Auth. Tx:
1. Load owned slot count `n` (authoritative inside tx). `cost, ok := gameconfig.ShelfCost(n)`;
   `!ok` → 409 `max inventory shelves reached`.
2. `userRepo.DebitBalance(ctx, userID, cost)` → 0 rows → 409 `insufficient balance` (rollback).
3. Insert rows `n+1 .. n+10`, `capacity = 10`, empty, `date_time = now` (single batch insert).
4. Read balance. Commit.
200: `{ "message": "shelf purchased successfully", "slots_added": 10, "slots_total": 30,
"shelves_owned": 2, "cost": 600, "balance": 70, "next_shelf_cost": null }`.
Errors: 401; 409 `max inventory shelves reached`; 409 `insufficient balance`; 500 generic.
Order note: max check precedes balance check, so a maxed user always gets the max error.

**`POST /api/inventory/slots/:slot_index/upgrade`** — no body. Validation order:
1. Parse `:slot_index` with `strconv.Atoi`; non-integer or `< 1` → 400 `invalid slot index`.
2. Tx: load slot `(user_id, slot_index)`; not found → 404 `slot not found`; `capacity == 20` →
   409 `slot already upgraded`; `userRepo.DebitBalance(userID, 150)` → 0 rows → 409
   `insufficient balance` (rollback); `UPDATE inventory_slots SET capacity = 20 WHERE id = ? AND
   capacity = 10` (rows 0 → 409 `slot already upgraded`); read balance; commit.
3. 200: `{ "message": "slot upgraded successfully", "slot": {<same SlotItem shape as in export>},
   "cost": 150, "balance": 220 }`.
Empty, partial, full and overfull legacy slots may all be upgraded. No level gates.

### 4.3 Market

`POST /api/market/set-for-sell` (changed): request unchanged `{material_id, amount}`. Validation:
`material_id == 0` → 400 `invalid material id`; `amount < 1 || amount > 10` → 400
`invalid market amount` / `amount must be between 1 and 10`; material must exist → 404. Tx:
1. `inventoryRepo.ConsumeFromSlots(ctx, userID, materialID, amount)` → 409 `insufficient items`.
2. `marketRepo.AddOrIncreaseCapped(ctx, userID, materialID, amount, 10, 10, now)`:
   a. `UPDATE market SET amount = amount + ? WHERE user_id = ? AND material_id = ? AND amount + ? <= 10`
      → 1 row: done. 0 rows: continue.
   b. `SELECT amount FROM market WHERE user_id = ? AND material_id = ?` (still inside tx):
      found → 409 `listing limit reached` (rollback restores consumed inventory).
   c. `SELECT COUNT(*) FROM market WHERE user_id IS NOT NULL AND user_id = ?` →
      `count >= market_slots.total` → 409 `no free market spaces` (rollback).
   d. `INSERT INTO market (user_id, material_id, amount, date_time) VALUES (?,?,?,?)`;
      `ErrDuplicatedKey` → 409 `listing limit reached` (defensive; impossible under the single
      connection + immediate tx because (b) ran in the same tx).
3. Commit. 200 `{ "message": "item listed for sale successfully" }` (unchanged).
Admin rows are never matched (`user_id = ?` with userID > 0). A sold-out user listing is deleted
by Buy, so it frees a space; partial listing stays.

**`GET /api/market/export`** → 200:

```json
{
  "market_slots_used": 2,
  "market_slots_total": 10,
  "market_expansion_cost": 500,
  "market_list": [
    { "id": 3, "user_id": 2, "material_id": 7, "username": "alarninjad", "material_name": "weed",
      "amount": 3, "price": 155, "date_time": "2026-12-21T14:16:51Z",
      "material_type": "solid", "material_logo": [["#7c5cff","..."]], "favorite": true,
      "sold_count": 12 }
  ]
}
```

`market_list` shape unchanged + embedded meta; `null` when no listings (unchanged). Top-level
owner fields describe the **requesting user**: `market_slots_used = COUNT(*) FROM market WHERE
user_id = ?`; `market_slots_total` from `market_slots` (10 if no row); `market_expansion_cost` =
500 when total is 10, `null` when 20. Admin rows (`user_id: 0`, `username: ""`) included in
`market_list`, excluded from the requester's usage count.

`POST /api/market/expand` — no body. Tx: load/ensure `market_slots` row for caller; `total == 20`
→ 409 `market already expanded`; `DebitBalance(userID, 500)` → 0 rows → 409 `insufficient
balance`; `UPDATE market_slots SET total = 20 WHERE user_id = ? AND total = 10` (0 rows → 409
`market already expanded`); read balance; commit. 200: `{ "message": "market expanded
successfully", "market_slots_used": 2, "market_slots_total": 20, "cost": 500, "balance": 120 }`.

`POST /api/market/buy` (changed): request unchanged. Validation order: bind; `market_id == 0` →
400 `invalid market id`; `amount < 1 || amount > 10` → 400 `invalid market amount` (message
`amount must be between 1 and 10`); `FindByID` → 404 `market not found`; self-buy → 409
`cannot buy own item`; `amount > market.Amount` → 409 `insufficient items`; material → 404;
overflow-safe cost (`help.MulInt`) → 409 `insufficient balance`. Then the Buy tx of §5.3.
200: `{ "message": "purchase completed successfully", "material_id": 7, "amount": 2,
"sold_count": 14, "favorite": true }` (`sold_count` = value after the increment; `favorite` =
buyer's favorite flag for the material; `material_id`/`amount` echo the purchase). All previous
fields (`message`) kept. New failure: 409 `inventory full` (buyer has no slot room) with full
rollback.

### 4.4 Mixer and mixers

**MixResponse (used by `GET /api/mixer`, `POST /api/mixer`, `POST /api/mixer/check`,
`PATCH /api/mixer/new`)** — existing fields unchanged, plus:

```json
{
  "id": 12, "user_id": 2, "first_ingredient_id": 1, "second_ingredient_id": 6,
  "username": "alarninjad", "material_name": "weed",
  "first_ingredient_name": "water", "second_ingredient_name": "planted_weed",
  "amount": 2, "date_time": "2026-12-25T10:00:00Z", "remaining_seconds": 18, "is_new": false,
  "mixer_id": 3, "duration_seconds": 24, "ready_at": "2026-12-25T10:00:24Z",
  "material_id": 7, "material_type": "solid", "material_logo": [["#7c5cff","..."]],
  "favorite": false, "sold_count": 14,
  "message": "materials are mixing"
}
```

- `mixer_id`: `null` for legacy mixes; `duration_seconds`: stored value (legacy fallback value
  after backfill); `ready_at = date_time + duration_seconds` (UTC `time.Time` RFC3339).
- `remaining_seconds`: `max(0, duration_seconds - int(time.Since(date_time).Seconds()))` — same
  second-granularity math as today, applied to the effective duration. **Never** the old
  per-material lookup for new mixes.
- Unnamed (`is_new: true`): `material_name: ""`, `material_id: 0`, `material_type: ""`,
  `material_logo: null`, `favorite: false`, `sold_count: 0`.
- Naming response (`PATCH /api/mixer/new`): after commit the recipe lookup finds the new material;
  meta filled from it; `favorite` = whether the creator passed `favorite: true` (or already
  favorited it). `mixer_id`/`duration_seconds` still describe the mix that was named (naming does
  not change or free the mixer).
- `GET /api/mixer` returns every mix owned by the caller across all mixers plus legacy mixes,
  ordered by `id` asc; `mixes: null` when none. `POST /api/mixer` returns the mix it just created
  (by inserted id, not by recipe lookup). Check/Pick rules unchanged except timer = effective
  duration.

**`POST /api/mixer`** — request `{first_ingredient_id, second_ingredient_id, amount, mixer_id?}`
(`mixer_id` omitted or `0` = auto-pick). Validation: first/second id > 0 → 400 `invalid
ingredient id`; amount 1..10 → 400 `invalid mix amount`; normalize `first <= second`. Tx (§5.4):
- `mixer_id > 0`: repo loads mixer by id **and** user; not found/not owned → 404 `mixer not
  found`; then insert mix claiming it (unique partial index) → duplicate → 409 `mixer busy`.
- `mixer_id == 0`: pick owned mixer with `NOT EXISTS (SELECT 1 FROM mixes WHERE mixes.mixer_id =
  mixers.id)` ordered by `slot_index` asc limit 1; none → 409 `no idle mixer`.
- Then consume ingredients from slots (`ConsumeFromSlots` twice; same-id consumes 2×amount), insert
  mix with `mixer_id`, `duration_seconds = MixDuration(base, tier)`, `date_time = now`.
  `base = material.MixTime` when the recipe is already named and `mix_time > 0`, else
  `gameconfig.MixerDiscoverySeconds` (30). Commit.
- Errors: 400 input; 404 material/mixer; 409 `insufficient items`, `mixer busy`, `no idle mixer`.

**`GET /api/mixers`** → 200, always 4 entries ordered slot 1..4:

```json
{
  "mixers": [
    { "slot": 1, "owned": true, "mixer_id": 1, "tier": 0, "tier_key": "woody",
      "tier_name": "Woody", "speed_factor": 1, "next_tier": { "key": "rocky", "name": "Rocky" },
      "upgrade_cost": 200, "purchase_cost": null,
      "active_mix": { "mix_id": 12, "status": "ready", "ready_at": "2026-12-25T10:00:24Z",
                      "remaining_seconds": 0 } },
    { "slot": 2, "owned": false, "mixer_id": null, "tier": null, "tier_key": null,
      "tier_name": null, "speed_factor": null, "next_tier": null, "upgrade_cost": null,
      "purchase_cost": 800, "active_mix": null },
    { "slot": 3, "...": "locked, purchase_cost 1600" },
    { "slot": 4, "...": "locked, purchase_cost 3200" }
  ]
}
```

- `speed_factor` is the numeric ratio `SpeedNum/SpeedDen` as JSON number (1, 1.25, 1.6, 2, 2.5,
  3.2, 4, 5) — exact in float64 for these values; `speed_num`/`speed_den` are **not** exposed.
- Owned at max tier (`tier == 7`): `upgrade_cost: null`, `next_tier: null`.
- `purchase_cost` is non-null only on locked slots (from `MixerSlotCosts[slot-2]`).
- `active_mix.status`: `"mixing"` while `remaining > 0`, `"ready"` when `remaining == 0`
  (ready mixes keep the mixer occupied). `active_mix` is `null` for idle and locked slots.
- Mixes with `mixer_id NULL` (legacy) never appear in `active_mix`.

**`POST /api/mixers/slots`** — no body. Tx: owned count `n` (1..4); `cost, ok :=
MixerSlotCost(n)`; `!ok` → 409 `max mixers reached`; `DebitBalance(userID, cost)` → 0 rows → 409
`insufficient balance`; insert mixer `slot_index = n+1, tier = 0` (unique `(user_id, slot_index)`
violation → 409 `max mixers reached`, defensive); read balance; commit. 200: `{ "message":
"mixer purchased successfully", "mixer": {<MixerState of the new slot>}, "balance": 120 }`.

**`POST /api/mixers/:id/upgrade`** — no body; `:id` = `mixer_id`. Non-integer/0 → 400 `invalid
mixer id` (`lang` pair in §2). Tx: load mixer `(id, user_id)` → not found/not owned → 404
`mixer not found`; `tier >= 7` → 409 `mixer already at max tier`; active mix exists for
`mixer_id` (any status) → 409 `mixer busy`; `cost := MixerTiers[tier].UpgradeCost`;
`DebitBalance(userID, cost)` → 0 rows → 409 `insufficient balance`; `UPDATE mixers SET tier =
tier + 1, upgraded_at = ? WHERE id = ? AND tier = ?` (0 rows → 409 `mixer busy`? no: internal if
it ever happens — under the tx lock it cannot; map to `apperr.Internal`); read balance; commit.
200: `{ "message": "mixer upgraded successfully", "mixer": {<MixerState>}, "cost": 400,
"balance": 120 }`. Upgrade allowed only when idle (mixing **and** ready are rejected with
`mixer busy`). Order: max-tier check before busy check before balance.

### 4.5 Favorites (`PUT`/`DELETE /api/materials/:id/favorite`) — new module `material` HTTP adapter

No body. `:id` = material id; non-integer or `<= 0` → 400 `invalid material id`. Material must
exist → 404 `material not found`. Then `favoriteRepo.Add` (PUT) or `Remove` (DELETE) for the
caller; both idempotent (repeat PUT/DELETE → 200 unchanged). 200 PUT: `{ "material_id": 7,
"favorite": true, "message": "favorite added successfully" }`; 200 DELETE: `{ "material_id": 7,
"favorite": false, "message": "favorite removed successfully" }`. Cross-user isolation is inherent
(favorites are keyed by caller). Wiring: `internal/modules/material` gains `core/dto`, `core/port`,
`core/usecase`, `adapter/http/handler`, `bootstrap` (the repository stays `adapter/mysql`).

### 4.6 Robot events

**`GET /api/robot-events[?include_acknowledged=true]`** → 200 for the caller's events ordered by
`id` asc. Default: only `acknowledged_at IS NULL`. Query value other than `true` (trimmed,
case-insensitive) → treated as false (no 400). 200:

```json
{
  "events": [
    { "id": 9, "material_id": 7, "material_name": "weed", "material_type": "solid",
      "material_logo": [["#7c5cff","..."]], "amount": 2, "price": 155, "market_id": 14,
      "created_at": "2026-12-25T11:00:00Z", "acknowledged_at": null }
  ]
}
```

`events: null` when empty (project convention). `amount` = units bought in the purchase that
emptied the listing; `price` = unit price of that purchase; `acknowledged_at` null until acked.
Missing material row → 404 `material not found` (propagated like other exports).

**`PATCH /api/robot-events/:id/ack`** — no body. Non-integer/0 → 400 `invalid event id` (`lang`
pair in §2). Semantics: `UPDATE robot_events SET acknowledged_at = ? WHERE id = ? AND user_id = ?
AND acknowledged_at IS NULL`; 1 row → acked now. 0 rows → `SELECT ... WHERE id = ? AND user_id =
?`: absent **or** other user's → 404 `robot event not found` (non-disclosure, same as
`DeleteByIDOwned`); present and already acked → 200 with the stored `acknowledged_at` (idempotent,
timestamp not overwritten). 200: `{ "message": "robot event acknowledged", "id": 9,
"acknowledged_at": "2026-12-25T11:00:05Z" }`. No tx needed (single conditional UPDATE, then read).

Delivery semantics: events are durable rows created in the same tx as the sale (never lost, never
duplicated); `GET` never marks or deletes anything → at-least-once delivery; the client dedupes by
`id` and acks after playing the robot animation. Failed/rolled-back Buy creates nothing. Events are
retained forever (no cleanup endpoint in scope). No event for admin listings and none for partial
sales.

## 5. Transactions, repository contracts, SQL patterns

Every operation below runs inside `transactor.WithTx` (current implementation: MySQL transaction on the connection pool; original design: `BEGIN IMMEDIATE`, single connection).
Repo methods take `ctx` and use `r.db.Extract(ctx)`. Errors: `gorm.ErrRecordNotFound` → NotFound;
`gorm.ErrDuplicatedKey` → the semantic 409 named in the step; everything else → `apperr.Internal`.
Reads inside the tx are authoritative (no other writer can interleave), but conditional updates
still carry their predicate so a logic bug can never overdraw.

### 5.1 Provisioning (`user/adapter/mysql/user.repository.go`)

`UserRepo.Add(ctx, user) error` becomes transactional:

```go
err := r.db.WithTx(ctx, func(txCtx context.Context) error {
    if err := tx.Create(&u).Error; err != nil { /* ErrDuplicatedKey → Forbidden user already exists */ }
    // 10 empty slots 1..10 (capacity 10, date_time = now) with one batch INSERT
    // market_slots row (user_id, total 10)
    // mixers row (user_id, slot_index 1, tier 0)
    return nil
})
```

`WithTx` on the repository's `*database.Database` is the same transactor the usecases use; all
inserts use `r.db.Extract(txCtx)`. Failure of any insert rolls the user row back (no half-created
player; concurrent register of the same name → exactly one 201, the loser hits the unique index).
Test fixtures that insert users with raw GORM must call the exported helper
`inventorymysql.ProvisionUserSlots(ctx, db, userID, now)` + insert `market_slots` and mixer slot 1
(or better: a single `usermysql.NewUserRepo(db).Add(ctx, user)`), otherwise export shows zero
slots. Temporary HTTP tests (if added, then deleted per `AGENTS.md`) should document this in their
harness comments; the historical SE-3 `harness_test.go` is not kept in the repo.

### 5.2 Inventory slot repository (`inventory/adapter/mysql/inventory.repository.go`, rewritten)

```go
type MaterialFinder interface { FindByID(ctx context.Context, id uint) (materialdomain.Material, error) }
// domain.Slot = { ID, UserID uint; SlotIndex, Capacity int; MaterialID *uint; Amount int; DateTime time.Time }

func (r *InventoryRepo) ListSlots(ctx context.Context, userID uint) ([]domain.Slot, error)
func (r *InventoryRepo) AddToSlots(ctx context.Context, userID, materialID uint, amount int, now time.Time) error
func (r *InventoryRepo) ConsumeFromSlots(ctx context.Context, userID, materialID uint, amount int) error
func (r *InventoryRepo) CountSlots(ctx context.Context, userID uint) (int, error)
func (r *InventoryRepo) AppendShelf(ctx context.Context, userID uint, count int, now time.Time) error
func (r *InventoryRepo) UpgradeSlot(ctx context.Context, userID uint, slotIndex int) error
func (r *InventoryRepo) ProvisionSlots(ctx context.Context, userID uint, slotIndexes []int, capacity int, now time.Time) error
```

`AddToSlots` (all-or-nothing; returns 409 `inventory full` and writes nothing when it cannot fit):

```
require amount >= 1 (else Internal)
rows := SELECT id, slot_index, capacity, material_id, amount FROM inventory_slots
        WHERE user_id = ? ORDER BY slot_index ASC
plan := []; remaining := amount
pass 1 – matching partial slots, in order:
    if material_id == materialID && amount < capacity:
        take := min(capacity - amount, remaining); plan += (id, newAmount = amount + take); remaining -= take
pass 2 – empty slots (material_id IS NULL), in order:
    if remaining > 0: take := min(capacity, remaining); plan += (id, material_id = materialID,
        newAmount = take, date_time = now, wasEmpty = true); remaining -= take
if remaining > 0: return apperr.Conflict(lang.ErrorInventoryFull, lang.MessageInventoryFull) // nothing written
apply each plan entry with one UPDATE ... WHERE id = ? AND user_id = ? (rows 0 → Internal)
```

Overfull legacy slots (`amount >= capacity`) are never matched by pass 1 → frozen for additions.
Duplicate material across slots appears only when every matching slot is full. A `materialID`
that is already full in slot 1 and empty in slot 2 puts the new units in slot 2. Stacking on a
partial slot never changes its `date_time`. Both operations read a plan first and then apply
conditional writes, so they must run inside `WithTx` (guard: `if !database.IsTx(ctx) { return
apperr.Internal(...) }`).

`ConsumeFromSlots` (all-or-nothing, 409 `insufficient items`):

```
require amount >= 1 (else Internal)
rows := SELECT id, amount FROM inventory_slots WHERE user_id = ? AND material_id = ? ORDER BY slot_index DESC
if sum(rows.amount) < amount: return Conflict(ErrorInsufficientItems)   // no writes
remaining := amount
for each row (highest slot_index first):
    take := min(row.amount, remaining); remaining -= take
    if row.amount - take == 0: UPDATE inventory_slots SET amount = 0, material_id = NULL WHERE id = ?
    else:                      UPDATE inventory_slots SET amount = amount - ? WHERE id = ?
```

`AppendShelf`: `INSERT` rows `n+1..n+count` (`CountSlots` then loop; not a hot path) with capacity
10, empty. `UpgradeSlot`: `UPDATE inventory_slots SET capacity = 20 WHERE user_id = ? AND
slot_index = ? AND capacity = 10`; 0 rows → the caller distinguishes missing vs already upgraded
by a read (`SELECT id, capacity` first: not found → 404 `slot not found`, capacity 20 → 409
`slot already upgraded`). `ProvisionSlots`: `INSERT ... ON CONFLICT (user_id, slot_index) DO
NOTHING` — idempotent, used by registration/migration/tests.

Use-case ports (`inventory/core/port`): `SlotRepository` = the seven methods above;
`UserRepository{FindByID, DebitBalance}`; `MaterialRepository{FindByID}`;
`FavoriteRepository{FindFavoriteIDs}`; `Transactor`. `InventoryService` =
`Export(ctx, userID) (dto.ExportResponse, error)`, `BuyShelf(ctx, userID) (dto.BuyShelfResponse,
error)`, `UpgradeSlot(ctx, userID, slotIndex int) (dto.UpgradeSlotResponse, error)`.

### 5.3 Market repositories and Buy tx

`MarketRepo.Take` changes signature: `Take(ctx context.Context, id uint, amount int) (soldOut bool, err error)`
— partial update (`rows==1` → `false, nil`); exact delete (`rows==1` → `true, nil`); neither → 409
`insufficient items`. Additional methods:

```go
func (r *MarketRepo) AddOrIncreaseCapped(ctx, userID, materialID uint, amount, maxListed, maxListings int, now time.Time) error
func (r *MarketRepo) CountUserListings(ctx, userID uint) (int, error)            // WHERE user_id = ? (NULL excluded)
func (r *MarketRepo) GetUserListingAmount(ctx, userID, materialID uint) (amount int, found bool, err error)
type MarketSlotRepo struct{...}
func (r *MarketSlotRepo) GetTotal(ctx, userID uint) (int, error)  // missing row → MarketBaseSlots (internal read does not create)
func (r *MarketSlotRepo) EnsureRow(ctx, userID uint) error        // INSERT ... ON CONFLICT DO NOTHING (10)
func (r *MarketSlotRepo) Expand(ctx, userID uint) error           // UPDATE market_slots SET total = 20 WHERE user_id = ? AND total = 10; 0 rows → Conflict(MarketAlreadyExpanded)
```

`MaterialRepo` (market port) gains `IncrementSoldCount(ctx, materialID uint, amount int) error`
(`UPDATE materials SET sold_count = sold_count + ? WHERE id = ?`; 0 rows → 404 `material not
found`; `amount >= 1` guard → Internal).

**Buy tx (`WithTx`, after validation)** — write-first order; any error rolls everything back:

| Step | Call | Failure → rollback |
|---|---|---|
| 1 | `marketRepo.Take(ctx, market.ID, request.Amount)` → `soldOut` | 409 `insufficient items` |
| 2 | `userRepo.DebitBalance(ctx, userID, cost)` | 409 `insufficient balance` |
| 3 | seller (if `market.UserID != 0`): `CreditBalance`, `FindByID`, `GetXP(amount*base)`, `UpdateLevelXPByID` | unchanged from 02 §3.4 |
| 4 | discoverer (if `material.UserID != 0`): `FindByID`, `GetXP((amount*base)/10)`, `UpdateLevelXPByID` | unchanged |
| 5 | `inventoryRepo.AddToSlots(ctx, userID, market.MaterialID, request.Amount, time.Now())` | 409 `inventory full` |
| 6 | `materialRepo.IncrementSoldCount(ctx, market.MaterialID, request.Amount)` → `soldCount` | 404/500 |
| 7 | if `soldOut && market.UserID != 0`: `robotEventRepo.Create(ctx, RobotEvent{UserID: market.UserID, MaterialID: market.MaterialID, MarketID: market.ID, Amount: request.Amount, Price: material.Price, CreatedAt: now})` | 500 |
| 8 | buyer `favorite` via `favoriteRepo.IsFavorite(ctx, userID, market.MaterialID)` (read; may run before tx too) | — |
| 9 | commit | — |

Order rationale: Take first (scarce-listing race losers report the listing conflict), debit
second (poor buyer rolls the take back), buyer inventory **before** seller payout writes is not
required; keeping payout steps 3–4 in their existing positions preserves XP math. If AddToSlots
fails at step 5, steps 1–4 roll back (listing restored, buyer refunded, seller credit/XP and
discoverer XP reverted, no sold_count increment, no robot event). `soldCount` returned to the
client = read of `materials.sold_count` after step 6 (one `SELECT sold_count WHERE id = ?` in the
tx, or have `IncrementSoldCount` return the new value via `RETURNING sold_count`).

SetForSell tx: `ConsumeFromSlots` → `AddOrIncreaseCapped` → commit (§4.3).

Expand tx: `MarketSlotRepo.EnsureRow` (write-first) → `GetTotal` (== 20 → 409 `market already
expanded`) → `DebitBalance(500)` → `Expand` → read balance → commit.

### 5.4 Mixer/mix repositories and mix start

`MixerRepo` (mixes) changes: `Add(ctx, mix) error` now returns the inserted id by setting
`mix.ID` on the passed domain value pointer — signature becomes `Add(ctx context.Context, mix
*mixdomain.Mix) error`; domain `Mix` gains `MixerID uint` (0 = legacy/NULL), `DurationSeconds int`.
New methods: `FindActiveByMixerID(ctx, mixerID uint) (mixdomain.Mix, error)` (NotFound when idle),
`PickIdleMixerForUser` is **not** needed in this repo; mixer ownership lives in the `mixers` repo.

New `mixers` repo (`internal/modules/mixers/adapter/mysql`):

```go
func (r *MixersRepo) ListByUser(ctx, userID uint) ([]domain.Mixer, error)            // order slot_index asc
func (r *MixersRepo) FindOwned(ctx, mixerID, userID uint) (domain.Mixer, error)      // NotFound → port maps 404 mixer not found
func (r *MixersRepo) CountOwned(ctx, userID uint) (int, error)
func (r *MixersRepo) FindIdleForUser(ctx, userID uint) (domain.Mixer, error)         // owned mixer with NO mixes row; lowest slot; none → NotFound (usecase maps 409 no idle mixer)
func (r *MixersRepo) InsertSlot(ctx, userID uint, slotIndex, tier int, now time.Time) (domain.Mixer, error) // dup → Conflict(MaxMixerSlots)
func (r *MixersRepo) UpgradeTier(ctx, mixerID uint, fromTier int, now time.Time) error // UPDATE ... WHERE id = ? AND tier = ?; 0 rows → Internal
func (r *MixersRepo) HasActiveMix(ctx, mixerID uint) (bool, error)                   // EXISTS(SELECT 1 FROM mixes WHERE mixer_id = ?)
```

`FindIdleForUser` SQL: `SELECT m.* FROM mixers m WHERE m.user_id = ? AND NOT EXISTS (SELECT 1
FROM mixes x WHERE x.mixer_id = m.id) ORDER BY m.slot_index ASC LIMIT 1`.

**Mix start tx** (after validation and normalization):

1. Resolve mixer: if `request.MixerID > 0` → `FindOwned(mixer_id, userID)` (404 `mixer not
   found`); check `HasActiveMix` → true → 409 `mixer busy` (cheap pre-check; the index is the
   authority). If `0` → `FindIdleForUser(userID)`; NotFound → 409 `no idle mixer`.
2. Insert the mix row **first** (claims the mixer by unique partial index; duplicate →
   `apperr.Conflict(MixerBusy)` mapped from `gorm.ErrDuplicatedKey` in `MixerRepo.Add`).
   Fields: normalized ingredients, amount, `DateTime = now`, `MixerID = mixer.ID`,
   `DurationSeconds = gameconfig.MixDuration(base, mixer.Tier)`; `base` is resolved **inside** the
   tx via `MaterialRepo.FindByIngrID(first, second)`: found and `MixTime > 0` → `MixTime`;
   NotFound or `MixTime <= 0` → `MixerDiscoverySeconds` (30).
3. `ConsumeFromSlots(first, amount)` → 409 `insufficient items`; then second (same ingredient
   consumes again).
4. Commit. Any failure rolls back (mix row gone → mixer idle again, no partial consumption).
5. Response built from the inserted mix (id, stored fields) + meta lookup for the result material.

**Pick tx** (after status checks; order matters for rollback): `DeleteByIDOwned(mix.ID, userID)`
(first write; frees the mixer) → `AddToSlots(userID, material.ID, mix.Amount, now)` (409
`inventory full` rolls the delete back → mix stays ready and the mixer stays occupied) →
`FindByID(user)` → `GetXP(material.MixTime)` → `UpdateLevelXPByID` → commit. Timer check before
the tx uses effective duration: `d := mix.DurationSeconds; if d <= 0 { d = legacyBase(material) }`
where `legacyBase(material, named)` = `max(0, material.MixTime)` when the recipe is named and
`MixerDiscoverySeconds` (30) when it is unnamed (matches the pre-change `RemainingSeconds(material.
MixTime)` behaviour exactly); this helper lives in `mixer/domain` (`EffectiveDuration`). For a
**new** mix the base at start is `material.MixTime` when named and `> 0`, else 30, then
`MixDuration(base, tier)` (always ≥ 1). Discoverability check unchanged (unnamed →
200 `is_new: true`, no tx, no occupancy change).

**NewMaterial tx** unchanged except: material insert carries `Type`, `Logo` (canonical JSON),
`SoldCount = 0`; when `request.Favorite` is true (or `favorite` omitted/false → no row) insert a
`material_favorites` row for `(userID, newMaterialID)` in the same tx (needs the inserted id:
`MaterialRepo.Add` sets `material.ID`). The mix row is untouched (mixer stays occupied until
Pick). Response built via `mixResponse` (recipe now resolves → meta present).

### 5.5 Robot event repository

`Create(ctx, RobotEvent) error` (plain INSERT; no conflicts possible — surrogate id);
`ListByUser(ctx, userID uint, includeAcked bool) ([]RobotEvent, error)` (order id asc; `WHERE
user_id = ? [AND acknowledged_at IS NULL]`); `AckOwned(ctx, id, userID uint, now time.Time)
(ackAt time.Time, err error)`: conditional UPDATE as in §4.6; 0 rows → SELECT by `(id, user_id)`
→ NotFound (`robot event not found`) or existing `acknowledged_at` (idempotent success).

### 5.6 Concurrency guarantees (all via pool-of-one + `BEGIN IMMEDIATE` + unique indexes)

| Race | Mechanism | Expected outcome |
|---|---|---|
| N× Buy last units of a player listing | tx serialization + `Take` delete | exactly N_success = K units sold; exactly one `soldOut=true` → exactly one robot event; `sold_count` += K; no 5xx |
| N× Buy when buyer inventory cannot fit | step 5 `AddToSlots` 409 inside tx | zero net change for losers (listing, balances, XP, sold_count, events all rolled back) |
| N× SetForSell same material | tx serialization + consume + capped update | listing amount ≤ 10; losers get 409 `insufficient items` or `listing limit reached`; total conserved |
| N× SetForSell different materials at 10 spaces | tx serialization + count check | exactly available spaces succeed; rest 409 `no free market spaces` |
| N× expand / shelf / mixer slot purchases on one account | serialized tx + max check + conditional debit | one success per step; repeat → 409 max/already; balance never negative; no double rows |
| N× slot upgrade same slot | capacity pre-check + conditional update | one 200, rest 409 `slot already upgraded`; debited once |
| N× mixer upgrade same mixer | tier pre-check inside tx | first succeeds; next sees new tier (and can also succeed if balance allows — sequential upgrades are legal); never skips a tier; balance never negative |
| N× Mix on same mixer (explicit `mixer_id`) | insert-first + `idx_mixes_mixer_active` | exactly one 200; others 409 `mixer busy` or `insufficient items`; no double consumption |
| N× Mix without `mixer_id`, 1 idle mixer | `FindIdleForUser` inside tx | exactly one 200; rest 409 `no idle mixer` |
| N× Pick same ready mix | `DeleteByIDOwned` 0 rows | exactly one 200; rest 404 `mix not found`; inventory + XP once; mixer freed once |
| N× Pick into an almost-full inventory | AddToSlots 409 → rollback | all fail 409 `inventory full`, mix stays ready, no XP, item not lost |
| N× favorite PUT/DELETE | unique pair + upsert DO NOTHING | one row max; all 200 |
| N× ack same event | conditional UPDATE on `acknowledged_at IS NULL` | one timestamp; all 200 with same `acknowledged_at` |
| N× register same username | unique index in provisioning tx | one 201, rest 403; exactly 10 slots for the winner |

## 6. Migration, backfill and seed

`internal/migration/migrate.go` keeps `Run(ctx, db)` as the single entrypoint (called by
`cmd/migration`; temporary tests may call it). It performs **A** then **B**; no step deletes or
truncates rows, drops tables/columns, or modifies the legacy `inventory` archive.

**A. SQL migrations** (`runner.go` + `sqlsplit.go`): embedded files from
`backend/internal/migration/migrations/` apply in filename order on one dedicated database
connection. The runner creates the tracking table `schema_migrations` (`id`, unique `migration`,
`applied_at`), skips already-applied filenames, splits each file on top-level `;` (respecting
strings and comments), runs every statement of a file, and records the filename only after all of
its statements succeed; a failure stops the run and is not recorded. `0001_initial_schema.sql`
creates the 10 application tables (`users`, `materials`, `inventory`, `market`, `mixes`,
`inventory_slots`, `material_favorites`, `market_slots`, `mixers`, `robot_events`) with
`CREATE TABLE IF NOT EXISTS` matching the current columns, defaults, indexes, unique keys and
CHECKs. `0002_upgrade_legacy_schema.sql` idempotently upgrades the legacy five-table baseline via
`information_schema` guards: adds `materials.type/logo/sold_count`, `mixes.mixer_id/duration_seconds`
and the `market.npc_buy_at` column/indexes, and creates missing tables. Re-running skips applied
files, so a second `migrate` is a no-op. GORM model tags are not the schema source of truth; add a
migration by creating the next numbered file (for example `0003_<description>.sql`) with statements
terminated by `;`. Backfill uses MySQL `INSERT IGNORE` for the idempotent inserts in B3.

Historical SE-3 design note (SQLite era, superseded): step A originally ran GORM `AutoMigrate` over
the 10 adapter models (`User`, `Material`, `Inventory`, `InventorySlot`, `MaterialFavorite`,
`Market`, `MarketSlot`, `Mix`, `Mixer`, `RobotEvent`); on SQLite it relied on GORM rebuilding tables
to add CHECK constraints and asserted indexes in `sqlite_master`. Temporary migration tests asserted
table DDL/indexes through `mysqltest.TableDDL` (`SHOW CREATE TABLE`); no `*_test.go` files are kept
in the repo (`AGENTS.md`).

**B. Backfill** — one `db.WithTx` (all-or-nothing), steps in this order, each naturally idempotent:

| Step | What | SQL / rule | Idempotency guard |
|---|---|---|---|
| B1 | Built-in material types | `UPDATE materials SET type='liquid' WHERE name='water' AND type='solid'`; `UPDATE materials SET type='gas' WHERE name='warm_air' AND type='solid'` (user-created materials keep the column default `solid`; `water`/`warm_air` are unique seed names) | predicate matches nothing on re-run once corrected; a creator-chosen type is never overwritten unless it is still the `solid` default |
| B2 | Material logos | `SELECT id, name FROM materials WHERE logo=''`; for each: `logo = canonical(DefaultLogo(name))`; `UPDATE materials SET logo=? WHERE id=? AND logo=''` | empty-only predicate |
| B3 | User game state | per user in `users`: `INSERT INTO market_slots(user_id,total) VALUES (?,10) ON CONFLICT(user_id) DO NOTHING`; `INSERT INTO mixers(user_id,slot_index,tier,created_at) VALUES (?,1,0,?) ON CONFLICT(user_id,slot_index) DO NOTHING` | unique PK / pair |
| B4 | Legacy holdings → slots | for each user with `COUNT(inventory_slots)=0`: read `inventory WHERE user_id=? ORDER BY material_id ASC`; `n = max(10, ceil(len(rows)/10)*10)`; insert slots `1..n` (capacity 10, empty); then for `i`-th row (0-based) `UPDATE inventory_slots SET material_id=?, amount=?, date_time=? WHERE user_id=? AND slot_index=?` with the row's values unchanged | users with ≥1 slot row are skipped entirely; legacy rows > 10 or > 30 provision extra 10-blocks (grandfathered, `slot_index` CHECK is only `>= 1`); `amount > capacity` stays as an overfull frozen slot; **legacy `inventory` rows are left untouched** |
| B5 | Legacy mix durations | `SELECT id, first_ingredient_id, second_ingredient_id FROM mixes WHERE duration_seconds = 0`; base = recipe material's `mix_time` when a material with that recipe exists (use `max(0, mix_time)`, so a 0-mix-time legacy recipe stays immediately ready as before), else `MixerDiscoverySeconds` (30); `UPDATE mixes SET duration_seconds=? WHERE id=? AND mixer_id IS NULL AND duration_seconds=0` | `duration_seconds` becomes non-zero except for the 0-mix-time edge, where the recomputed value is again 0 (stable, read fallback applies); **`mixer_id` is never set by backfill** |
| B6 | Market / favorites / robot events | nothing to backfill | — |

Historical SE-3 baseline expectation on a **copy** of the original local `sqlite.db` (2 users, 9
materials, 2 inventory rows both for user 2, 5 admin market rows, 1 legacy mix (user 2, ingredients
1+6, amount 1); that file is now an obsolete gitignored local artifact and current code/migration
never reads it):
users 2; materials 9 with `water=liquid`, `warm_air=gas`, other 7 `solid`, all 9 logos
non-empty and valid; `inventory_slots` = 20 rows (10 per user; user 2 slots 1 and 2 filled from
legacy rows `material_id 4,5` in ascending order — slot 1 = material 4 amounts 1, slot 2 =
material 5 amount 1; user 1's 10 slots empty); legacy `inventory` still 2 rows unchanged;
`market_slots` 2 rows total 10; `mixers` 2 rows (slot 1, tier 0); `mixes` 1 row with
`mixer_id NULL`, `duration_seconds 30` (ingredients 1+6 → planted_weed recipe? first=1 water,
second=6 planted_weed → no material row for (1,6) → unnamed → 30); `market` still 5 rows,
`sold_count` 0 on all materials; `material_favorites` and `robot_events` empty; index list has
the 4 new indexes. Second `Run` changes nothing (same row counts and values). Fresh DB: no rows,
same schema; seed then produces 9 materials / 5 admin listings.

Pre-checks for DB-0 (read-only on a copy, reported not "fixed"): legacy inventory rows per user
(count > 30 flagged as grandfathered), `COUNT(inventory_slots)` existing (anything non-zero
means partially migrated — report before running), materials with empty name/logo invalid JSON,
mixes with `first_ingredient_id IS NULL`, duplicate `(user_id, slot_index)`/`(user_id, material_id)`
in new tables. The migration must never silently delete conflicting rows; on unexpected state in
B4 (e.g. a user with some slots and legacy rows still present) it skips the user and the report
lists it for the operator.

**Seed updates** (`pkg/material/default_materials.json`, `cmd/seed/main.go`): JSON entries gain
`"type"` only where it is not `solid` (`water: "liquid"`, `warm_air: "gas"`); `defaultMaterial`
struct adds `Type string`. `createMaterials` passes `Type` (default `solid` when empty) and
`Logo = DefaultLogo(name)` into `MaterialRepo.Add`; `SoldCount` 0. Existing rows are skipped as
today (B1/B2 already fixed migrated DBs). Seed remains idempotent; no game state is seeded for
users except via B3/B4. Tests: seed a fresh migrated DB → 9 materials, 5 admin listings, types and
logos as specified; run seed twice → same counts.

## 7. MinIO and asset tooling (no game-server dependency)

### 7.1 `docker-compose.yml` (repo root; task I-1)

> Current file: the same `docker-compose.yml` (project `chem-factory`) now defines `mysql` (`mysql:8.0.30`, `127.0.0.1:3306`, db/user/password `chem_factory`, root password `root`), `adminer` (`adminer:4.8.1`, `http://127.0.0.1:8080`, default server `mysql`), and `minio`, on network `chem-factory` with volumes `mysql_data` and `minio_data`. The MinIO-only design below is the original I-1 scope.

```yaml
name: chem-factory
services:
  minio:
    image: cgr.dev/chainguard/minio@sha256:16b824a0016ffad3dfa8b059755f83800aa42ca68fe86f1782cabd0c5a16d322
    command: server /data --console-address ":9001"
    environment:
      MINIO_ROOT_USER: ${MINIO_ACCESS_KEY:-minioadmin}
      MINIO_ROOT_PASSWORD: ${MINIO_SECRET_KEY:-minioadmin}
      MINIO_API_CORS_ALLOW_ORIGIN: ${MINIO_API_CORS_ALLOW_ORIGIN:-http://localhost:5173,http://127.0.0.1:5173}
    ports:
      - "127.0.0.1:9000:9000"
      - "127.0.0.1:9001:9001"
    volumes:
      - minio-data:/data
    healthcheck:
      test: ["CMD", "mc", "ready", "local"]
      interval: 10s
      timeout: 5s
      retries: 5
      start_period: 5s
volumes:
  minio-data:
```

Explicit project name avoids the orphan `chem-factory` compose project on the machine; nothing in
the design relies on existing containers, volumes or networks. Ports bind loopback only. Devops
verifies the image starts with a non-root user and that the named volume is writable, and that the
healthcheck turns healthy (`mc` is present in the image per researcher; `local` alias targets the
in-container server).

### 7.2 Config additions (`internal/config`)

| Var | Default | Validation |
|---|---|---|
| `APP_ENV` | `development` | one of `development`, `production` (else error, value echoed only if non-secret) |
| `MINIO_ENDPOINT` | `http://localhost:9000` | http/https URL with host, no path/query/fragment |
| `MINIO_ACCESS_KEY` | `minioadmin` | non-empty, no whitespace |
| `MINIO_SECRET_KEY` | `minioadmin` | non-empty; redacted in `Config.String()` (never logged) |
| `MINIO_BUCKET` | `chem-factory` | 3..63 chars, `[a-z0-9-]` |
| `MINIO_PUBLIC_URL` | `http://localhost:9000/chem-factory` | http/https URL, no query/fragment; trailing slash stripped |
| `MINIO_API_CORS_ALLOW_ORIGIN` | read only by docker-compose (see `.env.example`), not by Go config | — |

Production fail-closed (in `LoadFrom`, so every binary fails fast): when `APP_ENV=production`,
`MINIO_ACCESS_KEY` and `MINIO_SECRET_KEY` must be explicitly provided, non-empty, and neither may
equal `minioadmin` (case-insensitive); `MINIO_ENDPOINT` and `MINIO_PUBLIC_URL` must be explicitly
provided and non-empty. Errors are `config: MINIO_ACCESS_KEY must not use the development default in production`
etc. (never include the value). The game server holds these fields in `Config` but neither
`cmd/server` nor any module/bootstrap imports `minio-go`; game tests build `config.Config`
literals and never set MinIO vars (dev defaults keep `LoadFrom` tests green). Open item O6 asks
whether production validation should move to `cmd/assets` only.

### 7.3 `cmd/assets` uploader and `internal/assets` (task I-2)

New direct dependency `github.com/minio/minio-go/v7 v7.3.0` (pinned; `go.mod`/`go.sum` touched only
by this task, `go get github.com/minio/minio-go/v7@v7.3.0`, never `go mod tidy`).

- CLI: `go run ./cmd/assets sync ../assets [--force]` (also `go run ./cmd/assets policy` to re-apply
  the bucket policy). `main` → `config.Load()` → `assets.NewSyncer(assets.Config{...})` → `Sync`.
  Exit non-zero on any failure; prints counts only (never secrets).
- `internal/assets` (package `assets`, the only importer of `minio-go`):
  ```go
  type Config struct{ Endpoint, AccessKey, SecretKey, Bucket string }
  type Summary struct{ Uploaded, Skipped int }
  type Syncer struct{ /* client *minio.Client; cfg Config */ }
  func NewSyncer(cfg Config) (*Syncer, error)                    // minio.New(endpointHost, &minio.Options{Creds: credentials.NewStaticV4(...), Secure: scheme=="https", Region: "us-east-1"})
  func (s *Syncer) EnsureBucket(ctx context.Context) error        // BucketExists → MakeBucket (region us-east-1) if missing
  func (s *Syncer) EnsurePublicReadPolicy(ctx context.Context) error
  func (s *Syncer) Sync(ctx context.Context, dir string, force bool) (Summary, error)
  ```
- Upload rules: walk `dir`; skip dotfiles/dirs; object key = slash path relative to `dir` (e.g.
  `game/materials/water.glb`, `landing/hero.png`); a file outside the two public prefixes is
  rejected before upload (`assets: file %q is not under game/ or landing/`) so the policy and
  uploads stay in sync. Idempotent: `StatObject`; skip when `ETag == md5hex(file)` and `Size ==
  file size` unless `force`. `PutObject` with `Size`, extension-mapped `ContentType` (`.glb
  model/gltf-binary`, `.gltf model/gltf+json`, `.png image/png`, `.jpg/.jpeg image/jpeg`, `.webp
  image/webp`, `.svg image/svg+xml`, `.json application/json`, `.mp3 audio/mpeg`, `.wav audio/wav`,
  `.ogg audio/ogg`, `.woff2 font/woff2`, default `application/octet-stream`), and
  `CacheControl: "public, max-age=3600"`. No manifest in v1 (decided; can be added later).
- Bucket policy (applied on every `sync`/`policy`; anonymous read-only, no list, no write):
  ```json
  {"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"AWS":["*"]},
    "Action":["s3:GetObject"],
    "Resource":["arn:aws:s3:::chem-factory/game/*","arn:aws:s3:::chem-factory/landing/*"]}]}
  ```
  (bucket name interpolated from config; no `s3:ListBucket`, no `PutObject`/`DeleteObject` for
  anonymous principals).
- Runbook: `docker compose -f docker-compose.yml up -d` (or `make up`) → wait healthy → `.env` has MinIO vars (dev defaults work) →
  `go run ./cmd/assets sync ../assets` → frontend loads `${MINIO_PUBLIC_URL}/<key>`. README sections
  (new "Assets (MinIO)" + config table rows + `.env.example` additions; task I-3) and Bruno (new
  requests only for the new HTTP endpoints; no API change for assets; task I-4).
- Tests: unit for key derivation, prefix rejection, content-type map, ETag/size skip decision
  (inject a small interface around `StatObject`/`PutObject` or test pure helpers). Integration
  optional behind env `MINIO_INTEGRATION=1` (skipped otherwise): sync twice into a live
  `localhost:9000`, second run all skipped; anonymous GET works, anonymous list/write fails.

## 8. Backward compatibility, breaking changes, documentation sync

Intended breaking changes (PO-approved or unavoidable; each one updates tests and README/Bruno):

1. **Buy and SetForSell amount bounds** 1..1,000,000 → **1..10**; 400 `invalid market amount`,
   message now `"amount must be between 1 and 10"`.
2. **Inventory export shape**: `inventory_list` remains (aggregated per material from slots, plus
   meta fields) but `slots`, `slots_total`, `slots_used`, `shelves_owned`, `next_shelf_cost`,
   `slot_upgrade_cost`, `balance` are added; `inventory_list[].id` is now a slot index, amounts
   are sums across slots. Legacy `inventory` table rows no longer drive the export.
3. **Mixer list/mix**: `POST /api/mixer` can now return 409 `no idle mixer` / `mixer busy` and
   404 `mixer not found`; `GET /api/mixer` mixes may now appear for the same recipe at once (one
   per mixer); `remaining_seconds` for new mixes follows the stored tier duration.
4. **Inventory is slot-limited**: buying/picking/mixing can fail with 409 `inventory full` when it
   previously always succeeded; quantities above 10/20 per slot need free slots.
5. **SetForSell** can fail with 409 `listing limit reached`, `no free market spaces`,
   `insufficient items`; market export gains top-level fields and meta.
6. **Exact-key JSON tests**: additive fields on material-bearing items, mix responses, Buy
   response. Clients that ignore unknown fields are unaffected.
7. **Half-created users**: users inserted via raw SQL/GORM without going through registration have
   no slots/market row/mixer until migrated; the API is only responsible for API-created users.

Success statuses unchanged (200; register 201); error envelope, auth, CORS, body limit, pagination
none unchanged. Migration/backfill compatibility: old DB stays valid, legacy mixes stay pickable,
legacy overfull stacks stay consumable, legacy pending mixes occupy no mixer (so a user with only
a legacy mix can still start 1 mix per owned mixer; `GET /api/mixer` returns legacy + new).

Documentation sync tasks: README (endpoints table, error table, amount bounds, slot/mixer/market
rules, MinIO section, config table, project structure, migration notes), `.env.example` (MinIO +
APP_ENV), Bruno collection (new/updated requests for every row of the §4 route table; update
descriptions of Buy/SetForSell/Mix/New Material/Export), `graphify update .` after code lands.

## 9. Implementation plan — small briefs (≤ 200–250 LOC each, disjoint files)

Historical SE-3 SQLite-era task table (kept as design history; current paths are MySQL
`adapter/mysql`, schema is SQL migration files, and no `*_test.go` files are kept in the repo per
`AGENTS.md`).

Parallel groups are marked. Every brief: no commits, no `go mod tidy` (except I-2), no edits
outside listed files, tests in the same package, `go test ./<touched>/...` + `go vet` on touched
packages before reporting. `[DB]` = database-specialist, `[DEV]` = developer, `[QA]` = devops.

| ID | Owner | Files | Depends | Definition of done |
|---|---|---|---|---|
| **G0a** | DEV | `pkg/gameconfig/gameconfig.go`, `gameconfig_test.go` | — | §1 exactly; tests pin every cost/limit/factor and `MixDuration` incl. ceil at tier boundaries (e.g. 30@rocky=24, 5@silver=2, 1@rainbow=1); `go list -deps` has no `net/http`/`internal` |
| **G0b** | DEV | `pkg/lang/lang.go` (constants only), `pkg/dto/material.go` | — | §2 + §4 rows (incl. `InvalidMixerID`, `InvalidEventID`) + `LogoGrid`, `MaterialMeta`; compiles |
| **G0c** | DEV | `material/domain/{material.domain.go,logo.go}`, `logo_test.go` | G0a, G0b | Material fields `Type`, `Logo`, `SoldCount`; `ParseLogo`, `ValidateLogo`, `DefaultLogo` (pinned `"water"` vector), `CanonicalLogoJSON`; table tests for 9×10, 10×9, bad hex, uppercase→lowercase, `null` |
| **R-MAT** | DEV | `material/adapter/sqlite/material.repository.go` (+test), `favorite.repository.go` (+test) | G0b, G0c | New columns/mapping; `Add` sets `m.ID`; `IncrementSoldCount`; favorites repo (§3.2); duplicate name/recipe mapping still passes |
| **R-INV** | DEV | `inventory/adapter/sqlite/inventory.repository.go` (rewrite, +test), legacy model kept | G0a | §5.2 methods incl. `AddToSlots` plan algorithm (stack, open empty, insufficient→409 no writes, overfull frozen), `ConsumeFromSlots` (multi-slot, drain order, 409 no writes), `CountSlots`, `AppendShelf`, `UpgradeSlot`, `ProvisionSlots`; legacy `Inventory` struct untouched for migration |
| **R-MKT** | DEV | `market/adapter/sqlite/market.repository.go` (+test), `market_slot.repository.go` (+test) | G0a | `Take` returns `(soldOut, err)`; `AddOrIncreaseCapped` (accumulate, cap 10→409, slot count→409, insert), `CountUserListings`, `GetUserListingAmount`; `MarketSlotRepo` (§5.3) |
| **R-MIX** | DEV | `mixer/adapter/sqlite/mixer.repository.go` (+test), `mixer/domain/mixer.domain.go` | G0a | `MixerID`, `DurationSeconds` fields; `Add(*Mix)` sets ID, dup → 409 `mixer busy`; `EffectiveDuration(material)` helper (legacy fallback) |
| **R-MIXERS** | DEV | new `internal/modules/mixers/adapter/sqlite/*` + `domain` (+test) | G0a | `Mixer` model §3.5; `MixersRepo` methods §5.4 incl. `FindIdleForUser`, `InsertSlot` dup → 409, `UpgradeTier` |
| **R-ROBOT** | DEV | new `internal/modules/robotevents/adapter/sqlite/*` + `domain` (+test) | — | `RobotEvent` model §3.6; `Create`, `ListByUser`, `AckOwned` (own-only, idempotent, NotFound) |
| **R-USER** | DEV | `user/adapter/sqlite/user.repository.go` (+test) | R-INV/R-MIXERS/R-MKT model constructors (compile; may write inserts with `tx.Table(...)`) | Transactional `Add` provisioning (§5.1); duplicate still 403; missing user rollback test (inject failure not needed: assert 1 user + 10 slots + 1 market_slots + 1 mixer after Add; concurrent same-username → 1 user, 10 slots) |
| **DB-1** | [DB] | `internal/migration/migrate.go`, new `backfill.go`, `migrate_gameplay_test.go` | G0c, R-* models | §6 A+B exactly; tests: fresh DB tables/indexes incl. 4 new indexes; copy-of-baseline style fixture (2 users/9 materials/2 inventory/5 admin market/1 mix) migrated → §6 baseline values; idempotent second run; overfull legacy amount 35 → slot amount 35 capacity 10; user with 12 legacy rows → 20 slots; legacy mix pickable; `Run` nil/canceled still error |
| **DB-2** | [DB] | none (verification gate) | DB-1 | Run `migration.Run` on a temp copy of `sqlite.db` (SHA-256 of original unchanged); report the §6 baseline table; run seed on fresh migrated DB |
| **U-INV** | DEV | `inventory/core/{dto,port,usecase}/*`, `inventory/adapter/http/handler/*`, `inventory/bootstrap/*` (+tests) | R-INV, R-MAT, R-USER | Export shape §4.2 (slots+aggregate, meta, favorite map), `BuyShelf`, `UpgradeSlot`; handlers no-body fine; validation/error-order unit tests |
| **U-MKT** | DEV | `market/core/{dto,port,usecase}/*`, `market/adapter/http/handler/*`, `market/bootstrap/*` (+tests) | R-MKT, R-INV, R-MAT, R-ROBOT, R-USER | §4.3 + §5.3 tx (Take→Debit→seller→discoverer→AddToSlots→IncrementSoldCount→robot event), Buy/SetForSell bounds, export fields, `Expand`; unit tests for rollback points via stubs |
| **U-MIX** | DEV | `mixer/core/{dto,port,usecase}/*`, `mixer/adapter/http/handler/*`, `mixer/bootstrap/*` (+tests) | R-MIX, R-MIXERS, R-INV, R-MAT, R-USER | §4.4 + §5.4: optional `mixer_id`, pick idle mixer, duration at start, effective timer, Pick via slots + rollback-on-full, NewMaterial type/logo/favorite + response meta; existing error order preserved |
| **U-MIXERS** | DEV | new `internal/modules/mixers/core/{dto,port,usecase}`, `adapter/http/handler`, `bootstrap` (+tests) | R-MIXERS, R-USER | `GET /api/mixers` (4 entries, active_mix status), `POST /api/mixers/slots`, `POST /api/mixers/:id/upgrade` with exact errors/order |
| **U-ROBOT** | DEV | new `internal/modules/robotevents/core/{dto,port,usecase}`, `adapter/http/handler`, `bootstrap` (+tests) | R-ROBOT, R-MAT | `GET /api/robot-events` (+query), `PATCH /api/robot-events/:id/ack` (§4.6); owner isolation |
| **U-FAV** | DEV | new `material/core/{dto,port,usecase}`, `material/adapter/http/handler`, `material/bootstrap` (+tests) | R-MAT | `PUT`/`DELETE /api/materials/:id/favorite` (§4.5) |
| **W-ROUTES** | DEV | `internal/gateway/http/server.go`, `cmd/server/main.go`, `apperr` untouched | U-* | Register all new routes (§4 table) + modules in `Modules`; existing routes unchanged |
| **W-HARNESS** | DEV | `internal/gateway/http/harness_test.go` (and compile fixes in existing matrix tests for additive keys/bounds) | W-ROUTES | Fixtures use `newRegisteredUser`-style provisioning (slots via repo, market_slots, mixer slot 1), `insertSlot`, `insertMixer`, `insertMix` with `duration_seconds`/`mixer_id`; existing tests updated only for intended changes (amount bounds, additive keys, slot-based expectations) |
| **I-1** | [DEV] | `docker-compose.yml`, `internal/config/config.go` (+tests), `.env.example` | — | §7.1, §7.2; config tests for defaults, each validation, production fail-closed (empty/`minioadmin`), String redaction |
| **I-2** | [DEV] | `internal/assets/*`, `cmd/assets/main.go`, `go.mod`, `go.sum` (+tests) | I-1 | §7.3; pinned `minio-go/v7 v7.3.0`; unit tests for helpers; optional integration test skipped without env; `go build ./...` |
| **T-1** | test-engineer | new `internal/gateway/http/matrix_gameplay_*.go` | W-ROUTES, W-HARNESS | HTTP matrix for every §4 endpoint/error/validation order (see §10) |
| **T-2** | test-engineer | new `internal/gateway/http/concurrency_gameplay_test.go` | W-ROUTES, W-HARNESS | §5.6 races at HTTP level; `-race -count=5`; zero 5xx |
| **D-1** | DEV | `README.md`, `bruno/**` | U-*, W-ROUTES | §8 docs + every new/changed request in Bruno (new folder `mixers`? keep `mixer/`, add `inventory/Shelves.yml`, `inventory/Upgrade Slot.yml`, `market/Expand.yml`, `mixer/Mixers.yml` (GET /api/mixers), `mixer/Buy Mixer.yml`, `mixer/Upgrade Mixer.yml`, new folders `materials/`, `robot-events/`) |
| **G-1** | DEV | run `graphify update .`; final gate `go build ./... && go vet ./... && go test ./...`, SE-1 §7 boundary commands, `git diff --exit-code go.mod go.sum` except I-2's intentional change | all | all green; changed files list reported |

Parallel groups: **P0** = G0a, G0b, R-ROBOT, I-1 (and I-2 after I-1's struct fields — coordinate
via G0b/I-1 landing first). **P1** = G0c, R-INV, R-MKT, R-MIX, R-MIXERS, R-MAT (after G0b). **P2** =
R-USER, then DB-1. **P3** = U-INV, U-MKT, U-MIX, U-MIXERS, U-ROBOT, U-FAV (after their repos),
DB-2. **P4** = W-ROUTES → W-HARNESS → T-1, T-2, D-1, G-1.

Pitfalls for developers: (1) never call `db.DB()` inside `WithTx` (single-connection pool
deadlocks); (2) `AddToSlots`/`ConsumeFromSlots` must refuse to run outside a tx (`database.IsTx`);
(3) `MixerRepo.Add` duplicate key arrives as `gorm.ErrDuplicatedKey` — it can only be the mixer
partial index (no other unique index on mixes) → `ErrorMixerBusy`; (4) `SetForSell` rollback must
restore consumed slots when the market cap fires; (5) existing `mixResponse` 403 check must stay
before any meta lookup; (6) tests never open the repo `sqlite.db`; (7) `market.UserID` is `uint`
with 0 = admin — robot event rule is `soldOut && market.UserID != 0`; (8) uint JSON fields cannot
be negative, so `-1` in JSON fails at bind (`invalid request body`) — keep tests aligned with
that existing behaviour.

## 10. Test plan

Historical SE-3 test plan (SQLite-era; kept as design reference). The current repository keeps **no
committed `*_test.go` files** per `AGENTS.md`: add temporary `*_test.go` files while working and
delete them when finished. `go test ./...` / `make test-backend` currently finds no Go tests.
Temporary DB tests require MySQL running (`docker compose -f docker-compose.yml up -d mysql` /
`make up-minimal`) and use `utils/mysql/mysqltest.New(t)` for isolated `cf_test_*` databases
(`TEST_DB_HOST`/`TEST_DB_PORT`/`TEST_DB_USER`/`TEST_DB_PASSWORD`, defaults
`127.0.0.1`/`3306`/`root`/`root`); `go vet ./...` and the SE-1 §7 boundary commands still apply. The
frontend Vitest suite is separate.

Historical commands and assumptions below: `go test ./...`, `go test -race ./...`,
`go test -race -count=5 ./internal/... ./pkg/...`, `go vet ./...`, SE-1 §7 boundary commands;
temp dirs only; deterministic timers via past/future `date_time` (no sleeps). Coverage items below
describe intended behavior; any temporary test added today should follow the MySQL/`mysqltest`
setup rather than the SQLite-era fixtures.

- **Migration/backfill (DB-1)**: fresh schema (10 tables + index SQL assertions incl. partial
  WHERE), baseline fixture migration (values of §6), idempotent second run, overfull legacy slot
  (amount 35 cap 10, add → 409 `inventory full`, consume 5 → 30, add 1 → 409), user with 0 legacy
  rows gets 10 empty slots, user with 12 legacy rows gets 20 slots, legacy mix duration 30/legacy
  named mix duration = `mix_time`, `mixer_id` stays NULL, seed idempotency and metadata.
- **Repositories**: R-* unit tests listed in §9 (slot plan cases incl. duplicate-material-across-
  slots only when needed, consume rollback, capped market add with admin rows present, `Take`
  soldOut flag, mixer idle query, ack ownership/idempotency).
- **Use cases**: validation order and error names per §4; rollback tests with stub repos that fail
  at a chosen step (Buy at AddToSlots → no robot event/sold_count; SetForSell at cap → slots
  restored; Pick at AddToSlots → mix row still there; upgrade at debit → tier unchanged).
- **HTTP matrix (T-1)** — for every row of the §4 route table: success JSON keys/values, 400
  validation order, 401 without token, 404 (missing/foreign/nonexistent), 409 names, foreign-user
  isolation (favorite, robot events, mixers, slots), exact `inventory full` vs `insufficient
  balance` vs `mixer busy` vs `no idle mixer` vs `listing limit reached` vs `no free market spaces`
  cases, legacy-mix pick with `mixer_id: null`, unnamed mix meta zeros, `favorite` reflects
  requester A vs requester B, `sold_count` after admin and player buys, robot-event list null when
  empty, `include_acknowledged=true`, ack by other user → 404, double ack → 200 same timestamp,
  bind errors for `logo` shapes, `type` invalid, `mixer_id` wrong type.
- **Concurrency (T-2)**: every row of §5.6 at HTTP level with barriers, asserting exact success
  counts, final DB rows (slots, market, sold_count, robot_events, mixers, balances), and zero 5xx.
- **Assets**: unit helpers; optional `MINIO_INTEGRATION=1` run documented in README.
- **Quality gates**: code-reviewer → test-engineer → qa; security review is required because
  favorites/robot events/ownership and config secrets change (security-red → security-blue →
  security-red).

## 11. Acceptance checklist (requirement → section/task)

| Requirement | Covered by |
|---|---|
| A type enum + backfill | §3.1, §6 B1, G0c, R-MAT, DB-1 |
| A logo storage/validation/default/naming | §3.1, §4.4, G0b/G0c, U-MIX, T-1 |
| A per-user favorites (no global column) + endpoint + naming | §3.2, §4.1, §4.5, U-FAV, R-MAT |
| A sold_count atomic in every Buy | §5.3 step 6, R-MAT, U-MKT, T-2 |
| A exposure list per response | §4.1–§4.6 |
| A seed defaults 9 materials | §6 seed, DB-2 |
| B slots 10/20/30, capacity 10/20, costs 300/600/150 | §1, §3.3, §4.2, U-INV |
| B legacy grandfathering, no truncation | §5.2, §6 B4, DB-1 |
| B add/consume all-or-nothing semantics | §5.2, R-INV, U-MKT/U-MIX |
| B export for 10–30 physical slots + compat | §4.2 |
| B apply to Buy/Pick/Mix/SetForSell/fixtures/migration | §5.3, §5.4, W-HARNESS, DB-1 |
| B shelf/upgrade endpoints, errors distinct | §4.2, U-INV, T-1 |
| C market spaces 10→20 (500), listing cap 10, buy/sell 1..10 | §1, §3.4, §4.3, U-MKT |
| C export space usage + list shape + meta | §4.3 |
| C overflow/negative/balance rollbacks | §4.3, §5.3, T-1/T-2 |
| D mixers table, 4 slots, tiers/factors/costs, duration formula | §1, §3.5, §4.4, G0a, R-MIXERS, U-MIXERS |
| D 4-slot GET response with locked slots + active mix | §4.4 |
| D mix↔mixer, optional mixer_id, legacy mixes keep working | §3.5, §5.4, U-MIX |
| D state machine idle→mixing→ready→picked→idle | §4.4, §5.4, §6 B5 |
| D pickup into full inventory → 409, mix stays ready | §5.4 Pick tx, T-2 |
| D naming doesn't free mixer; upgrade idle-only/max | §4.4, §5.4 |
| D GET /api/mixer multi-mixer list + additive fields | §4.4 |
| D concurrency (buy/upgrade/start/pick) | §5.6, T-2 |
| E robot_events table, exactly-once in Buy, own-only endpoints, ack semantics, delivery semantics | §3.6, §4.6, §5.3 step 7, §5.5, U-ROBOT, T-1/T-2 |
| F gameconfig single source, no magic numbers, tests | §1, G0a |
| G endpoint matrix, breaking changes, migration/backfill, seed | §4, §6, §8, DB-1/DB-2 |
| H compose, uploader CLI, config, policy, runbook, no server dependency | §7, I-1, I-2, D-1 |
| I tests, docs, Bruno, graphify, checklist | §9, §10, §11, T-1/T-2/D-1/G-1 |

## 12. Risks, verification notes, open items for PO

Risks / verification notes:
- **R1 (historical, resolved)** The original risk was `AutoMigrate` rebuilding existing SQLite
  tables with new CHECK constraints. Current schema management uses explicit SQL migration files
  (`0001_initial_schema.sql`, `0002_upgrade_legacy_schema.sql`) instead of `AutoMigrate`; legacy
  upgrades are idempotent `information_schema`-guarded statements that preserve rows and indexes.
- **R2 (historical, resolved)** The original risk was unverified GORM CHECK tag syntax for the
  multi-column slot pair invariant (with a SQLite `sqlite_master` fallback). The CHECK constraints
  are now explicit DDL in the SQL migration files.
- **R3 Legacy `inventory` archive** is dead data after migration; kept for safety. If a future
  feature writes it, the two sources diverge — repo is deleted so nothing can.
- **R4 `favorite` in market export** is requester-specific (not the seller's); clients showing
  "seller's favorites" do not exist — documented in §4.1.
- **R5 Mixed old/new clients**: an old frontend calling `POST /api/mixer` without `mixer_id` now
  gets 409 `no idle mixer` once its single mixer is busy; UI must render the new error.
- **R6 MinIO healthcheck** (`mc ready local`) and non-root volume permissions are verified by
  devops when running `docker compose -f docker-compose.yml up -d`; the design depends only on the pinned digest.
- **R7 Legacy mixes in `GET /api/mixer`** have `mixer_id: null` — frontend must handle null when
  highlighting busy mixers.
- **R8 Production config**: MinIO production validation in `LoadFrom` makes the vars mandatory
  for the API server too (though unused); see O6.

Open items for PO (recommended resolution in parentheses):
- **O1** Buy response fields (`material_id`, `amount`, `sold_count`, `favorite`) — additive; OK?
  (recommended: yes).
- **O2** `inventory_list[].id` semantic change (database id of the lowest slot holding the
  material) instead of the old inventory row id (recommended: accept; clients should key on
  `material_id`).
- **O3** Shelf / upgrade numbering in UI: shelf #1 costs 300, shelf #2 costs 600, mixer slots 2/3/4
  cost 800/1600/3200 — confirm these are "next purchasable" prices (recommended: yes, per brief).
- **O4** Robot event `amount` = units in the final purchase (not lifetime listing units) and
  events appear also when the buyer is a different player only (never for admin listings)
  (recommended: as designed; if lifetime units are wanted, add `listed_amount` to `market`).
- **O5** Should slot upgrade also be offered as `POST /api/inventory/slots/:slot_index/upgrade`
  path param vs body (recommended: as designed).
- **O6** Production MinIO fail-closed: validate in `config.LoadFrom` for all binaries vs only in
  `cmd/assets` (recommended: keep in `LoadFrom` per brief; single config surface).
- **O7** Manifest for assets and public cache policy (`max-age=3600`, no versioned filenames)
  (recommended: none in v1; revisit with frontend caching needs).
- **O8** Mixer slot 1 is free and auto-created; no way to sell/dismantle shelves or mixers
  (recommended: out of scope).

