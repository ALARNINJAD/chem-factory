package migration_test

import (
	"context"
	"fmt"
	"testing"
	"time"

	"chem-factory/internal/migration"
	inventorysqlite "chem-factory/internal/modules/inventory/adapter/sqlite"
	inventorydomain "chem-factory/internal/modules/inventory/domain"
	marketsqlite "chem-factory/internal/modules/market/adapter/sqlite"
	materialsqlite "chem-factory/internal/modules/material/adapter/sqlite"
	materialdomain "chem-factory/internal/modules/material/domain"
	mixerSQLite "chem-factory/internal/modules/mixer/adapter/sqlite"
	mixersqlite "chem-factory/internal/modules/mixers/adapter/sqlite"
	"chem-factory/pkg/apperr"
	"chem-factory/pkg/lang"
	dbsqlite "chem-factory/utils/sqlite"
)

// inTx runs fn in one database transaction (BEGIN IMMEDIATE) and returns its error.
func inTx(db *dbsqlite.Database, fn func(txCtx context.Context) error) error {
	return db.WithTx(context.Background(), fn)
}

// TestRunOnFreshDatabaseNoop proves the backfill is a no-op on an empty fresh
// database and that a second Run changes neither schema nor data.
func TestRunOnFreshDatabaseNoop(t *testing.T) {
	db := newTestDB(t)
	ctx := context.Background()
	if err := migration.Run(ctx, db); err != nil {
		t.Fatalf("first Run() error: %v", err)
	}
	for _, table := range []string{
		"users", "materials", "inventory", "inventory_slots", "material_favorites",
		"market", "market_slots", "mixers", "mixes", "robot_events",
	} {
		if got := countRows(t, db, table); got != 0 {
			t.Errorf("fresh migrated table %s has %d rows, want 0", table, got)
		}
	}
	schemaBefore := schemaSnapshot(t, db)
	dataBefore := dataSnapshot(t, db)
	if err := migration.Run(ctx, db); err != nil {
		t.Fatalf("second Run() error: %v", err)
	}
	if got := schemaSnapshot(t, db); got != schemaBefore {
		t.Errorf("fresh schema changed on second Run:\nbefore:\n%s\nafter:\n%s", schemaBefore, got)
	}
	if got := dataSnapshot(t, db); got != dataBefore {
		t.Errorf("fresh data changed on second Run:\nbefore:\n%s\nafter:\n%s", dataBefore, got)
	}
}

