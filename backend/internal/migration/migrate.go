// Package migration applies the Chem-Factory SQLite schema and backfills
// data required by newer releases (design 03 §6).
//
// The schema is defined by the GORM tags on the adapter models; this package
// only orchestrates AutoMigrate over those models so that model tags remain
// the single source of truth for columns, constraints, and indexes. The
// backfill steps live in backfill.go.
package migration

import (
	"context"
	"fmt"

	inventorysqlite "chem-factory/internal/modules/inventory/adapter/sqlite"
	marketsqlite "chem-factory/internal/modules/market/adapter/sqlite"
	materialsqlite "chem-factory/internal/modules/material/adapter/sqlite"
	mixerSQLite "chem-factory/internal/modules/mixer/adapter/sqlite"
	mixersqlite "chem-factory/internal/modules/mixers/adapter/sqlite"
	robotsqlite "chem-factory/internal/modules/robotevents/adapter/sqlite"
	usersqlite "chem-factory/internal/modules/user/adapter/sqlite"
	dbsqlite "chem-factory/utils/sqlite"
)

// Run creates or updates the database schema and backfills legacy rows. It is
// the single entrypoint called by cmd/migration and the test harness.
//
// Step A (AutoMigrate) covers the ten tables: users, materials, legacy
// inventory (kept as an archive), inventory_slots, material_favorites,
// market, market_slots, mixes, mixers and robot_events. AutoMigrate is
// additive and idempotent: it never drops tables or columns and never deletes
// rows (on SQLite it may rebuild a table to add new CHECK constraints, copying
// every row). Step B (backfill, see backfill.go) runs in one transaction and
// is naturally idempotent, so running Run repeatedly leaves data unchanged.
// Any error (including a canceled context) is returned wrapped.
func Run(ctx context.Context, db *dbsqlite.Database) error {
	if db == nil {
		return fmt.Errorf("migration: nil database")
	}
	if err := migrateSchema(ctx, db); err != nil {
		return err
	}
	return backfill(ctx, db)
}

// migrateSchema runs GORM AutoMigrate over the adapter models in design order.
func migrateSchema(ctx context.Context, db *dbsqlite.Database) error {
	err := db.DB().WithContext(ctx).AutoMigrate(
		&usersqlite.User{},
		&materialsqlite.Material{},
		&inventorysqlite.Inventory{},
		&inventorysqlite.InventorySlot{},
		&materialsqlite.MaterialFavorite{},
		&marketsqlite.Market{},
		&marketsqlite.MarketSlot{},
		&mixerSQLite.Mix{},
		&mixersqlite.Mixer{},
		&robotsqlite.RobotEvent{},
	)
	if err != nil {
		return fmt.Errorf("migration: automigrate: %w", err)
	}
	return nil
}
