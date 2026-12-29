package migration_test

import (
	"context"
	"database/sql"
	"errors"
	"path/filepath"
	"reflect"
	"sort"
	"strings"
	"testing"

	"chem-factory/internal/migration"
	inventorysqlite "chem-factory/internal/modules/inventory/adapter/sqlite"
	marketsqlite "chem-factory/internal/modules/market/adapter/sqlite"
	materialsqlite "chem-factory/internal/modules/material/adapter/sqlite"
	mixerSQLite "chem-factory/internal/modules/mixer/adapter/sqlite"
	mixersqlite "chem-factory/internal/modules/mixers/adapter/sqlite"
	usersqlite "chem-factory/internal/modules/user/adapter/sqlite"
	dbsqlite "chem-factory/utils/sqlite"
	"gorm.io/gorm"
)

func newTestDB(t *testing.T) *dbsqlite.Database {
	t.Helper()
	path := filepath.Join(t.TempDir(), "test.db")
	db, err := dbsqlite.New(path)
	if err != nil {
		t.Fatalf("New(%q) error: %v", path, err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Errorf("Close() error: %v", err)
		}
	})
	return db
}

// userTables returns the non-internal tables currently in the database.
func userTables(t *testing.T, db *dbsqlite.Database) []string {
	t.Helper()
	var names []string
	err := db.DB().
		Raw("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").
		Scan(&names).Error
	if err != nil {
		t.Fatalf("query sqlite_master error: %v", err)
	}
	return names
}

func TestRunCreatesTenTables(t *testing.T) {
	db := newTestDB(t)
	ctx := context.Background()

	if err := migration.Run(ctx, db); err != nil {
		t.Fatalf("Run() error: %v", err)
	}

	// Sorted alphabetically, as returned by the sqlite_master query.
	want := []string{
		"inventory",
		"inventory_slots",
		"market",
		"market_slots",
		"material_favorites",
		"materials",
		"mixers",
		"mixes",
		"robot_events",
		"users",
	}
	got := userTables(t, db)
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("tables after Run() = %v, want %v", got, want)
	}

	// Each migrated table must be queryable through its adapter model.
	for _, table := range want {
		var count int64
		if err := db.Extract(ctx).Table(table).Count(&count).Error; err != nil {
			t.Errorf("count %s error: %v", table, err)
		}
		if count != 0 {
			t.Errorf("%s is not empty after fresh migration: count = %d", table, count)
		}
	}
}

func TestRunIsIdempotent(t *testing.T) {
	db := newTestDB(t)
	ctx := context.Background()

	if err := migration.Run(ctx, db); err != nil {
		t.Fatalf("first Run() error: %v", err)
	}
	firstTables := userTables(t, db)

	// Seed one row to prove a repeated migration preserves existing data.
	user := usersqlite.User{Username: "alice", Password: "hash", Balance: 10, XP: 0, Level: 1}
	if err := db.Extract(ctx).Create(&user).Error; err != nil {
		t.Fatalf("Create user error: %v", err)
	}

	for i := 2; i <= 3; i++ {
		if err := migration.Run(ctx, db); err != nil {
			t.Fatalf("Run() #%d error: %v", i, err)
		}
	}

	secondTables := userTables(t, db)
	sort.Strings(firstTables)
	sort.Strings(secondTables)
	if !reflect.DeepEqual(firstTables, secondTables) {
		t.Fatalf("tables after repeated Run() = %v, want %v", secondTables, firstTables)
	}

	var users []usersqlite.User
	if err := db.Extract(ctx).Find(&users).Error; err != nil {
		t.Fatalf("Find users error: %v", err)
	}
	if len(users) != 1 || users[0].Username != "alice" || users[0].ID != user.ID {
		t.Fatalf("users after repeated Run() = %+v, want the single seeded alice row", users)
	}

	// A duplicate username must still be rejected after repeated migrations,
	// proving the unique constraint survives.
	dup := usersqlite.User{Username: "alice", Password: "other", Level: 1}
	if err := db.Extract(ctx).Create(&dup).Error; err == nil {
		t.Fatal("duplicate username accepted after repeated migration")
	}
}

