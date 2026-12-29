package sqlite_test

import (
	"context"
	"database/sql"
	"path/filepath"
	"strings"
	"testing"
	"time"

	inventorysqlite "chem-factory/internal/modules/inventory/adapter/sqlite"
	"chem-factory/internal/modules/inventory/domain"
	"chem-factory/pkg/apperr"
	"chem-factory/pkg/lang"
	dbsqlite "chem-factory/utils/sqlite"
)

const (
	userA     uint = 1
	userB     uint = 2
	userC     uint = 3
	materialW uint = 10
	materialD uint = 11
	materialX uint = 12
)

// newTestDB opens a fresh temp SQLite DB and migrates only InventorySlot so
// these repository tests stay independent of the rest of the schema.
func newTestDB(t *testing.T) (*dbsqlite.Database, *inventorysqlite.InventoryRepo) {
	t.Helper()
	path := filepath.Join(t.TempDir(), "test.db")
	db, err := dbsqlite.New(path)
	if err != nil {
		t.Fatalf("sqlite.New(%q) error: %v", path, err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Errorf("db.Close() error: %v", err)
		}
	})
	if err := db.DB().AutoMigrate(&inventorysqlite.InventorySlot{}); err != nil {
		t.Fatalf("AutoMigrate(InventorySlot) error: %v", err)
	}
	return db, inventorysqlite.NewInventoryRepo(db)
}

func assertAppErr(t *testing.T, err error, kind apperr.Kind, name, message string) {
	t.Helper()
	if err == nil {
		t.Fatalf("error = nil, want kind=%v name=%q", kind, name)
	}
	if got := apperr.KindOf(err); got != kind {
		t.Fatalf("apperr.KindOf(%v) = %v, want %v", err, got, kind)
	}
	ae := apperr.From(err)
	if ae == nil {
		t.Fatalf("apperr.From(%v) = nil", err)
	}
	if ae.Name != name {
		t.Errorf("Name = %q, want %q", ae.Name, name)
	}
	if ae.Message != message {
		t.Errorf("Message = %q, want %q", ae.Message, message)
	}
}

func assertInternal(t *testing.T, err error) {
	t.Helper()
	assertAppErr(t, err, apperr.KindInternal, lang.ErrorUnexpected, lang.MessageUnexpected)
}

func assertInventoryFull(t *testing.T, err error) {
	t.Helper()
	assertAppErr(t, err, apperr.KindConflict, lang.ErrorInventoryFull, lang.MessageInventoryFull)
}

func assertInsufficient(t *testing.T, err error) {
	t.Helper()
	assertAppErr(t, err, apperr.KindConflict, lang.ErrorInsufficientItems, lang.MessageInsufficientItems)
}

func assertSlotNotFound(t *testing.T, err error) {
	t.Helper()
	assertAppErr(t, err, apperr.KindNotFound, lang.ErrorSlotNotFound, lang.MessageSlotNotFound)
}

func assertAlreadyUpgraded(t *testing.T, err error) {
	t.Helper()
	assertAppErr(t, err, apperr.KindConflict, lang.ErrorSlotAlreadyUpgraded, lang.MessageSlotAlreadyUpgraded)
}

func ptrUint(v uint) *uint { return &v }

// seedSlot inserts a slot row directly (bypassing repository rules) so tests
// can build legacy overfull rows, gaps and arbitrary layouts.
func seedSlot(t *testing.T, db *dbsqlite.Database, userID uint, slotIndex, capacity int, materialID *uint, amount int, at time.Time) {
	t.Helper()
	err := db.DB().Exec(
		"INSERT INTO inventory_slots (user_id, slot_index, capacity, material_id, amount, date_time) VALUES (?, ?, ?, ?, ?, ?)",
		userID, slotIndex, capacity, materialID, amount, at,
	).Error
	if err != nil {
		t.Fatalf("seed slot (user %d index %d) error: %v", userID, slotIndex, err)
	}
}

func provision(t *testing.T, repo *inventorysqlite.InventoryRepo, userID uint, count int, at time.Time) {
	t.Helper()
	indexes := make([]int, count)
	for i := range indexes {
		indexes[i] = i + 1
	}
	if err := repo.ProvisionSlots(context.Background(), userID, indexes, 10, at); err != nil {
		t.Fatalf("ProvisionSlots(user %d, %d slots) error: %v", userID, count, err)
	}
}

func withTx(t *testing.T, db *dbsqlite.Database, fn func(ctx context.Context) error) error {
	t.Helper()
	return db.WithTx(context.Background(), fn)
}

func mustSlot(t *testing.T, db *dbsqlite.Database, userID uint, slotIndex int) inventorysqlite.InventorySlot {
	t.Helper()
	var row inventorysqlite.InventorySlot
	err := db.DB().Where("user_id = ? AND slot_index = ?", userID, slotIndex).First(&row).Error
	if err != nil {
		t.Fatalf("load slot (user %d index %d) error: %v", userID, slotIndex, err)
	}
	return row
}

func countSlots(t *testing.T, db *dbsqlite.Database, userID uint) int64 {
	t.Helper()
	var n int64
	if err := db.DB().Model(&inventorysqlite.InventorySlot{}).Where("user_id = ?", userID).Count(&n).Error; err != nil {
		t.Fatalf("count slots error: %v", err)
	}
	return n
}

// assertSlot checks one slot row by (userID, slotIndex). A zero at is ignored.
func assertSlot(t *testing.T, db *dbsqlite.Database, userID uint, slotIndex, capacity int, materialID *uint, amount int, at time.Time) {
	t.Helper()
	row := mustSlot(t, db, userID, slotIndex)
	if row.Capacity != capacity {
		t.Errorf("slot (user %d index %d) capacity = %d, want %d", userID, slotIndex, row.Capacity, capacity)
	}
	if row.Amount != amount {
		t.Errorf("slot (user %d index %d) amount = %d, want %d", userID, slotIndex, row.Amount, amount)
	}
	switch {
	case materialID == nil && row.MaterialID != nil:
		t.Errorf("slot (user %d index %d) material = %d, want NULL", userID, slotIndex, *row.MaterialID)
	case materialID != nil && row.MaterialID == nil:
		t.Errorf("slot (user %d index %d) material = NULL, want %d", userID, slotIndex, *materialID)
	case materialID != nil && *row.MaterialID != *materialID:
		t.Errorf("slot (user %d index %d) material = %d, want %d", userID, slotIndex, *row.MaterialID, *materialID)
	}
	if !at.IsZero() && !row.DateTime.Equal(at) {
		t.Errorf("slot (user %d index %d) date_time = %v, want %v", userID, slotIndex, row.DateTime, at)
	}
}

