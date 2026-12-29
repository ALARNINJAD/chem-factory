# 02 — Behavior & Data Design (Stage 3/4, SE-2)

> **Current implementation note:** the backend now runs on MySQL (`utils/mysql`, `<module>/adapter/mysql`, `DB_HOST`/`DB_PORT`/`DB_USER`/`DB_PASSWORD`/`DB_NAME`, `gorm.io/driver/mysql`). Repository paths and §4 below are updated for MySQL; the original SQLite DSN/pragma notes and the historical task table (SE-2 §6) are kept as design history.

Status: design for developers + database specialist. Companion to `01-foundation.md` (binding; this
doc obeys it and lists its amendments in §6). Owns the per-endpoint matrix, validation order,
atomic state transitions, repository contracts, database (MySQL) configuration/constraints, test plan and the
Stage 3/4 task breakdown. Data-engine claims marked **[verified]** were reproduced against the
original design-time libraries (`gorm.io/gorm v1.31.2`, `gorm.io/driver/sqlite v1.6.0`, `mattn/go-sqlite3
v1.14.42`, `golang.org/x/crypto v0.50.0`) in a throwaway temp module; nothing in the repo or the
local `sqlite.db` was modified. Those SQLite-specific measurements are historical; current storage is MySQL.

Conventions: error envelope `{ "error": <Name>, "message": <Message> }` written only by
`respond.Error` / `respond.BindError` (`01-foundation.md` §2). `apperr.Kind` → status: 400/401/403/
404/409/500. "Bind" means `ShouldBindJSON` failure → 400 `invalid request body`
(`request body is missing or malformed`), always checked first. Pure input validation always runs
**before** any DB access; DB checks run in this order: existence (404) → ownership (403) → state
conflict (409). Unknown JSON fields are ignored by Gin (out of scope); wrong/absent `Content-Type`
is ignored because handlers call `ShouldBindJSON` (documented, not tested as an error); JSON type
mismatches, empty bodies, malformed JSON and bodies > 1 MiB → bind error.

## 1. Final `lang` constants (all strings; add the NEW ones in F2)

Existing, unchanged: `ErrorUnexpected "unexpected error"`/`MessageUnexpected "an unexpected error
occurred"`; `ErrorUserNotFound "user not found"`/`MessageUserNotFound "user not found"`;
`ErrorInvalidToken "invalid token"`/`MessageInvalidToken "invalid or expired token"`;
`ErrorMissingToken "missing token"`/`MessageMissingToken "authorization token is required"`;
`ErrorInvalidUsername "username is empty"`/`MessageInvalidUsername "username cannot be empty"`;
`ErrorInvalidPassword "password is empty"`/`MessageInvalidPassword "password cannot be empty"`;
`ErrorUserAlreadyExists "user already exists"`/`MessageUserAlreadyExists "this username is already
taken"`; `ErrorInventoryNotFound "inventory not found"`/`MessageInventoryNotFound "inventory item not
found"`; `ErrorMarketNotFound "market not found"`/`MessageMarketNotFound "market listing not found"`;
`ErrorMaterialNotFound "material not found"`/`MessageMaterialNotFound "material not found"`;
`ErrorMixNotFound "mix not found"`/`MessageMixNotFound "mix not found"`; success messages
`MessageRegisterSuccessfully`, `MessageLoginSuccessfully`, `MessageSetForSellSuccessfully`,
`MessageBuySuccessfully`, `MessageMixSuccessfully`, `MessagePickNewMaterial`,
`MessagePickButRemaining`, `MessagePickSuccessfully`, `MessageMaterialNamedSuccessfully` (unchanged).

Foundation list (already in `01-foundation.md` §1): `ErrorInvalidBody "invalid request body"`/
`MessageInvalidBody "request body is missing or malformed"`; `ErrorInvalidCredentials "invalid
credentials"`/`MessageInvalidCredentials "invalid credentials"`; `ErrorForbidden "forbidden"`/
`MessageForbidden "you do not have access to this resource"`; `ErrorInsufficientItems "insufficient
items"`/`MessageInsufficientItems "not enough items"`; `ErrorCannotBuyOwnItem "cannot buy own item"`/
`MessageCannotBuyOwnItem "you cannot buy your own item"`; `ErrorInsufficientBalance "insufficient
balance"`/`MessageInsufficientBalance "insufficient balance"`. Remove `ErrorWrongPassword`/
`MessageWrongPassword`.

NEW constants finalized here (exact strings):

| Name pair | `Error*` (error name) | `Message*` (message) |
|---|---|---|
| UsernameTooLong | `username is too long` | `username must be at most 50 characters` |
| PasswordTooLong | `password is too long` | `password must be at most 72 bytes` |
| InvalidMixID | `invalid mix id` | `mix id must be a positive number` |
| InvalidMarketID | `invalid market id` | `market id must be a positive number` |
| InvalidMaterialID | `invalid material id` | `material id must be a positive number` |
| InvalidIngredientID | `invalid ingredient id` | `ingredient id must be a positive number` |
| InvalidMixAmount | `invalid mix amount` | `amount must be between 1 and 10` |
| InvalidMarketAmount | `invalid market amount` | `amount must be between 1 and 1000000` |
| InvalidMaterialName | `invalid material name` | `material name is not valid` |
| InvalidMaterialPrice | `invalid material price` | `material price is not valid` |
| InvalidMaterialMixTime | `invalid material mix time` | `material mix time is not valid` |
| MixAlreadyNamed | `mix already named` | `this mix has already been named` |
| MaterialNameTaken | `material name already taken` | `a material with this name already exists` |

## 2. Per-endpoint matrix

Handlers: every method uses `ShouldBindJSON` → `respond.BindError(ctx, err); return`; service error →
`respond.Error(ctx, err); return`; success → `ctx.JSON(<status>, response)`; **never fall through**
(fixes `UserHandler.GetProfile`). All services take `ctx.Request.Context()` (the mixer handler's
legacy `h.service.Mix(ctx, …)` gin-context passing is removed). DTOs are the relocated
`core/dto` types (JSON tags frozen); success bodies/statuses are byte-compatible with today.

### 2.1 `POST /api/auth/register` — public, 201
Request `RegisterRequest{username, password}`. Validation order: 1) bind; 2) `username` blank after
`strings.TrimSpace` → 400 `ErrorInvalidUsername`; 3) `utf8.RuneCountInString(username) > 50` → 400
`ErrorUsernameTooLong`; 4) `password == ""` → 400 `ErrorInvalidPassword`; 5) `len(password) > 72`
(bytes) → 400 `ErrorPasswordTooLong`; 6) bcrypt hash (cost 10) error → 500 `Internal`;
7) `INSERT users` (balance 500, xp 0, level 1). Unique `username` violation → repo returns
`apperr.Forbidden(ErrorUserAlreadyExists, MessageUserAlreadyExists, err)` → **403**.
No pre-check: the insert is the single race-safe existence test (N concurrent registers → one 201,
N−1 403). Rules: no trimming/normalization of stored values; whitespace-only usernames are rejected
as empty; internal spaces allowed; password composition policy out of scope (O12).
Success 201 `{ "message": "registration successful" }`.

### 2.2 `POST /api/auth/login` — public, 200
Request `LoginRequest{username, password}`. Validation order: 1) bind; 2–5) same input checks as
register (blank/too-long username, empty/too-long password → 400); 6) single query
`FindCredentialsByUsername` (`SELECT id, password FROM users WHERE username = ?`); NotFound →
`apperr.Unauthorized(ErrorInvalidCredentials, MessageInvalidCredentials, err)`; 7)
`hash.CheckPassword`: mismatch sentinel → `Unauthorized(ErrorInvalidCredentials,
MessageInvalidCredentials, err)`; other bcrypt error (corrupt stored hash) → 500.
Unknown user and wrong password are indistinguishable: 401 `{"error":"invalid credentials",
"message":"invalid credentials"}`. Token issued only after success, in the handler:
`h.tokens.Generate(request.Username, response.UserID)`; error → 500; success 200
`{ "user_id": <id>, "token": "<jwt>", "message": "login successful" }`.