// TestBackfillOverfullLegacySlot covers the grandfathered overfull slot:
// legacy amount 35 migrates to amount 35 / capacity 10, stays frozen for
// additions (409 inventory full), can be consumed, becomes an empty reusable
// slot when drained to zero, and the legacy inventory archive is never written.
func TestBackfillOverfullLegacySlot(t *testing.T) {
	db := newTestDB(t)
	ctx := context.Background()
	createLegacySchema(t, db)
	execSQL(t, db, "INSERT INTO users (id, username, password, balance, xp, level) VALUES (1, 'u1', 'h', 0, 0, 1)")
	for i := 1; i <= 10; i++ {
		execSQL(t, db, "INSERT INTO materials (id, name, price) VALUES (?, ?, 10)", i, fmt.Sprintf("raw_%d", i))
	}
	// Material 1 is overfull (35); materials 2..10 are full (10). Inserted in a
	// shuffled order to prove the backfill orders by material_id ascending.
	amounts := map[int]int{1: 35}
	for i := 2; i <= 10; i++ {
		amounts[i] = 10
	}
	for _, mid := range []int{5, 3, 9, 2, 7, 10, 4, 8, 6, 1} {
		execSQL(t, db,
			"INSERT INTO inventory (user_id, material_id, amount, date_time) VALUES (1, ?, ?, ?)",
			mid, amounts[mid], fmt.Sprintf("2026-02-01 10:00:%02d+00:00", mid))
	}
	legacyBefore := legacySnapshot(t, db)

	if err := migration.Run(ctx, db); err != nil {
		t.Fatalf("Run() error: %v", err)
	}

	invRepo := inventorysqlite.NewInventoryRepo(db)
	slots, err := invRepo.ListSlots(ctx, 1)
	if err != nil {
		t.Fatalf("ListSlots: %v", err)
	}
	if len(slots) != 10 {
		t.Fatalf("slots len = %d, want 10", len(slots))
	}
	for i, slot := range slots {
		wantMaterial := uint(i + 1)
		if slot.SlotIndex != i+1 || slot.Capacity != 10 || slot.MaterialID == nil || *slot.MaterialID != wantMaterial {
			t.Errorf("slot[%d] = %+v, want slot_index %d material %d capacity 10", i, slot, i+1, wantMaterial)
		}
		if i == 0 {
			if slot.Amount != 35 {
				t.Errorf("overfull slot 1 amount = %d, want 35 (grandfathered)", slot.Amount)
			}
		} else if slot.Amount != 10 {
			t.Errorf("slot %d amount = %d, want 10", i+1, slot.Amount)
		}
	}
	slot1Time := slots[0].DateTime
	if slot1Time.IsZero() {
		t.Fatal("slot 1 date_time is zero")
	}
	wantSlot1Time := mustParseLegacyTime(t, "2026-02-01 10:00:01+00:00")
	if !slot1Time.Equal(wantSlot1Time) {
		t.Errorf("slot 1 date_time = %v, want %v", slot1Time, wantSlot1Time)
	}

	// Add 1 of the overfull material: frozen slot cannot accept, no empty slot
	// exists -> 409 inventory full, nothing written.
	now := time.Now()
	addErr := inTx(db, func(txCtx context.Context) error {
		return invRepo.AddToSlots(txCtx, 1, 1, 1, now)
	})
	if !apperr.Is(addErr, apperr.KindConflict) || apperr.From(addErr).Name != lang.ErrorInventoryFull {
		t.Fatalf("AddToSlots on full/overfull inventory error = %v, want Conflict %s", addErr, lang.ErrorInventoryFull)
	}
	slots = mustSlots(t, invRepo, 1)
	if slots[0].Amount != 35 {
		t.Fatalf("slot 1 amount after rejected add = %d, want 35", slots[0].Amount)
	}

	// Consume 5 from the overfull slot -> 30 (overfull slots are consumable).
	if err := inTx(db, func(txCtx context.Context) error {
		return invRepo.ConsumeFromSlots(txCtx, 1, 1, 5)
	}); err != nil {
		t.Fatalf("ConsumeFromSlots(5) error: %v", err)
	}
	slots = mustSlots(t, invRepo, 1)
	if slots[0].Amount != 30 || slots[0].MaterialID == nil || *slots[0].MaterialID != 1 || slots[0].Capacity != 10 {
		t.Fatalf("slot 1 after consuming 5 = %+v, want material 1 amount 30 capacity 10", slots[0])
	}
	if !slots[0].DateTime.Equal(wantSlot1Time) {
		t.Errorf("slot 1 date_time changed on partial consume: %v, want %v", slots[0].DateTime, wantSlot1Time)
	}

	// Still overfull (30 > capacity 10): adding 1 is rejected again.
	addErr = inTx(db, func(txCtx context.Context) error {
		return invRepo.AddToSlots(txCtx, 1, 1, 1, now)
	})
	if !apperr.Is(addErr, apperr.KindConflict) || apperr.From(addErr).Name != lang.ErrorInventoryFull {
		t.Fatalf("AddToSlots after partial consume error = %v, want Conflict %s", addErr, lang.ErrorInventoryFull)
	}
	slots = mustSlots(t, invRepo, 1)
	if slots[0].Amount != 30 {
		t.Fatalf("slot 1 amount after second rejected add = %d, want 30", slots[0].Amount)
	}

	// Drain the slot to zero: it becomes an empty slot with the same index,
	// capacity and date_time, and no row is deleted.
	if err := inTx(db, func(txCtx context.Context) error {
		return invRepo.ConsumeFromSlots(txCtx, 1, 1, 30)
	}); err != nil {
		t.Fatalf("ConsumeFromSlots(30) error: %v", err)
	}
	slots = mustSlots(t, invRepo, 1)
	if len(slots) != 10 {
		t.Fatalf("slots len after draining = %d, want 10", len(slots))
	}
	if slots[0].MaterialID != nil || slots[0].Amount != 0 || slots[0].Capacity != 10 || slots[0].SlotIndex != 1 {
		t.Fatalf("drained slot 1 = %+v, want empty slot_index 1 capacity 10", slots[0])
	}
	if !slots[0].DateTime.Equal(wantSlot1Time) {
		t.Errorf("slot 1 date_time changed on drain: %v, want %v", slots[0].DateTime, wantSlot1Time)
	}

	// The drained slot is reusable: adding 1 succeeds in the lowest empty slot.
	if err := inTx(db, func(txCtx context.Context) error {
		return invRepo.AddToSlots(txCtx, 1, 1, 1, now)
	}); err != nil {
		t.Fatalf("AddToSlots into drained slot error: %v", err)
	}
	slots = mustSlots(t, invRepo, 1)
	if slots[0].MaterialID == nil || *slots[0].MaterialID != 1 || slots[0].Amount != 1 {
		t.Fatalf("slot 1 after add into drained slot = %+v, want material 1 amount 1", slots[0])
	}

	// The legacy archive was never written.
	if got := legacySnapshot(t, db); got != legacyBefore {
		t.Errorf("legacy data changed by migration/repository operations:\nbefore:\n%s\nafter:\n%s", legacyBefore, got)
	}
	if got := countRows(t, db, "inventory"); got != 10 {
		t.Errorf("legacy inventory rows = %d, want 10", got)
	}
}

