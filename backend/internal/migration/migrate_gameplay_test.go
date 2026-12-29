package migration_test

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"chem-factory/internal/migration"
	inventorysqlite "chem-factory/internal/modules/inventory/adapter/sqlite"
	marketsqlite "chem-factory/internal/modules/market/adapter/sqlite"
	marketdomain "chem-factory/internal/modules/market/domain"
	materialsqlite "chem-factory/internal/modules/material/adapter/sqlite"
	materialdomain "chem-factory/internal/modules/material/domain"
	mixerSQLite "chem-factory/internal/modules/mixer/adapter/sqlite"
	mixersqlite "chem-factory/internal/modules/mixers/adapter/sqlite"
	robotsqlite "chem-factory/internal/modules/robotevents/adapter/sqlite"
	dbsqlite "chem-factory/utils/sqlite"
)

// legacySchemaDDL is the exact pre-gameplay SQLite schema of the repository
// baseline (tables users, materials, inventory, market, mixes and their
// indexes). Tests create it on a fresh temp DB to simulate an existing
// production database before running migration.Run.
var legacySchemaDDL = []string{
	"CREATE TABLE `users` (`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,`username` text NOT NULL,`password` text NOT NULL,`balance` integer DEFAULT 0,`xp` integer DEFAULT 0,`level` integer DEFAULT 1,CONSTRAINT `uni_users_id` UNIQUE (`id`),CONSTRAINT `uni_users_username` UNIQUE (`username`),CONSTRAINT `chk_users_level` CHECK (level >= 1),CONSTRAINT `chk_users_xp` CHECK (xp >= 0),CONSTRAINT `chk_users_balance` CHECK (balance >= 0))",
	"CREATE TABLE `materials` (`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,`user_id` integer,`first_ingredient_id` integer,`second_ingredient_id` integer,`name` text NOT NULL,`price` integer NOT NULL,`mix_time` integer,CONSTRAINT `uni_materials_id` UNIQUE (`id`),CONSTRAINT `uni_materials_name` UNIQUE (`name`),CONSTRAINT `chk_materials_first_ingredient_id` CHECK (first_ingredient_id <= second_ingredient_id),CONSTRAINT `chk_materials_second_ingredient_id` CHECK (first_ingredient_id <= second_ingredient_id),CONSTRAINT `chk_materials_price` CHECK (price >= 0),CONSTRAINT `chk_materials_mix_time` CHECK (mix_time >= 0))",
	"CREATE INDEX `idx_materials_second_ingredient_id` ON `materials`(`second_ingredient_id`)",
	"CREATE INDEX `idx_materials_first_ingredient_id` ON `materials`(`first_ingredient_id`)",
	"CREATE INDEX `idx_materials_user_id` ON `materials`(`user_id`)",
	"CREATE TABLE `inventory` (`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,`user_id` integer NOT NULL,`material_id` integer NOT NULL,`amount` integer NOT NULL,`date_time` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,CONSTRAINT `uni_inventory_id` UNIQUE (`id`),CONSTRAINT `chk_inventory_amount` CHECK (amount >= 1))",
	"CREATE INDEX `idx_inventory_material_id` ON `inventory`(`material_id`)",
	"CREATE INDEX `idx_inventory_user_id` ON `inventory`(`user_id`)",
	"CREATE TABLE `market` (`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,`user_id` integer,`material_id` integer NOT NULL,`amount` integer NOT NULL,`date_time` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,CONSTRAINT `uni_market_id` UNIQUE (`id`),CONSTRAINT `chk_market_amount` CHECK (amount >= 1))",
	"CREATE INDEX `idx_market_material_id` ON `market`(`material_id`)",
	"CREATE INDEX `idx_market_user_id` ON `market`(`user_id`)",
	"CREATE TABLE `mixes` (`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,`user_id` integer NOT NULL,`first_ingredient_id` integer,`second_ingredient_id` integer,`amount` integer NOT NULL,`date_time` datetime NOT NULL DEFAULT CURRENT_TIMESTAMP,CONSTRAINT `uni_mixes_id` UNIQUE (`id`),CONSTRAINT `chk_mixes_second_ingredient_id` CHECK (first_ingredient_id <= second_ingredient_id),CONSTRAINT `chk_mixes_amount` CHECK (10 >= amount AND amount >= 1),CONSTRAINT `chk_mixes_first_ingredient_id` CHECK (first_ingredient_id <= second_ingredient_id))",
	"CREATE INDEX `idx_mixes_second_ingredient_id` ON `mixes`(`second_ingredient_id`)",
	"CREATE INDEX `idx_mixes_first_ingredient_id` ON `mixes`(`first_ingredient_id`)",
	"CREATE INDEX `idx_mixes_user_id` ON `mixes`(`user_id`)",
}

// Baseline legacy timestamps (verbatim strings from the repository sqlite.db).
const (
	baselineInventoryTimePaper   = "2026-12-21 14:18:38.22588+03:30"
	baselineInventoryTimeWarmAir = "2026-12-21 14:18:39.343146+03:30"
	baselineMixTimeLegacy        = "2026-12-21 14:19:20.960911+03:30"
	baselineMarketTimeFirst      = "2026-12-21 14:16:51.02289+03:30"
	baselineMarketTimeLast       = "2026-12-21 14:16:51.024074+03:30"
	legacyTimeLayout             = "2006-01-02 15:04:05.999999999-07:00"
)

func createLegacySchema(t *testing.T, db *dbsqlite.Database) {
	t.Helper()
	for _, stmt := range legacySchemaDDL {
		execSQL(t, db, stmt)
	}
}

// execSQL runs one statement outside any transaction and fails the test on error.
func execSQL(t *testing.T, db *dbsqlite.Database, query string, args ...any) {
	t.Helper()
	if err := db.DB().Exec(query, args...).Error; err != nil {
		t.Fatalf("exec %q: %v", query, err)
	}
}

func execSQLErr(db *dbsqlite.Database, query string, args ...any) error {
	return db.DB().Exec(query, args...).Error
}

// baselineMaterial mirrors one expected row of the repository baseline.
type baselineMaterial struct {
	id       uint
	name     string
	price    int
	mixTime  *int
	firstID  *uint
	secondID *uint
	typ      string
}

func intPtr(v int) *int    { return &v }
func uintPtr(v uint) *uint { return &v }