### 2.3 `GET /api/user/profile` — auth, 200
`FindByID(userID)`; missing user → 404 `{"error":"user not found","message":"user not found"}`
(single body); other errors 500. Success 200 `profile` fields `id, username, balance, xp, level`.

### 2.4 `GET /api/inventory/export` — auth, 200
`FindByUserID(userID)` → for each row `FindNameByID(materialID)` (NotFound → 404 material not found,
else 500). Success `{ "inventory_list": [ {id,user_id,material_id,material_name,amount,date_time} ] }`.
Empty result stays `{"inventory_list":null}` (nil slice, unchanged).

### 2.5 `GET /api/market/export` — auth, 200
All market rows; per row: seller username via `FindUsernameByID` only when `UserID != 0` (errors
propagate), material name + current material price (NotFound → 404). Success
`{ "market_list": [ {id,user_id,material_id,username,material_name,amount,price,date_time} ] }`
(empty → `null`; admin rows `user_id:0`, `username:""`).

### 2.6 `POST /api/market/buy` — auth, 200
Request `BuyRequest{market_id, amount}`. Validation order:
1. bind; 2. `market_id == 0` → 400 `ErrorInvalidMarketID`; 3. `amount < 1 || amount > 1_000_000` →
400 `ErrorInvalidMarketAmount`; 4. `marketRepo.FindByID(market_id)` → 404 `ErrorMarketNotFound`
(pre-read, non-authoritative); 5. `userID == market.UserID` → 409 `ErrorCannotBuyOwnItem`;
6. `amount > market.Amount` → 409 `ErrorInsufficientItems`; 7. `materialRepo.FindByID(market.MaterialID)`
→ 404 `ErrorMaterialNotFound`; 8. `cost, ok := help.MulInt(amount, material.Price)`; `!ok` → 409
`ErrorInsufficientBalance` (an overflowing cost can never be afforded; no wrapped value is used).
Then the transaction of §3.4. Success 200 `{ "message": "purchase completed successfully" }`.

### 2.7 `POST /api/market/set-for-sell` — auth, 200
Request `SetForSellRequest{material_id, amount}`. Validation order: 1. bind; 2. `material_id == 0` →
400 `ErrorInvalidMaterialID`; 3. `amount < 1 || amount > 1_000_000` → 400
`ErrorInvalidMarketAmount`; 4. `materialRepo.FindByID(material_id)` → 404 `ErrorMaterialNotFound`;
then the transaction of §3.5. Consume shortfall **including "no inventory row"** → 409
`ErrorInsufficientItems` (old 404 `inventory not found` is intentionally replaced per O3; no
inventory pre-read). Success 200 `{ "message": "item listed for sale successfully" }`.

### 2.8 `GET /api/mixer` — auth, 200
`GetByUserID(userID)`; per mix: `FindUsernameByID(userID)`, `FindNameByID(first)`, `FindNameByID(second)`
(errors propagate); `FindByIngrID(first, second)`: NotFound → `is_new=true`,
`remaining_seconds = mix.RemainingSeconds(30)`; other error → 500; found → `is_new=false`,
`material_name = material.Name`, `remaining_seconds = mix.RemainingSeconds(material.MixTime)`.
`30` is the named constant `defaultDiscoveryMixTimeSeconds` (gameplay unchanged). Success
`{ "mixes": [MixResponse] | null }` (nil when none). No N+1 requirement (optional cleanup only).

### 2.9 `POST /api/mixer` (Mix) — auth, 200
Request `MixRequest{first_ingredient_id, second_ingredient_id, amount}`. Validation order: 1. bind;
2. `first_ingredient_id == 0` → 400 `ErrorInvalidIngredientID`; 3. `second_ingredient_id == 0` → 400
`ErrorInvalidIngredientID`; 4. `amount < 1 || amount > 10` → 400 `ErrorInvalidMixAmount`; 5. if
`first > second` swap (O7: `first == second` stays allowed). Transaction §3.3. After commit:
`FindByUserIDIngrID(userID, first, second)` → `mixResponse` (errors propagate as `apperr`, never
re-wrapped as Unexpected); set `message = MessageMixSuccessfully`; 200 `MixResponse`. Consuming a
missing ingredient row is a shortfall → 409 `ErrorInsufficientItems` (old 404 replaced per O3).
No XP, no balance change.

### 2.10 `POST /api/mixer/check` — auth, 200
Request `CheckRequest{id}`. Order: 1. bind; 2. `id == 0` → 400 `ErrorInvalidMixID`; 3.
`mixerRepo.FindByID(id)` → 404 `ErrorMixNotFound`; 4. `mix.UserID != userID` → 403 `ErrorForbidden`
(O2); 5. `mixResponse` (names + recipe lookup; NotFound recipe → `is_new=true`, remaining 30; other
errors 500). 200 `MixResponse` with empty `message` (omitted by `omitempty`).

### 2.11 `PATCH /api/mixer` (Pick) — auth, 200
Request `PickRequest{id}`. Order: 1. bind; 2. `id == 0` → 400 `ErrorInvalidMixID`; 3. `FindByID(id)`
→ 404 `ErrorMixNotFound`; 4. `mix.UserID != userID` → 403 `ErrorForbidden`; 5.
`FindByIngrID(mix.First, mix.Second)`: **NotFound** → 200 `{ "is_picked": false, "is_new": true,
"remaining_seconds": 0, "message": "new material discovered! name it before picking" }` (no tx);
other error → 500; 6. `remaining := mix.RemainingSeconds(material.MixTime)`; `remaining > 0` → 200
`{ "is_picked": false, "is_new": false, "remaining_seconds": <remaining>, "message": "mixing not
complete yet, please wait" }` (no tx); else transaction §3.2. Success 200 `{ "is_picked": true,
"is_new": false, "remaining_seconds": 0, "message": "material picked successfully" }`. Pick deletes
the mix and adds `mix.Amount` of the named material, XP `+material.MixTime` (not multiplied by
amount). `mix.RemainingSeconds` is unchanged (`time.Since(DateTime)`).

### 2.12 `PATCH /api/mixer/new` (NewMaterial) — auth, 200
Request `NewMaterialRequest{id, name, price, mix_time}`. Order: 1. bind; 2. `id == 0` → 400
`ErrorInvalidMixID`; 3. `name` blank after `TrimSpace` or `utf8.RuneCountInString(name) > 50` → 400
`ErrorInvalidMaterialName`; 4. `price < 0 || price > 1_000_000` → 400 `ErrorInvalidMaterialPrice`;
5. `mix_time <= 0 || mix_time > 3600` → 400 `ErrorInvalidMaterialMixTime`; 6. `FindByID(id)` → 404
`ErrorMixNotFound`; 7. `mix.UserID != userID` → 403 `ErrorForbidden`; 8. `FindByIngrID(mix.First,
mix.Second)`: found → 409 `ErrorMixAlreadyNamed`; NotFound → continue; other → 500; 9. transaction
§3.6 (insert material; XP `mix_time*price`); 10. `mixResponse` + `message = MessageMaterialNamedSuccessfully`;
200 `MixResponse`. Naming **does not delete or consume the mix**. Stored name is not trimmed. Price
0 is allowed. Duplicate name (any existing material, incl. admin/raw) → 409 `ErrorMaterialNameTaken`;
duplicate recipe (concurrent naming) → 409 `ErrorMixAlreadyNamed`. Both 409s roll back the tx
(no material row, no XP).

## 3. State transitions, atomic operations, repositories

All repository methods use `r.db.Extract(ctx)` (tx-aware) and map: `gorm.ErrRecordNotFound` →
`apperr.NotFound`, `gorm.ErrDuplicatedKey` (via GORM `TranslateError`) → semantic 403/409, anything
else → `apperr.Internal(err)`. No repo method returns raw GORM errors. No usecase discards an error
(`_ = err` is forbidden).

