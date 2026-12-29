# 04 — Economy v2 (Workshop NPC Buyer, Fair Pricing, Naming XP)

Status: implemented on `feat/cozy-real-3d`. Binding economy reference; supersedes the
economy/XP/sell-out parts of `03-gameplay-backend.md` (§4.3 Buy, §4.4 MixResponse, §4.6, §5.3).
**No new HTTP routes or request bodies** — only behavior, validation, one additive nullable column
and additive response fields.

## 1. Problem statement (playtest findings)

| Finding | Symptom | Economy v2 answer |
|---|---|---|
| Solo economy dead-end | A lone player lists materials and nobody buys; listings sit forever and the only sink is admin shop listings. | **Workshop NPC buyer** purchases any player listing not bought by a player within 20 s, at `material.Price`. |
| Naming XP inflation / alt farming | Naming XP was `mixTime × price`; naming a cheap recipe at an absurd price (up to 1,000,000) farmed XP, and alt trades granted seller + discoverer XP. | **`NamingXP`** uses ingredient prices + mix time, capped at 5000; **price bounds** cap the naming price; **XP only** from Workshop buyouts, naming and picking. |
| Shop-browsing discoveries | Players could not see what a material is worth before naming it. | Unnamed mixes expose `suggested_price` and `max_price`. |
| Hidden sell price | The price a player receives was not visible in inventory, mixes or listings. | `material_price` added to shared `MaterialMeta`. |

## 2. Rules

### 2.1 Workshop NPC buyer
- A player listing (`market.user_id IS NOT NULL`) not bought by another player before its due time
  is auto-purchased by the Workshop after **20 seconds** (`gameconfig.WorkshopBuyDelaySeconds = 20`).
- **Timer reset**: `SetForSell` writes `npc_buy_at = now + 20s` on insert and on every accumulate
  (`amount += ?`, `npc_buy_at = ?`); the combined listing settles after a fresh full 20 s.
- The Workshop buys the **whole listing** at `material.Price` per unit; payout is
  `amount × material.Price`. Listings have no seller-set price — market `price` is the material's.
- **Admin listings** (`user_id NULL`, exposed as `user_id: 0`) are never auto-bought. **Legacy
  listings** with `npc_buy_at IS NULL` (all rows existing before migration) are never auto-settled;
  they stay player-buyable, and adding units sets `npc_buy_at` for the combined amount.
- **Player buys take priority**: `POST /api/market/buy` is unchanged in shape and races fairly
  with the settler; whichever transaction takes the listing first wins. A partial player buy
  leaves the remaining units at the same due time.
- **Worker**: `cmd/server` (`go run main.go serve` / `go run ./cmd/server`) runs
  `runWorkshopSettler`, ticking every **1 second** and calling `SettleWorkshopBuys(ctx)`. It runs
  only there (never in tests), is canceled and waited on before the DB closes, logs settled counts
  and errors, and treats a nil settler as a no-op. Each tick processes at most 50 due listings
  (oldest due first); the next tick picks up the remainder.