// baselineMaterials returns the nine baseline materials in id order, with the
// post-backfill type each one must have.
func baselineMaterials() []baselineMaterial {
	return []baselineMaterial{
		{id: 1, name: "water", price: 5, typ: "liquid"},
		{id: 2, name: "dirt", price: 15, typ: "solid"},
		{id: 3, name: "weed_seed", price: 100, typ: "solid"},
		{id: 4, name: "warm_air", price: 5, typ: "gas"},
		{id: 5, name: "paper", price: 5, typ: "solid"},
		{id: 6, name: "planted_weed", price: 120, mixTime: intPtr(5), firstID: uintPtr(2), secondID: uintPtr(3), typ: "solid"},
		{id: 7, name: "weed", price: 155, mixTime: intPtr(30), firstID: uintPtr(1), secondID: uintPtr(6), typ: "solid"},
		{id: 8, name: "dried_weed", price: 170, mixTime: intPtr(10), firstID: uintPtr(4), secondID: uintPtr(7), typ: "solid"},
		{id: 9, name: "weed_cigarette", price: 180, mixTime: intPtr(5), firstID: uintPtr(5), secondID: uintPtr(8), typ: "solid"},
	}
}

// insertBaselineRows loads the exact baseline data (03 §6): 2 users, 9
// materials, 2 legacy inventory rows both for user 2, 5 admin market rows and
// 1 legacy mix for user 2 with ingredients 1+6.
func insertBaselineRows(t *testing.T, db *dbsqlite.Database) {
	t.Helper()
	execSQL(t, db, "INSERT INTO users (id, username, password, balance, xp, level) VALUES (1, 'smoketest_6397', 'hash-1', 500, 0, 1), (2, 'alarninjad', 'hash-2', 370, 5, 1)")
	for _, m := range baselineMaterials() {
		execSQL(t, db,
			"INSERT INTO materials (id, name, price, mix_time, first_ingredient_id, second_ingredient_id) VALUES (?, ?, ?, ?, ?, ?)",
			m.id, m.name, m.price, m.mixTime, m.firstID, m.secondID)
	}
	execSQL(t, db,
		"INSERT INTO inventory (id, user_id, material_id, amount, date_time) VALUES (3, 2, 5, 1, ?), (4, 2, 4, 1, ?)",
		baselineInventoryTimePaper, baselineInventoryTimeWarmAir)
	for i := 1; i <= 5; i++ {
		dt := baselineMarketTimeFirst
		if i == 5 {
			dt = baselineMarketTimeLast
		}
		execSQL(t, db, "INSERT INTO market (id, user_id, material_id, amount, date_time) VALUES (?, NULL, ?, 10, ?)", i, i, dt)
	}
	execSQL(t, db,
		"INSERT INTO mixes (id, user_id, first_ingredient_id, second_ingredient_id, amount, date_time) VALUES (2, 2, 1, 6, 1, ?)",
		baselineMixTimeLegacy)
}

// dumpQuery renders every row of query as a stable text snapshot, closing the
// result set eagerly (the pool has a single connection).
func dumpQuery(t *testing.T, db *dbsqlite.Database, query string) string {
	t.Helper()
	sqlDB, err := db.DB().DB()
	if err != nil {
		t.Fatalf("DB().DB(): %v", err)
	}
	rows, err := sqlDB.Query(query)
	if err != nil {
		t.Fatalf("query %q: %v", query, err)
	}
	defer rows.Close()
	cols, err := rows.Columns()
	if err != nil {
		t.Fatalf("columns %q: %v", query, err)
	}
	var b strings.Builder
	for rows.Next() {
		vals := make([]any, len(cols))
		ptrs := make([]any, len(cols))
		for i := range vals {
			ptrs[i] = &vals[i]
		}
		if err := rows.Scan(ptrs...); err != nil {
			t.Fatalf("scan %q: %v", query, err)
		}
		for i, v := range vals {
			if i > 0 {
				b.WriteByte('|')
			}
			switch x := v.(type) {
			case nil:
				b.WriteString("NULL")
			case []byte:
				b.Write(x)
			case time.Time:
				b.WriteString(x.UTC().Format(time.RFC3339Nano))
			case string:
				b.WriteString(x)
			default:
				fmt.Fprintf(&b, "%v", x)
			}
		}
		b.WriteByte('\n')
	}
	if err := rows.Err(); err != nil {
		t.Fatalf("rows %q: %v", query, err)
	}
	if err := rows.Close(); err != nil {
		t.Fatalf("close rows %q: %v", query, err)
	}
	return b.String()
}

// schemaSnapshot captures every non-internal sqlite_master entry (tables,
// indexes, SQL) so a re-run can be proven to be a schema no-op.
func schemaSnapshot(t *testing.T, db *dbsqlite.Database) string {
	t.Helper()
	return dumpQuery(t, db,
		"SELECT type, name, coalesce(sql, '') FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type, name")
}

// dataSnapshot captures every row of all ten tables.
func dataSnapshot(t *testing.T, db *dbsqlite.Database) string {
	t.Helper()
	tables := []struct{ table, order string }{
		{"users", "id"},
		{"materials", "id"},
		{"inventory", "id"},
		{"inventory_slots", "id"},
		{"material_favorites", "id"},
		{"market", "id"},
		{"market_slots", "user_id"},
		{"mixers", "id"},
		{"mixes", "id"},
		{"robot_events", "id"},
	}
	var b strings.Builder
	for _, table := range tables {
		fmt.Fprintf(&b, "== %s\n%s", table.table, dumpQuery(t, db,
			fmt.Sprintf("SELECT * FROM `%s` ORDER BY %s", table.table, table.order)))
	}
	return b.String()
}

// legacySnapshot captures the pre-existing columns of the five original tables
// (legacy inventory included) so tests prove AutoMigrate/backfill preserved
// every legacy value.
func legacySnapshot(t *testing.T, db *dbsqlite.Database) string {
	t.Helper()
	queries := []string{
		"SELECT id, username, password, balance, xp, level FROM users ORDER BY id",
		"SELECT id, user_id, first_ingredient_id, second_ingredient_id, name, price, mix_time FROM materials ORDER BY id",
		"SELECT id, user_id, material_id, amount, CAST(date_time AS TEXT) FROM inventory ORDER BY id",
		"SELECT id, user_id, material_id, amount, CAST(date_time AS TEXT) FROM market ORDER BY id",
		"SELECT id, user_id, first_ingredient_id, second_ingredient_id, amount, CAST(date_time AS TEXT) FROM mixes ORDER BY id",
	}
	var b strings.Builder
	for i, q := range queries {
		fmt.Fprintf(&b, "-- %d\n%s", i, dumpQuery(t, db, q))
	}
	return b.String()
}