### 3.1 Inventory repository (`internal/modules/inventory/adapter/mysql/inventory.repository.go`)
Model tags: `UserID uint` `gorm:"not null;index;uniqueIndex:idx_inventory_user_material,priority:1"`,
`MaterialID uint` `gorm:"not null;index;uniqueIndex:idx_inventory_user_material,priority:2"`;
`Amount int` `gorm:"not null;check:amount >= 1"` and `DateTime` unchanged.

```go
// Consume removes exactly `amount` of (userID, materialID) or fails with 409 insufficient items.
func (r *InventoryRepo) Consume(ctx context.Context, userID, materialID uint, amount int) error
// AddOrIncrease inserts (amount, now) or adds amount to the existing pair row (DateTime untouched).
func (r *InventoryRepo) AddOrIncrease(ctx context.Context, userID, materialID uint, amount int, now time.Time) error
```
`Consume` (two conditional statements, no prior read, **[verified]** rows-affected semantics):
1. `UPDATE inventory SET amount = amount - ? WHERE user_id = ? AND material_id = ? AND amount > ?`
   → `RowsAffected == 1` → done (strict `>` keeps the row ≥ 1 for the CHECK).
2. else `DELETE FROM inventory WHERE user_id = ? AND material_id = ? AND amount = ?`
   → `RowsAffected == 1` → done (full consume).
3. else → `apperr.Conflict(lang.ErrorInsufficientItems, lang.MessageInsufficientItems)` (covers
   no row, shortfall, and a lost race). `RowsAffected > 1` is impossible with the unique index; treat
   as Internal. The unique pair index guarantees the pair predicate matches ≤ 1 row.
`AddOrIncrease` (single atomic upsert, **[verified]** SQL `INSERT INTO inventory (…) VALUES (…)
ON CONFLICT (user_id, material_id) DO UPDATE SET amount = inventory.amount + excluded.amount
RETURNING id`): `clause.OnConflict{Columns: []clause.Column{{Name:"user_id"},{Name:"material_id"}},
DoUpdates: clause.Assignments(map[string]any{"amount": gorm.Expr("inventory.amount + excluded.amount")})}`.
Remove `Add`, `IncreaseByID`, `ReduceByID`, `DeleteByID`, `FindByID`, `FindIDByUserIDmatID` (unused
and unsafe); keep `FindByUserID` (Export) and `FindByUserIDmatID` (read helper; still maps NotFound).

### 3.2 Mixer repository (`…/mixer/adapter/mysql/mixer.repository.go`)
```go
// DeleteByIDOwned deletes only an owned mix; 0 rows -> apperr.NotFound(lang.ErrorMixNotFound, lang.MessageMixNotFound).
func (r *MixerRepo) DeleteByIDOwned(ctx context.Context, id, userID uint) error
```
`DELETE FROM mixes WHERE id = ? AND user_id = ?`; `RowsAffected == 1` → nil; `0` → NotFound; `> 1`
→ Internal. Keep `FindByID`, `Add`, `GetByUserID`, `FindByUserIDIngrID`; remove `DeleteByID`, `Get`,
`FindIDByUserIDIngrID` (unused / non-owned delete).

**Pick transaction** (`transactor.WithTx`, called at §2.11 step 6):
1. `mixerRepo.DeleteByIDOwned(ctx, mix.ID, userID)` — **first write** inside the tx; 0 rows → 404
   `ErrorMixNotFound` → rollback (loser of a concurrent Pick; the mix no longer exists for this user).
2. `inventoryRepo.AddOrIncrease(ctx, userID, material.ID, mix.Amount, time.Now())`.
3. `userRepo.FindByID(ctx, userID)`; `if err := user.GetXP(material.MixTime); err != nil { return err }`
   (negative XP → `apperr.Internal`); `userRepo.UpdateLevelXPByID(ctx, user)`.
4. Commit. Any error rolls back all three writes (all-or-nothing).
Concurrency: N goroutines on one ready mix → exactly one 200; the rest get 404 (pre-read after commit)
or, if pre-read passed, 0 rows from `DeleteByIDOwned`; inventory +XP applied exactly once; no 5xx
(§4.4). Pre-read is only a filter: ownership/timer/material-exists/ready checks are repeated by the
first authoritative write (delete-owned) plus immutable mix data.

### 3.3 Mixer `Mix` transaction (called at §2.9 step 5)
1. `inventoryRepo.Consume(ctx, userID, first, amount)` → 409 `ErrorInsufficientItems` on shortfall
   (rollback).
2. `inventoryRepo.Consume(ctx, userID, second, amount)` → 409 on shortfall (rollback restores the
   first consume). `first == second`: step 1 removes `amount`, step 2 must find another `amount` in
   the same row (or it fails) → exactly 2×amount is required and consumed; `DELETE`-on-equal in
   step 1 followed by step 2 missing → 409 and rollback restores.
3. `mixerRepo.Add(ctx, mixdomain.Mix{UserID: userID, FirstIngredientID: first, SecondIngredientID:
   second, Amount: amount, DateTime: time.Now()})` (normalized order, satisfies the
   `first <= second` CHECK; `amount` 1..10 satisfies `chk_mixes_amount`).
4. Commit. Any error → rollback (no partial consumption, no orphan mix).

### 3.4 Market repository (`…/market/adapter/mysql/market.repository.go`)
Model tags: `UserID *uint` `gorm:"index;uniqueIndex:idx_market_user_material,priority:1,where:user_id
IS NOT NULL"`, `MaterialID uint` `gorm:"not null;index;uniqueIndex:idx_market_user_material,priority:2,where:user_id
IS NOT NULL"`; `Amount` CHECK `amount >= 1` unchanged.

```go
// Take removes `amount` units from listing id (partial update or full delete) or 409 insufficient items.
func (r *MarketRepo) Take(ctx context.Context, id uint, amount int) error
// AddOrIncrease upserts a user listing (userID > 0); admin rows (user_id NULL) never conflict.
func (r *MarketRepo) AddOrIncrease(ctx context.Context, userID, materialID uint, amount int, now time.Time) error
```
`Take` (**[verified]**): 1) `UPDATE market SET amount = amount - ? WHERE id = ? AND amount > ?` →
rows 1 → partial take; 2) else `DELETE FROM market WHERE id = ? AND amount = ?` → rows 1 → full
take; 3) else → `apperr.Conflict(lang.ErrorInsufficientItems, lang.MessageInsufficientItems)`. Both
0 rows means the listing vanished or its remaining amount changed after the non-authoritative
pre-read; 409 (not 404) is chosen because the request conflicts with current listing state, needs no
extra read, and gives every race loser the same deterministic error the pre-check uses. Partial takes
never write 0 (CHECK `amount >= 1` would abort); exact takes delete.
Historical SQLite note (SE-2 design, superseded): `AddOrIncrease` (**[verified]** on SQLite) used
`clause.OnConflict{Columns: [user_id, material_id], TargetWhere:
clause.Where{Exprs: []clause.Expression{clause.Expr{SQL: "user_id IS NOT NULL"}}}, DoUpdates:
clause.Assignments(map[string]any{"amount": gorm.Expr("market.amount + excluded.amount")})}` →
`INSERT … ON CONFLICT (user_id, material_id) WHERE user_id IS NOT NULL DO UPDATE SET amount =
market.amount + excluded.amount RETURNING id`. `TargetWhere` was mandatory there: without it SQLite
failed with `ON CONFLICT clause does not match any PRIMARY KEY or UNIQUE constraint` **[verified]**.

Current MySQL contract: the MySQL repository has **no `TargetWhere`** (MySQL has no partial-index
`ON CONFLICT` clause). `MarketRepo.AddOrIncreaseCapped` (design 03 §4.3/§5.3) runs inside a
transaction, locks the user's market rows with `SELECT … FOR UPDATE`, accumulates into the existing
`(user_id, material_id)` listing while the cap allows (`amount + ? <= maxListed`, resetting
`npc_buy_at`), and otherwise rejects on cap/slot limits or inserts a new player row. Admin rows
(`user_id NULL`) are excluded by the `user_id > 0` predicates and can coexist for the same material.
Keep `Export`, `FindByID`, `Add` (plain insert, used by seed for admin rows),
`CheckAdminMarketExists`; remove `ReduceAmountByID`, `IncreaseAmountByID`, `DeleteByID`,
`FindIDByUserIDMatID`, `FindUserIDByID`, `FindMatIDByID`.