func assertSlotsEqual(t *testing.T, got, want []domain.Slot) {
	t.Helper()
	if len(got) != len(want) {
		t.Fatalf("len(slots) = %d, want %d", len(got), len(want))
	}
	for i := range want {
		g, w := got[i], want[i]
		if g.ID != w.ID || g.UserID != w.UserID || g.SlotIndex != w.SlotIndex || g.Capacity != w.Capacity || g.Amount != w.Amount || !g.DateTime.Equal(w.DateTime) {
			t.Errorf("slot[%d] = %+v, want %+v", i, g, w)
		}
		if (g.MaterialID == nil) != (w.MaterialID == nil) || (g.MaterialID != nil && *g.MaterialID != *w.MaterialID) {
			t.Errorf("slot[%d] material = %v, want %v", i, g.MaterialID, w.MaterialID)
		}
	}
}

func listSlots(t *testing.T, repo *inventorysqlite.InventoryRepo, userID uint) []domain.Slot {
	t.Helper()
	slots, err := repo.ListSlots(context.Background(), userID)
	if err != nil {
		t.Fatalf("ListSlots(user %d) error: %v", userID, err)
	}
	return slots
}

func TestSlotSchemaConstraintsAndIndexes(t *testing.T) {
	db, _ := newTestDB(t)

	var tableSQL string
	if err := db.DB().Raw("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'inventory_slots'").Scan(&tableSQL).Error; err != nil {
		t.Fatalf("query sqlite_master table error: %v", err)
	}
	if tableSQL == "" {
		t.Fatal("table inventory_slots not found after AutoMigrate")
	}
	t.Logf("inventory_slots DDL: %s", tableSQL)
	lowerTable := strings.ToLower(tableSQL)
	for _, want := range []string{
		"slot_index >= 1",
		"capacity in (10,20)",
		"material_id is null and amount = 0",
		"material_id is not null and amount >= 1",
	} {
		if !strings.Contains(lowerTable, want) {
			t.Errorf("inventory_slots DDL missing CHECK fragment %q", want)
		}
	}

	var indexSQL string
	if err := db.DB().Raw("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'idx_inventory_slots_user_slot'").Scan(&indexSQL).Error; err != nil {
		t.Fatalf("query sqlite_master index error: %v", err)
	}
	if indexSQL == "" {
		t.Fatal("index idx_inventory_slots_user_slot not found after AutoMigrate")
	}
	t.Logf("idx_inventory_slots_user_slot SQL: %s", indexSQL)
	lowerIndex := strings.ToLower(indexSQL)
	if !strings.Contains(lowerIndex, "unique") || !strings.Contains(lowerIndex, "user_id") || !strings.Contains(lowerIndex, "slot_index") {
		t.Fatalf("index SQL = %q, want UNIQUE index on (user_id, slot_index)", indexSQL)
	}

	exec := func(query string, args ...any) error {
		return db.DB().Exec(query, args...).Error
	}
	insert := "INSERT INTO inventory_slots (user_id, slot_index, capacity, material_id, amount) VALUES (?, ?, ?, ?, ?)"

	// Valid empty slot, and column defaults (capacity 10, amount 0, NULL
	// material, non-zero date_time) when only user_id/slot_index are given.
	if err := exec(insert, userA, 1, 10, nil, 0); err != nil {
		t.Fatalf("insert empty slot error: %v", err)
	}
	if err := exec("INSERT INTO inventory_slots (user_id, slot_index) VALUES (?, ?)", userA, 2); err != nil {
		t.Fatalf("insert slot with defaults error: %v", err)
	}
	row := mustSlot(t, db, userA, 2)
	if row.Capacity != 10 || row.Amount != 0 || row.MaterialID != nil {
		t.Errorf("default slot = %+v, want capacity 10, amount 0, material NULL", row)
	}
	if row.DateTime.IsZero() {
		t.Error("default slot date_time is zero, want CURRENT_TIMESTAMP")
	}

	// Pair invariant rejections.
	for name, args := range map[string][]any{
		"empty slot with amount 1":         {userA, 3, 10, nil, 1},
		"filled slot with amount 0":        {userA, 4, 10, materialW, 0},
		"filled slot with negative amount": {userA, 5, 10, materialW, -1},
		"empty slot with negative amount":  {userA, 6, 10, nil, -1},
	} {
		if err := exec(insert, args...); err == nil {
			t.Errorf("insert (%s) succeeded, want CHECK constraint error", name)
		}
	}

	// Capacity and slot_index CHECKs.
	if err := exec(insert, userA, 7, 15, nil, 0); err == nil {
		t.Error("insert with capacity 15 succeeded, want CHECK constraint error")
	}
	if err := exec(insert, userA, 8, 5, nil, 0); err == nil {
		t.Error("insert with capacity 5 succeeded, want CHECK constraint error")
	}
	if err := exec(insert, userA, 0, 10, nil, 0); err == nil {
		t.Error("insert with slot_index 0 succeeded, want CHECK constraint error")
	}
	if err := exec(insert, userA, -1, 10, nil, 0); err == nil {
		t.Error("insert with slot_index -1 succeeded, want CHECK constraint error")
	}

	// Unique (user_id, slot_index) pair.
	if err := exec(insert, userA, 1, 10, nil, 0); err == nil {
		t.Error("duplicate (user_id, slot_index) insert succeeded, want unique constraint error")
	}
	// Same slot index for another user is allowed.
	if err := exec(insert, userB, 1, 10, nil, 0); err != nil {
		t.Errorf("insert same slot_index for other user error: %v", err)
	}

	// Capacity 20 is valid, and overfull slots (amount > capacity) are allowed.
	if err := exec(insert, userA, 9, 20, materialW, 5); err != nil {
		t.Errorf("insert capacity 20 error: %v", err)
	}
	if err := exec(insert, userA, 10, 10, materialD, 35); err != nil {
		t.Errorf("insert overfull legacy slot (amount 35, capacity 10) error: %v", err)
	}
	assertSlot(t, db, userA, 9, 20, ptrUint(materialW), 5, time.Time{})
	assertSlot(t, db, userA, 10, 10, ptrUint(materialD), 35, time.Time{})
}