func mustSlots(t *testing.T, repo *inventorysqlite.InventoryRepo, userID uint) []inventorydomain.Slot {
	t.Helper()
	slots, err := repo.ListSlots(context.Background(), userID)
	if err != nil {
		t.Fatalf("ListSlots(%d): %v", userID, err)
	}
	return slots
}

// TestBackfillLegacyInventoryTwelveRows: a user with 12 legacy rows gets 20
// slots (10 + one extra block); rows fill slots 1..12 in material_id order
// (amount preserved even above capacity) and slots 13..20 are empty.
func TestBackfillLegacyInventoryTwelveRows(t *testing.T) {
	db := newTestDB(t)
	ctx := context.Background()
	createLegacySchema(t, db)
	execSQL(t, db, "INSERT INTO users (id, username, password, balance, xp, level) VALUES (1, 'u1', 'h', 0, 0, 1)")
	for i := 1; i <= 12; i++ {
		execSQL(t, db, "INSERT INTO materials (id, name, price) VALUES (?, ?, 10)", i, fmt.Sprintf("raw_%d", i))
	}
	// Insert in descending material order; amount = material id (11 and 12 are
	// overfull against capacity 10 and must stay that way).
	for mid := 12; mid >= 1; mid-- {
		execSQL(t, db,
			"INSERT INTO inventory (user_id, material_id, amount, date_time) VALUES (1, ?, ?, ?)",
			mid, mid, fmt.Sprintf("2026-03-01 00:00:%02d+00:00", mid))
	}
	legacyBefore := legacySnapshot(t, db)

	if err := migration.Run(ctx, db); err != nil {
		t.Fatalf("Run() error: %v", err)
	}

	slots := mustSlots(t, inventorysqlite.NewInventoryRepo(db), 1)
	if len(slots) != 20 {
		t.Fatalf("slots len = %d, want 20 (two 10-blocks for 12 legacy rows)", len(slots))
	}
	for i, slot := range slots {
		if slot.UserID != 1 || slot.SlotIndex != i+1 || slot.Capacity != 10 {
			t.Errorf("slot[%d] = %+v, want user 1 slot_index %d capacity 10", i, slot, i+1)
		}
		if i < 12 {
			wantMaterial := uint(i + 1)
			wantTime := mustParseLegacyTime(t, fmt.Sprintf("2026-03-01 00:00:%02d+00:00", wantMaterial))
			if slot.MaterialID == nil || *slot.MaterialID != wantMaterial || slot.Amount != int(wantMaterial) {
				t.Errorf("slot %d = %+v, want material %d amount %d", i+1, slot, wantMaterial, wantMaterial)
			}
			if !slot.DateTime.Equal(wantTime) {
				t.Errorf("slot %d date_time = %v, want %v", i+1, slot.DateTime, wantTime)
			}
		} else if slot.MaterialID != nil || slot.Amount != 0 {
			t.Errorf("slot %d = %+v, want empty", i+1, slot)
		}
	}
	if got := countRows(t, db, "inventory"); got != 12 {
		t.Errorf("legacy inventory rows = %d, want 12", got)
	}
	if got := legacySnapshot(t, db); got != legacyBefore {
		t.Errorf("legacy data changed:\nbefore:\n%s\nafter:\n%s", legacyBefore, got)
	}

	// Second run changes nothing.
	dataBefore := dataSnapshot(t, db)
	if err := migration.Run(ctx, db); err != nil {
		t.Fatalf("second Run() error: %v", err)
	}
	if got := dataSnapshot(t, db); got != dataBefore {
		t.Errorf("data changed on second Run:\nbefore:\n%s\nafter:\n%s", dataBefore, got)
	}
}