**Buy transaction** (`WithTx`, after §2.6 step 8). Order inside the tx = write-first:
1. `marketRepo.Take(ctx, market.ID, request.Amount)` → 409 `ErrorInsufficientItems` (rollback).
2. `userRepo.DebitBalance(ctx, userID, cost)` → 0 rows → 409 `ErrorInsufficientBalance` (rollback
   restores the taken listing). `DebitBalance`: `UPDATE users SET balance = balance - ? WHERE id = ?
   AND balance >= ?`; rows 1 → nil; rows 0 → `apperr.Conflict(lang.ErrorInsufficientBalance,
   lang.MessageInsufficientBalance)`.
3. Compute the XP base once: `base, ok := help.AddInt(material.MixTime, material.Price)`; `!ok` →
   Internal. Seller steps **only if `market.UserID != 0`**: `CreditBalance(ctx, market.UserID, cost)`
   (`UPDATE users SET balance = balance + ? WHERE id = ?`; rows 0 → NotFound user);
   `FindByID(seller)`; `gain, ok := help.MulInt(request.Amount, base)`; `!ok` → Internal;
   `if err := seller.GetXP(gain); err != nil { return err }`; `UpdateLevelXPByID(ctx, seller)`.
   Admin listings (`user_id NULL` → domain `UserID == 0`) credit nobody and skip seller XP.
4. Discoverer steps **only if `material.UserID != 0`**: `FindByID(material.UserID)`;
   `gain, ok := help.MulInt(request.Amount, base)` (`!ok` → Internal); `xp := gain / 10` (integer
   division after the product); `GetXP` error never discarded; `UpdateLevelXPByID`. If seller ==
   discoverer both steps run sequentially (second `FindByID` sees the first update), preserving
   today's formulas.
5. `inventoryRepo.AddOrIncrease(ctx, userID, market.MaterialID, request.Amount, time.Now())`.
6. Commit. Buyer gets no XP (unchanged). Any failure rolls back everything (all-or-nothing: listing,
   debit, credits, XP, inventory).

Buyer debit is executed *after* the take so a race loser that is also poor reports the listing
conflict, and an insufficient-balance failure rolls the take back. Concurrency: a scarce listing of
`K` units with N>K buyers → exactly K successes (when buying 1), N−K get 409 `ErrorInsufficientItems`
(from the pre-check or `Take`), listing deleted, exactly K debits/credits/inventory increments;
no 5xx (§4.4).

### 3.5 SetForSell transaction (after §2.7 step 4)
1. `inventoryRepo.Consume(ctx, userID, materialID, amount)` → 409 `ErrorInsufficientItems`.
2. `marketRepo.AddOrIncrease(ctx, userID, materialID, amount, time.Now())`.
3. Commit. Any error rolls back the consume (inventory unchanged on failure). Admin `NULL` rows are
   never touched (`userID > 0`), so a user listing is a separate row from the admin listing.

### 3.6 NewMaterial transaction (after §2.12 step 8)
1. `materialRepo.Add(ctx, materialdomain.Material{UserID: userID, FirstIngredientID: mix.First,
   SecondIngredientID: mix.Second, Name: name, Price: price, MixTime: mixTime})`. The mix's stored
   ingredients are already normalized. Duplicate mapping (repo): on `gorm.ErrDuplicatedKey` run two
   probes inside the same tx: `COUNT(*) WHERE name = ?` > 0 → `apperr.Conflict(ErrorMaterialNameTaken,
   MessageMaterialNameTaken, err)`; else `COUNT(*) WHERE first_ingredient_id = ? AND
   second_ingredient_id = ?` > 0 → `apperr.Conflict(ErrorMixAlreadyNamed, MessageMixAlreadyNamed,
   err)`; neither → Internal. (GORM's translator replaces the driver error with the opaque
   `gorm.ErrDuplicatedKey`, so the probes are how the two unique constraints are distinguished; the
   offending row was committed before our `BEGIN IMMEDIATE`, hence visible to the probes.)
2. `userRepo.FindByID(ctx, userID)`; `xp, ok := help.MulInt(mixTime, price)` (`!ok` → Internal);
   `if err := user.GetXP(xp); err != nil { return err }`; `UpdateLevelXPByID(ctx, user)`.
3. Commit. The mix row is untouched (naming does not consume); Pick is the only consumer.

### 3.7 Material & User repositories
- `MaterialRepo.Add` gets the duplicate mapping of §3.6; model adds
  `uniqueIndex:idx_materials_ingredients,priority:1/2,where:first_ingredient_id IS NOT NULL AND
  second_ingredient_id IS NOT NULL` on `FirstIngredientID`/`SecondIngredientID`. Keep `FindByIngrID`,
  `FindNameByID`, `FindPriceByID`, `FindByID`, `FindIDByName`, `Get`/`All`, `Add`; remove
  `FindMixTimeByID`, `FindIDByIngrID`, `FindNameByIngrID`, `FindByUserID`.
- `UserRepo`:
  ```go
  func (r *UserRepo) FindCredentialsByUsername(ctx, username string) (id uint, passwordHash string, err error)
  func (r *UserRepo) DebitBalance(ctx context.Context, id uint, amount int) error  // 0 rows -> Conflict insufficient balance
  func (r *UserRepo) CreditBalance(ctx context.Context, id uint, amount int) error // 0 rows -> NotFound user
  func (r *UserRepo) Add(ctx context.Context, user domain.User) error             // ErrDuplicatedKey -> Forbidden user already exists
  func (r *UserRepo) UpdateLevelXPByID(ctx context.Context, user domain.User) error // 0 rows -> NotFound user
  ```
  Keep `FindByID`, `FindUsernameByID`; remove `FindByUsername`, `FindPasswordByID`,
  `FindPasswordByUsername`, `FindIDByUsername`, `IncreaseBalanceByID`, `ReduceBalanceByID`,
  `FindBalanceByID`, `UpdateBalanceByID` (unused/non-conditional). `UpdateLevelXPByID` keeps writing
  `level` and `xp` only.

### 3.8 Ports (owned by the usecase tasks) and helpers
- `auth/core/port/market.port.go` (`UserRepository{FindCredentialsByUsername; Add}`; `AuthService`
  unchanged).
- `user/core/port`, `inventory/core/port`: unchanged.
- `market/core/port/market.port.go`: `UserRepository{FindUsernameByID(ctx, id uint) (string, error),
  FindByID(ctx, id uint) (userdomain.User, error), CreditBalance(ctx, id uint, amount int) error,
  DebitBalance(ctx, id uint, amount int) error, UpdateLevelXPByID(ctx, user domain.User) error}` —
  `DebitBalance` is required by §3.4 Buy step 2 (and is the same `userRepo.DebitBalance(ctx, userID,
  cost)` call); `MaterialRepository{FindNameByID, FindPriceByID, FindByID}`;
  `MarketRepository{Export, FindByID, Take, AddOrIncrease}`; `InventoryRepository{Consume,
  AddOrIncrease}`; `Transactor`, `MarketService` unchanged.
- `mixer/core/port/mixer.port.go`: `MixerRepository{FindByID, Add, GetByUserID,
  FindByUserIDIngrID, DeleteByIDOwned}`; `UserRepository{FindUsernameByID, FindByID,
  UpdateLevelXPByID}`; `MaterialRepository{FindNameByID, FindByIngrID, Add}`;
  `InventoryRepository{Consume, AddOrIncrease}`; `Transactor`, `MixerService` unchanged.
- `mixer` internals: `mixResponse` returns 403 `ErrorForbidden` when `mix.UserID != userID`;
  `FindByIngrID` NotFound → `is_new`/remaining 30; any other error propagated (`apperr.From`), never
  wrapped as Unexpected; `GetXP` errors returned.