// indexExpectation describes one unique index that migration.Run must create.
type indexExpectation struct {
	name    string
	table   string
	columns []string
	partial bool
	where   string
	wantSQL string
}

// The legacy `inventory` archive table intentionally has no unique index
// expectation: legacy databases may contain duplicate (user_id, material_id)
// archive rows, so migration must not create one on fresh databases (and must
// leave an existing one untouched on older databases).
var uniqueIndexExpectations = []indexExpectation{
	{
		name:    "idx_market_user_material",
		table:   "market",
		columns: []string{"user_id", "material_id"},
		partial: true,
		where:   "WHERE user_id IS NOT NULL",
		wantSQL: "CREATE UNIQUE INDEX `idx_market_user_material` ON `market`(`user_id`,`material_id`) WHERE user_id IS NOT NULL",
	},
	{
		name:    "idx_materials_ingredients",
		table:   "materials",
		columns: []string{"first_ingredient_id", "second_ingredient_id"},
		partial: true,
		where:   "WHERE first_ingredient_id IS NOT NULL AND second_ingredient_id IS NOT NULL",
		wantSQL: "CREATE UNIQUE INDEX `idx_materials_ingredients` ON `materials`(`first_ingredient_id`,`second_ingredient_id`) WHERE first_ingredient_id IS NOT NULL AND second_ingredient_id IS NOT NULL",
	},
	// Gameplay indexes (design 03 §3.2, §3.3, §3.5, §6).
	{
		name:    "idx_inventory_slots_user_slot",
		table:   "inventory_slots",
		columns: []string{"user_id", "slot_index"},
		partial: false,
		wantSQL: "CREATE UNIQUE INDEX `idx_inventory_slots_user_slot` ON `inventory_slots`(`user_id`,`slot_index`)",
	},
	{
		name:    "idx_favorites_user_material",
		table:   "material_favorites",
		columns: []string{"user_id", "material_id"},
		partial: false,
		wantSQL: "CREATE UNIQUE INDEX `idx_favorites_user_material` ON `material_favorites`(`user_id`,`material_id`)",
	},
	{
		name:    "idx_mixers_user_slot",
		table:   "mixers",
		columns: []string{"user_id", "slot_index"},
		partial: false,
		wantSQL: "CREATE UNIQUE INDEX `idx_mixers_user_slot` ON `mixers`(`user_id`,`slot_index`)",
	},
	{
		name:    "idx_mixes_mixer_active",
		table:   "mixes",
		columns: []string{"mixer_id"},
		partial: true,
		where:   "WHERE mixer_id IS NOT NULL",
		wantSQL: "CREATE UNIQUE INDEX `idx_mixes_mixer_active` ON `mixes`(`mixer_id`) WHERE mixer_id IS NOT NULL",
	},
}

