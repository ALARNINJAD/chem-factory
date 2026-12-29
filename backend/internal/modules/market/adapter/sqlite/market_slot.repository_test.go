package sqlite_test

import (
	"context"
	"testing"

	marketsqlite "chem-factory/internal/modules/market/adapter/sqlite"
	"chem-factory/pkg/apperr"
	"chem-factory/pkg/gameconfig"
	"chem-factory/pkg/lang"
	dbsqlite "chem-factory/utils/sqlite"
)

func newMarketSlotTestDB(t *testing.T) (*marketsqlite.MarketSlotRepo, *dbsqlite.Database) {
	t.Helper()

	db := openMarketTestDB(t)
	if err := db.DB().AutoMigrate(&marketsqlite.MarketSlot{}); err != nil {
		t.Fatalf("AutoMigrate market_slots: %v", err)
	}
	return marketsqlite.NewMarketSlotRepo(db), db
}

func countMarketSlotRows(t *testing.T, db *dbsqlite.Database) int64 {
	t.Helper()
	var count int64
	if err := db.DB().Model(&marketsqlite.MarketSlot{}).Count(&count).Error; err != nil {
		t.Fatalf("count market_slots rows: %v", err)
	}
	return count
}

func TestMarketSlotSchemaDefaultAndCheckConstraint(t *testing.T) {
	_, db := newMarketSlotTestDB(t)

	// The table name is market_slots.
	var tableName string
	if err := db.DB().Raw("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?", "market_slots").
		Scan(&tableName).Error; err != nil {
		t.Fatalf("query sqlite_master: %v", err)
	}
	if tableName != "market_slots" {
		t.Fatalf("table = %q, want market_slots", tableName)
	}

	// The column default is 10 when total is omitted.
	if err := db.DB().Exec("INSERT INTO market_slots (user_id) VALUES (?)", 9).Error; err != nil {
		t.Fatalf("raw insert with default total: %v", err)
	}
	var total int
	if err := db.DB().Raw("SELECT total FROM market_slots WHERE user_id = ?", 9).Scan(&total).Error; err != nil {
		t.Fatalf("select defaulted total: %v", err)
	}
	if total != gameconfig.MarketBaseSlots {
		t.Fatalf("defaulted total = %d, want %d", total, gameconfig.MarketBaseSlots)
	}

	// Values outside (10, 20) are rejected by the check constraint.
	if err := db.DB().Exec("INSERT INTO market_slots (user_id, total) VALUES (?, ?)", 10, 15).Error; err == nil {
		t.Fatal("raw insert total=15 succeeded, want check constraint error")
	}
	if err := db.DB().Exec("UPDATE market_slots SET total = ? WHERE user_id = ?", 15, 9).Error; err == nil {
		t.Fatal("update total=15 succeeded, want check constraint error")
	}
	if err := db.DB().Exec("UPDATE market_slots SET total = ? WHERE user_id = ?", 20, 9).Error; err != nil {
		t.Fatalf("update total=20 failed: %v", err)
	}
}

func TestMarketSlotGetTotalMissingReturnsDefaultWithoutCreating(t *testing.T) {
	repo, db := newMarketSlotTestDB(t)
	ctx := context.Background()

	total, err := repo.GetTotal(ctx, 7)
	if err != nil {
		t.Fatalf("GetTotal missing row: %v", err)
	}
	if total != gameconfig.MarketBaseSlots {
		t.Fatalf("GetTotal missing row = %d, want %d", total, gameconfig.MarketBaseSlots)
	}
	if rows := countMarketSlotRows(t, db); rows != 0 {
		t.Fatalf("market_slots rows after GetTotal = %d, want 0 (read must not create)", rows)
	}
}