// TestBackfillZeroLegacyRowsGetsTenEmptySlots: a user with no legacy inventory
// rows still gets the base 10 empty slots plus market_slots and mixer slot 1.
func TestBackfillZeroLegacyRowsGetsTenEmptySlots(t *testing.T) {
	db := newTestDB(t)
	ctx := context.Background()
	createLegacySchema(t, db)
	execSQL(t, db, "INSERT INTO users (id, username, password, balance, xp, level) VALUES (1, 'u1', 'h', 0, 0, 1)")

	if err := migration.Run(ctx, db); err != nil {
		t.Fatalf("Run() error: %v", err)
	}

	slots := mustSlots(t, inventorysqlite.NewInventoryRepo(db), 1)
	if len(slots) != 10 {
		t.Fatalf("slots len = %d, want 10", len(slots))
	}
	for i, slot := range slots {
		if slot.SlotIndex != i+1 || slot.Capacity != 10 || slot.MaterialID != nil || slot.Amount != 0 {
			t.Errorf("slot[%d] = %+v, want empty slot_index %d capacity 10", i, slot, i+1)
		}
		if slot.DateTime.IsZero() {
			t.Errorf("slot[%d] date_time is zero, want provision timestamp", i)
		}
	}
	if got := countRows(t, db, "inventory"); got != 0 {
		t.Errorf("legacy inventory rows = %d, want 0", got)
	}

	var marketSlots []marketsqlite.MarketSlot
	if err := db.Extract(ctx).Find(&marketSlots).Error; err != nil {
		t.Fatalf("find market_slots: %v", err)
	}
	if len(marketSlots) != 1 || marketSlots[0] != (marketsqlite.MarketSlot{UserID: 1, Total: 10}) {
		t.Errorf("market_slots = %+v, want [{1 10}]", marketSlots)
	}
	var mixers []mixersqlite.Mixer
	if err := db.Extract(ctx).Find(&mixers).Error; err != nil {
		t.Fatalf("find mixers: %v", err)
	}
	if len(mixers) != 1 || mixers[0].UserID != 1 || mixers[0].SlotIndex != 1 || mixers[0].Tier != 0 || mixers[0].UpgradedAt != nil {
		t.Errorf("mixers = %+v, want one row user 1 slot 1 tier 0", mixers)
	}
}

// TestBackfillSkipsUserWithExistingSlots: a user that already owns any slot
// row is skipped entirely by B4 (legacy rows are not merged), while B3 still
// ensures the market_slots and mixer rows.
func TestBackfillSkipsUserWithExistingSlots(t *testing.T) {
	db := newTestDB(t)
	ctx := context.Background()
	if err := migration.Run(ctx, db); err != nil {
		t.Fatalf("initial Run() error: %v", err)
	}
	execSQL(t, db, "INSERT INTO users (id, username, password, balance, xp, level) VALUES (1, 'early', 'h', 0, 0, 1)")
	execSQL(t, db, "INSERT INTO inventory_slots (user_id, slot_index, capacity, material_id, amount) VALUES (1, 5, 20, NULL, 0)")
	execSQL(t, db, "INSERT INTO inventory (user_id, material_id, amount) VALUES (1, 1, 7)")

	if err := migration.Run(ctx, db); err != nil {
		t.Fatalf("second Run() error: %v", err)
	}

	if got := countRows(t, db, "inventory_slots"); got != 1 {
		t.Fatalf("inventory_slots rows = %d, want 1 (existing-slot user must be skipped)", got)
	}
	slots := mustSlots(t, inventorysqlite.NewInventoryRepo(db), 1)
	if len(slots) != 1 || slots[0].SlotIndex != 5 || slots[0].Capacity != 20 || slots[0].MaterialID != nil || slots[0].Amount != 0 {
		t.Errorf("existing slot row changed or merged: %+v", slots)
	}
	if got := countRows(t, db, "inventory"); got != 1 {
		t.Errorf("legacy inventory rows = %d, want 1 (untouched)", got)
	}

	var marketSlots []marketsqlite.MarketSlot
	if err := db.Extract(ctx).Find(&marketSlots).Error; err != nil {
		t.Fatalf("find market_slots: %v", err)
	}
	if len(marketSlots) != 1 || marketSlots[0] != (marketsqlite.MarketSlot{UserID: 1, Total: 10}) {
		t.Errorf("market_slots = %+v, want [{1 10}]", marketSlots)
	}
	var mixers []mixersqlite.Mixer
	if err := db.Extract(ctx).Find(&mixers).Error; err != nil {
		t.Fatalf("find mixers: %v", err)
	}
	if len(mixers) != 1 || mixers[0].UserID != 1 || mixers[0].SlotIndex != 1 || mixers[0].Tier != 0 {
		t.Errorf("mixers = %+v, want one row user 1 slot 1 tier 0", mixers)
	}
}

