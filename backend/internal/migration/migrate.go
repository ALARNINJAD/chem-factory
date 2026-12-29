// Package migration applies the Chem-Factory MySQL schema from ordered SQL
// migration files embedded in the binary and backfills data required by newer
// releases (design 03 §6).
//
// Migration files live in migrations/ and run in filename order. Applied files
// are recorded in the schema_migrations table so each file runs at most once;
// rerunning Run skips applied files and applies only new ones. The backfill
// steps live in backfill.go.
package migration

import (
	"context"
	"fmt"

	dbmysql "chem-factory/utils/mysql"
)

// Run applies pending SQL migrations and backfills legacy rows. It is the
// single entrypoint called by cmd/migration.
//
// SQL migrations run in filename order on a single dedicated connection and
// each filename is recorded in schema_migrations after its statements succeed.
// The migration files are additive and idempotent: they never drop tables or
// columns and never delete rows. Backfill (see backfill.go) runs in one
// transaction after the SQL migrations and is naturally idempotent, so running
// Run repeatedly leaves data unchanged. Any error (including a canceled
// context) is returned wrapped.
func Run(ctx context.Context, db *dbmysql.Database) error {
	if db == nil {
		return fmt.Errorf("migration: nil database")
	}
	if err := runSQLMigrations(ctx, db, migrationsFS); err != nil {
		return err
	}
	return backfill(ctx, db)
}