func TestMarketSlotEnsureRowIsIdempotent(t *testing.T) {
	repo, db := newMarketSlotTestDB(t)
	ctx := context.Background()

	if err := repo.EnsureRow(ctx, 7); err != nil {
		t.Fatalf("EnsureRow first: %v", err)
	}
	if rows := countMarketSlotRows(t, db); rows != 1 {
		t.Fatalf("market_slots rows after first EnsureRow = %d, want 1", rows)
	}
	total, err := repo.GetTotal(ctx, 7)
	if err != nil {
		t.Fatalf("GetTotal after EnsureRow: %v", err)
	}
	if total != gameconfig.MarketBaseSlots {
		t.Fatalf("total after EnsureRow = %d, want %d", total, gameconfig.MarketBaseSlots)
	}

	// A second EnsureRow is a no-op: still one row with the same total.
	if err := repo.EnsureRow(ctx, 7); err != nil {
		t.Fatalf("EnsureRow second: %v", err)
	}
	if rows := countMarketSlotRows(t, db); rows != 1 {
		t.Fatalf("market_slots rows after second EnsureRow = %d, want 1", rows)
	}

	// EnsureRow never downgrades an expanded row.
	if err := repo.Expand(ctx, 7); err != nil {
		t.Fatalf("Expand: %v", err)
	}
	if err := repo.EnsureRow(ctx, 7); err != nil {
		t.Fatalf("EnsureRow after Expand: %v", err)
	}
	total, err = repo.GetTotal(ctx, 7)
	if err != nil {
		t.Fatalf("GetTotal after EnsureRow(expanded): %v", err)
	}
	if total != gameconfig.MarketMaxSlots {
		t.Fatalf("total after EnsureRow on expanded row = %d, want %d", total, gameconfig.MarketMaxSlots)
	}
	if rows := countMarketSlotRows(t, db); rows != 1 {
		t.Fatalf("market_slots rows at end = %d, want 1", rows)
	}

	// Another user gets their own row at the base allowance.
	if err := repo.EnsureRow(ctx, 8); err != nil {
		t.Fatalf("EnsureRow user 8: %v", err)
	}
	if rows := countMarketSlotRows(t, db); rows != 2 {
		t.Fatalf("market_slots rows after second user = %d, want 2", rows)
	}
	total, err = repo.GetTotal(ctx, 8)
	if err != nil {
		t.Fatalf("GetTotal user 8: %v", err)
	}
	if total != gameconfig.MarketBaseSlots {
		t.Fatalf("total for user 8 = %d, want %d", total, gameconfig.MarketBaseSlots)
	}
}

func TestMarketSlotExpandAndAlreadyExpandedConflict(t *testing.T) {
	repo, db := newMarketSlotTestDB(t)
	ctx := context.Background()

	if err := repo.EnsureRow(ctx, 7); err != nil {
		t.Fatalf("EnsureRow 7: %v", err)
	}
	if err := repo.EnsureRow(ctx, 8); err != nil {
		t.Fatalf("EnsureRow 8: %v", err)
	}

	if err := repo.Expand(ctx, 7); err != nil {
		t.Fatalf("Expand first: %v", err)
	}
	total, err := repo.GetTotal(ctx, 7)
	if err != nil {
		t.Fatalf("GetTotal after Expand: %v", err)
	}
	if total != gameconfig.MarketMaxSlots {
		t.Fatalf("total after Expand = %d, want %d", total, gameconfig.MarketMaxSlots)
	}

	// Second Expand updates 0 rows → 409 market already expanded.
	err = repo.Expand(ctx, 7)
	assertAppErr(t, err, apperr.KindConflict, lang.ErrorMarketAlreadyExpanded, lang.MessageMarketAlreadyExpanded)
	if total, err := repo.GetTotal(ctx, 7); err != nil || total != gameconfig.MarketMaxSlots {
		t.Fatalf("total after second Expand = (%d,%v), want (%d,nil)", total, err, gameconfig.MarketMaxSlots)
	}

	// Only the target user is expanded.
	if total, err := repo.GetTotal(ctx, 8); err != nil || total != gameconfig.MarketBaseSlots {
		t.Fatalf("total for user 8 = (%d,%v), want (%d,nil)", total, err, gameconfig.MarketBaseSlots)
	}

	// Expand on a missing row updates 0 rows → 409 and creates nothing.
	err = repo.Expand(ctx, 99)
	assertAppErr(t, err, apperr.KindConflict, lang.ErrorMarketAlreadyExpanded, lang.MessageMarketAlreadyExpanded)
	if rows := countMarketSlotRows(t, db); rows != 2 {
		t.Fatalf("market_slots rows after failed Expand = %d, want 2", rows)
	}
	if total, err := repo.GetTotal(ctx, 99); err != nil || total != gameconfig.MarketBaseSlots {
		t.Fatalf("total for user 99 = (%d,%v), want (%d,nil)", total, err, gameconfig.MarketBaseSlots)
	}
}

func TestMarketSlotRepoDBErrorsAreInternal(t *testing.T) {
	repo, db := newMarketSlotTestDB(t)
	ctx := context.Background()

	if err := db.DB().Exec("DROP TABLE market_slots").Error; err != nil {
		t.Fatalf("drop market_slots: %v", err)
	}

	_, err := repo.GetTotal(ctx, 7)
	assertAppErr(t, err, apperr.KindInternal, lang.ErrorUnexpected, lang.MessageUnexpected)
	err = repo.EnsureRow(ctx, 7)
	assertAppErr(t, err, apperr.KindInternal, lang.ErrorUnexpected, lang.MessageUnexpected)
	err = repo.Expand(ctx, 7)
	assertAppErr(t, err, apperr.KindInternal, lang.ErrorUnexpected, lang.MessageUnexpected)
}