func tableSQL(t *testing.T, db *dbsqlite.Database, table string) string {
	t.Helper()
	var ddl sql.NullString
	if err := db.DB().Raw("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?", table).Row().Scan(&ddl); err != nil {
		t.Fatalf("table SQL %s: %v", table, err)
	}
	return ddl.String
}

func countRows(t *testing.T, db *dbsqlite.Database, table string) int64 {
	t.Helper()
	var n int64
	if err := db.DB().Raw("SELECT COUNT(*) FROM `" + table + "`").Scan(&n).Error; err != nil {
		t.Fatalf("count %s: %v", table, err)
	}
	return n
}

// tableColumns returns the column names of table in definition order.
func tableColumns(t *testing.T, db *dbsqlite.Database, table string) []string {
	t.Helper()
	var names []string
	if err := db.DB().Raw("SELECT name FROM pragma_table_info(?) ORDER BY cid", table).Scan(&names).Error; err != nil {
		t.Fatalf("table columns %s: %v", table, err)
	}
	return names
}

// assertColumns verifies table carries every expected column (extra columns
// are not rejected so this stays robust to additive future columns).
func assertColumns(t *testing.T, db *dbsqlite.Database, table string, want []string) {
	t.Helper()
	got := tableColumns(t, db, table)
	have := make(map[string]bool, len(got))
	for _, name := range got {
		have[name] = true
	}
	for _, name := range want {
		if !have[name] {
			t.Errorf("table %s missing column %q (have %v)", table, name, got)
		}
	}
}

// assertSchemaConstraints verifies the CHECK constraints introduced by the
// gameplay schema exist in the stored CREATE TABLE SQL (on fresh and migrated
// databases alike).
func assertSchemaConstraints(t *testing.T, db *dbsqlite.Database) {
	t.Helper()
	want := map[string][]string{
		"materials": {
			"chk_materials_type",
			"chk_materials_sold_count",
			"type IN ('solid','gas','liquid')",
			"sold_count >= 0",
		},
		"mixes": {
			"chk_mixes_duration_seconds",
			"duration_seconds >= 0",
		},
		"inventory_slots": {
			"chk_inventory_slots_slot_index",
			"chk_inventory_slots_capacity",
			"chk_inventory_slots_amount",
			"(material_id IS NULL AND amount = 0) OR (material_id IS NOT NULL AND amount >= 1)",
			"capacity IN (10,20)",
		},
		"market_slots": {
			"chk_market_slots_total",
			"total IN (10,20)",
		},
		"mixers": {
			"chk_mixers_slot_index",
			"chk_mixers_tier",
			"slot_index >= 1 AND slot_index <= 4",
			"tier >= 0 AND tier <= 7",
		},
		"robot_events": {
			"chk_robot_events_amount",
			"chk_robot_events_price",
			"amount >= 1",
			"price >= 0",
		},
	}
	for table, fragments := range want {
		ddl := tableSQL(t, db, table)
		for _, fragment := range fragments {
			if !strings.Contains(ddl, fragment) {
				t.Errorf("%s DDL missing %q:\n%s", table, fragment, ddl)
			}
		}
	}
}

// expectedIndexNames lists every index migration.Run must leave in place: the
// legacy indexes plus the gameplay indexes.
// idx_inventory_user_material is deliberately absent: the legacy inventory
// archive has no unique index in the gameplay schema, and an existing unique
// index on an older database is preserved rather than required.
var expectedIndexNames = []string{
	"idx_inventory_user_id",
	"idx_inventory_material_id",
	"idx_market_user_material",
	"idx_market_user_id",
	"idx_market_material_id",
	"idx_materials_ingredients",
	"idx_materials_user_id",
	"idx_materials_first_ingredient_id",
	"idx_materials_second_ingredient_id",
	"idx_inventory_slots_user_slot",
	"idx_inventory_slots_user_id",
	"idx_inventory_slots_material_id",
	"idx_favorites_user_material",
	"idx_material_favorites_user_id",
	"idx_material_favorites_material_id",
	"idx_mixers_user_slot",
	"idx_mixers_user_id",
	"idx_mixes_mixer_active",
	"idx_mixes_mixer_id",
	"idx_mixes_user_id",
	"idx_mixes_first_ingredient_id",
	"idx_mixes_second_ingredient_id",
	"idx_robot_events_user_ack",
	"idx_robot_events_material_id",
}

func assertIndexesExist(t *testing.T, db *dbsqlite.Database) {
	t.Helper()
	var names []string
	if err := db.DB().Raw("SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%'").Scan(&names).Error; err != nil {
		t.Fatalf("list indexes: %v", err)
	}
	got := make(map[string]bool, len(names))
	for _, n := range names {
		got[n] = true
	}
	for _, want := range expectedIndexNames {
		if !got[want] {
			t.Errorf("index %s missing from sqlite_master (have %v)", want, names)
		}
	}
}

func assertIntegrityOK(t *testing.T, db *dbsqlite.Database) {
	t.Helper()
	var result string
	if err := db.DB().Raw("PRAGMA integrity_check").Scan(&result).Error; err != nil {
		t.Fatalf("PRAGMA integrity_check: %v", err)
	}
	if result != "ok" {
		t.Fatalf("PRAGMA integrity_check = %q, want ok", result)
	}
}

func mustParseLegacyTime(t *testing.T, value string) time.Time {
	t.Helper()
	parsed, err := time.Parse(legacyTimeLayout, value)
	if err != nil {
		t.Fatalf("parse legacy time %q: %v", value, err)
	}
	return parsed
}

