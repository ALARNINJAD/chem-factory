package migration

import (
	"context"
	"database/sql"
	"embed"
	"fmt"
	"io/fs"
	"sort"
	"strings"

	dbmysql "chem-factory/utils/mysql"
)

// migrationsFS embeds the ordered SQL migration files in the binary.
//
//go:embed migrations/*.sql
var migrationsFS embed.FS

const createSchemaMigrationsTable = "CREATE TABLE IF NOT EXISTS `schema_migrations` (" +
	"`id` bigint unsigned NOT NULL AUTO_INCREMENT," +
	"`migration` varchar(255) NOT NULL," +
	"`applied_at` datetime(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6)," +
	"PRIMARY KEY (`id`)," +
	"UNIQUE KEY `uni_schema_migrations_migration` (`migration`)" +
	") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci"

// runSQLMigrations applies pending SQL migration files from fsys in filename
// order, recording each filename in schema_migrations after all of its
// statements succeed. Applied files are skipped. All statements run on one
// dedicated connection so session variables and PREPARE/EXECUTE work across
// statements of a file.
func runSQLMigrations(ctx context.Context, db *dbmysql.Database, fsys fs.FS) error {
	if db == nil {
		return fmt.Errorf("migration: nil database")
	}
	if err := ctx.Err(); err != nil {
		return fmt.Errorf("migration: %w", err)
	}

	sqlDB, err := db.DB().DB()
	if err != nil {
		return fmt.Errorf("migration: get sql database: %w", err)
	}
	conn, err := sqlDB.Conn(ctx)
	if err != nil {
		return fmt.Errorf("migration: acquire connection: %w", err)
	}
	defer func() { _ = conn.Close() }()

	if _, err := conn.ExecContext(ctx, createSchemaMigrationsTable); err != nil {
		return fmt.Errorf("migration: create schema_migrations: %w", err)
	}

	applied, err := loadAppliedMigrations(ctx, conn)
	if err != nil {
		return err
	}

	names, err := migrationFiles(fsys)
	if err != nil {
		return err
	}

	for _, name := range names {
		if applied[name] {
			continue
		}
		if err := ctx.Err(); err != nil {
			return fmt.Errorf("migration: %w", err)
		}
		body, err := fs.ReadFile(fsys, "migrations/"+name)
		if err != nil {
			return fmt.Errorf("migration: read %s: %w", name, err)
		}
		statements := splitStatements(string(body))
		for i, stmt := range statements {
			if err := ctx.Err(); err != nil {
				return fmt.Errorf("migration: %s: %w", name, err)
			}
			if _, err := conn.ExecContext(ctx, stmt); err != nil {
				return fmt.Errorf("migration: %s: statement %d (%s): %w", name, i+1, previewStatement(stmt), err)
			}
		}
		if _, err := conn.ExecContext(ctx,
			"INSERT INTO schema_migrations (migration) VALUES (?)", name,
		); err != nil {
			return fmt.Errorf("migration: record %s: %w", name, err)
		}
		applied[name] = true
	}
	return nil
}

func loadAppliedMigrations(ctx context.Context, conn *sql.Conn) (map[string]bool, error) {
	rows, err := conn.QueryContext(ctx, "SELECT migration FROM schema_migrations")
	if err != nil {
		return nil, fmt.Errorf("migration: load applied migrations: %w", err)
	}
	defer func() { _ = rows.Close() }()

	applied := make(map[string]bool)
	for rows.Next() {
		var name string
		if err := rows.Scan(&name); err != nil {
			return nil, fmt.Errorf("migration: scan applied migration: %w", err)
		}
		applied[name] = true
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("migration: iterate applied migrations: %w", err)
	}
	if err := rows.Close(); err != nil {
		return nil, fmt.Errorf("migration: close applied migrations: %w", err)
	}
	return applied, nil
}

// migrationFiles returns the names of the .sql files under migrations sorted
// by filename (apply order).
func migrationFiles(fsys fs.FS) ([]string, error) {
	entries, err := fs.ReadDir(fsys, "migrations")
	if err != nil {
		return nil, fmt.Errorf("migration: read migrations directory: %w", err)
	}
	var names []string
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".sql") {
			continue
		}
		names = append(names, entry.Name())
	}
	sort.Strings(names)
	return names, nil
}

// previewStatement returns a short single-line preview for error messages.
func previewStatement(stmt string) string {
	const maxLen = 120
	flat := strings.Join(strings.Fields(stmt), " ")
	if len(flat) > maxLen {
		return flat[:maxLen] + "..."
	}
	return flat
}