- `pkg/help/convert.go`: add `AddInt(a, b int) (int, bool)` (`a > math.MaxInt - b` → false) and
  `MulInt(a, b int) (int, bool)` (`a > math.MaxInt/b` → false; zero handled) — operands must be
  non-negative, negative input → false; table tests incl. `math.MaxInt`, overflow attempts.
- `pkg/hash`: `var ErrPasswordMismatch = errors.New("hash: password mismatch")`; `CheckPassword` →
  nil on match, `ErrPasswordMismatch` only for `bcrypt.ErrMismatchedHashAndPassword`, else
  `apperr.Internal(err)`; `HashPassword` error → `apperr.Internal(err)` (usecase rejects > 72 bytes
  first, so `bcrypt.ErrPasswordTooLong` never becomes a 500).
- Domain (`user/domain/user.domain.go`): `ValidateUsername(username) error` (blank → 400
  `ErrorInvalidUsername`; > 50 runes → 400 `ErrorUsernameTooLong`), `ValidatePassword(password)
  error` (empty → 400 `ErrorInvalidPassword`; > 72 bytes → 400 `ErrorPasswordTooLong`),
  `User.New(username, passwordHash)` calls `ValidateUsername`, empty hash → Internal, sets 500/0/1,
  `GetXP` unchanged formula, negative → `apperr.Internal` (no `net/http`).

## 4. Database configuration, constraints, migration

### 4.1 `utils/mysql` (current) — original SQLite design below kept as history

Current implementation: `utils/mysql` opens MySQL with `gorm.io/driver/mysql` from `Config{Host, Port, User, Password, Name}` (fed by `DB_HOST`/`DB_PORT`/`DB_USER`/`DB_PASSWORD`/`DB_NAME`, defaults `127.0.0.1`/`3306`/`chem_factory`/`chem_factory`/`chem_factory`) using a bounded connection pool (`MaxOpenConns(25)`, `MaxIdleConns(5)`) and `WithTx`; errors are wrapped as `mysql: …`. Tests use `utils/mysql/mysqltest.New(t)`, which creates and drops isolated `cf_test_*` databases. The SQLite pragma/DSN design that follows describes the original SE-2 implementation:

`utils/sqlite` (historical SE-2 design; supersedes SE-1 W1(a))
```go
func New(path string) (*Database, error)
func (d *Database) DB() *gorm.DB
func (d *Database) Extract(ctx context.Context) *gorm.DB
func (d *Database) WithTx(ctx context.Context, fn func(ctx context.Context) error) error
func (d *Database) Close() error
func IsTx(ctx context.Context) bool
```
DSN (**[verified]** with go-sqlite3 v1.14.42; relative and absolute paths):
```go
q := url.Values{}
q.Set("_journal_mode", "WAL"); q.Set("_busy_timeout", "5000")
q.Set("_foreign_keys", "on"); q.Set("_txlock", "immediate")
dsn := "file:" + (&url.URL{Path: filepath.ToSlash(path)}).EscapedPath() + "?" + q.Encode()
```
Do **not** use `(&url.URL{Scheme:"file", Path:"sqlite.db"}).String()` — it yields `file://sqlite.db`
and the driver fails with `invalid uri authority` **[verified]**. Observed DSN:
`file:sqlite.db?_busy_timeout=5000&_foreign_keys=on&_journal_mode=WAL&_txlock=immediate`.
Open: `gorm.Open(sqlite.Open(dsn), &gorm.Config{TranslateError: true})`; on error wrap
`sqlite: open %q: %w`. Then `sqlDB.SetMaxOpenConns(1)`, `SetMaxIdleConns(1)`,
`SetConnMaxLifetime(0)`, `Ping()`; on failure close and return error. `Close()` closes the `*sql.DB`.
Pragmas after open **[verified]**: `journal_mode=wal`, `busy_timeout=5000`, `foreign_keys=1`,
`synchronous=1` (driver default NORMAL). WAL creates `sqlite.db-wal`/`-shm` sidecars (add `*.db-wal`,
`*.db-shm`, `*.db-journal` to `.gitignore`). Tests always use a temp file
`filepath.Join(t.TempDir(), "test.db")`; never `:memory:` (driver/URI pitfalls, shared-cache).
Why `MaxOpenConns(1)`: one process-wide connection serializes every DB call in Go's pool, so
concurrent requests queue without any SQLite lock contention; `_txlock=immediate` makes every
`WithTx` begin with `BEGIN IMMEDIATE` (reserved write lock up front, busy handler waits), which
eliminates deferred read→write upgrade `SQLITE_BUSY` and protects against external writers within
`busy_timeout`. Trade-off: readers wait behind writers (acceptable for this single-process API).
With this pool, a tx that holds the single connection must only use `Extract(ctx)`; calling
`db.DB()` or opening a second connection inside a tx deadlocks. `gorm.Transaction` returns the
callback's error unchanged (so `apperr` survives rollback) **[verified in gorm source]**.

### 4.2 Partial/unique indexes — current SQL schema (historical GORM-tag note below)

Current implementation: the schema source of truth is the ordered SQL migration files in
`backend/internal/migration/migrations/` (`0001_initial_schema.sql` fresh schema,
`0002_upgrade_legacy_schema.sql` legacy upgrades), tracked in `schema_migrations`. Indexes, unique
keys and CHECK constraints are explicit DDL in those files; GORM model tags no longer create or
update the schema (there is no `AutoMigrate`). The three unique indexes are:
- `idx_inventory_user_material` unique on `inventory(user_id, material_id)`.
- `idx_market_user_material` unique on `market(user_id, material_id)` for player listings. MySQL
  unique indexes allow multiple `NULL`s, so admin rows (`user_id NULL`) coexist for the same material.
- `idx_materials_ingredients` unique on `materials(first_ingredient_id, second_ingredient_id)`.
  Raw materials have NULL ingredients and are excluded by MySQL's multiple-NULL rule.

The recipe-index rationale still holds: `FindByIngrID(first, second)` assumes one material per recipe
globally, naming an already-named mix is a conflict (O8), and without the index two concurrent
namings could create two materials for the same recipe. Seed compatibility: `default_materials.json`
has 9 materials, 4 recipes (`dirt`+`weed_seed`, `planted_weed`+`water`, `weed`+`warm_air`,
`dried_weed`+`paper`), all distinct, and `cmd/seed` sorts ingredient IDs before insert → passes.
Existing checks/unique constraints on users/materials/inventory/market/mixes stay.

Historical SE-2 design note (SQLite era, superseded): the original plan used GORM index tags on
adapter models (called the single source of truth) with `AutoMigrate` creating indexes on fresh and
existing databases (**[verified]** generated SQL on a fresh DB):
- `CREATE UNIQUE INDEX idx_inventory_user_material ON inventory(user_id, material_id)`.
- `CREATE UNIQUE INDEX idx_market_user_material ON market(user_id, material_id) WHERE user_id IS NOT NULL`.
- `CREATE UNIQUE INDEX idx_materials_ingredients ON materials(first_ingredient_id,
  second_ingredient_id) WHERE first_ingredient_id IS NOT NULL AND second_ingredient_id IS NOT NULL`.
No explicit `CREATE UNIQUE INDEX` DDL existed in `cmd/migration` then; a migration test asserted the
three index names and their `WHERE` clauses in `sqlite_master`. On MySQL the same rules are enforced
by the SQL migration files above (no `AutoMigrate`, no `sqlite_master`).

### 4.3 Migration runner, seed, and pre-check report

Current implementation (`internal/migration`): `migration.Run(ctx, db)` is the exported entrypoint.
It first runs the embedded SQL migrations (`runner.go` + `sqlsplit.go`) from
`backend/internal/migration/migrations/*.sql` in filename order on one dedicated database
connection. The runner creates the tracking table `schema_migrations` (`id`, unique `migration`,
`applied_at`), splits multi-statement files on top-level `;` (respecting quotes/backticks/comments),
and records a filename only after all of its statements succeed. Applied files are skipped on
re-run; a failing file stops the run and is not recorded. It then runs the Go backfill (B1–B5 in
`03` §6) in one transaction. `0001_initial_schema.sql` creates the 10 application tables with
`CREATE TABLE IF NOT EXISTS`; `0002_upgrade_legacy_schema.sql` idempotently upgrades the legacy
five-table baseline with `information_schema`-guarded statements. The database has the 10
application tables plus `schema_migrations`.