func TestProvisionSlotsIdempotentAndCapacity(t *testing.T) {
	db, repo := newTestDB(t)
	ctx := context.Background()
	now := time.Date(2026, 5, 1, 10, 0, 0, 0, time.UTC)

	if err := repo.ProvisionSlots(ctx, userA, []int{1, 2, 3}, 10, now); err != nil {
		t.Fatalf("ProvisionSlots() error: %v", err)
	}
	slots := listSlots(t, repo, userA)
	if len(slots) != 3 {
		t.Fatalf("len(slots) = %d, want 3", len(slots))
	}
	for i, slot := range slots {
		if slot.SlotIndex != i+1 || slot.Capacity != 10 || slot.MaterialID != nil || slot.Amount != 0 || !slot.DateTime.Equal(now) {
			t.Errorf("slot[%d] = %+v, want empty capacity 10 at %v", i, slot, now)
		}
	}

	// Re-provisioning existing indexes plus one new index at capacity 20 only
	// inserts the missing row; existing rows are not modified.
	later := now.Add(time.Hour)
	if err := repo.ProvisionSlots(ctx, userA, []int{2, 3, 4}, 20, later); err != nil {
		t.Fatalf("second ProvisionSlots() error: %v", err)
	}
	slots = listSlots(t, repo, userA)
	if len(slots) != 4 {
		t.Fatalf("len(slots) after re-provision = %d, want 4", len(slots))
	}
	if slots[1].Capacity != 10 || slots[2].Capacity != 10 {
		t.Errorf("existing slots were modified: capacities = %d, %d, want 10, 10", slots[1].Capacity, slots[2].Capacity)
	}
	if !slots[1].DateTime.Equal(now) || !slots[2].DateTime.Equal(now) {
		t.Errorf("existing slots date_time changed: %v, %v, want %v", slots[1].DateTime, slots[2].DateTime, now)
	}
	if slots[3].SlotIndex != 4 || slots[3].Capacity != 20 || slots[3].MaterialID != nil || slots[3].Amount != 0 || !slots[3].DateTime.Equal(later) {
		t.Errorf("slot 4 = %+v, want empty capacity 20 at %v", slots[3], later)
	}

	// Same slot indexes for another user are independent; duplicates within a
	// single call and calls inside a transaction are idempotent too.
	if err := repo.ProvisionSlots(ctx, userB, []int{1}, 10, now); err != nil {
		t.Fatalf("ProvisionSlots(userB) error: %v", err)
	}
	if err := withTx(t, db, func(txCtx context.Context) error {
		return repo.ProvisionSlots(txCtx, userB, []int{2, 2, 3}, 10, later)
	}); err != nil {
		t.Fatalf("ProvisionSlots(userB, tx) error: %v", err)
	}
	if n := countSlots(t, db, userA); n != 4 {
		t.Errorf("userA slot count = %d, want 4", n)
	}
	if n := countSlots(t, db, userB); n != 3 {
		t.Errorf("userB slot count = %d, want 3", n)
	}

	// Invalid capacity / slot index → Internal and no rows written.
	assertInternal(t, repo.ProvisionSlots(ctx, userA, []int{5}, 15, now))
	assertInternal(t, repo.ProvisionSlots(ctx, userA, []int{5}, 0, now))
	assertInternal(t, repo.ProvisionSlots(ctx, userA, []int{0}, 10, now))
	assertInternal(t, repo.ProvisionSlots(ctx, userA, []int{5, -1}, 10, now))
	if n := countSlots(t, db, userA); n != 4 {
		t.Errorf("userA slot count after invalid provisions = %d, want 4", n)
	}
	if err := repo.ProvisionSlots(ctx, userA, nil, 10, now); err != nil {
		t.Errorf("ProvisionSlots(nil) error: %v", err)
	}
	if n := countSlots(t, db, userA); n != 4 {
		t.Errorf("userA slot count after empty provision = %d, want 4", n)
	}
}

func TestListSlotsOrderingIsolationAndPointerCopy(t *testing.T) {
	db, repo := newTestDB(t)
	ctx := context.Background()
	now := time.Date(2026, 5, 2, 9, 0, 0, 0, time.UTC)

	// User without slots: non-nil empty slice.
	empty, err := repo.ListSlots(ctx, userA)
	if err != nil {
		t.Fatalf("ListSlots(empty) error: %v", err)
	}
	if empty == nil {
		t.Fatal("ListSlots(empty) = nil, want non-nil empty slice")
	}
	if len(empty) != 0 {
		t.Fatalf("len(ListSlots(empty)) = %d, want 0", len(empty))
	}

	// Insert out of order for userA; userB gets its own slot.
	if err := repo.ProvisionSlots(ctx, userA, []int{3, 1, 2}, 10, now); err != nil {
		t.Fatalf("ProvisionSlots(userA) error: %v", err)
	}
	if err := repo.ProvisionSlots(ctx, userB, []int{1}, 10, now); err != nil {
		t.Fatalf("ProvisionSlots(userB) error: %v", err)
	}
	if err := withTx(t, db, func(txCtx context.Context) error {
		return repo.AddToSlots(txCtx, userA, materialW, 4, now)
	}); err != nil {
		t.Fatalf("AddToSlots() error: %v", err)
	}

	slots := listSlots(t, repo, userA)
	if len(slots) != 3 {
		t.Fatalf("len(slots) = %d, want 3", len(slots))
	}
	for i, slot := range slots {
		if slot.SlotIndex != i+1 {
			t.Errorf("slots[%d].SlotIndex = %d, want %d", i, slot.SlotIndex, i+1)
		}
		if slot.UserID != userA {
			t.Errorf("slots[%d].UserID = %d, want %d", i, slot.UserID, userA)
		}
	}
	if slots[0].MaterialID == nil || *slots[0].MaterialID != materialW || slots[0].Amount != 4 {
		t.Errorf("slot 1 = %+v, want material %d amount 4", slots[0], materialW)
	}
	if slots[1].MaterialID != nil || slots[1].Amount != 0 || slots[2].MaterialID != nil || slots[2].Amount != 0 {
		t.Errorf("slots 2,3 = %+v, %+v, want empty", slots[1], slots[2])
	}

	// Mutating the returned pointer must not change later reads (no aliasing).
	*slots[0].MaterialID = 999
	again := listSlots(t, repo, userA)
	if again[0].MaterialID == nil || *again[0].MaterialID != materialW {
		t.Fatalf("ListSlots material after mutating previous result = %v, want %d", again[0].MaterialID, materialW)
	}

	// FindSlotByIndex.
	found, err := repo.FindSlotByIndex(ctx, userA, 1)
	if err != nil {
		t.Fatalf("FindSlotByIndex() error: %v", err)
	}
	if found.UserID != userA || found.SlotIndex != 1 || found.Capacity != 10 || found.MaterialID == nil || *found.MaterialID != materialW || found.Amount != 4 || !found.DateTime.Equal(now) {
		t.Errorf("FindSlotByIndex() = %+v, want user %d slot 1 capacity 10 material %d amount 4 at %v", found, userA, materialW, now)
	}
	_, err = repo.FindSlotByIndex(ctx, userA, 4)
	assertSlotNotFound(t, err)
	_, err = repo.FindSlotByIndex(ctx, userB, 2)
	assertSlotNotFound(t, err)
	_, err = repo.FindSlotByIndex(ctx, 999, 1)
	assertSlotNotFound(t, err)
}