// TestBackfillLegacyMixDurations covers B5: named legacy mixes take the recipe
// material's mix_time (clamped to >= 0, NULL mix_time = 0), unnamed legacy
// mixes take MixerDiscoverySeconds (30), mixer_id is never set, rows already
// attached to a mixer or with a non-zero duration are untouched, and legacy
// rows remain pickable through the mixer repository.
func TestBackfillLegacyMixDurations(t *testing.T) {
	db := newTestDB(t)
	ctx := context.Background()
	createLegacySchema(t, db)
	execSQL(t, db, "INSERT INTO users (id, username, password, balance, xp, level) VALUES (1, 'u1', 'h', 0, 0, 1)")
	execSQL(t, db, "INSERT INTO materials (id, name, price) VALUES (1, 'water', 5), (2, 'dirt', 15), (3, 'weed_seed', 100)")
	execSQL(t, db, "INSERT INTO materials (id, name, price, mix_time, first_ingredient_id, second_ingredient_id) VALUES (4, 'planted_weed', 120, 42, 1, 2)")
	execSQL(t, db, "INSERT INTO materials (id, name, price, mix_time, first_ingredient_id, second_ingredient_id) VALUES (5, 'zero_time', 50, 0, 1, 3)")
	execSQL(t, db, "INSERT INTO materials (id, name, price, mix_time, first_ingredient_id, second_ingredient_id) VALUES (6, 'null_time', 50, NULL, 2, 3)")

	type mixDef struct {
		id        uint
		first     *uint
		second    *uint
		wantValue int
	}
	defs := []mixDef{
		{id: 1, first: uintPtr(1), second: uintPtr(2), wantValue: 42}, // named recipe, mix_time 42
		{id: 2, first: uintPtr(1), second: uintPtr(5), wantValue: 30}, // no recipe material -> 30
		{id: 3, first: nil, second: uintPtr(5), wantValue: 30},        // NULL ingredient -> 30
		{id: 4, first: uintPtr(2), second: uintPtr(2), wantValue: 30}, // recipe absent -> 30
		{id: 5, first: uintPtr(1), second: uintPtr(3), wantValue: 0},  // named recipe, mix_time 0 -> 0
		{id: 6, first: uintPtr(2), second: uintPtr(3), wantValue: 0},  // named recipe, mix_time NULL -> 0
	}
	for _, def := range defs {
		execSQL(t, db,
			"INSERT INTO mixes (id, user_id, first_ingredient_id, second_ingredient_id, amount, date_time) VALUES (?, 1, ?, ?, 1, ?)",
			def.id, def.first, def.second, fmt.Sprintf("2026-04-01 00:00:%02d+00:00", def.id))
	}

	if err := migration.Run(ctx, db); err != nil {
		t.Fatalf("Run() error: %v", err)
	}

	repo := mixerSQLite.NewMixerRepo(db)
	for _, def := range defs {
		mix, err := repo.FindByID(ctx, def.id)
		if err != nil {
			t.Fatalf("FindByID(%d): %v", def.id, err)
		}
		if mix.MixerID != 0 {
			t.Errorf("mix %d mixer_id = %d, want unset (0/NULL)", def.id, mix.MixerID)
		}
		if mix.DurationSeconds != def.wantValue {
			t.Errorf("mix %d duration_seconds = %d, want %d", def.id, mix.DurationSeconds, def.wantValue)
		}
		wantFirst, wantSecond := uint(0), uint(0)
		if def.first != nil {
			wantFirst = *def.first
		}
		if def.second != nil {
			wantSecond = *def.second
		}
		if mix.UserID != 1 || mix.FirstIngredientID != wantFirst || mix.SecondIngredientID != wantSecond || mix.Amount != 1 {
			t.Errorf("mix %d fields changed: %+v", def.id, mix)
		}
		wantTime := mustParseLegacyTime(t, fmt.Sprintf("2026-04-01 00:00:%02d+00:00", def.id))
		if !mix.DateTime.Equal(wantTime) {
			t.Errorf("mix %d date_time = %v, want %v", def.id, mix.DateTime, wantTime)
		}
	}

	// Post-run rows for the guard checks of the UPDATE predicate:
	//  7: legacy (mixer NULL), duration 0          -> gets 42
	//  8: attached to mixer 1, duration 17         -> untouched
	//  9: attached to mixer 2, duration 0          -> untouched (mixer_id guard)
	execSQL(t, db, "INSERT INTO mixes (id, user_id, first_ingredient_id, second_ingredient_id, amount, duration_seconds, mixer_id) VALUES (7, 1, 1, 2, 1, 0, NULL)")
	execSQL(t, db, "INSERT INTO mixes (id, user_id, first_ingredient_id, second_ingredient_id, amount, duration_seconds, mixer_id) VALUES (8, 1, 1, 2, 1, 17, 1)")
	execSQL(t, db, "INSERT INTO mixes (id, user_id, first_ingredient_id, second_ingredient_id, amount, duration_seconds, mixer_id) VALUES (9, 1, 1, 2, 1, 0, 2)")

	legacyMixDump := dumpQuery(t, db,
		"SELECT id, user_id, first_ingredient_id, second_ingredient_id, amount, CAST(date_time AS TEXT), mixer_id, duration_seconds FROM mixes WHERE id <= 6 ORDER BY id")
	if err := migration.Run(ctx, db); err != nil {
		t.Fatalf("second Run() error: %v", err)
	}
	if got := dumpQuery(t, db,
		"SELECT id, user_id, first_ingredient_id, second_ingredient_id, amount, CAST(date_time AS TEXT), mixer_id, duration_seconds FROM mixes WHERE id <= 6 ORDER BY id"); got != legacyMixDump {
		t.Errorf("backfilled legacy mixes changed on second Run:\nbefore:\n%s\nafter:\n%s", legacyMixDump, got)
	}

	m7, err := repo.FindByID(ctx, 7)
	if err != nil {
		t.Fatalf("FindByID(7): %v", err)
	}
	if m7.MixerID != 0 || m7.DurationSeconds != 42 {
		t.Errorf("mix 7 = mixer_id %d duration %d, want mixer_id 0 duration 42", m7.MixerID, m7.DurationSeconds)
	}
	m8, err := repo.FindByID(ctx, 8)
	if err != nil {
		t.Fatalf("FindByID(8): %v", err)
	}
	if m8.MixerID != 1 || m8.DurationSeconds != 17 {
		t.Errorf("mix 8 = mixer_id %d duration %d, want mixer_id 1 duration 17 (untouched)", m8.MixerID, m8.DurationSeconds)
	}
	m9, err := repo.FindByID(ctx, 9)
	if err != nil {
		t.Fatalf("FindByID(9): %v", err)
	}
	if m9.MixerID != 2 || m9.DurationSeconds != 0 {
		t.Errorf("mix 9 = mixer_id %d duration %d, want mixer_id 2 duration 0 (untouched)", m9.MixerID, m9.DurationSeconds)
	}
	var storedMixerIDs int64
	if err := db.DB().Raw("SELECT COUNT(*) FROM mixes WHERE id <= 6 AND mixer_id IS NOT NULL").Scan(&storedMixerIDs).Error; err != nil {
		t.Fatalf("count mixer_id: %v", err)
	}
	if storedMixerIDs != 0 {
		t.Errorf("backfill set mixer_id on %d legacy mixes, want 0", storedMixerIDs)
	}

	// Legacy mix is pickable: the unnamed legacy mix resolves through the
	// repository and can be deleted by its owner (pick); another user cannot.
	legacyUnnamed, err := repo.FindByID(ctx, 2)
	if err != nil {
		t.Fatalf("FindByID(2): %v", err)
	}
	if got := legacyUnnamed.EffectiveDuration(0, false); got != 30 {
		t.Errorf("legacy mix 2 EffectiveDuration = %d, want 30", got)
	}
	if err := repo.DeleteByIDOwned(ctx, 2, 2); !apperr.Is(err, apperr.KindNotFound) {
		t.Errorf("foreign pick of legacy mix 2 error = %v, want NotFound", err)
	}
	if err := repo.DeleteByIDOwned(ctx, 2, 1); err != nil {
		t.Errorf("pick legacy mix 2 error = %v, want nil", err)
	}
	if _, err := repo.FindByID(ctx, 2); !apperr.Is(err, apperr.KindNotFound) {
		t.Errorf("FindByID(2) after pick error = %v, want NotFound", err)
	}
	// Named legacy mix 1 is pickable too.
	if err := repo.DeleteByIDOwned(ctx, 1, 1); err != nil {
		t.Errorf("pick legacy mix 1 error = %v, want nil", err)
	}
	if got := countRows(t, db, "mixes"); got != 7 {
		t.Errorf("mixes rows after picking two legacy mixes = %d, want 7", got)
	}
}