```go
func Run(ctx context.Context, db *mysql.Database) error // pending SQL migration files, then Go backfill
```

`cmd/migration`: `config.Load()` → `mysql.New(mysql.Config{...from DB_*...})` → `migration.Run(ctx, db)` → `Close()`;
errors returned to `main` → `log.Fatal` (no `panic`). `cmd/seed`: `config.Load()` → `mysql.New` →
existing seed logic with `apperr.Is(err, apperr.KindNotFound)` → `Close()`; `repo.Add` duplicate
errors are logged and skipped as today. Temporary tests call `migration.Run` on their isolated MySQL
test DB (`mysqltest.New(t)`); no `*_test.go` files are committed per `AGENTS.md`.

Adding a migration: create the next numbered file, for example
`backend/internal/migration/migrations/0003_<description>.sql`, with statements terminated by `;`.
The next `migrate` applies only pending files. Never edit an already-applied file.

Historical SE-2 design note (SQLite era, superseded): `Run` originally called GORM `AutoMigrate`
over adapter models:
```go
func Run(ctx context.Context, db *mysql.Database) error // db.DB().WithContext(ctx).AutoMigrate(&usermysql.User{}, &materialmysql.Material{}, &inventorymysql.Inventory{}, &marketmysql.Market{}, &mixermysql.Mix{})
```
GORM tags were then treated as the schema source of truth; the SQL files now are. Backfill uses
MySQL `INSERT IGNORE` instead of the SQLite `ON CONFLICT … DO NOTHING` shown in §6 of `03`;
SQLite-specific notes (`sqlite_master`, partial index `WHERE` clauses, table rebuilds) are historical.

Pre-check report (read-only, run on a **copy**; never on the live file; never auto-delete rows):
```sql
SELECT 'inventory_dup', COUNT(*) FROM (SELECT user_id, material_id FROM inventory GROUP BY 1,2 HAVING COUNT(*)>1);
SELECT 'market_user_dup', COUNT(*) FROM (SELECT user_id, material_id FROM market WHERE user_id IS NOT NULL GROUP BY 1,2 HAVING COUNT(*)>1);
SELECT 'material_recipe_dup', COUNT(*) FROM (SELECT first_ingredient_id, second_ingredient_id FROM materials WHERE first_ingredient_id IS NOT NULL AND second_ingredient_id IS NOT NULL GROUP BY 1,2 HAVING COUNT(*)>1);
SELECT 'material_name_dup', COUNT(*) FROM (SELECT name FROM materials GROUP BY 1 HAVING COUNT(*)>1);
SELECT 'username_dup', COUNT(*) FROM (SELECT username FROM users GROUP BY 1 HAVING COUNT(*)>1);
```
SE-2 dry run on a temp copy (SHA-256 matched the original before/after; original untouched): users 2,
materials 9, inventory 2, market 5 (all 5 admin `user_id NULL`, distinct materials), mixes 1; all
five checks returned 0; zero `mixes` order violations (`first > second`), zero bad amounts
(`inventory`/`market` `<1`, `mixes` outside 1..10), max username 14, max material name 14. If any
check is non-zero on another copy, DB-1/DB-2 stop and report the rows; the operator resolves them
(no scripted deletion).

### 4.4 Concurrency, locks and error classification
Current MySQL rules: (1) every transaction starts with a write (write-first order in §3.2–§3.6);
(2) `utils/mysql` uses a bounded pool (`MaxOpenConns(25)`, `MaxIdleConns(5)`) and InnoDB row locks
(for example `SELECT … FOR UPDATE` in `AddOrIncreaseCapped`); (3) no read outside `Extract(ctx)`
inside a tx. Classification in repos: `errors.Is(err, gorm.ErrDuplicatedKey)` → 409/403 mapping
(current MySQL connection sets `TranslateError: true`, so duplicate-key errors arrive as
`gorm.ErrDuplicatedKey`). In-process contention is resolved by InnoDB locking and maps to the normal
409 contracts; no 503 contract (no new `Kind`). Normal concurrent Pick/Buy/SetForSell/Mix flows must
observe zero 5xx.

Historical SQLite note (SE-2 design, superseded): the original design used a pool of one connection
+ `_txlock=immediate`. **[verified]** on a SQLite temp DB, 30 goroutines, 5-unit listing, 1 unit
each: 5 successes + 25 conflicts, 0 unexpected errors for `MaxOpenConns(1)`; and a read-then-write
tx under deferred mode with 8 connections produced 6 `database is locked` errors, while
`_txlock=immediate` produced 0 — hence both settings were required there. GORM translated SQLite
extended codes 1555/2067; FK 787; CHECK 275 was intentionally not translated and reached `Internal`
only if a validation bug existed — **[verified]** on SQLite. With that pool, in-process contention
could not produce `SQLITE_BUSY`; a residual `database is locked` was only possible from an external
writer holding the file > 5 s and mapped to `apperr.Internal` (500, logged). None of the
`SQLITE_BUSY`/file-lock notes apply to the current MySQL backend.

## 5. Test plan & fixtures

Current test policy: the repository keeps **no committed Go `*_test.go` files** (`AGENTS.md`). Add
them temporarily while working and delete them when finished; `go test ./...` / `make test-backend`
therefore currently finds no Go tests. The frontend Vitest suite is separate. `go vet ./...` and the
SE-1 §7 boundary commands still apply. Temporary DB tests require a running MySQL server
(`docker compose -f docker-compose.yml up -d mysql` / `make up-minimal`) and use
`utils/mysql/mysqltest.New(t)` (kept helper) to create and drop an isolated `cf_test_*` database per
test; if MySQL is unreachable the test fails (no skip). Admin connection env: `TEST_DB_HOST` (default
`127.0.0.1`), `TEST_DB_PORT` (default `3306`), `TEST_DB_USER` (default `root`), `TEST_DB_PASSWORD`
(default `root`). No test-only branches in production code.

Historical SE-2 test-plan text below describes the original SQLite design; `sqlite.New`, `DBPath`,
`sqlite_master` assertions and the referenced `*_test.go` files are historical (those test files are
not kept; temporary MySQL tests replace them).

Unit (developers, per task): `apperr`, `config`, `jwt`, `hash`, `help` (`AddInt`/`MulInt` incl.
overflow), domain username/password boundaries (blank, 50/51 runes, 72/73 bytes, `GetXP` level-up,
negative XP), usecase validation-order tests with small stub repos (auth register/login: blank vs
long vs duplicate; 401 uniform unknown/wrong; Buy/SetForSell/Mix/Check/Pick/NewMaterial error names
and precedence), `respond`/CORS/Bearer tables (foundation).

Repository tests on a temp DB (historical SQLite owners R-*; today a temporary MySQL test starts
with `db := mysqltest.New(t)` → `migration.Run(ctx, db)` → repo calls, cleanup automatic):
`sqlite.New` pragmas + `Close`; unique translation;
`Consume` cases (partial → amount stays ≥1; exact → row deleted; shortfall/no row → Conflict; no
negative/zero rows); `AddOrIncrease` (insert then accumulate, DateTime kept); `Take` (partial, exact,
gone → Conflict); market `AddOrIncrease` (user accumulates; admin NULL rows never conflict;
duplicate user row impossible); `DebitBalance` (enough → 1 row; exact → 0 balance; insufficient → 0
rows Conflict; 0 cost succeeds), `CreditBalance`, `UpdateLevelXPByID` missing user;
`DeleteByIDOwned` (other owner → NotFound, row intact); `MaterialRepo.Add` duplicate name vs
duplicate recipe mapping; register duplicate.