func TestAddToSlotsStacksPartialBeforeOpeningEmptySlots(t *testing.T) {
	db, repo := newTestDB(t)
	t0 := time.Date(2026, 6, 1, 8, 0, 0, 0, time.UTC)
	t1 := t0.Add(time.Minute)
	t2 := t1.Add(time.Minute)
	t3 := t2.Add(time.Minute)
	t4 := t3.Add(time.Minute)
	t5 := t4.Add(time.Minute)
	t6 := t5.Add(time.Minute)
	t7 := t6.Add(time.Minute)
	provision(t, repo, userA, 10, t0)

	add := func(materialID uint, amount int, now time.Time) error {
		return withTx(t, db, func(txCtx context.Context) error {
			return repo.AddToSlots(txCtx, userA, materialID, amount, now)
		})
	}

	// 1. Fresh add opens the first empty slot (slot 1).
	if err := add(materialW, 6, t1); err != nil {
		t.Fatalf("add 1 error: %v", err)
	}
	assertSlot(t, db, userA, 1, 10, ptrUint(materialW), 6, t1)
	assertSlot(t, db, userA, 2, 10, nil, 0, t0)

	// 2. Stacking on the partial slot keeps its date_time.
	if err := add(materialW, 3, t2); err != nil {
		t.Fatalf("add 2 error: %v", err)
	}
	assertSlot(t, db, userA, 1, 10, ptrUint(materialW), 9, t1)
	assertSlot(t, db, userA, 2, 10, nil, 0, t0)

	// 3. 4 more: slot 1 fills to 10 and the overflow opens slot 2; duplicate
	// material across slots appears only because slot 1 is now full.
	if err := add(materialW, 4, t3); err != nil {
		t.Fatalf("add 3 error: %v", err)
	}
	assertSlot(t, db, userA, 1, 10, ptrUint(materialW), 10, t1)
	assertSlot(t, db, userA, 2, 10, ptrUint(materialW), 3, t3)
	assertSlot(t, db, userA, 3, 10, nil, 0, t0)

	// 4. Another material skips occupied slots 1-2 and opens slots 3, 4, 5.
	if err := add(materialD, 25, t4); err != nil {
		t.Fatalf("add 4 error: %v", err)
	}
	assertSlot(t, db, userA, 2, 10, ptrUint(materialW), 3, t3)
	assertSlot(t, db, userA, 3, 10, ptrUint(materialD), 10, t4)
	assertSlot(t, db, userA, 4, 10, ptrUint(materialD), 10, t4)
	assertSlot(t, db, userA, 5, 10, ptrUint(materialD), 5, t4)
	assertSlot(t, db, userA, 6, 10, nil, 0, t0)

	// 5. New materialW goes onto partial matching slot 2 (not empty slot 6) and
	// keeps slot 2's date_time.
	if err := add(materialW, 7, t5); err != nil {
		t.Fatalf("add 5 error: %v", err)
	}
	assertSlot(t, db, userA, 2, 10, ptrUint(materialW), 10, t3)
	assertSlot(t, db, userA, 6, 10, nil, 0, t0)

	// 6. Once every materialW slot is full, the next unit opens slot 6.
	if err := add(materialW, 1, t6); err != nil {
		t.Fatalf("add 6 error: %v", err)
	}
	assertSlot(t, db, userA, 6, 10, ptrUint(materialW), 1, t6)
	assertSlot(t, db, userA, 7, 10, nil, 0, t0)

	// 7. Partial matching slot 5 for materialD takes 3 and keeps its date_time.
	if err := add(materialD, 3, t7); err != nil {
		t.Fatalf("add 7 error: %v", err)
	}
	assertSlot(t, db, userA, 5, 10, ptrUint(materialD), 8, t4)
	assertSlot(t, db, userA, 7, 10, nil, 0, t0)

	if n := countSlots(t, db, userA); n != 10 {
		t.Errorf("slot count = %d, want 10", n)
	}
	if other := listSlots(t, repo, userB); len(other) != 0 {
		t.Errorf("userB slots = %d, want 0 (isolation)", len(other))
	}
}

func TestAddToSlotsRespectsUpgradedCapacity(t *testing.T) {
	db, repo := newTestDB(t)
	now := time.Date(2026, 6, 2, 8, 0, 0, 0, time.UTC)

	if err := repo.ProvisionSlots(context.Background(), userA, []int{1}, 20, now); err != nil {
		t.Fatalf("ProvisionSlots(slot 1, capacity 20) error: %v", err)
	}
	if err := repo.ProvisionSlots(context.Background(), userA, []int{2}, 10, now); err != nil {
		t.Fatalf("ProvisionSlots(slot 2, capacity 10) error: %v", err)
	}
	if err := withTx(t, db, func(txCtx context.Context) error {
		return repo.AddToSlots(txCtx, userA, materialW, 25, now)
	}); err != nil {
		t.Fatalf("AddToSlots(25) error: %v", err)
	}
	assertSlot(t, db, userA, 1, 20, ptrUint(materialW), 20, now)
	assertSlot(t, db, userA, 2, 10, ptrUint(materialW), 5, now)
}

func TestAddToSlotsInsufficientWritesNothing(t *testing.T) {
	db, repo := newTestDB(t)
	t0 := time.Date(2026, 6, 3, 8, 0, 0, 0, time.UTC)
	t1 := t0.Add(time.Hour)
	seedSlot(t, db, userA, 1, 10, ptrUint(materialW), 5, t0)
	seedSlot(t, db, userA, 2, 10, ptrUint(materialD), 4, t0)
	seedSlot(t, db, userA, 3, 10, ptrUint(materialX), 10, t0)
	provision(t, repo, userB, 3, t0)

	before := listSlots(t, repo, userA)
	// materialW has only 5 free units in slot 1 and there are no empty slots.
	err := withTx(t, db, func(txCtx context.Context) error {
		return repo.AddToSlots(txCtx, userA, materialW, 20, t1)
	})
	assertInventoryFull(t, err)
	assertSlotsEqual(t, listSlots(t, repo, userA), before)

	// User with no slots at all.
	err = withTx(t, db, func(txCtx context.Context) error {
		return repo.AddToSlots(txCtx, userC, materialW, 1, t1)
	})
	assertInventoryFull(t, err)
	if n := countSlots(t, db, userC); n != 0 {
		t.Errorf("userC slot count = %d, want 0", n)
	}

	// Inside one caller tx, a successful AddToSlots followed by an
	// inventory-full failure rolls the first add back completely.
	err = withTx(t, db, func(txCtx context.Context) error {
		if err := repo.AddToSlots(txCtx, userB, materialW, 3, t1); err != nil {
			return err
		}
		return repo.AddToSlots(txCtx, userB, materialD, 35, t1) // only 2 empty slots (20) left
	})
	assertInventoryFull(t, err)
	for _, slot := range listSlots(t, repo, userB) {
		if slot.MaterialID != nil || slot.Amount != 0 {
			t.Errorf("userB slot %d after rollback = %+v, want empty", slot.SlotIndex, slot)
		}
	}
	// userA was never modified by the rejected add.
	assertSlotsEqual(t, listSlots(t, repo, userA), before)
}