// assertBaselineBackfill checks every value required by design 03 §6 for the
// baseline snapshot after migration.Run (first or repeated).
func assertBaselineBackfill(t *testing.T, db *dbsqlite.Database) {
	t.Helper()
	ctx := context.Background()

	// All ten tables exist (sorted, as returned by userTables).
	wantTables := []string{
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
	if got := userTables(t, db); !reflect.DeepEqual(got, wantTables) {
		t.Fatalf("tables = %v, want %v", got, wantTables)
	}

	// New columns were added to the existing tables and all new tables carry
	// their full column set.
	assertColumns(t, db, "materials", []string{
		"id", "user_id", "first_ingredient_id", "second_ingredient_id", "name", "price", "mix_time",
		"type", "logo", "sold_count",
	})
	assertColumns(t, db, "mixes", []string{
		"id", "user_id", "first_ingredient_id", "second_ingredient_id", "amount", "date_time",
		"mixer_id", "duration_seconds",
	})
	assertColumns(t, db, "inventory_slots", []string{
		"id", "user_id", "slot_index", "capacity", "material_id", "amount", "date_time",
	})
	assertColumns(t, db, "market_slots", []string{"user_id", "total"})
	assertColumns(t, db, "material_favorites", []string{"id", "user_id", "material_id", "created_at"})
	assertColumns(t, db, "mixers", []string{"id", "user_id", "slot_index", "tier", "created_at", "upgraded_at"})
	assertColumns(t, db, "robot_events", []string{
		"id", "user_id", "material_id", "market_id", "amount", "price", "created_at", "acknowledged_at",
	})

	// Row counts.
	wantCounts := map[string]int64{
		"users":              2,
		"materials":          9,
		"inventory":          2,
		"inventory_slots":    20,
		"material_favorites": 0,
		"market":             5,
		"market_slots":       2,
		"mixers":             2,
		"mixes":              1,
		"robot_events":       0,
	}
	for table, want := range wantCounts {
		if got := countRows(t, db, table); got != want {
			t.Errorf("count(%s) = %d, want %d", table, got, want)
		}
	}

	// Materials: old columns preserved, types and logos backfilled, sold_count 0.
	var mats []materialsqlite.Material
	if err := db.Extract(ctx).Order("id ASC").Find(&mats).Error; err != nil {
		t.Fatalf("find materials: %v", err)
	}
	wantMats := baselineMaterials()
	if len(mats) != len(wantMats) {
		t.Fatalf("materials len = %d, want %d", len(mats), len(wantMats))
	}
	for i, want := range wantMats {
		got := mats[i]
		if got.ID != want.id || got.Name != want.name || got.Price != want.price ||
			!reflect.DeepEqual(got.MixTime, want.mixTime) ||
			!reflect.DeepEqual(got.FirstIngredientID, want.firstID) ||
			!reflect.DeepEqual(got.SecondIngredientID, want.secondID) || got.UserID != nil {
			t.Errorf("material %d changed: got %+v, want baseline %+v", want.id, got, want)
		}
		if got.Type != want.typ {
			t.Errorf("material %d (%s) type = %q, want %q", want.id, want.name, got.Type, want.typ)
		}
		if got.SoldCount != 0 {
			t.Errorf("material %d (%s) sold_count = %d, want 0", want.id, want.name, got.SoldCount)
		}
		if got.Logo == "" {
			t.Errorf("material %d (%s) logo is empty", want.id, want.name)
		}
		grid, err := materialdomain.ParseLogo(json.RawMessage(got.Logo))
		if err != nil {
			t.Errorf("material %d (%s) stored logo does not parse: %v", want.id, want.name, err)
			continue
		}
		if err := materialdomain.ValidateLogo(grid); err != nil {
			t.Errorf("material %d (%s) stored logo invalid: %v", want.id, want.name, err)
		}
		wantLogo, err := materialdomain.CanonicalLogoJSON(materialdomain.DefaultLogo(want.name))
		if err != nil {
			t.Fatalf("canonical default logo for %q: %v", want.name, err)
		}
		if got.Logo != wantLogo {
			t.Errorf("material %d (%s) logo is not canonical DefaultLogo(name)", want.id, want.name)
		}
	}

	// Legacy inventory archive: 2 rows, untouched.
	type legacyInvRow struct {
		ID         uint
		UserID     uint
		MaterialID uint
		Amount     int
		DateTime   string
	}
	var legacyInv []legacyInvRow
	if err := db.DB().Raw("SELECT id, user_id, material_id, amount, CAST(date_time AS TEXT) AS date_time FROM inventory ORDER BY id ASC").Scan(&legacyInv).Error; err != nil {
		t.Fatalf("read legacy inventory: %v", err)
	}
	wantLegacyInv := []legacyInvRow{
		{ID: 3, UserID: 2, MaterialID: 5, Amount: 1, DateTime: baselineInventoryTimePaper},
		{ID: 4, UserID: 2, MaterialID: 4, Amount: 1, DateTime: baselineInventoryTimeWarmAir},
	}
	if !reflect.DeepEqual(legacyInv, wantLegacyInv) {
		t.Errorf("legacy inventory = %+v, want %+v", legacyInv, wantLegacyInv)
	}

	// inventory_slots: 20 rows, 10 per user; user 1 empty; user 2 slot 1 =
	// material 4, slot 2 = material 5 (ascending legacy material_id), rest empty.
	type slotRow struct {
		UserID     uint
		SlotIndex  int
		Capacity   int
		MaterialID *uint
		Amount     int
		DateTime   string
	}
	var slots []slotRow
	if err := db.DB().Raw(
		"SELECT user_id, slot_index, capacity, material_id, amount, CAST(date_time AS TEXT) AS date_time FROM inventory_slots ORDER BY user_id ASC, slot_index ASC",
	).Scan(&slots).Error; err != nil {
		t.Fatalf("read inventory_slots: %v", err)
	}
	if len(slots) != 20 {
		t.Fatalf("inventory_slots len = %d, want 20", len(slots))
	}
	for userID := uint(1); userID <= 2; userID++ {
		for slotIndex := 1; slotIndex <= 10; slotIndex++ {
			got := slots[int(userID-1)*10+slotIndex-1]
			if got.UserID != userID || got.SlotIndex != slotIndex || got.Capacity != 10 {
				t.Errorf("slot[user %d, #%d] = %+v, want user/slot/capacity 10", userID, slotIndex, got)
				continue
			}
			switch {
			case userID == 2 && slotIndex == 1:
				if got.MaterialID == nil || *got.MaterialID != 4 || got.Amount != 1 {
					t.Errorf("user 2 slot 1 = %+v, want material 4 amount 1", got)
				}
				if got.DateTime != baselineInventoryTimeWarmAir {
					t.Errorf("user 2 slot 1 date_time = %q, want %q", got.DateTime, baselineInventoryTimeWarmAir)
				}
			case userID == 2 && slotIndex == 2:
				if got.MaterialID == nil || *got.MaterialID != 5 || got.Amount != 1 {
					t.Errorf("user 2 slot 2 = %+v, want material 5 amount 1", got)
				}
				if got.DateTime != baselineInventoryTimePaper {
					t.Errorf("user 2 slot 2 date_time = %q, want %q", got.DateTime, baselineInventoryTimePaper)
				}
			default:
				if got.MaterialID != nil || got.Amount != 0 {
					t.Errorf("slot[user %d, #%d] = %+v, want empty (material NULL, amount 0)", userID, slotIndex, got)
				}
			}
		}
	}

	// The adapter model must read the migrated rows (including legacy timestamp
	// formats) without error.
	var slotModels []inventorysqlite.InventorySlot
	if err := db.Extract(ctx).Order("user_id ASC, slot_index ASC").Find(&slotModels).Error; err != nil {
		t.Fatalf("adapter InventorySlot read failed: %v", err)
	}
	if len(slotModels) != 20 {
		t.Errorf("adapter InventorySlot len = %d, want 20", len(slotModels))
	} else if slotModels[0].DateTime.IsZero() {
		t.Errorf("adapter InventorySlot date_time did not decode: %+v", slotModels[0])
	}

	// market_slots: one row per user, total 10.
	var marketSlots []marketsqlite.MarketSlot
	if err := db.Extract(ctx).Order("user_id ASC").Find(&marketSlots).Error; err != nil {
		t.Fatalf("find market_slots: %v", err)
	}
	wantMarketSlots := []marketsqlite.MarketSlot{{UserID: 1, Total: 10}, {UserID: 2, Total: 10}}
	if !reflect.DeepEqual(marketSlots, wantMarketSlots) {
		t.Errorf("market_slots = %+v, want %+v", marketSlots, wantMarketSlots)
	}

	// mixers: one row per user (slot 1, tier 0, not upgraded).
	var mixers []mixersqlite.Mixer
	if err := db.Extract(ctx).Order("user_id ASC, slot_index ASC").Find(&mixers).Error; err != nil {
		t.Fatalf("find mixers: %v", err)
	}
	if len(mixers) != 2 {
		t.Fatalf("mixers len = %d, want 2", len(mixers))
	}
	for i, wantUser := range []uint{1, 2} {
		got := mixers[i]
		if got.UserID != wantUser || got.SlotIndex != 1 || got.Tier != 0 || got.UpgradedAt != nil {
			t.Errorf("mixer[%d] = %+v, want user %d slot 1 tier 0 upgraded_at NULL", i, got, wantUser)
		}
		if got.CreatedAt.IsZero() {
			t.Errorf("mixer[%d] created_at is zero", i)
		}
	}

	// mixes: legacy mix kept, duration 30 (unnamed recipe), mixer_id NULL.
	var mixes []mixerSQLite.Mix
	if err := db.Extract(ctx).Order("id ASC").Find(&mixes).Error; err != nil {
		t.Fatalf("find mixes: %v", err)
	}
	if len(mixes) != 1 {
		t.Fatalf("mixes len = %d, want 1", len(mixes))
	}
	mix := mixes[0]
	wantMixTime := mustParseLegacyTime(t, baselineMixTimeLegacy)
	if mix.ID != 2 || mix.UserID != 2 || mix.FirstIngredientID == nil || *mix.FirstIngredientID != 1 ||
		mix.SecondIngredientID == nil || *mix.SecondIngredientID != 6 || mix.Amount != 1 {
		t.Errorf("legacy mix changed: %+v", mix)
	}
	if mix.MixerID != nil {
		t.Errorf("legacy mix mixer_id = %d, want NULL (backfill must never set mixer_id)", *mix.MixerID)
	}
	if mix.DurationSeconds != 30 {
		t.Errorf("legacy mix duration_seconds = %d, want 30", mix.DurationSeconds)
	}
	if !mix.DateTime.Equal(wantMixTime) {
		t.Errorf("legacy mix date_time = %v, want %v", mix.DateTime, wantMixTime)
	}

	// market: 5 admin listings unchanged.
	var market []marketsqlite.Market
	if err := db.Extract(ctx).Order("id ASC").Find(&market).Error; err != nil {
		t.Fatalf("find market: %v", err)
	}
	if len(market) != 5 {
		t.Fatalf("market len = %d, want 5", len(market))
	}
	for i, row := range market {
		if row.ID != uint(i+1) || row.UserID != nil || row.MaterialID != uint(i+1) || row.Amount != 10 {
			t.Errorf("market[%d] = %+v, want admin listing material %d amount 10", i, row, i+1)
		}
	}

	// Favorites and robot events stay empty.
	for _, table := range []string{"material_favorites", "robot_events"} {
		var rows []struct{}
		if err := db.DB().Raw("SELECT 1 FROM `" + table + "` LIMIT 1").Scan(&rows).Error; err != nil {
			t.Errorf("table %s not queryable: %v", table, err)
		}
	}

	// Schema: all unique indexes with exact SQL, all supporting indexes, all
	// new CHECK constraints, and a clean integrity check.
	assertUniqueIndexes(t, db)
	assertIndexesExist(t, db)
	assertSchemaConstraints(t, db)
	assertIntegrityOK(t, db)

	// The new tables are queryable through their adapter models.
	var favorites []materialsqlite.MaterialFavorite
	if err := db.Extract(ctx).Find(&favorites).Error; err != nil {
		t.Errorf("query material_favorites via model: %v", err)
	}
	var events []robotsqlite.RobotEvent
	if err := db.Extract(ctx).Find(&events).Error; err != nil {
		t.Errorf("query robot_events via model: %v", err)
	}
}

// TestRunOnBaselineFixture builds the exact baseline schema and data on a
// fresh temp DB (old five tables only), migrates it, and asserts every §6
// baseline value, data preservation and second-run idempotency.
func TestRunOnBaselineFixture(t *testing.T) {
	db := newTestDB(t)
	ctx := context.Background()

	createLegacySchema(t, db)
	insertBaselineRows(t, db)
	inventoryDDLBefore := tableSQL(t, db, "inventory")
	legacyBefore := legacySnapshot(t, db)

	if err := migration.Run(ctx, db); err != nil {
		t.Fatalf("Run() on baseline fixture error: %v", err)
	}

	assertBaselineBackfill(t, db)

	if got := legacySnapshot(t, db); got != legacyBefore {
		t.Errorf("legacy data changed by migration:\nbefore:\n%s\nafter:\n%s", legacyBefore, got)
	}
	if got := tableSQL(t, db, "inventory"); got != inventoryDDLBefore {
		t.Errorf("legacy inventory table DDL changed:\nbefore: %s\nafter:  %s", inventoryDDLBefore, got)
	}

	// Second run: schema and data must be byte-for-byte unchanged.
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
	assertBaselineBackfill(t, db)
}

func sha256Hex(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

// TestRunOnRepoBaselineCopy copies the repository's sqlite.db into a temp dir
// (the original is only read, never opened with SQLite), migrates the copy and
// verifies the §6 baseline values. If the repository DB is no longer the
// baseline snapshot the test skips rather than failing on unrelated local data.
func TestRunOnRepoBaselineCopy(t *testing.T) {
	srcPath := filepath.Join("..", "..", "sqlite.db")
	original, err := os.ReadFile(srcPath)
	if err != nil {
		t.Skipf("repository sqlite.db not readable: %v", err)
	}
	hashBefore := sha256Hex(original)

	copyPath := filepath.Join(t.TempDir(), "sqlite-copy.db")
	if err := os.WriteFile(copyPath, original, 0o600); err != nil {
		t.Fatalf("write temp copy: %v", err)
	}
	db, err := dbsqlite.New(copyPath)
	if err != nil {
		t.Fatalf("open temp copy: %v", err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Errorf("close temp copy: %v", err)
		}
	})

	// Only assert the pinned baseline if the copy really is the baseline snapshot.
	if got, want := userTables(t, db), []string{"inventory", "market", "materials", "mixes", "users"}; !reflect.DeepEqual(got, want) {
		t.Skipf("repository sqlite.db is not the pre-gameplay baseline (tables = %v)", got)
	}
	preCounts := map[string]int64{
		"users":     2,
		"materials": 9,
		"inventory": 2,
		"market":    5,
		"mixes":     1,
	}
	for table, want := range preCounts {
		if got := countRows(t, db, table); got != want {
			t.Skipf("repository sqlite.db is not the baseline snapshot (%s rows = %d, want %d)", table, got, want)
		}
	}
	for _, m := range baselineMaterials() {
		var name string
		if err := db.DB().Raw("SELECT name FROM materials WHERE id = ?", m.id).Row().Scan(&name); err != nil || name != m.name {
			t.Skipf("repository sqlite.db is not the baseline snapshot (material %d = %q, %v)", m.id, name, err)
		}
	}
	t.Logf("original sqlite.db sha256 before: %s", hashBefore)

	ctx := context.Background()
	legacyBefore := legacySnapshot(t, db)
	inventoryDDLBefore := tableSQL(t, db, "inventory")

	if err := migration.Run(ctx, db); err != nil {
		t.Fatalf("Run() on repository DB copy error: %v", err)
	}
	assertBaselineBackfill(t, db)
	if got := legacySnapshot(t, db); got != legacyBefore {
		t.Errorf("legacy data changed by migration on repository copy:\nbefore:\n%s\nafter:\n%s", legacyBefore, got)
	}
	if got := tableSQL(t, db, "inventory"); got != inventoryDDLBefore {
		t.Errorf("legacy inventory DDL changed on repository copy:\nbefore: %s\nafter:  %s", inventoryDDLBefore, got)
	}

	// Second run on the copy changes nothing.
	schemaAfterFirst := schemaSnapshot(t, db)
	dataAfterFirst := dataSnapshot(t, db)
	if err := migration.Run(ctx, db); err != nil {
		t.Fatalf("second Run() on repository DB copy error: %v", err)
	}
	if got := schemaSnapshot(t, db); got != schemaAfterFirst {
		t.Errorf("schema changed on second Run of repository copy:\nbefore:\n%s\nafter:\n%s", schemaAfterFirst, got)
	}
	if got := dataSnapshot(t, db); got != dataAfterFirst {
		t.Errorf("data changed on second Run of repository copy:\nbefore:\n%s\nafter:\n%s", dataAfterFirst, got)
	}

	// Original file untouched.
	afterBytes, err := os.ReadFile(srcPath)
	if err != nil {
		t.Fatalf("re-read repository sqlite.db: %v", err)
	}
	hashAfter := sha256Hex(afterBytes)
	t.Logf("original sqlite.db sha256 after:  %s", hashAfter)
	if hashAfter != hashBefore {
		t.Errorf("repository sqlite.db hash changed: before %s after %s", hashBefore, hashAfter)
	}
	if hashBefore != "f331cf932393a09bf901dfab439a5c4ba1f86c23755abaa8858d312b3a862e81" {
		t.Logf("note: repository sqlite.db hash differs from the recorded baseline hash %s", "f331cf932393a09bf901dfab439a5c4ba1f86c23755abaa8858d312b3a862e81")
	}
	t.Logf("migrated copy row counts: users=%d materials=%d inventory=%d inventory_slots=%d market=%d market_slots=%d mixers=%d mixes=%d material_favorites=%d robot_events=%d",
		countRows(t, db, "users"), countRows(t, db, "materials"), countRows(t, db, "inventory"),
		countRows(t, db, "inventory_slots"), countRows(t, db, "market"), countRows(t, db, "market_slots"),
		countRows(t, db, "mixers"), countRows(t, db, "mixes"), countRows(t, db, "material_favorites"),
		countRows(t, db, "robot_events"))
}

// TestFreshSchemaChecksEnforced verifies the CHECK constraints of the new
// schema are emitted natively by AutoMigrate and actually enforced by SQLite.
func TestFreshSchemaChecksEnforced(t *testing.T) {
	db := newTestDB(t)
	if err := migration.Run(context.Background(), db); err != nil {
		t.Fatalf("Run() error: %v", err)
	}
	assertSchemaConstraints(t, db)

	t.Run("materials type and sold_count", func(t *testing.T) {
		for _, typ := range []string{"solid", "gas", "liquid"} {
			if err := execSQLErr(db, "INSERT INTO materials (name, price, type) VALUES (?, 1, ?)", "ok-"+typ, typ); err != nil {
				t.Errorf("valid type %q rejected: %v", typ, err)
			}
		}
		if err := execSQLErr(db, "INSERT INTO materials (name, price, type) VALUES ('bad-type', 1, 'plasma')"); err == nil {
			t.Error("invalid materials.type accepted, want CHECK failure")
		}
		if err := execSQLErr(db, "INSERT INTO materials (name, price, sold_count) VALUES ('neg-sold', 1, -1)"); err == nil {
			t.Error("negative materials.sold_count accepted, want CHECK failure")
		}
		// Defaults: type solid, logo '', sold_count 0.
		execSQL(t, db, "INSERT INTO materials (name, price) VALUES ('default-row', 1)")
		var typ, logo string
		var sold int
		if err := db.DB().Raw("SELECT type, logo, sold_count FROM materials WHERE name = 'default-row'").Row().Scan(&typ, &logo, &sold); err != nil {
			t.Fatalf("read default row: %v", err)
		}
		if typ != "solid" || logo != "" || sold != 0 {
			t.Errorf("material defaults = (%q, %q, %d), want (solid, '', 0)", typ, logo, sold)
		}
	})

	t.Run("inventory_slots pair and range checks", func(t *testing.T) {
		ok := []struct {
			name string
			sql  string
			args []any
		}{
			{"empty slot", "INSERT INTO inventory_slots (user_id, slot_index, capacity, material_id, amount) VALUES (1, 1, 10, NULL, 0)", nil},
			{"filled slot", "INSERT INTO inventory_slots (user_id, slot_index, capacity, material_id, amount) VALUES (1, 2, 10, 1, 1)", nil},
			{"overfull legacy slot allowed", "INSERT INTO inventory_slots (user_id, slot_index, capacity, material_id, amount) VALUES (1, 3, 10, 1, 35)", nil},
			{"upgraded capacity 20", "INSERT INTO inventory_slots (user_id, slot_index, capacity, material_id, amount) VALUES (1, 4, 20, 1, 20)", nil},
		}
		for _, tc := range ok {
			if err := execSQLErr(db, tc.sql, tc.args...); err != nil {
				t.Errorf("%s rejected: %v", tc.name, err)
			}
		}
		bad := []struct {
			name string
			sql  string
		}{
			{"NULL material with amount", "INSERT INTO inventory_slots (user_id, slot_index, capacity, material_id, amount) VALUES (2, 1, 10, NULL, 5)"},
			{"material with zero amount", "INSERT INTO inventory_slots (user_id, slot_index, capacity, material_id, amount) VALUES (2, 1, 10, 1, 0)"},
			{"negative amount", "INSERT INTO inventory_slots (user_id, slot_index, capacity, material_id, amount) VALUES (2, 1, 10, 1, -1)"},
			{"invalid capacity", "INSERT INTO inventory_slots (user_id, slot_index, capacity, material_id, amount) VALUES (2, 1, 15, NULL, 0)"},
			{"slot_index zero", "INSERT INTO inventory_slots (user_id, slot_index, capacity, material_id, amount) VALUES (2, 0, 10, NULL, 0)"},
		}
		for _, tc := range bad {
			if err := execSQLErr(db, tc.sql); err == nil {
				t.Errorf("%s accepted, want CHECK failure", tc.name)
			}
		}
	})

	t.Run("mixes duration check", func(t *testing.T) {
		if err := execSQLErr(db, "INSERT INTO mixes (user_id, amount, duration_seconds) VALUES (1, 1, -1)"); err == nil {
			t.Error("negative mixes.duration_seconds accepted, want CHECK failure")
		}
		execSQL(t, db, "INSERT INTO mixes (user_id, amount, duration_seconds) VALUES (1, 1, 0)")
	})

	t.Run("mixers slot and tier checks", func(t *testing.T) {
		bad := []string{
			"INSERT INTO mixers (user_id, slot_index, tier) VALUES (1, 0, 0)",
			"INSERT INTO mixers (user_id, slot_index, tier) VALUES (1, 5, 0)",
			"INSERT INTO mixers (user_id, slot_index, tier) VALUES (1, 1, -1)",
			"INSERT INTO mixers (user_id, slot_index, tier) VALUES (1, 1, 8)",
		}
		for _, q := range bad {
			if err := execSQLErr(db, q); err == nil {
				t.Errorf("invalid mixer accepted: %s", q)
			}
		}
		execSQL(t, db, "INSERT INTO mixers (user_id, slot_index, tier) VALUES (1, 4, 7)")
	})

	t.Run("market_slots total check", func(t *testing.T) {
		if err := execSQLErr(db, "INSERT INTO market_slots (user_id, total) VALUES (1, 15)"); err == nil {
			t.Error("market_slots.total 15 accepted, want CHECK failure")
		}
		execSQL(t, db, "INSERT INTO market_slots (user_id, total) VALUES (1, 20)")
	})

	t.Run("robot_events amount and price checks", func(t *testing.T) {
		if err := execSQLErr(db, "INSERT INTO robot_events (user_id, material_id, market_id, amount, price) VALUES (1, 1, 1, 0, 1)"); err == nil {
			t.Error("robot_events.amount 0 accepted, want CHECK failure")
		}
		if err := execSQLErr(db, "INSERT INTO robot_events (user_id, material_id, market_id, amount, price) VALUES (1, 1, 1, 1, -1)"); err == nil {
			t.Error("robot_events.price -1 accepted, want CHECK failure")
		}
		execSQL(t, db, "INSERT INTO robot_events (user_id, material_id, market_id, amount, price) VALUES (1, 1, 1, 1, 0)")
	})
}

// TestMigratedLegacyTablesEnforceNewChecks covers risk R1: after AutoMigrate
// rebuilds existing materials/mixes to add the new CHECK constraints, the new
// and the old constraints and unique indexes must all be enforced.
func TestMigratedLegacyTablesEnforceNewChecks(t *testing.T) {
	db := newTestDB(t)
	createLegacySchema(t, db)
	// A row that must survive the rebuild and satisfy the new CHECKs.
	insertBaselineRows(t, db)
	if err := migration.Run(context.Background(), db); err != nil {
		t.Fatalf("Run() error: %v", err)
	}
	assertSchemaConstraints(t, db)

	// New CHECKs on rebuilt tables.
	if err := execSQLErr(db, "INSERT INTO materials (name, price, type) VALUES ('bad-type', 1, 'plasma')"); err == nil {
		t.Error("materials.type CHECK not enforced after rebuild")
	}
	if err := execSQLErr(db, "INSERT INTO materials (name, price, sold_count) VALUES ('neg-sold', 1, -1)"); err == nil {
		t.Error("materials.sold_count CHECK not enforced after rebuild")
	}
	if err := execSQLErr(db, "INSERT INTO mixes (user_id, amount, duration_seconds) VALUES (1, 1, -1)"); err == nil {
		t.Error("mixes.duration_seconds CHECK not enforced after rebuild")
	}

	// Old CHECKs survived the rebuild.
	if err := execSQLErr(db, "INSERT INTO materials (name, price) VALUES ('neg-price', -1)"); err == nil {
		t.Error("materials.price CHECK lost after rebuild")
	}
	if err := execSQLErr(db, "INSERT INTO materials (name, price, first_ingredient_id, second_ingredient_id) VALUES ('bad-recipe', 1, 5, 2)"); err == nil {
		t.Error("materials ingredient-order CHECK lost after rebuild")
	}
	if err := execSQLErr(db, "INSERT INTO mixes (user_id, amount) VALUES (1, 11)"); err == nil {
		t.Error("mixes.amount CHECK lost after rebuild")
	}
	if err := execSQLErr(db, "INSERT INTO users (username, password, balance) VALUES ('neg', 'x', -1)"); err == nil {
		t.Error("users.balance CHECK lost")
	}

	// Old unique indexes survived the rebuild.
	if err := execSQLErr(db, "INSERT INTO materials (name, price) VALUES ('water', 5)"); err == nil {
		t.Error("materials.name unique index lost after rebuild")
	}
	// The legacy inventory archive intentionally has no unique index: duplicate
	// (user_id, material_id) rows are valid archive data.
	if err := execSQLErr(db, "INSERT INTO inventory (user_id, material_id, amount) VALUES (2, 4, 1)"); err != nil {
		t.Errorf("duplicate legacy inventory archive row rejected after rebuild: %v", err)
	}
	if err := migration.Run(context.Background(), db); err != nil {
		t.Fatalf("second Run() error: %v", err)
	}
}

// TestFreshMigratedDBSeedStyle proves a fresh migrated DB accepts the default
// seed shape (9 materials + 5 admin listings) through the repositories while
// cmd/seed is being updated, and that re-running migration leaves seeded data
// untouched.
func TestFreshMigratedDBSeedStyle(t *testing.T) {
	db := newTestDB(t)
	ctx := context.Background()
	if err := migration.Run(ctx, db); err != nil {
		t.Fatalf("Run() error: %v", err)
	}

	matRepo := materialsqlite.NewMaterialRepo(db)
	marketRepo := marketsqlite.NewMarketRepo(db)

	type seedDef struct {
		name    string
		price   int
		mixTime int
		first   string
		second  string
		typ     string
	}
	defs := []seedDef{
		{name: "water", price: 5, typ: "liquid"},
		{name: "dirt", price: 15, typ: "solid"},
		{name: "weed_seed", price: 100, typ: "solid"},
		{name: "warm_air", price: 5, typ: "gas"},
		{name: "paper", price: 5, typ: "solid"},
		{name: "planted_weed", price: 120, mixTime: 5, first: "dirt", second: "weed_seed", typ: "solid"},
		{name: "weed", price: 155, mixTime: 30, first: "planted_weed", second: "water", typ: "solid"},
		{name: "dried_weed", price: 170, mixTime: 10, first: "weed", second: "warm_air", typ: "solid"},
		{name: "weed_cigarette", price: 180, mixTime: 5, first: "dried_weed", second: "paper", typ: "solid"},
	}
	ids := map[string]uint{}
	now := time.Now()
	for _, def := range defs {
		mat := materialdomain.Material{
			Name:    def.name,
			Price:   def.price,
			MixTime: def.mixTime,
			Type:    def.typ,
			Logo:    materialdomain.DefaultLogo(def.name),
		}
		if def.first != "" && def.second != "" {
			a, b := ids[def.first], ids[def.second]
			if a > b {
				a, b = b, a
			}
			mat.FirstIngredientID, mat.SecondIngredientID = a, b
		}
		if err := matRepo.Add(ctx, &mat); err != nil {
			t.Fatalf("seed-style Add(%s): %v", def.name, err)
		}
		if mat.ID == 0 {
			t.Fatalf("seed-style Add(%s) did not set ID", def.name)
		}
		ids[def.name] = mat.ID
	}

	mats, err := matRepo.All(ctx)
	if err != nil {
		t.Fatalf("All materials: %v", err)
	}
	if len(mats) != 9 {
		t.Fatalf("materials after seed-style inserts = %d, want 9", len(mats))
	}
	adminListings := 0
	for _, mat := range mats {
		if mat.Type != "solid" && mat.Type != "gas" && mat.Type != "liquid" {
			t.Errorf("material %s type = %q", mat.Name, mat.Type)
		}
		grid, err := materialdomain.ParseLogo(json.RawMessage(mustJSON(t, mat.Logo)))
		if err != nil || materialdomain.ValidateLogo(grid) != nil {
			t.Errorf("material %s logo invalid after round trip: %v", mat.Name, err)
		}
		if mat.SoldCount != 0 {
			t.Errorf("material %s sold_count = %d, want 0", mat.Name, mat.SoldCount)
		}
		if !mat.IsRaw() {
			continue
		}
		exists, err := marketRepo.CheckAdminMarketExists(ctx, mat.ID)
		if err != nil {
			t.Fatalf("CheckAdminMarketExists(%s): %v", mat.Name, err)
		}
		if exists {
			continue
		}
		if err := marketRepo.Add(ctx, marketdomain.Market{UserID: 0, MaterialID: mat.ID, Amount: 10, DateTime: now}); err != nil {
			t.Fatalf("seed-style admin listing for %s: %v", mat.Name, err)
		}
		adminListings++
	}
	if adminListings != 5 {
		t.Fatalf("admin listings inserted = %d, want 5", adminListings)
	}
	if got := countRows(t, db, "market"); got != 5 {
		t.Fatalf("market rows = %d, want 5", got)
	}

	// "Seed twice": every material name and admin listing already exists, so a
	// second pass inserts nothing.
	secondPass := 0
	for _, def := range defs {
		if _, err := matRepo.FindIDByName(ctx, def.name); err == nil {
			secondPass++
			continue
		}
		t.Fatalf("material %s missing on second seed pass", def.name)
	}
	if secondPass != 9 {
		t.Fatalf("second seed pass found %d existing materials, want 9", secondPass)
	}
	if got := countRows(t, db, "materials"); got != 9 {
		t.Fatalf("materials rows = %d, want 9", got)
	}
	if got := countRows(t, db, "market"); got != 5 {
		t.Fatalf("market rows = %d, want 5", got)
	}

	// Re-running migration on the seeded DB changes nothing.
	dataBefore := dataSnapshot(t, db)
	schemaBefore := schemaSnapshot(t, db)
	if err := migration.Run(ctx, db); err != nil {
		t.Fatalf("Run() on seeded DB error: %v", err)
	}
	if dataAfter := dataSnapshot(t, db); dataAfter != dataBefore {
		t.Errorf("Run() changed seeded data:\nbefore:\n%s\nafter:\n%s", dataBefore, dataAfter)
	}
	if schemaAfter := schemaSnapshot(t, db); schemaAfter != schemaBefore {
		t.Errorf("Run() changed seeded schema:\nbefore:\n%s\nafter:\n%s", schemaBefore, schemaAfter)
	}
}

func mustJSON(t *testing.T, grid any) string {
	t.Helper()
	raw, err := json.Marshal(grid)
	if err != nil {
		t.Fatalf("marshal logo grid: %v", err)
	}
	return string(raw)
}