Historical SQLite HTTP integration harness (test package `httpserver_test` in
`internal/gateway/http`, file `harness_test.go` shared by tests): temp DB → `sqlite.New` →
`migration.Run` → `jwt.NewManager` (32+ char test secret) → bootstrap modules
(`authBootstrap.NewModule(db, tokens)`) → `httpserver.NewServer(testCfg, tokens, modules)` →
`httptest.NewServer(srv.Handler())` with a real `http.Client`. `testCfg = config.Config{Host:"127.0.0.1", Port:8090, GinMode:"test",
SecretKey:<test>, DBPath:<temp>, CORSAllowedOrigins:[]string{"http://allowed.test"},
ShutdownTimeout: time.Second}`. Current equivalent for a temporary MySQL test: `db :=
mysqltest.New(t)` → `migration.Run(ctx, db)` → same bootstrap/server wiring with MySQL `DB_*`
fields (`DBHost`, `DBPort`, `DBUser`, `DBPassword`, `DBName`; no `DBPath`), and the `*_test.go`
files are deleted when finished. Historical fixtures (design reference) are inserted with
repos/GORM in the helper (IDs returned, never hard-coded): users `alice` (balance 500 via register;
bcrypt hash reused for direct inserts),
`bob` (balance 100), `carol` (balance 50); materials `water` (raw, price 5), `dirt` (raw, price 15),
`mud` (recipe dirt+water, price 100, mix_time 30, `UserID=alice`); inventory alice `{water:10,
dirt:4, mud:2}`, bob `{water:1, mud:2}`; helper `newBuyers(n, balance)` creates extra users for
buyer-side concurrency; mixes `mixReady` (alice, mud recipe, amount 2, `DateTime = now-2m`),
`mixPending` (alice, same recipe, amount 1, `DateTime = now+1h`), `mixUndiscovered` (alice,
water+water, amount 1, `DateTime = now-2m`), `mixBob` (bob, mud recipe, amount 1, past); market
`adminWater` (`user_id NULL`, water, amount 5), `aliceMud` (alice, mud, amount 3), `bobMud` (bob,
mud, amount 2), `carolWater` (carol, water, amount 1). Timers are deterministic via past/future
`DateTime` (no sleeps). Assertions: exact status + decoded `{error,message}` for failures; decoded
success JSON for field names/values; raw body for single-object 404 profile; `mixes:null` /
`inventory_list:null` when empty; no 5xx in business flows.

Concurrency tests (repo-level + HTTP-level; barrier pattern: `start := make(chan struct{})`, N
goroutines `<-start`, `close(start)`, `sync.WaitGroup`): Pick race (N=20 on `mixReady` → 1×200
`is_picked:true`, 19×404, inventory `mud +2` once, alice XP `+30` once); scarce Buy (adminWater
amount 3, N=20 buyers with balance → 3×200, 17×409 `insufficient items`, exactly 3 debits, listing
gone); seller Buy (`bobMud` amount 2, N=10 buyers of 1 → 2 winners; bob credited 2×100 = 200; per
winning buy bob seller XP = `1*(30+100) = 130` → +260 total, alice discoverer XP =
`(1*(30+100))/10 = 13` per buy → +26 total; XP is computed per buy, so integer division is per
buy); balance race (bob balance 100,
listing price 100 amount 5, N=10 → 1×200, 9×409 `insufficient balance`, listing amount 4,
bob balance 0); same-ingredient Mix race; SetForSell race (alice water 5, two sells of 4 → one 200,
one 409, inventory empty, one market row amount 4); NewMaterial race with two owners of the same
unnamed recipe (different names → one 200, one 409 `mix already named`, one material row, XP once);
register race (same username N=10 → 1×201, 9×403). Assert zero 5xx and run `-race -count=5`.

Security tests (T-2, test-engineer extends): cross-user Check/Pick/NewMaterial on `mixBob` → 403
`forbidden`; nonexistent/zero/negative IDs → 404/400; amount `0`, `-1`, `1000001`, `9999999999999999999`,
`1.5` → 400 bind or validation; missing fields → 400 validation; unknown fields ignored (out of
scope, documented); oversized body → 400 `invalid request body`; Bearer cases (`missing`, raw token,
`Basic`, `Bearer`, `Bearer `, double space, extra segment, lowercase `bearer` accepted, multiple
headers, expired/HS512/wrong-secret JWT → 401 `invalid token`); CORS allowed/disallowed/empty
origin/preflight; login unknown vs wrong password identical bytes; 73-byte password → 400; JWT
contains `user_id`, `username`, `exp ≈ now+1h`; profile for a user row deleted directly → 404
single JSON body. Test ownership: developers add the tests listed in their briefs; test-engineer
owns T-1/T-2 (full matrix + concurrency + security); QA runs cURL/Bruno; bruno kept in sync.

## 6. Tasks (Stage 3/4) and SE-1 amendments

Historical SQLite-era task breakdown (kept as design history; the current repository keeps no
committed Go `*_test.go` files per `AGENTS.md`, and current schema/test paths are MySQL).

Small briefs, disjoint files; groups marked parallel. Repo tasks (`R-*`) and usecase tasks (`U-*`)
write against the signatures in this doc and can run in parallel; each package compiles once its
repo and usecase/port pair has landed (developers verify their own files compile against the
interfaces; no task runs `go mod tidy`; nobody commits).

| ID | Owner | Files | Depends | DoD |
|---|---|---|---|---|
| **DB-0** | database-specialist | none (read-only report) | — | Pre-check queries §4.3 on a copy of `sqlite.db`, original hash unchanged; report row counts + duplicate result (expected all 0); flag any offending rows. |
| **DB-1** | database-specialist | `utils/sqlite/sqlite.go`, `utils/sqlite/sqlite_test.go`, `internal/migration/migrate.go`, `internal/migration/migrate_test.go` | DB-0; final index assertions after R-INV/R-MKT/R-MAT | §4.1–4.3 exactly; pragma test, unique-translation test, fresh-DB migration test asserts 3 indexes + WHERE clauses; duplicate on copy aborts with clear error (never deletes). |
| **DB-2** | database-specialist | none (verification gate) | DB-1, R-INV, R-MKT, R-MAT | Migrate a copy of `sqlite.db` (succeeds, 3 indexes present, row counts unchanged); migrate fresh temp DB + run seed logic → 9 materials, 5 admin listings, no constraint errors; report output. |
| **R-USER** | developer | `user/adapter/sqlite/user.repository.go` (+ test) | DB-1 signature | §3.7 methods; conditional debit/credit; duplicate → Forbidden; unused methods removed. |
| **R-INV** | developer | `inventory/adapter/sqlite/inventory.repository.go` (+ test) | DB-1 | §3.1; unique tag; Consume/AddOrIncrease tests. |
| **R-MAT** | developer | `material/adapter/sqlite/material.repository.go` (+ test) | DB-1 | §3.7; ingredients partial-unique tag; Add duplicate disambiguation tests. |
| **R-MKT** | developer | `market/adapter/sqlite/market.repository.go` (+ test) | DB-1 | §3.4; partial-unique tag; Take/AddOrIncrease (TargetWhere) tests. |
| **R-MIX** | developer | `mixer/adapter/sqlite/mixer.repository.go` (+ test) | DB-1 | §3.2 `DeleteByIDOwned`; unused methods removed. |
| **U-AUTH** | developer | `user/domain/user.domain.go`, `auth/core/port/market.port.go`, `auth/core/usecase/auth.usecase.go`, `auth/adapter/http/handler/auth.handler.go` (+ tests) | R-USER (compile) | §2.1–2.2, §3.8 domain/hash contract; uniform 401; no pre-check; handler respond+return; tests. |
| **U-MKT** | developer | `market/core/port/market.port.go`, `market/core/usecase/market.usecase.go`, `market/adapter/http/handler/market.handler.go`, `pkg/help/convert.go` (+ tests) | R-INV, R-MKT, R-MAT, R-USER (compile) | §2.5–2.7, §3.4–3.5; overflow-safe cost/XP; no swallowed errors; handler context fix. |
| **U-MIX** | developer | `mixer/core/port/mixer.port.go`, `mixer/core/usecase/mixer.usecase.go`, `mixer/adapter/http/handler/mixer.handler.go` (+ tests) | R-MIX, R-INV, R-MAT, R-USER (compile) | §2.8–2.12, §3.2–3.3, §3.6; ownership 403/404 order; swallowed-error fixes; handler context fix. |
| **W1** | developer | `internal/modules/auth/bootstrap/auth.module.go`, `cmd/server/main.go`, root `main.go` | U-AUTH, SE-1 W1(b) | Token generator injected into auth module (no `os.Getenv`); single JWT manager; runner uses package paths. |
| **W2** | developer | `cmd/migration/main.go` | DB-1 | `config.Load()` + `sqlite.New(cfg.DBPath)` + `migration.Run` + `Close`; non-panic errors. |
| **W3** | developer | `cmd/seed/main.go` | DB-1 | `config.Load()` + `sqlite.New` + `Close`; `apperr.Is(..., KindNotFound)`; no `reedam`. |
| **D1** | developer | `.env.example`, `README.md` (config + verify sections) | — | SE-1 §4–5 text; local `.env` untouched. |
| **D2** | developer | `README.md` (API/errors/structure), `.gitignore` | U-* | Document error envelope/statuses per endpoint, project structure, `*.db-wal`/`-shm`/`-journal`. |
| **D3** | developer | `bruno/**` | U-* | Every request matches final routes/methods/Bearer auth; changed error responses documented; no stale endpoint. |
| **C1** | developer | delete `pkg/reedam/`, `utils/mysql/`, `docker-compose.yml`; dead-method sweep | all above | `go build ./...`, `go vet ./...`, `go test ./...`; SE-1 §7 commands; `grep -rn 'reedam\|os.Getenv\|adapter/http/dto' --include='*.go'` clean; `git diff --exit-code go.mod go.sum`. |
| **T-1** | test-engineer | `internal/gateway/http/harness_test.go`, matrix tests | U-*, W* | Full §2 matrix success/error tests incl. validation order, JSON compatibility. |
| **T-2** | test-engineer | concurrency + security tests | U-*, W* | §5 concurrency/security suites, `-race -count=5`, zero 5xx. |