// assertUniqueIndexes verifies every expected unique index against
// sqlite_master (exact SQL: UNIQUE, table, columns, WHERE clause),
// PRAGMA index_list (unique flag, partial flag, origin) and
// PRAGMA index_info (exact column order).
func assertUniqueIndexes(t *testing.T, db *dbsqlite.Database) {
	t.Helper()
	sqlDB, err := db.DB().DB()
	if err != nil {
		t.Fatalf("DB().DB() error: %v", err)
	}

	for _, want := range uniqueIndexExpectations {
		// sqlite_master: name exists on the right table with exact SQL.
		var master struct {
			TblName string
			SQL     sql.NullString
		}
		err := sqlDB.QueryRow(
			"SELECT tbl_name, sql FROM sqlite_master WHERE type = 'index' AND name = ?",
			want.name,
		).Scan(&master.TblName, &master.SQL)
		if err != nil {
			t.Errorf("index %s missing from sqlite_master: %v", want.name, err)
			continue
		}
		if master.TblName != want.table {
			t.Errorf("index %s table = %q, want %q", want.name, master.TblName, want.table)
		}
		if !master.SQL.Valid || master.SQL.String == "" {
			t.Errorf("index %s has no CREATE INDEX SQL in sqlite_master", want.name)
			continue
		}
		gotSQL := master.SQL.String
		if !strings.HasPrefix(gotSQL, "CREATE UNIQUE INDEX ") {
			t.Errorf("index %s SQL is not UNIQUE: %q", want.name, gotSQL)
		}
		if gotSQL != want.wantSQL {
			t.Errorf("index %s sqlite_master.sql = %q, want %q", want.name, gotSQL, want.wantSQL)
		}
		if want.partial {
			if !strings.HasSuffix(gotSQL, " "+want.where) {
				t.Errorf("index %s SQL = %q, want suffix %q", want.name, gotSQL, " "+want.where)
			}
		} else if strings.Contains(gotSQL, " WHERE ") {
			t.Errorf("index %s must not be partial, SQL = %q", want.name, gotSQL)
		}

		// PRAGMA index_list: unique=1, partial flag matches, explicit index.
		type indexListRow struct {
			Seq     int
			Name    string
			Unique  int
			Origin  string
			Partial int
		}
		var list []indexListRow
		if err := db.DB().Raw("PRAGMA index_list(`" + want.table + "`)").Scan(&list).Error; err != nil {
			t.Errorf("PRAGMA index_list(%s) error: %v", want.table, err)
			continue
		}
		wantPartial := 0
		if want.partial {
			wantPartial = 1
		}
		matches := 0
		for _, row := range list {
			if row.Name != want.name {
				continue
			}
			matches++
			if row.Unique != 1 {
				t.Errorf("PRAGMA index_list(%s) %s unique = %d, want 1", want.table, want.name, row.Unique)
			}
			if row.Partial != wantPartial {
				t.Errorf("PRAGMA index_list(%s) %s partial = %d, want %d", want.table, want.name, row.Partial, wantPartial)
			}
			if row.Origin != "c" {
				t.Errorf("PRAGMA index_list(%s) %s origin = %q, want %q", want.table, want.name, row.Origin, "c")
			}
		}
		if matches != 1 {
			t.Errorf("PRAGMA index_list(%s) has %d entries named %s, want 1", want.table, matches, want.name)
		}

		// PRAGMA index_info: exact column names in priority order.
		type indexInfoRow struct {
			Seqno int
			Cid   int
			Name  string
		}
		var info []indexInfoRow
		if err := db.DB().Raw("PRAGMA index_info(`" + want.name + "`)").Scan(&info).Error; err != nil {
			t.Errorf("PRAGMA index_info(%s) error: %v", want.name, err)
			continue
		}
		sort.Slice(info, func(i, j int) bool { return info[i].Seqno < info[j].Seqno })
		gotCols := make([]string, len(info))
		for i, col := range info {
			gotCols[i] = col.Name
		}
		if !reflect.DeepEqual(gotCols, want.columns) {
			t.Errorf("PRAGMA index_info(%s) columns = %v, want %v", want.name, gotCols, want.columns)
		}
	}
}

func TestRunCreatesUniqueIndexes(t *testing.T) {
	db := newTestDB(t)
	ctx := context.Background()

	if err := migration.Run(ctx, db); err != nil {
		t.Fatalf("first Run() error: %v", err)
	}
	assertUniqueIndexes(t, db)

	// A second Run must leave all expected indexes in place, unchanged.
	if err := migration.Run(ctx, db); err != nil {
		t.Fatalf("second Run() error: %v", err)
	}
	assertUniqueIndexes(t, db)
}

