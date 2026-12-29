package migration_test

import (
	"context"
	"database/sql"
	"reflect"
	"sort"
	"testing"

	"chem-factory/internal/migration"
	dbsqlite "chem-factory/utils/sqlite"
)

// TestRunAllowsDuplicateLegacyInventoryPairs is the F-GP-03 regression test:
// a legacy database whose archive `inventory` table holds duplicate
// (user_id, material_id) rows must migrate without AutoMigrate trying to
// create a UNIQUE index that fails on the duplicate data.
func TestRunAllowsDuplicateLegacyInventoryPairs(t *testing.T) {
	db := newTestDB(t)
	ctx := context.Background()

	createLegacySchema(t, db)

	// The old schema has no unique index on inventory; duplicate archive pairs
	// are valid legacy data (same user + same material as two separate stacks).
	execSQL(t, db, "INSERT INTO users (id, username, password, balance, xp, level) VALUES (1, 'legacy-user', 'hash-1', 100, 0, 1)")
	execSQL(t, db,
		"INSERT INTO inventory (id, user_id, material_id, amount, date_time) VALUES (10, 1, 7, 2, ?), (11, 1, 7, 5, ?)",
		"2026-12-21 14:18:38.22588+03:30", "2026-12-21 14:18:39.343146+03:30")

	if got := countRows(t, db, "inventory"); got != 2 {
		t.Fatalf("precondition inventory rows = %d, want 2", got)
	}
	if indexExists(t, db, "idx_inventory_user_material") {
		t.Fatal("precondition: legacy fixture unexpectedly has idx_inventory_user_material")
	}

	if err := migration.Run(ctx, db); err != nil {
		t.Fatalf("Run() on legacy DB with duplicate inventory pairs error: %v", err)
	}

	// Fresh migrated schema must not create the legacy unique index; plain
	// legacy indexes remain.
	if indexExists(t, db, "idx_inventory_user_material") {
		t.Error("fresh migrated DB created idx_inventory_user_material, want absent")
	}
	for _, name := range []string{"idx_inventory_user_id", "idx_inventory_material_id", "idx_market_user_material", "idx_materials_ingredients"} {
		if !indexExists(t, db, name) {
			t.Errorf("expected index %s missing after migration", name)
		}
	}

	// The archive rows themselves are preserved untouched (still 2 rows).
	assertLegacyInventoryRows(t, db, []legacyArchiveRow{
		{ID: 10, UserID: 1, MaterialID: 7, Amount: 2},
		{ID: 11, UserID: 1, MaterialID: 7, Amount: 5},
	})

	// B4 reads legacy rows ordered by material_id ASC and gives every row its
	// own slot: two duplicate material 7 rows occupy slots 1 and 2 with their
	// amounts unchanged, and slots 3..10 stay empty.
	slots := readSlotRows(t, db, 1)
	if len(slots) != 10 {
		t.Fatalf("user 1 inventory_slots len = %d, want 10", len(slots))
	}
	for _, slotIndex := range []int{1, 2} {
		got := slots[slotIndex-1]
		if got.SlotIndex != slotIndex || got.Capacity != 10 || got.MaterialID == nil || *got.MaterialID != 7 {
			t.Errorf("slot %d = %+v, want capacity 10 with material 7", slotIndex, got)
		}
	}
	gotAmounts := []int{slots[0].Amount, slots[1].Amount}
	sort.Ints(gotAmounts)
	if !reflect.DeepEqual(gotAmounts, []int{2, 5}) {
		t.Errorf("slots 1-2 amounts = %v, want [2 5] (both duplicate rows preserved)", gotAmounts)
	}
	for _, got := range slots[2:] {
		if got.MaterialID != nil || got.Amount != 0 {
			t.Errorf("slot %d = %+v, want empty", got.SlotIndex, got)
		}
	}
	assertIntegrityOK(t, db)

	// Second run is a schema and data no-op.
	schemaAfterFirst := schemaSnapshot(t, db)
	dataAfterFirst := dataSnapshot(t, db)
	if err := migration.Run(ctx, db); err != nil {
		t.Fatalf("second Run() error: %v", err)
	}
	if got := schemaSnapshot(t, db); got != schemaAfterFirst {
		t.Errorf("schema changed on second Run:\nbefore:\n%s\nafter:\n%s", schemaAfterFirst, got)
	}
	if got := dataSnapshot(t, db); got != dataAfterFirst {
		t.Errorf("data changed on second Run:\nbefore:\n%s\nafter:\n%s", dataAfterFirst, got)
	}
}