func TestAddToSlotsValidationAndTxGuard(t *testing.T) {
	db, repo := newTestDB(t)
	t0 := time.Date(2026, 6, 4, 8, 0, 0, 0, time.UTC)
	now := t0.Add(time.Hour)
	provision(t, repo, userA, 3, t0)

	// Must refuse outside a transaction.
	assertInternal(t, repo.AddToSlots(context.Background(), userA, materialW, 1, now))

	// Inside a transaction: non-positive amount / zero material id → Internal.
	for _, tc := range []struct {
		materialID uint
		amount     int
	}{
		{materialW, 0},
		{materialW, -1},
		{0, 1},
		{0, 0},
	} {
		err := withTx(t, db, func(txCtx context.Context) error {
			return repo.AddToSlots(txCtx, userA, tc.materialID, tc.amount, now)
		})
		assertInternal(t, err)
	}

	// Nothing was written or modified.
	slots := listSlots(t, repo, userA)
	if len(slots) != 3 {
		t.Fatalf("len(slots) = %d, want 3", len(slots))
	}
	for _, slot := range slots {
		if slot.MaterialID != nil || slot.Amount != 0 || !slot.DateTime.Equal(t0) {
			t.Errorf("slot %d = %+v, want untouched empty slot at %v", slot.SlotIndex, slot, t0)
		}
	}
}

func TestAddToSlotsLeavesOverfullLegacySlotFrozen(t *testing.T) {
	db, repo := newTestDB(t)
	t0 := time.Date(2026, 6, 5, 8, 0, 0, 0, time.UTC)
	t1 := t0.Add(time.Hour)
	t2 := t1.Add(time.Hour)
	seedSlot(t, db, userA, 1, 10, ptrUint(materialW), 35, t0) // overfull legacy slot (frozen for adds)
	seedSlot(t, db, userA, 2, 10, nil, 0, t0)                 // empty
	seedSlot(t, db, userA, 3, 10, ptrUint(materialD), 25, t0) // overfull other material, occupied

	// Adding materialW skips overfull slot 1 and opens empty slot 2.
	if err := withTx(t, db, func(txCtx context.Context) error {
		return repo.AddToSlots(txCtx, userA, materialW, 4, t1)
	}); err != nil {
		t.Fatalf("AddToSlots(4) error: %v", err)
	}
	assertSlot(t, db, userA, 1, 10, ptrUint(materialW), 35, t0)
	assertSlot(t, db, userA, 2, 10, ptrUint(materialW), 4, t1)
	assertSlot(t, db, userA, 3, 10, ptrUint(materialD), 25, t0)

	// 20 more: slot 2 could take 6 but then no empty slot remains → 409 and no
	// writes (slot 2 stays at 4; slot 1 stays frozen).
	err := withTx(t, db, func(txCtx context.Context) error {
		return repo.AddToSlots(txCtx, userA, materialW, 20, t1)
	})
	assertInventoryFull(t, err)
	assertSlot(t, db, userA, 1, 10, ptrUint(materialW), 35, t0)
	assertSlot(t, db, userA, 2, 10, ptrUint(materialW), 4, t1)
	assertSlot(t, db, userA, 3, 10, ptrUint(materialD), 25, t0)

	// Consume 5 of materialW: highest slot_index first → slot 2 (4) is emptied,
	// then 1 unit comes from overfull slot 1 (35 → 34).
	if err := withTx(t, db, func(txCtx context.Context) error {
		return repo.ConsumeFromSlots(txCtx, userA, materialW, 5)
	}); err != nil {
		t.Fatalf("ConsumeFromSlots(5) error: %v", err)
	}
	assertSlot(t, db, userA, 1, 10, ptrUint(materialW), 34, t0)
	assertSlot(t, db, userA, 2, 10, nil, 0, t1) // emptied, slot_index/capacity/date_time kept
	assertSlot(t, db, userA, 3, 10, ptrUint(materialD), 25, t0)

	// IsLegacyOverfull helper reflects amount > capacity.
	slots := listSlots(t, repo, userA)
	if len(slots) != 3 || !slots[0].IsLegacyOverfull() || slots[1].IsLegacyOverfull() || !slots[2].IsLegacyOverfull() {
		t.Errorf("IsLegacyOverfull flags = [%v, %v, %v], want [true, false, true]",
			slots[0].IsLegacyOverfull(), slots[1].IsLegacyOverfull(), slots[2].IsLegacyOverfull())
	}

	// Slot 1 is still overfull (34 >= capacity 10), so a new add opens the
	// emptied slot 2 instead of touching slot 1.
	if err := withTx(t, db, func(txCtx context.Context) error {
		return repo.AddToSlots(txCtx, userA, materialW, 7, t2)
	}); err != nil {
		t.Fatalf("AddToSlots(7) error: %v", err)
	}
	assertSlot(t, db, userA, 1, 10, ptrUint(materialW), 34, t0)
	assertSlot(t, db, userA, 2, 10, ptrUint(materialW), 7, t2)

	// Stacking on partial slot 2 fills it to 10 without touching slot 1.
	if err := withTx(t, db, func(txCtx context.Context) error {
		return repo.AddToSlots(txCtx, userA, materialW, 3, t2)
	}); err != nil {
		t.Fatalf("AddToSlots(3) error: %v", err)
	}
	assertSlot(t, db, userA, 1, 10, ptrUint(materialW), 34, t0)
	assertSlot(t, db, userA, 2, 10, ptrUint(materialW), 10, t2)
}

func TestConsumeFromSlotsDrainsHighestSlotFirst(t *testing.T) {
	db, repo := newTestDB(t)
	t0 := time.Date(2026, 6, 6, 8, 0, 0, 0, time.UTC)
	seedSlot(t, db, userA, 1, 10, ptrUint(materialW), 10, t0)
	seedSlot(t, db, userA, 2, 10, ptrUint(materialW), 7, t0)
	seedSlot(t, db, userA, 3, 10, ptrUint(materialW), 4, t0)
	seedSlot(t, db, userA, 4, 10, ptrUint(materialD), 5, t0)
	seedSlot(t, db, userA, 5, 10, nil, 0, t0)

	consume := func(userID, materialID uint, amount int) error {
		return withTx(t, db, func(txCtx context.Context) error {
			return repo.ConsumeFromSlots(txCtx, userID, materialID, amount)
		})
	}

	// Consume 6 of materialW: slot 3 (4) is cleared, slot 2 drops 7 → 5.
	if err := consume(userA, materialW, 6); err != nil {
		t.Fatalf("consume 6 error: %v", err)
	}
	assertSlot(t, db, userA, 3, 10, nil, 0, t0) // emptied, date_time/kept slot kept
	assertSlot(t, db, userA, 2, 10, ptrUint(materialW), 5, t0)
	assertSlot(t, db, userA, 1, 10, ptrUint(materialW), 10, t0)
	assertSlot(t, db, userA, 4, 10, ptrUint(materialD), 5, t0)
	assertSlot(t, db, userA, 5, 10, nil, 0, t0)

	// Exact consume clears slot 2 without deleting the row.
	if err := consume(userA, materialW, 5); err != nil {
		t.Fatalf("consume 5 error: %v", err)
	}
	assertSlot(t, db, userA, 2, 10, nil, 0, t0)
	assertSlot(t, db, userA, 1, 10, ptrUint(materialW), 10, t0)

	// Exact consume of the last slot empties it too.
	if err := consume(userA, materialW, 10); err != nil {
		t.Fatalf("consume 10 error: %v", err)
	}
	assertSlot(t, db, userA, 1, 10, nil, 0, t0)

	// No materialW remains: insufficient items and nothing changes.
	assertInsufficient(t, consume(userA, materialW, 1))
	if n := countSlots(t, db, userA); n != 5 {
		t.Errorf("slot count = %d, want 5 (rows are never deleted)", n)
	}

	// Partial then shortfall on another material.
	if err := consume(userA, materialD, 2); err != nil {
		t.Fatalf("consume materialD 2 error: %v", err)
	}
	assertSlot(t, db, userA, 4, 10, ptrUint(materialD), 3, t0)
	assertInsufficient(t, consume(userA, materialD, 4))
	assertSlot(t, db, userA, 4, 10, ptrUint(materialD), 3, t0)

	// Material with no rows, and another user.
	assertInsufficient(t, consume(userA, 99, 1))
	assertInsufficient(t, consume(userB, materialD, 1))
	if n := countSlots(t, db, userA); n != 5 {
		t.Errorf("slot count = %d, want 5", n)
	}
}