func TestUniqueIndexesEnforceUniqueness(t *testing.T) {
	db := newTestDB(t)
	ctx := context.Background()
	if err := migration.Run(ctx, db); err != nil {
		t.Fatalf("Run() error: %v", err)
	}

	t.Run("inventory archive allows duplicate user material pairs", func(t *testing.T) {
		// The legacy archive is read-only at runtime and may legitimately
		// contain duplicate (user_id, material_id) rows from older databases.
		first := inventorysqlite.Inventory{UserID: 1, MaterialID: 1, Amount: 1}
		if err := db.Extract(ctx).Create(&first).Error; err != nil {
			t.Fatalf("first Create error: %v", err)
		}
		dup := inventorysqlite.Inventory{UserID: 1, MaterialID: 1, Amount: 2}
		if err := db.Extract(ctx).Create(&dup).Error; err != nil {
			t.Fatalf("duplicate (user_id, material_id) archive Create error = %v, want nil", err)
		}
		other := inventorysqlite.Inventory{UserID: 1, MaterialID: 2, Amount: 1}
		if err := db.Extract(ctx).Create(&other).Error; err != nil {
			t.Fatalf("distinct material Create error: %v", err)
		}
	})

	t.Run("market partial unique excludes admin rows", func(t *testing.T) {
		admin1 := marketsqlite.Market{MaterialID: 1, Amount: 1}
		if err := db.Extract(ctx).Create(&admin1).Error; err != nil {
			t.Fatalf("first admin Create error: %v", err)
		}
		admin2 := marketsqlite.Market{MaterialID: 1, Amount: 2}
		if err := db.Extract(ctx).Create(&admin2).Error; err != nil {
			t.Fatalf("second admin (NULL user_id) listing rejected: %v", err)
		}

		uid1 := uint(1)
		user1 := marketsqlite.Market{UserID: &uid1, MaterialID: 1, Amount: 1}
		if err := db.Extract(ctx).Create(&user1).Error; err != nil {
			t.Fatalf("user listing Create error: %v", err)
		}
		userDup := marketsqlite.Market{UserID: &uid1, MaterialID: 1, Amount: 2}
		if err := db.Extract(ctx).Create(&userDup).Error; !errors.Is(err, gorm.ErrDuplicatedKey) {
			t.Fatalf("duplicate user listing error = %v, want gorm.ErrDuplicatedKey", err)
		}

		uid2 := uint(2)
		user2 := marketsqlite.Market{UserID: &uid2, MaterialID: 1, Amount: 1}
		if err := db.Extract(ctx).Create(&user2).Error; err != nil {
			t.Fatalf("listing for another user rejected: %v", err)
		}
	})

	t.Run("materials partial unique excludes raw rows", func(t *testing.T) {
		raw1 := materialsqlite.Material{Name: "raw-one", Price: 1}
		if err := db.Extract(ctx).Create(&raw1).Error; err != nil {
			t.Fatalf("first raw material Create error: %v", err)
		}
		raw2 := materialsqlite.Material{Name: "raw-two", Price: 2}
		if err := db.Extract(ctx).Create(&raw2).Error; err != nil {
			t.Fatalf("second raw (NULL ingredients) material rejected: %v", err)
		}

		first, second := uint(1), uint(2)
		recipe := materialsqlite.Material{Name: "recipe-one", Price: 10, FirstIngredientID: &first, SecondIngredientID: &second}
		if err := db.Extract(ctx).Create(&recipe).Error; err != nil {
			t.Fatalf("recipe Create error: %v", err)
		}
		recipeDup := materialsqlite.Material{Name: "recipe-one-dup", Price: 10, FirstIngredientID: &first, SecondIngredientID: &second}
		if err := db.Extract(ctx).Create(&recipeDup).Error; !errors.Is(err, gorm.ErrDuplicatedKey) {
			t.Fatalf("duplicate recipe error = %v, want gorm.ErrDuplicatedKey", err)
		}

		third := uint(3)
		recipeOther := materialsqlite.Material{Name: "recipe-other", Price: 10, FirstIngredientID: &first, SecondIngredientID: &third}
		if err := db.Extract(ctx).Create(&recipeOther).Error; err != nil {
			t.Fatalf("distinct recipe rejected: %v", err)
		}
	})

	t.Run("inventory_slots user slot is unique", func(t *testing.T) {
		first := inventorysqlite.InventorySlot{UserID: 1, SlotIndex: 1, Capacity: 10}
		if err := db.Extract(ctx).Create(&first).Error; err != nil {
			t.Fatalf("first slot Create error: %v", err)
		}
		dup := inventorysqlite.InventorySlot{UserID: 1, SlotIndex: 1, Capacity: 10}
		if err := db.Extract(ctx).Create(&dup).Error; !errors.Is(err, gorm.ErrDuplicatedKey) {
			t.Fatalf("duplicate (user_id, slot_index) error = %v, want gorm.ErrDuplicatedKey", err)
		}
		next := inventorysqlite.InventorySlot{UserID: 1, SlotIndex: 2, Capacity: 10}
		if err := db.Extract(ctx).Create(&next).Error; err != nil {
			t.Fatalf("next slot Create error: %v", err)
		}
		otherUser := inventorysqlite.InventorySlot{UserID: 2, SlotIndex: 1, Capacity: 10}
		if err := db.Extract(ctx).Create(&otherUser).Error; err != nil {
			t.Fatalf("slot for another user rejected: %v", err)
		}
	})

	t.Run("material favorites user material is unique", func(t *testing.T) {
		first := materialsqlite.MaterialFavorite{UserID: 1, MaterialID: 1}
		if err := db.Extract(ctx).Create(&first).Error; err != nil {
			t.Fatalf("first favorite Create error: %v", err)
		}
		dup := materialsqlite.MaterialFavorite{UserID: 1, MaterialID: 1}
		if err := db.Extract(ctx).Create(&dup).Error; !errors.Is(err, gorm.ErrDuplicatedKey) {
			t.Fatalf("duplicate favorite error = %v, want gorm.ErrDuplicatedKey", err)
		}
		other := materialsqlite.MaterialFavorite{UserID: 1, MaterialID: 2}
		if err := db.Extract(ctx).Create(&other).Error; err != nil {
			t.Fatalf("distinct favorite rejected: %v", err)
		}
	})

	t.Run("mixers user slot is unique", func(t *testing.T) {
		first := mixersqlite.Mixer{UserID: 1, SlotIndex: 1, Tier: 0}
		if err := db.Extract(ctx).Create(&first).Error; err != nil {
			t.Fatalf("first mixer Create error: %v", err)
		}
		dup := mixersqlite.Mixer{UserID: 1, SlotIndex: 1, Tier: 0}
		if err := db.Extract(ctx).Create(&dup).Error; !errors.Is(err, gorm.ErrDuplicatedKey) {
			t.Fatalf("duplicate (user_id, slot_index) mixer error = %v, want gorm.ErrDuplicatedKey", err)
		}
		second := mixersqlite.Mixer{UserID: 1, SlotIndex: 2, Tier: 0}
		if err := db.Extract(ctx).Create(&second).Error; err != nil {
			t.Fatalf("second mixer slot rejected: %v", err)
		}
	})

	t.Run("mixes partial unique allows legacy rows but one active row per mixer", func(t *testing.T) {
		// Legacy rows with NULL mixer_id never collide.
		for i := 0; i < 2; i++ {
			legacy := mixerSQLite.Mix{UserID: 1, Amount: 1}
			if err := db.Extract(ctx).Create(&legacy).Error; err != nil {
				t.Fatalf("legacy mix #%d Create error: %v", i+1, err)
			}
		}
		mixer1 := uint(1)
		active := mixerSQLite.Mix{UserID: 1, Amount: 1, MixerID: &mixer1}
		if err := db.Extract(ctx).Create(&active).Error; err != nil {
			t.Fatalf("active mix Create error: %v", err)
		}
		dup := mixerSQLite.Mix{UserID: 1, Amount: 1, MixerID: &mixer1}
		if err := db.Extract(ctx).Create(&dup).Error; !errors.Is(err, gorm.ErrDuplicatedKey) {
			t.Fatalf("second active mix on mixer 1 error = %v, want gorm.ErrDuplicatedKey", err)
		}
		mixer2 := uint(2)
		other := mixerSQLite.Mix{UserID: 1, Amount: 1, MixerID: &mixer2}
		if err := db.Extract(ctx).Create(&other).Error; err != nil {
			t.Fatalf("active mix on mixer 2 rejected: %v", err)
		}
	})
}

func TestRunNilDatabase(t *testing.T) {
	if err := migration.Run(context.Background(), nil); err == nil {
		t.Fatal("Run(nil) error = nil, want error")
	}
}

func TestRunCanceledContext(t *testing.T) {
	db := newTestDB(t)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	err := migration.Run(ctx, db)
	if err == nil {
		t.Fatal("Run(canceled) error = nil, want context.Canceled")
	}
	if !errors.Is(err, context.Canceled) {
		t.Errorf("Run(canceled) error = %v, want errors.Is(err, context.Canceled)", err)
	}
}