// TestBackfillPreservesChosenTypeAndLogo covers the B1/B2 guards: a built-in
// name only changes from the `solid` default, and only an empty logo is
// filled with the default.
func TestBackfillPreservesChosenTypeAndLogo(t *testing.T) {
	db := newTestDB(t)
	ctx := context.Background()
	if err := migration.Run(ctx, db); err != nil {
		t.Fatalf("initial Run() error: %v", err)
	}

	customLiquidLogo := canonicalLogo(t, "custom-one-logo")
	customDirtLogo := canonicalLogo(t, "dirt-custom-logo")
	wantWaterLogo := canonicalLogo(t, "water")
	wantWarmAirLogo := canonicalLogo(t, "warm_air")
	wantCustomRawLogo := canonicalLogo(t, "custom_raw")

	execSQL(t, db, "INSERT INTO materials (id, name, price, type, logo) VALUES (1, 'water', 5, 'solid', '')")
	execSQL(t, db, "INSERT INTO materials (id, name, price, type, logo) VALUES (2, 'warm_air', 5, 'liquid', '')")
	execSQL(t, db, "INSERT INTO materials (id, name, price, type, logo) VALUES (3, 'custom_liquid', 5, 'liquid', ?)", customLiquidLogo)
	execSQL(t, db, "INSERT INTO materials (id, name, price, type, logo) VALUES (4, 'custom_raw', 5, 'solid', '')")
	execSQL(t, db, "INSERT INTO materials (id, name, price, type, logo) VALUES (5, 'dirt', 5, 'solid', ?)", customDirtLogo)

	if err := migration.Run(ctx, db); err != nil {
		t.Fatalf("second Run() error: %v", err)
	}

	want := map[uint]struct{ typ, logo string }{
		1: {"liquid", wantWaterLogo},    // solid default -> liquid, logo filled
		2: {"liquid", wantWarmAirLogo},  // creator-chosen liquid kept, logo filled
		3: {"liquid", customLiquidLogo}, // chosen type + custom logo kept
		4: {"solid", wantCustomRawLogo}, // non-built-in stays solid, logo filled
		5: {"solid", customDirtLogo},    // custom logo kept
	}
	var mats []materialsqlite.Material
	if err := db.Extract(ctx).Order("id ASC").Find(&mats).Error; err != nil {
		t.Fatalf("find materials: %v", err)
	}
	if len(mats) != len(want) {
		t.Fatalf("materials len = %d, want %d", len(mats), len(want))
	}
	for _, m := range mats {
		w := want[m.ID]
		if m.Type != w.typ || m.Logo != w.logo {
			t.Errorf("material %d (%s) = (type %q, logo %q), want (type %q, logo %q)", m.ID, m.Name, m.Type, m.Logo, w.typ, w.logo)
		}
	}

	// Third run leaves everything unchanged.
	dataBefore := dataSnapshot(t, db)
	if err := migration.Run(ctx, db); err != nil {
		t.Fatalf("third Run() error: %v", err)
	}
	if got := dataSnapshot(t, db); got != dataBefore {
		t.Errorf("data changed on third Run:\nbefore:\n%s\nafter:\n%s", dataBefore, got)
	}
}

