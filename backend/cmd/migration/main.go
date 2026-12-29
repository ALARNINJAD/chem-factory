// Command migration applies the Chem-Factory SQLite schema from the
// environment configuration. It is additive and never deletes data.
package main

import (
	"context"
	"fmt"
	"log"

	"chem-factory/internal/config"
	"chem-factory/internal/migration"
	"chem-factory/utils/sqlite"
)

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}

func run() (err error) {
	cfg, err := config.Load()
	if err != nil {
		return fmt.Errorf("migration: load config: %w", err)
	}

	db, err := sqlite.New(cfg.DBPath)
	if err != nil {
		return fmt.Errorf("migration: %w", err)
	}
	defer func() {
		if closeErr := db.Close(); closeErr != nil && err == nil {
			err = fmt.Errorf("migration: %w", closeErr)
		}
	}()

	if err := migration.Run(context.Background(), db); err != nil {
		return err
	}

	log.Println("migration completed successfully")
	return nil
}