func TestConsumeFromSlotsShortfallWritesNothingAndRollsBack(t *testing.T) {
	db, repo := newTestDB(t)
	t0 := time.Date(2026, 6, 7, 8, 0, 0, 0, time.UTC)
	seedSlot(t, db, userA, 1, 10, ptrUint(materialW), 3, t0)
	seedSlot(t, db, userA, 2, 10, ptrUint(materialW), 2, t0)
	seedSlot(t, db, userA, 3, 10, ptrUint(materialD), 10, t0)

	before := listSlots(t, repo, userA)
	// Total materialW is 5 < 6: multi-slot shortfall writes nothing.
	err := withTx(t, db, func(txCtx context.Context) error {
		return repo.ConsumeFromSlots(txCtx, userA, materialW, 6)
	})
	assertInsufficient(t, err)
	assertSlotsEqual(t, listSlots(t, repo, userA), before)

	// Consuming exactly the multi-slot total drains both slots.
	if err := withTx(t, db, func(txCtx context.Context) error {
		return repo.ConsumeFromSlots(txCtx, userA, materialW, 5)
	}); err != nil {
		t.Fatalf("consume 5 error: %v", err)
	}
	assertSlot(t, db, userA, 2, 10, nil, 0, t0)
	assertSlot(t, db, userA, 1, 10, nil, 0, t0)
	assertSlot(t, db, userA, 3, 10, ptrUint(materialD), 10, t0)

	// A later failure in the same caller tx rolls back an earlier successful consume.
	err = withTx(t, db, func(txCtx context.Context) error {
		if err := repo.ConsumeFromSlots(txCtx, userA, materialD, 5); err != nil {
			return err
		}
		return repo.ConsumeFromSlots(txCtx, userA, materialW, 1) // no materialW left
	})
	assertInsufficient(t, err)
	assertSlot(t, db, userA, 3, 10, ptrUint(materialD), 10, t0)
}

func TestConsumeFromSlotsValidationAndTxGuard(t *testing.T) {
	db, repo := newTestDB(t)
	t0 := time.Date(2026, 6, 8, 8, 0, 0, 0, time.UTC)
	seedSlot(t, db, userA, 1, 10, ptrUint(materialW), 5, t0)

	// Must refuse outside a transaction.
	assertInternal(t, repo.ConsumeFromSlots(context.Background(), userA, materialW, 1))

	// Inside a transaction: non-positive amount → Internal, nothing changes.
	for _, amount := range []int{0, -1, -50} {
		err := withTx(t, db, func(txCtx context.Context) error {
			return repo.ConsumeFromSlots(txCtx, userA, materialW, amount)
		})
		assertInternal(t, err)
	}
	assertSlot(t, db, userA, 1, 10, ptrUint(materialW), 5, t0)
}

func TestCountSlots(t *testing.T) {
	db, repo := newTestDB(t)
	ctx := context.Background()
	t0 := time.Date(2026, 6, 9, 8, 0, 0, 0, time.UTC)
	t1 := t0.Add(time.Hour)

	if n, err := repo.CountSlots(ctx, userA); err != nil || n != 0 {
		t.Fatalf("CountSlots(empty) = (%d, %v), want (0, nil)", n, err)
	}
	provision(t, repo, userA, 10, t0)
	provision(t, repo, userB, 4, t0)

	if n, err := repo.CountSlots(ctx, userA); err != nil || n != 10 {
		t.Fatalf("CountSlots(userA) = (%d, %v), want (10, nil)", n, err)
	}
	if n, err := repo.CountSlots(ctx, userB); err != nil || n != 4 {
		t.Fatalf("CountSlots(userB) = (%d, %v), want (4, nil)", n, err)
	}
	if n, err := repo.CountSlots(ctx, 999); err != nil || n != 0 {
		t.Fatalf("CountSlots(unknown) = (%d, %v), want (0, nil)", n, err)
	}

	// Consuming a slot to empty keeps it counted (rows are not deleted).
	if err := withTx(t, db, func(txCtx context.Context) error {
		if err := repo.AddToSlots(txCtx, userA, materialW, 3, t1); err != nil {
			return err
		}
		return repo.ConsumeFromSlots(txCtx, userA, materialW, 3)
	}); err != nil {
		t.Fatalf("add+consume error: %v", err)
	}
	if n, err := repo.CountSlots(ctx, userA); err != nil || n != 10 {
		t.Fatalf("CountSlots(userA) after consume = (%d, %v), want (10, nil)", n, err)
	}

	// CountSlots inside a tx sees that tx's uncommitted appended rows.
	if err := withTx(t, db, func(txCtx context.Context) error {
		if err := repo.AppendShelf(txCtx, userA, 10, t1); err != nil {
			return err
		}
		n, err := repo.CountSlots(txCtx, userA)
		if err != nil {
			return err
		}
		if n != 20 {
			t.Errorf("CountSlots inside tx = %d, want 20", n)
		}
		return nil
	}); err != nil {
		t.Fatalf("AppendShelf tx error: %v", err)
	}
	if n, err := repo.CountSlots(ctx, userA); err != nil || n != 20 {
		t.Fatalf("CountSlots(userA) after shelf = (%d, %v), want (20, nil)", n, err)
	}
}