// TestBackfillLegacyInventorySlotCounts checks the slot-count formula n =
// max(10, ceil(rows/10)*10) at every block boundary, including users with more
// than 30 legacy rows (grandfathered extra blocks).
func TestBackfillLegacyInventorySlotCounts(t *testing.T) {
	cases := []struct {
		legacyRows int
		wantSlots  int
	}{
		{legacyRows: 0, wantSlots: 10},
		{legacyRows: 1, wantSlots: 10},
		{legacyRows: 10, wantSlots: 10},
		{legacyRows: 11, wantSlots: 20},
		{legacyRows: 20, wantSlots: 20},
		{legacyRows: 21, wantSlots: 30},
		{legacyRows: 30, wantSlots: 30},
		{legacyRows: 31, wantSlots: 40},
	}
	for _, tc := range cases {
		t.Run(fmt.Sprintf("%d_legacy_rows_%d_slots", tc.legacyRows, tc.wantSlots), func(t *testing.T) {
			db := newTestDB(t)
			ctx := context.Background()
			createLegacySchema(t, db)
			execSQL(t, db, "INSERT INTO users (id, username, password, balance, xp, level) VALUES (1, 'u1', 'h', 0, 0, 1)")
			for i := 1; i <= tc.legacyRows; i++ {
				execSQL(t, db, "INSERT INTO materials (id, name, price) VALUES (?, ?, 10)", i, fmt.Sprintf("raw_%d", i))
				execSQL(t, db, "INSERT INTO inventory (user_id, material_id, amount) VALUES (1, ?, 1)", i)
			}
			if err := migration.Run(ctx, db); err != nil {
				t.Fatalf("Run() error: %v", err)
			}
			slots := mustSlots(t, inventorysqlite.NewInventoryRepo(db), 1)
			if len(slots) != tc.wantSlots {
				t.Fatalf("slots len = %d, want %d for %d legacy rows", len(slots), tc.wantSlots, tc.legacyRows)
			}
			for i, slot := range slots {
				if slot.SlotIndex != i+1 || slot.Capacity != 10 {
					t.Errorf("slot[%d] = %+v, want slot_index %d capacity 10", i, slot, i+1)
				}
				if i < tc.legacyRows {
					wantMaterial := uint(i + 1)
					if slot.MaterialID == nil || *slot.MaterialID != wantMaterial || slot.Amount != 1 {
						t.Errorf("slot %d = %+v, want material %d amount 1", i+1, slot, wantMaterial)
					}
				} else if slot.MaterialID != nil || slot.Amount != 0 {
					t.Errorf("slot %d = %+v, want empty", i+1, slot)
				}
			}
			if got := countRows(t, db, "inventory"); got != int64(tc.legacyRows) {
				t.Errorf("legacy inventory rows = %d, want %d (untouched)", got, tc.legacyRows)
			}
		})
	}
}