// TestRunPreservesExistingLegacyInventoryUniqueIndex proves migration is
// additive: a database that already has the old idx_inventory_user_material
// UNIQUE index keeps it (migration never drops indexes), and a second run is
// still a no-op.
func TestRunPreservesExistingLegacyInventoryUniqueIndex(t *testing.T) {
	db := newTestDB(t)
	ctx := context.Background()

	createLegacySchema(t, db)
	const indexSQL = "CREATE UNIQUE INDEX `idx_inventory_user_material` ON `inventory`(`user_id`,`material_id`)"
	execSQL(t, db, indexSQL)
	execSQL(t, db, "INSERT INTO users (id, username, password, balance, xp, level) VALUES (2, 'indexed-user', 'hash-2', 100, 0, 1)")
	execSQL(t, db,
		"INSERT INTO inventory (id, user_id, material_id, amount, date_time) VALUES (3, 2, 4, 1, ?), (4, 2, 5, 1, ?)",
		baselineInventoryTimeWarmAir, baselineInventoryTimePaper)

	if err := migration.Run(ctx, db); err != nil {
		t.Fatalf("Run() on legacy DB with existing inventory unique index error: %v", err)
	}

	// The pre-existing unique index is preserved byte-for-byte.
	var gotIndexSQL sql.NullString
	err := db.DB().Raw("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'idx_inventory_user_material'").Row().Scan(&gotIndexSQL)
	if err != nil {
		t.Fatalf("query existing legacy unique index: %v", err)
	}
	if !gotIndexSQL.Valid || gotIndexSQL.String != indexSQL {
		t.Fatalf("existing legacy unique index SQL = %q, want %q", gotIndexSQL.String, indexSQL)
	}
	// It still enforces uniqueness for an already-indexed database.
	if err := execSQLErr(db, "INSERT INTO inventory (user_id, material_id, amount) VALUES (2, 4, 1)"); err == nil {
		t.Error("duplicate insert into already-indexed legacy inventory succeeded, want unique error")
	}

	// B4 still backfills the legacy rows into slots (material ascending).
	slots := readSlotRows(t, db, 2)
	if len(slots) != 10 {
		t.Fatalf("user 2 inventory_slots len = %d, want 10", len(slots))
	}
	if slots[0].MaterialID == nil || *slots[0].MaterialID != 4 || slots[0].Amount != 1 ||
		slots[1].MaterialID == nil || *slots[1].MaterialID != 5 || slots[1].Amount != 1 {
		t.Errorf("user 2 slots 1-2 = %+v / %+v, want material 4 then material 5 amount 1", slots[0], slots[1])
	}

	// Idempotent second run, including the preserved index.
	schemaAfterFirst := schemaSnapshot(t, db)
	dataAfterFirst := dataSnapshot(t, db)
	if err := migration.Run(ctx, db); err != nil {
		t.Fatalf("second Run() error: %v", err)
	}
	if got := schemaSnapshot(t, db); got != schemaAfterFirst {
		t.Errorf("schema changed on second Run:\nbefore:\n%s\nafter:\n%s", schemaAfterFirst, got)
	}
	if got := dataSnapshot(t, db); got != dataAfterFirst {
		t.Errorf("data changed on second Run:\nbefore:\n%s\nafter:\n%s", dataAfterFirst, got)
	}
	if !indexExists(t, db, "idx_inventory_user_material") {
		t.Error("second Run() dropped pre-existing idx_inventory_user_material")
	}
	assertIntegrityOK(t, db)
}

type legacyArchiveRow struct {
	ID         uint
	UserID     uint
	MaterialID uint
	Amount     int
}

func assertLegacyInventoryRows(t *testing.T, db *dbsqlite.Database, want []legacyArchiveRow) {
	t.Helper()
	var got []legacyArchiveRow
	if err := db.DB().Raw("SELECT id, user_id, material_id, amount FROM inventory ORDER BY id ASC").Scan(&got).Error; err != nil {
		t.Fatalf("read legacy inventory archive: %v", err)
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("legacy inventory archive = %+v, want %+v", got, want)
	}
}

type legacySlotRow struct {
	SlotIndex  int
	Capacity   int
	MaterialID *uint
	Amount     int
}

// readSlotRows returns every slot row of userID ordered by slot_index.
func readSlotRows(t *testing.T, db *dbsqlite.Database, userID uint) []legacySlotRow {
	t.Helper()
	var rows []legacySlotRow
	if err := db.DB().Raw(
		"SELECT slot_index, capacity, material_id, amount FROM inventory_slots WHERE user_id = ? ORDER BY slot_index ASC",
		userID,
	).Scan(&rows).Error; err != nil {
		t.Fatalf("read slots for user %d: %v", userID, err)
	}
	return rows
}

func indexExists(t *testing.T, db *dbsqlite.Database, name string) bool {
	t.Helper()
	var count int64
	if err := db.DB().Raw("SELECT COUNT(*) FROM sqlite_master WHERE type = 'index' AND name = ?", name).Scan(&count).Error; err != nil {
		t.Fatalf("query index %s: %v", name, err)
	}
	return count > 0
}