func TestAppendShelfAppendsCapacityTenSlots(t *testing.T) {
	db, repo := newTestDB(t)
	t0 := time.Date(2026, 6, 10, 8, 0, 0, 0, time.UTC)
	t1 := t0.Add(time.Hour)
	now := t0.Add(2 * time.Hour)
	provision(t, repo, userA, 10, t0)
	if err := withTx(t, db, func(txCtx context.Context) error {
		return repo.AddToSlots(txCtx, userA, materialW, 14, t1)
	}); err != nil {
		t.Fatalf("seed AddToSlots() error: %v", err)
	}

	if err := withTx(t, db, func(txCtx context.Context) error {
		return repo.AppendShelf(txCtx, userA, 10, now)
	}); err != nil {
		t.Fatalf("AppendShelf() error: %v", err)
	}
	slots := listSlots(t, repo, userA)
	if len(slots) != 20 {
		t.Fatalf("len(slots) after shelf = %d, want 20", len(slots))
	}
	for i, slot := range slots {
		if slot.SlotIndex != i+1 {
			t.Errorf("slots[%d].SlotIndex = %d, want %d", i, slot.SlotIndex, i+1)
		}
	}
	// Existing slots 1..10 are untouched.
	assertSlot(t, db, userA, 1, 10, ptrUint(materialW), 10, t1)
	assertSlot(t, db, userA, 2, 10, ptrUint(materialW), 4, t1)
	for idx := 3; idx <= 10; idx++ {
		assertSlot(t, db, userA, idx, 10, nil, 0, t0)
	}
	// New slots 11..20 are empty, capacity 10, date_time = now.
	for idx := 11; idx <= 20; idx++ {
		assertSlot(t, db, userA, idx, 10, nil, 0, now)
	}
	if slots[10].SlotIndex != 11 || slots[19].SlotIndex != 20 {
		t.Errorf("new slot range = %d..%d, want 11..20", slots[10].SlotIndex, slots[19].SlotIndex)
	}

	// A second shelf appends 21..30.
	now2 := now.Add(time.Hour)
	if err := withTx(t, db, func(txCtx context.Context) error {
		return repo.AppendShelf(txCtx, userA, 10, now2)
	}); err != nil {
		t.Fatalf("second AppendShelf() error: %v", err)
	}
	slots = listSlots(t, repo, userA)
	if len(slots) != 30 {
		t.Fatalf("len(slots) after second shelf = %d, want 30", len(slots))
	}
	for idx := 21; idx <= 30; idx++ {
		assertSlot(t, db, userA, idx, 10, nil, 0, now2)
	}
	assertSlot(t, db, userA, 11, 10, nil, 0, now)

	// A third shelf appends 31..40 (final 4th shelf).
	now3 := now2.Add(time.Hour)
	if err := withTx(t, db, func(txCtx context.Context) error {
		return repo.AppendShelf(txCtx, userA, 10, now3)
	}); err != nil {
		t.Fatalf("third AppendShelf() error: %v", err)
	}
	slots = listSlots(t, repo, userA)
	if len(slots) != 40 {
		t.Fatalf("len(slots) after third shelf = %d, want 40", len(slots))
	}
	for i, slot := range slots {
		if slot.SlotIndex != i+1 {
			t.Errorf("slots[%d].SlotIndex after third shelf = %d, want %d", i, slot.SlotIndex, i+1)
		}
	}
	for idx := 31; idx <= 40; idx++ {
		assertSlot(t, db, userA, idx, 10, nil, 0, now3)
	}
	// Earlier shelves keep their own timestamps and contents.
	assertSlot(t, db, userA, 1, 10, ptrUint(materialW), 10, t1)
	assertSlot(t, db, userA, 11, 10, nil, 0, now)
	assertSlot(t, db, userA, 21, 10, nil, 0, now2)
	if slots[30].SlotIndex != 31 || slots[39].SlotIndex != 40 {
		t.Errorf("third shelf slot range = %d..%d, want 31..40", slots[30].SlotIndex, slots[39].SlotIndex)
	}

	// A user with no slots gets 1..10; other users are unaffected.
	if err := withTx(t, db, func(txCtx context.Context) error {
		return repo.AppendShelf(txCtx, userB, 10, now)
	}); err != nil {
		t.Fatalf("AppendShelf(userB) error: %v", err)
	}
	assertSlot(t, db, userB, 1, 10, nil, 0, now)
	assertSlot(t, db, userB, 10, 10, nil, 0, now)
	if n := countSlots(t, db, userB); n != 10 {
		t.Errorf("userB slot count = %d, want 10", n)
	}
	if n := countSlots(t, db, userA); n != 40 {
		t.Errorf("userA slot count = %d, want 40", n)
	}
}

func TestAppendShelfTxGuardValidationAndDuplicate(t *testing.T) {
	db, repo := newTestDB(t)
	t0 := time.Date(2026, 6, 11, 8, 0, 0, 0, time.UTC)
	t1 := t0.Add(time.Hour)
	provision(t, repo, userA, 10, t0)

	// Must refuse outside a transaction.
	assertInternal(t, repo.AppendShelf(context.Background(), userA, 10, t1))
	if n := countSlots(t, db, userA); n != 10 {
		t.Fatalf("slot count after non-tx AppendShelf = %d, want 10", n)
	}

	// Non-positive count inside a transaction → Internal, no rows.
	for _, count := range []int{0, -1, -10} {
		err := withTx(t, db, func(txCtx context.Context) error {
			return repo.AppendShelf(txCtx, userA, count, t1)
		})
		assertInternal(t, err)
	}
	if n := countSlots(t, db, userA); n != 10 {
		t.Fatalf("slot count after invalid counts = %d, want 10", n)
	}

	// A gap in numbering makes the next appended index collide: duplicate →
	// Internal and the whole batch is rolled back (no later index inserted).
	seedSlot(t, db, userB, 1, 10, nil, 0, t0)
	seedSlot(t, db, userB, 3, 10, nil, 0, t0) // CountSlots = 2 → next index 3 collides
	err := withTx(t, db, func(txCtx context.Context) error {
		return repo.AppendShelf(txCtx, userB, 1, t1)
	})
	assertInternal(t, err)
	if n := countSlots(t, db, userB); n != 2 {
		t.Fatalf("slot count after duplicate append = %d, want 2", n)
	}
	err = withTx(t, db, func(txCtx context.Context) error {
		return repo.AppendShelf(txCtx, userB, 2, t1) // 3 collides, 4 must not persist
	})
	assertInternal(t, err)
	if n := countSlots(t, db, userB); n != 2 {
		t.Fatalf("slot count after batched duplicate append = %d, want 2", n)
	}
}