Parallel groups: G1 = DB-0, R-* (after DB-1 skeleton), D1; G2 = U-AUTH/U-MKT/U-MIX (after their
repos), C1 prep; G3 = DB-1 final assertions + DB-2, W1–W3, D2/D3 after U-*; G4 = C1 final gate, T-1,
T-2; then Stage 4 gates (code-reviewer → test-engineer → qa; security-red/blue if PO requires).

### Amendments to SE-1 (`01-foundation.md`)
1. `01-foundation.md` §1 lang list: the 13 NEW constants of §1 replace the "SE-2 adds remaining"
   placeholder; `ErrorInventoryNotFound` stays (repo-level only; usecases map missing inventory to
   409 `ErrorInsufficientItems`).
2. SE-1 F3 `pkg/hash`: final sentinel name `hash.ErrPasswordMismatch`; non-mismatch bcrypt error →
   `apperr.Internal`.
3. SE-1 W1(a) `utils/sqlite`: final implementation owned by **DB-1** (DSN/pragmas/pool/Close from
   §4.1); W1 keeps only `auth.module.go` + `cmd/server` + root `main.go`.
4. SE-1 W2 `cmd/migration`: uses `internal/migration.Run(ctx, db)` (§4.3).
5. SE-1 §5 "Database.Close() if it exists (SE-2)": it exists → call `db.Close()` after shutdown and
   in migrate/seed.
6. New package `internal/migration` (imports adapter models + `utils/sqlite`; not core/domain).
7. `cmd/migration`/`cmd/seed` still require a valid `SECRET_KEY` because they call `config.Load()`.

## 7. Acceptance checklist

Mapping of the PM issue IDs (labels are shorthand; section/task mapping is authoritative):

| Issue | Topic | Covered by |
|---|---|---|
| A1 | Auth weaknesses (raw token accepted, user enumeration, >72-byte bcrypt 500, lookup errors swallowed, register race) | 01 §6; 02 §2.1–2.2, §3.7, U-AUTH, R-USER; O1/O4/O5 |
| A2 | Missing ownership/authorization checks (Check/Pick/NewMaterial), self-buy, profile single-body 404 | 02 §2.3, §2.10–2.12, §3.2, U-MIX, T-2; O2/O4 |
| A3 | Missing input validation (IDs > 0, Mix 1..10, Buy/Sell 1..1e6, name/price/mix-time, overflow-safe cost/XP, material-name bounds) | 02 §1, §2.6–2.12, §3.8 (`help.AddInt/MulInt`), U-MKT, U-MIX, U-AUTH; O6/O7 |
| A4 | Business errors returned as 500 or wrong status (insufficient balance/items, already-named, duplicate material, swallowed `GetXP`/lookup errors) | 02 §1, §2, §3.2–3.7; O3/O8; 01 §1–2 |
| A5 | Non-atomic market/inventory/mixer operations (lost updates, negative rows, partial commits, double Pick, duplicate listing/inventory rows) | 02 §3.1–3.7, §4.1–4.4, R-*, U-MKT, U-MIX, DB-1, T-2 |
| B6 | Core/domain depending on HTTP DTOs/Gin/`net/http`, status mapping inside usecases | 01 §1–3, §7; 02 §3.8; F10–F12, C1 |
| B7 | `reedam` mixing HTTP status/logging into core, swallowed/500 errors, diverging error envelopes | 01 §1–2; 02 §1; F1–F2, F7, F11–F12, C1 |
| C8 | Hardcoded config/secrets (`os.Getenv` in modules, placeholder secret, hardcoded port/host, no validation) | 01 §4; 02 §6; F5–F6, D1, W1–W3; O10 |
| C9 | Runtime hardening: CORS, Gin mode, server timeouts, graceful shutdown, body limit, testable `Handler()` seam | 01 §5; F9, W1; O10/O12 |
| D10 | SQLite setup, WAL/busy_timeout/foreign_keys, pool/txlock, unique/partial indexes, race-safe migration/seed on copy | 02 §4, DB-0–DB-2, R-INV/R-MKT/R-MAT; O9 |
| E11 | Verification: unit, HTTP integration, deterministic concurrency, security, docs/bruno sync, boundary checks | 02 §5, T-1, T-2, D1–D3, C1, 01 §7 |

PO decisions: **O1** 01 §6 + F8 (Bearer grammar, 401 names); **O2** 02 §2.10–2.12 `ErrorForbidden`
403; **O3** 02 §2.6–2.9/§2.12 (`insufficient balance`/`insufficient items`/duplicates 409);
**O4** 02 §2.1, §2.6 (duplicate username 403, self-buy 409); **O5** 02 §2.2 (uniform 401 `invalid
credentials`); **O6** 02 §1/§2/§3.8 + `help` overflow helpers; **O7** 02 §2.9/§3.3 (same-ingredient
allowed, consumes twice); **O8** 02 §2.12/§3.6 (already-named 409, naming does not consume);
**O9** (historical SE-2 decision; superseded) 02 §4 + C1 (SQLite only, `utils/mysql` + `docker-compose.yml` deleted — the current backend is MySQL-only with `utils/mysql`, `<module>/adapter/mysql`, and a root `docker-compose.yml` running `mysql`, `adminer`, `minio`); **O10** 01 §4–5;
**O11/O12** refresh tokens out of scope; rate limiting/password policy out of scope, body cap 1 MiB
included.

JSON compatibility: success bodies/statuses unchanged (register 201, others 200; error envelope
`{error,message?}`; `mixes`/`inventory_list`/`market_list` stay `null` when empty; DTO tags frozen).
Intended breaking changes: malformed-JSON response is now the envelope (not `{"error": <raw>}`),
business errors use the documented names/statuses, Mix/SetForSell with no inventory row is 409
`insufficient items` (was 404 `inventory not found`), non-owned mix is 403 (was 500), and all 5xx
bodies are the generic envelope.

Out of scope: refresh/rotation (O11), rate limiting, password composition, unknown-JSON-field
rejection, JSON 404/405 for unknown routes, new health endpoint, N+1 query optimization, new
dependencies, `go.mod`/`go.sum` changes.