- **Settlement side effects** (one transaction per listing, all-or-nothing):
  - listing deleted (frees the seller's market space);
  - seller balance `+= amount × material.Price`;
  - seller XP `+= amount × (material.MixTime + material.Price)`;
  - discoverer (if `material.UserID != 0`) XP `+= gain / 10`, integer floor — runs after the
    seller update, so when seller == discoverer both increments apply sequentially;
  - `materials.sold_count += amount`;
  - robot sell-out event for the seller: `UserID`, `MaterialID`, `MarketID` (listing id),
    `Amount` (full listing amount), `Price = material.Price`, `CreatedAt` (settlement time).
- **No buyer exists**: nothing is debited and no inventory is created; robot events can therefore
  appear for a seller with no second human buyer.
- **Player-to-player `Buy` only moves balance and goods**: buyer debited `amount × price`, seller
  credited `amount × price` (if player-owned), buyer inventory added, `sold_count += amount`, and
  a full buyout of a player listing still creates the robot event — but **no seller or discoverer
  XP**. Admin (NPC shop) buys debit the buyer and grant no XP. `market.npc_buy_at` is internal
  state, never exposed by any endpoint.

### 2.2 Fair material pricing (`PATCH /api/mixer/new`)

For ingredient prices `priceA`, `priceB` and the submitted `mix_time`:

```
maxPrice       = clamp((priceA + priceB) * 3 + mixTime * 2, 25, 100000)
suggestedPrice = clamp((priceA + priceB) * 2 + mixTime * 2, 10, maxPrice)
```
- New material `price` bound is **`1..maxPrice`** (`maxPrice <= 100,000`). `price: 0` and any
  price above the recipe's `maxPrice` are rejected with 400 `invalid material price`
  (`material price is not valid`). Legacy rows are not re-validated or rewritten.
- `PriceBounds` uses `int64`; negative inputs clamp to 0 and inputs cap at 100,000 (saturation),
  so extremes cannot overflow and return `suggested = max = 100,000`.
- Example: water 5 + dirt 15, 30 s → `suggested = 100`, `max = 120`; zero inputs → `10 / 25`.

### 2.3 Naming XP

```
NamingXP = min(5000, max(0, mixTime * 5 + floor((priceA + priceB) / 2)))
```
- Uses the recipe's two ingredient prices (same ingredient counts twice), not the chosen price,
  so raising the price no longer raises XP. Example: water 5 + dirt 15, 30 s → `150 + 10 = 160 XP`.
- **Pick XP unchanged**: `+material.MixTime`. **XP summary**: Workshop buyout (seller + discoverer
  share), naming (`NamingXP`), picking (`+MixTime`); player-to-player `Buy` grants none.
- Duplicate naming errors unchanged: 409 `mix already named`, `material name already taken`.

### 2.4 Response fields (additive, no new endpoints)
- `material_price` (int) on `MaterialMeta`: material unit price; `0` for empty inventory slots and
  unnamed mixes (`is_new: true`). Present on inventory slots/list, market listings, mix and naming
  responses, and robot events.
- `suggested_price`, `max_price` (int, `omitempty`) on `MixResponse`: present only when
  `is_new: true` for `GET /api/mixer`, `POST /api/mixer`, `POST /api/mixer/check`. Computed from
  ingredient prices and the 30 s discovery time (`gameconfig.MixerDiscoverySeconds`). Named mixes
  and `PATCH /api/mixer/new` responses omit both (values are 0). Since `PriceBounds` floors are
  10 / 25, unnamed responses always include both keys.
- The frontend uses them as the naming-form default and limit; on naming it submits `mix_time` and
  `price`, and the server re-validates `price <= maxPrice(priceA, priceB, submitted mix_time)` (a
  chosen `mix_time` below 30 s lowers the allowed max versus the discovery-time hint).

## 3. API field table

| Response / item | `material_price` | `suggested_price` / `max_price` | Notes |
|---|---|---|---|
| `GET /api/inventory/export` slot + `inventory_list` | yes (0 for empty slot) | no | meta zeroed for empty slots |
| `POST /api/inventory/slots/:slot_index/upgrade` `slot` | yes | no | same `SlotItem` shape |
| `GET /api/market/export` `market_list[]` | yes | no | `npc_buy_at` never exposed |
| `POST /api/market/buy` | no | no | `message`, `material_id`, `amount`, `sold_count`, `favorite` |
| `POST`/`GET` `/api/mixer`, `POST /api/mixer/check` (named) | yes | omitted | `is_new: false`, meta filled |
| `POST`/`GET` `/api/mixer`, `POST /api/mixer/check` (unnamed) | `0` | yes | `is_new: true`, meta zeroed |
| `PATCH /api/mixer/new` | yes (new price) | omitted | `is_new: false`, meta filled |
| `PATCH /api/mixer` (Pick) | n/a | n/a | no material meta |

## 4. Settlement state and transaction flow

`SettleWorkshopBuys(ctx)`:
1. `now = time.Now()`; `FindDueForWorkshopBuy(ctx, now, 50)` selects
   `WHERE user_id IS NOT NULL AND npc_buy_at IS NOT NULL AND npc_buy_at <= now`
   `ORDER BY npc_buy_at ASC, id ASC LIMIT 50`. Each candidate id opens its own
   `transactor.WithTx` (`BEGIN IMMEDIATE`, single connection) running `settleWorkshopListing`:
   1. `marketRepo.FindByID` — NotFound → skip (no-op commit); other error → rollback. Skip if
      `market.UserID == 0 || market.NPCBuyAt == nil || market.NPCBuyAt.After(now)`.
   2. `materialRepo.FindByID` — failure → rollback.
   3. `marketRepo.Take(ctx, market.ID, market.Amount)` → `soldOut` must be true. NotFound /
      `insufficient items` (concurrent player buy or accumulation changed the row) → safe skip;
      `!soldOut` → error → rollback. `Take` deletes only while remaining amount equals
      `market.Amount`, so a concurrent change can never be over-taken.
   4. `CreditBalance(seller, amount × price)`; `FindByID` seller; `GetXP(amount × (MixTime +
      Price))`; `UpdateLevelXPByID`. If `material.UserID != 0`: `FindByID` discoverer;
      `GetXP(gain / 10)`; `UpdateLevelXPByID`.
   5. `IncrementSoldCount(materialID, amount)`; `robotEventRepo.Create({UserID: seller,
      MaterialID, MarketID: listing.ID, Amount: listing.Amount, Price: material.Price,
      CreatedAt: now})`; commit.
2. Any error rolls back that listing's take/credit/XP/sold_count/event steps; it stays due and is
   retried next tick. One failing listing does not block others. The call returns the processed
   count and first error; the worker logs both.

Concurrency: player `Buy` and the settler serialize on the single writer, so a listing settles
exactly once. Full player buy first → no Workshop payout/XP, only the player-buy robot event;
partial player buy first → Workshop buys the remainder with XP on remaining units only; Workshop
first → player `Buy` gets 404 `market not found`. Admin and NULL-due rows are never selected.

## 5. Migration and breaking changes
- **Migration**: SQL migration files add the nullable, indexed `npc_buy_at` column:
  `0001_initial_schema.sql` for fresh schemas and `0002_upgrade_legacy_schema.sql` for legacy
  upgrades (tracked in `schema_migrations`). Additive only — no data loss. Existing rows keep
  `NULL` and are never auto-settled.
- **Breaking / behavior changes**:
  - P2P `Buy` no longer grants seller or discoverer XP (previously `amount × (MixTime + Price)`
    and `/10`). Tests/README/collection text claiming XP on `Buy` was updated.
  - `price: 0` is invalid for new materials, and so is any `price > maxPrice` for the recipe.
  - Naming XP is now `NamingXP` (cap 5000), not `mixTime × price`.
  - Live player listings auto-settle after 20 s unless a player buys first; sellers may see
    `sold_count` ("Sold N times") increment and a robot event with no other human buyer.
  - Additive fields `material_price`, `suggested_price`, `max_price`; exact-key clients/tests must
    be updated. Error names/messages for invalid price are unchanged.

## 6. Test and QA notes
- `pkg/gameconfig`: `TestPriceBounds` (example, floors/caps, negatives, overflow), `TestPriceBoundsProperties`, `TestNamingXP` (160 example, floor, cap 5000, overflow), constant `WorkshopBuyDelaySeconds = 20`.
- `mixer` usecase: naming rejects 0 and `> maxPrice`, accepts `1..maxPrice`, `suggested_price` / `max_price` only for unnamed mixes, `material_price` in named meta, NamingXP.
- `market` usecase + repository: due-row filtering, timer set/reset, player buy grants no XP, settlement credit/XP/sold_count/event, admin and NULL skipped, rollback and retry.
- `internal/gateway/http/workshop_settlement_test.go` (integration; settler called directly since no worker runs in tests): end-to-end settle, discoverer share, seller==discoverer, level-up, timer reset on add, admin/legacy untouched, failure rollback + retry, full/partial player buy priority, cannot buy after settlement, key sets exclude `npc_buy_at` and include `material_price`.
- QA (live server): list an item, wait > 20 s → gone from market export, seller balance/XP and `sold_count` increased, robot event present without any buyer; buying first wins, no XP.
- Docs gates: YAML-parse every `bruno` file, JSON-parse every JSON request body, grep for stale `price 0`, `1..1,000,000`, XP-on-Buy claims.

## 7. Out of scope / future ideas
- Per-listing seller prices (Workshop always pays `material.Price`); configurable delay, per-material demand, price modifiers or sales tax.
- P2P XP sharing or anti-alt limits beyond removing Buy XP and capping naming XP; batches beyond 50 rows per tick or a dedicated worker process.
- Robot-event retention/cleanup, pagination, "Sold N times" analytics; surfacing the Workshop timer countdown (currently internal).