func TestUpgradeSlot(t *testing.T) {
	db, repo := newTestDB(t)
	t0 := time.Date(2026, 6, 12, 8, 0, 0, 0, time.UTC)
	seedSlot(t, db, userA, 1, 10, nil, 0, t0)                 // empty
	seedSlot(t, db, userA, 2, 10, ptrUint(materialW), 4, t0)  // partial
	seedSlot(t, db, userA, 3, 10, ptrUint(materialD), 25, t0) // overfull legacy
	seedSlot(t, db, userB, 1, 10, ptrUint(materialW), 1, t0)  // other user's slot

	upgrade := func(userID uint, slotIndex int) error {
		return withTx(t, db, func(txCtx context.Context) error {
			return repo.UpgradeSlot(txCtx, userID, slotIndex)
		})
	}

	// Must refuse outside a transaction.
	assertInternal(t, repo.UpgradeSlot(context.Background(), userA, 1))

	// Missing slot → 404 slot not found (foreign user's slot indexes do not exist for userA).
	assertSlotNotFound(t, upgrade(userA, 99))
	assertSlotNotFound(t, upgrade(userA, 4))
	assertSlotNotFound(t, upgrade(userC, 1))
	assertSlot(t, db, userA, 1, 10, nil, 0, t0)

	// Empty slot may be upgraded; other slots are untouched.
	if err := upgrade(userA, 1); err != nil {
		t.Fatalf("UpgradeSlot(empty) error: %v", err)
	}
	assertSlot(t, db, userA, 1, 20, nil, 0, t0)
	assertSlot(t, db, userA, 2, 10, ptrUint(materialW), 4, t0)
	assertSlot(t, db, userA, 3, 10, ptrUint(materialD), 25, t0)

	// Partial slot may be upgraded; material, amount and date_time are unchanged.
	if err := upgrade(userA, 2); err != nil {
		t.Fatalf("UpgradeSlot(partial) error: %v", err)
	}
	assertSlot(t, db, userA, 2, 20, ptrUint(materialW), 4, t0)

	// Overfull legacy slot may be upgraded; amount is kept (still overfull vs 20).
	if err := upgrade(userA, 3); err != nil {
		t.Fatalf("UpgradeSlot(overfull) error: %v", err)
	}
	assertSlot(t, db, userA, 3, 20, ptrUint(materialD), 25, t0)

	// Repeating the upgrade on each slot → 409 slot already upgraded; capacity stays 20.
	for _, idx := range []int{1, 2, 3} {
		assertAlreadyUpgraded(t, upgrade(userA, idx))
	}
	assertSlot(t, db, userA, 1, 20, nil, 0, t0)
	assertSlot(t, db, userA, 2, 20, ptrUint(materialW), 4, t0)
	assertSlot(t, db, userA, 3, 20, ptrUint(materialD), 25, t0)

	// Other user's slot is unaffected.
	assertSlot(t, db, userB, 1, 10, ptrUint(materialW), 1, t0)

	// FindSlotByIndex returns the upgraded overfull slot.
	slot, err := repo.FindSlotByIndex(context.Background(), userA, 3)
	if err != nil {
		t.Fatalf("FindSlotByIndex() error: %v", err)
	}
	if slot.Capacity != 20 || slot.Amount != 25 || slot.MaterialID == nil || *slot.MaterialID != materialD || !slot.IsLegacyOverfull() {
		t.Errorf("FindSlotByIndex(userA, 3) = %+v, want capacity 20, amount 25, material %d, overfull", slot, materialD)
	}

	// Capacity 20 accepts up to 20 units: slot 2 holds 4, adding 16 fills it.
	if err := withTx(t, db, func(txCtx context.Context) error {
		return repo.AddToSlots(txCtx, userA, materialW, 16, t0)
	}); err != nil {
		t.Fatalf("AddToSlots into upgraded slot error: %v", err)
	}
	assertSlot(t, db, userA, 2, 20, ptrUint(materialW), 20, t0)

	// If the caller's transaction fails after the upgrade (for example the
	// balance debit), the upgrade is rolled back.
	seedSlot(t, db, userC, 1, 10, nil, 0, t0)
	err = withTx(t, db, func(txCtx context.Context) error {
		if err := repo.UpgradeSlot(txCtx, userC, 1); err != nil {
			return err
		}
		return apperr.Conflict(lang.ErrorInsufficientBalance, lang.MessageInsufficientBalance)
	})
	assertAppErr(t, err, apperr.KindConflict, lang.ErrorInsufficientBalance, lang.MessageInsufficientBalance)
	assertSlot(t, db, userC, 1, 10, nil, 0, t0)
}

// TestLegacyInventoryModelUnchanged pins the legacy archive model and table so
// migration and archive fixtures keep working unchanged.
func TestLegacyInventoryModelUnchanged(t *testing.T) {
	path := filepath.Join(t.TempDir(), "legacy.db")
	db, err := dbsqlite.New(path)
	if err != nil {
		t.Fatalf("sqlite.New(%q) error: %v", path, err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Errorf("db.Close() error: %v", err)
		}
	})
	if err := db.DB().AutoMigrate(&inventorysqlite.Inventory{}); err != nil {
		t.Fatalf("AutoMigrate(Inventory) error: %v", err)
	}

	if got := (inventorysqlite.Inventory{}).TableName(); got != "inventory" {
		t.Errorf("Inventory.TableName() = %q, want %q", got, "inventory")
	}
	if got := (inventorysqlite.InventorySlot{}).TableName(); got != "inventory_slots" {
		t.Errorf("InventorySlot.TableName() = %q, want %q", got, "inventory_slots")
	}

	// The legacy archive must not create a UNIQUE index on (user_id, material_id):
	// old databases may contain duplicate archive rows and AutoMigrate must not
	// fail trying to enforce uniqueness. Plain indexes remain.
	var uniqueIndexCount int64
	if err := db.DB().Raw("SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name = 'idx_inventory_user_material'").Scan(&uniqueIndexCount).Error; err != nil {
		t.Fatalf("query sqlite_master index error: %v", err)
	}
	if uniqueIndexCount != 0 {
		t.Errorf("legacy archive created idx_inventory_user_material %d times, want 0", uniqueIndexCount)
	}
	for _, indexName := range []string{"idx_inventory_user_id", "idx_inventory_material_id"} {
		var indexSQL sql.NullString
		if err := db.DB().Raw("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = ?", indexName).Row().Scan(&indexSQL); err != nil {
			t.Fatalf("query sqlite_master index %s error: %v", indexName, err)
		}
		if !indexSQL.Valid || indexSQL.String == "" {
			t.Errorf("legacy plain index %s missing after AutoMigrate", indexName)
		}
	}

	now := time.Date(2026, 6, 13, 8, 0, 0, 0, time.UTC)
	first := inventorysqlite.Inventory{UserID: userA, MaterialID: materialW, Amount: 2, DateTime: now}
	if err := db.DB().Create(&first).Error; err != nil {
		t.Fatalf("insert legacy inventory row error: %v", err)
	}
	if first.ID == 0 {
		t.Error("legacy inventory row ID = 0, want auto-assigned id")
	}
	dup := inventorysqlite.Inventory{UserID: userA, MaterialID: materialW, Amount: 3, DateTime: now}
	if err := db.DB().Create(&dup).Error; err != nil {
		t.Fatalf("duplicate legacy (user_id, material_id) insert error = %v, want nil", err)
	}
	bad := inventorysqlite.Inventory{UserID: userA, MaterialID: materialD, Amount: 0, DateTime: now}
	if err := db.DB().Create(&bad).Error; err == nil {
		t.Error("legacy inventory insert with amount 0 succeeded, want CHECK constraint error")
	}
}
