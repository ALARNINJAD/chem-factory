// Command seed populates a migrated Chem-Factory database with the default
// admin materials and their shop listings.
//
// Run it from the repository root: the default materials are read from
// pkg/material/default_materials.json relative to the current working
// directory. Configuration (DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME,
// SECRET_KEY, ...) is loaded through
// internal/config and the target database must already be migrated (see
// cmd/migration).
package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"time"

	"chem-factory/internal/config"
	marketmysql "chem-factory/internal/modules/market/adapter/mysql"
	marketdomain "chem-factory/internal/modules/market/domain"
	materialmysql "chem-factory/internal/modules/material/adapter/mysql"
	materialdomain "chem-factory/internal/modules/material/domain"
	"chem-factory/pkg/apperr"
	"chem-factory/pkg/gameconfig"
	"chem-factory/utils/mysql"
)

const (
	// defaultMaterialsPath is resolved relative to the current working
	// directory, which must be the repository root.
	defaultMaterialsPath = "pkg/material/default_materials.json"
	adminShopAmount      = 10
)

type defaultMaterial struct {
	Name                 string `json:"name"`
	Price                int    `json:"price"`
	Type                 string `json:"type"`
	MixTime              int    `json:"mix_time"`
	FirstIngredientName  string `json:"first_ingredient_name"`
	SecondIngredientName string `json:"second_ingredient_name"`
}

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}

func run() (retErr error) {
	cfg, err := config.Load()
	if err != nil {
		return fmt.Errorf("seed: load config: %w", err)
	}

	db, err := mysql.New(mysql.Config{Host: cfg.DBHost, Port: cfg.DBPort, User: cfg.DBUser, Password: cfg.DBPassword, Name: cfg.DBName})
	if err != nil {
		return fmt.Errorf("seed: open database: %w", err)
	}
	defer func() {
		if closeErr := db.Close(); closeErr != nil && retErr == nil {
			retErr = fmt.Errorf("seed: close database: %w", closeErr)
		}
	}()

	ctx := context.Background()
	if err := seed(ctx, db); err != nil {
		return err
	}

	log.Println("seed: database seeding completed successfully")
	return nil
}

func seed(ctx context.Context, db *mysql.Database) error {
	if err := createMaterials(ctx, db); err != nil {
		return err
	}
	return createShopMaterials(ctx, db)
}

func createMaterials(ctx context.Context, db *mysql.Database) error {
	data, err := os.ReadFile(filepath.Join("pkg", "material", "default_materials.json"))
	if err != nil {
		return fmt.Errorf("seed: read %s (run from the repository root): %w", defaultMaterialsPath, err)
	}

	var materials []defaultMaterial
	if err := json.Unmarshal(data, &materials); err != nil {
		return fmt.Errorf("seed: parse %s: %w", defaultMaterialsPath, err)
	}

	repo := materialmysql.NewMaterialRepo(db)

	for _, m := range materials {
		// An existing material is skipped; only a NotFound result means the
		// material still has to be inserted. Any other error is fatal.
		if _, err := repo.FindIDByName(ctx, m.Name); err == nil {
			continue
		} else if !apperr.Is(err, apperr.KindNotFound) {
			return fmt.Errorf("seed: check material %q existence: %w", m.Name, err)
		}

		var (
			firstID  uint
			secondID uint
		)
		if m.FirstIngredientName != "" && m.SecondIngredientName != "" {
			fID, err := repo.FindIDByName(ctx, m.FirstIngredientName)
			if err != nil {
				return fmt.Errorf("seed: find first ingredient %q of material %q: %w", m.FirstIngredientName, m.Name, err)
			}
			sID, err := repo.FindIDByName(ctx, m.SecondIngredientName)
			if err != nil {
				return fmt.Errorf("seed: find second ingredient %q of material %q: %w", m.SecondIngredientName, m.Name, err)
			}

			if fID > sID {
				fID, sID = sID, fID
			}
			firstID = fID
			secondID = sID
		}

		materialType := m.Type
		if materialType == "" {
			materialType = gameconfig.MaterialTypeSolid
		}

		if err := repo.Add(ctx, &materialdomain.Material{
			Name:               m.Name,
			Price:              m.Price,
			MixTime:            m.MixTime,
			Type:               materialType,
			Logo:               materialdomain.DefaultLogo(m.Name),
			SoldCount:          0,
			FirstIngredientID:  firstID,
			SecondIngredientID: secondID,
		}); err != nil {
			// Preserved behavior: a material that cannot be added (for
			// example a duplicate recipe conflict) is logged and seeding
			// continues.
			log.Printf("seed: could not add material %q: %v", m.Name, err)
		}
	}

	return nil
}

func createShopMaterials(ctx context.Context, db *mysql.Database) error {
	materialRepo := materialmysql.NewMaterialRepo(db)
	marketRepo := marketmysql.NewMarketRepo(db)

	materials, err := materialRepo.All(ctx)
	if err != nil {
		return fmt.Errorf("seed: list materials for shop seed: %w", err)
	}

	for _, mat := range materials {
		if !mat.IsRaw() {
			continue
		}

		exists, err := marketRepo.CheckAdminMarketExists(ctx, mat.ID)
		if err != nil {
			return fmt.Errorf("seed: check admin market listing for material %q: %w", mat.Name, err)
		}
		if exists {
			continue
		}

		if err := marketRepo.Add(ctx, marketdomain.Market{
			UserID:     0,
			MaterialID: mat.ID,
			Amount:     adminShopAmount,
			DateTime:   time.Now(),
		}); err != nil {
			// Preserved behavior: a listing that cannot be added is logged
			// and seeding continues.
			log.Printf("seed: could not add shop material %q: %v", mat.Name, err)
		}
	}

	return nil
}