// TestBackfillUserStateKeepsExistingRows covers B3's ON CONFLICT DO NOTHING:
// an already expanded market (total 20) and an already upgraded mixer (tier 5)
// are never reset, while users without rows get the defaults.
func TestBackfillUserStateKeepsExistingRows(t *testing.T) {
	db := newTestDB(t)
	ctx := context.Background()
	if err := migration.Run(ctx, db); err != nil {
		t.Fatalf("initial Run() error: %v", err)
	}
	execSQL(t, db, "INSERT INTO users (id, username, password, balance, xp, level) VALUES (1, 'existing', 'h', 0, 0, 1), (2, 'fresh', 'h', 0, 0, 1)")
	execSQL(t, db, "INSERT INTO market_slots (user_id, total) VALUES (1, 20)")
	execSQL(t, db, "INSERT INTO mixers (user_id, slot_index, tier) VALUES (1, 1, 5)")

	if err := migration.Run(ctx, db); err != nil {
		t.Fatalf("second Run() error: %v", err)
	}

	var marketSlots []marketsqlite.MarketSlot
	if err := db.Extract(ctx).Order("user_id ASC").Find(&marketSlots).Error; err != nil {
		t.Fatalf("find market_slots: %v", err)
	}
	wantMarketSlots := []marketsqlite.MarketSlot{{UserID: 1, Total: 20}, {UserID: 2, Total: 10}}
	if len(marketSlots) != 2 || marketSlots[0] != wantMarketSlots[0] || marketSlots[1] != wantMarketSlots[1] {
		t.Errorf("market_slots = %+v, want %+v", marketSlots, wantMarketSlots)
	}

	var mixers []mixersqlite.Mixer
	if err := db.Extract(ctx).Order("user_id ASC, slot_index ASC").Find(&mixers).Error; err != nil {
		t.Fatalf("find mixers: %v", err)
	}
	if len(mixers) != 2 {
		t.Fatalf("mixers len = %d, want 2", len(mixers))
	}
	if mixers[0].UserID != 1 || mixers[0].SlotIndex != 1 || mixers[0].Tier != 5 {
		t.Errorf("mixer[0] = %+v, want user 1 slot 1 tier 5 (kept)", mixers[0])
	}
	if mixers[1].UserID != 2 || mixers[1].SlotIndex != 1 || mixers[1].Tier != 0 || mixers[1].UpgradedAt != nil {
		t.Errorf("mixer[1] = %+v, want user 2 slot 1 tier 0", mixers[1])
	}
}

// TestBackfillIsAtomic proves B1..B5 run in one transaction: when a legacy
// row cannot be converted (here an amount 0 row slipped past the old CHECK via
// PRAGMA ignore_check_constraints, violating the new slot pair CHECK), the
// whole backfill rolls back and Run reports an Internal error.
func TestBackfillIsAtomic(t *testing.T) {
	db := newTestDB(t)
	ctx := context.Background()
	createLegacySchema(t, db)
	execSQL(t, db, "INSERT INTO users (id, username, password, balance, xp, level) VALUES (1, 'u1', 'h', 0, 0, 1)")
	execSQL(t, db, "INSERT INTO materials (id, name, price) VALUES (1, 'water', 5), (2, 'dirt', 15)")
	execSQL(t, db, "PRAGMA ignore_check_constraints = ON")
	if err := execSQLErr(db, "INSERT INTO inventory (user_id, material_id, amount) VALUES (1, 1, 0)"); err != nil {
		t.Skipf("PRAGMA ignore_check_constraints unavailable: %v", err)
	}
	execSQL(t, db, "PRAGMA ignore_check_constraints = OFF")

	err := migration.Run(ctx, db)
	if err == nil {
		t.Fatal("Run() with corrupt legacy inventory row succeeded, want error")
	}
	if !apperr.Is(err, apperr.KindInternal) {
		t.Errorf("Run() error = %v, want apperr Internal", err)
	}

	// B1/B2 must be rolled back together with B3/B4: water is still solid, no
	// logos were written, no market_slots/mixers/inventory_slots rows exist.
	var typ, logo string
	if err := db.DB().Raw("SELECT type, logo FROM materials WHERE id = 1").Row().Scan(&typ, &logo); err != nil {
		t.Fatalf("read water: %v", err)
	}
	if typ != "solid" || logo != "" {
		t.Errorf("water after failed backfill = (type %q, logo %q), want (solid, '') rolled back", typ, logo)
	}
	for _, table := range []string{"inventory_slots", "market_slots", "mixers"} {
		if got := countRows(t, db, table); got != 0 {
			t.Errorf("%s rows after failed backfill = %d, want 0 (rolled back)", table, got)
		}
	}
	if got := countRows(t, db, "inventory"); got != 1 {
		t.Errorf("legacy inventory rows after failed backfill = %d, want 1 (untouched)", got)
	}
}

func canonicalLogo(t *testing.T, name string) string {
	t.Helper()
	raw, err := materialdomain.CanonicalLogoJSON(materialdomain.DefaultLogo(name))
	if err != nil {
		t.Fatalf("canonical logo for %q: %v", name, err)
	}
	return raw
}
