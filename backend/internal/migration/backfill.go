package migration

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"time"

	materialdomain "chem-factory/internal/modules/material/domain"
	"chem-factory/pkg/apperr"
	"chem-factory/pkg/gameconfig"
	dbsqlite "chem-factory/utils/sqlite"
	"gorm.io/gorm"
)

// backfill applies the data backfill of design 03 §6 step B in a single
// transaction (all-or-nothing). Every step is guarded so a second run changes
// nothing. No step deletes or truncates rows, sets mixes.mixer_id, or writes
// to the legacy `inventory` archive.
func backfill(ctx context.Context, db *dbsqlite.Database) error {
	now := time.Now()
	err := db.WithTx(ctx, func(txCtx context.Context) error {
		tx := db.Extract(txCtx)

		if err := backfillBuiltinMaterialTypes(tx); err != nil {
			return fmt.Errorf("B1 built-in material types: %w", err)
		}
		if err := backfillMaterialLogos(tx); err != nil {
			return fmt.Errorf("B2 material logos: %w", err)
		}
		userIDs, err := backfillUserGameState(tx, now)
		if err != nil {
			return fmt.Errorf("B3 user game state: %w", err)
		}
		if err := backfillLegacyInventory(tx, userIDs, now); err != nil {
			return fmt.Errorf("B4 legacy holdings: %w", err)
		}
		if err := backfillLegacyMixDurations(tx); err != nil {
			return fmt.Errorf("B5 legacy mix durations: %w", err)
		}
		// B6: market, material_favorites and robot_events have nothing to
		// backfill.
		return nil
	})
	if err != nil {
		return apperr.Internal(fmt.Errorf("migration: backfill: %w", err))
	}
	return nil
}

// B1: built-in materials get their real type. User-created materials keep the
// column default `solid`; only rows that still carry that default are touched.
func backfillBuiltinMaterialTypes(tx *gorm.DB) error {
	if err := tx.Exec(
		"UPDATE materials SET type = ? WHERE name = ? AND type = ?",
		gameconfig.MaterialTypeLiquid, "water", gameconfig.MaterialTypeSolid,
	).Error; err != nil {
		return err
	}
	if err := tx.Exec(
		"UPDATE materials SET type = ? WHERE name = ? AND type = ?",
		gameconfig.MaterialTypeGas, "warm_air", gameconfig.MaterialTypeSolid,
	).Error; err != nil {
		return err
	}
	return nil
}

// B2: every material with an empty logo gets the canonical default logo for
// its name. The `logo = ”` predicate keeps existing (custom) logos untouched
// and makes the step idempotent.
func backfillMaterialLogos(tx *gorm.DB) error {
	var rows []struct {
		ID   uint
		Name string
	}
	if err := tx.Raw("SELECT id, name FROM materials WHERE logo = ''").Scan(&rows).Error; err != nil {
		return err
	}
	for _, row := range rows {
		logo, err := materialdomain.CanonicalLogoJSON(materialdomain.DefaultLogo(row.Name))
		if err != nil {
			return fmt.Errorf("material %d (%q): %w", row.ID, row.Name, err)
		}
		if err := tx.Exec(
			"UPDATE materials SET logo = ? WHERE id = ? AND logo = ''",
			logo, row.ID,
		).Error; err != nil {
			return fmt.Errorf("material %d: %w", row.ID, err)
		}
	}
	return nil
}

// B3: every user gets a market_slots row (total 10) and mixer slot 1 at tier
// 0. ON CONFLICT DO NOTHING leaves existing rows (for example an expanded
// market or an upgraded/extra mixer) untouched. It returns the user ids
// ordered by id for B4.
func backfillUserGameState(tx *gorm.DB, now time.Time) ([]uint, error) {
	var userIDs []uint
	if err := tx.Table("users").Order("id ASC").Pluck("id", &userIDs).Error; err != nil {
		return nil, err
	}
	for _, userID := range userIDs {
		if err := tx.Exec(
			"INSERT INTO market_slots (user_id, total) VALUES (?, ?) ON CONFLICT(user_id) DO NOTHING",
			userID, gameconfig.MarketBaseSlots,
		).Error; err != nil {
			return nil, fmt.Errorf("user %d market_slots: %w", userID, err)
		}
		if err := tx.Exec(
			"INSERT INTO mixers (user_id, slot_index, tier, created_at) VALUES (?, 1, 0, ?) ON CONFLICT(user_id, slot_index) DO NOTHING",
			userID, now,
		).Error; err != nil {
			return nil, fmt.Errorf("user %d mixer slot 1: %w", userID, err)
		}
	}
	return userIDs, nil
}

// legacyHolding is one row of the legacy `inventory` archive. DateTime is read
// as raw TEXT so the value is written back byte-for-byte unchanged.
type legacyHolding struct {
	MaterialID uint
	Amount     int
	DateTime   sql.NullString
}

// B4: legacy `inventory` holdings become inventory_slots for users that have
// no slot rows yet. A user with any existing slot row is skipped entirely
// (never merged, never overwritten). Slot count is max(10, ceil(rows/10)*10);
// slots 1..n are inserted empty and then the legacy rows, ordered by
// material_id ascending, fill slots 1..len(rows) with their values unchanged
// (amount > capacity stays overfull). The legacy `inventory` table is only
// read.
func backfillLegacyInventory(tx *gorm.DB, userIDs []uint, now time.Time) error {
	for _, userID := range userIDs {
		var slotCount int64
		if err := tx.Table("inventory_slots").Where("user_id = ?", userID).Count(&slotCount).Error; err != nil {
			return fmt.Errorf("user %d slot count: %w", userID, err)
		}
		if slotCount > 0 {
			continue // already migrated (or partially migrated): never touch
		}

		var rows []legacyHolding
		if err := tx.Raw(
			"SELECT material_id, amount, CAST(date_time AS TEXT) AS date_time FROM inventory WHERE user_id = ? ORDER BY material_id ASC",
			userID,
		).Scan(&rows).Error; err != nil {
			return fmt.Errorf("user %d legacy inventory: %w", userID, err)
		}

		n := slotCountForLegacy(len(rows))
		for slotIndex := 1; slotIndex <= n; slotIndex++ {
			if err := tx.Exec(
				"INSERT INTO inventory_slots (user_id, slot_index, capacity, material_id, amount, date_time) VALUES (?, ?, ?, NULL, 0, ?)",
				userID, slotIndex, gameconfig.SlotBaseCapacity, now,
			).Error; err != nil {
				return fmt.Errorf("user %d insert empty slot %d: %w", userID, slotIndex, err)
			}
		}

		for i, row := range rows {
			slotIndex := i + 1
			// A NULL date_time cannot exist in the legacy schema (NOT NULL); if
			// a hand-edited archive has one anyway, COALESCE falls back to the
			// current timestamp so the slot row stays valid.
			if err := tx.Exec(
				"UPDATE inventory_slots SET material_id = ?, amount = ?, date_time = COALESCE(?, CURRENT_TIMESTAMP) WHERE user_id = ? AND slot_index = ?",
				row.MaterialID, row.Amount, nullableString(row.DateTime), userID, slotIndex,
			).Error; err != nil {
				return fmt.Errorf("user %d fill slot %d: %w", userID, slotIndex, err)
			}
		}
	}
	return nil
}

// slotCountForLegacy returns max(InventoryBaseSlots, ceil(legacyRows/10)*10).
// Zero legacy rows yield the base 10 slots; more than 10 (or 30) rows
// provision the extra 10-blocks so nothing is truncated.
func slotCountForLegacy(legacyRows int) int {
	n := gameconfig.InventoryBaseSlots
	if legacyRows <= n {
		return n
	}
	blocks := (legacyRows + gameconfig.InventorySlotsPerShelf - 1) / gameconfig.InventorySlotsPerShelf
	if needed := blocks * gameconfig.InventorySlotsPerShelf; needed > n {
		n = needed
	}
	return n
}

func nullableString(v sql.NullString) any {
	if !v.Valid {
		return nil
	}
	return v.String
}

// legacyMix is one legacy mix row whose duration has not been backfilled yet.
type legacyMix struct {
	ID                 uint
	FirstIngredientID  sql.NullInt64
	SecondIngredientID sql.NullInt64
}

// B5: legacy mixes (mixer_id IS NULL) get a duration. The base is the recipe
// material's mix_time when a material with exactly that ingredient pair
// exists (clamped to >= 0; a NULL mix_time counts as 0), else
// MixerDiscoverySeconds (30). The UPDATE never sets mixer_id and never touches
// rows that already have a non-zero duration or are attached to a mixer.
func backfillLegacyMixDurations(tx *gorm.DB) error {
	var mixes []legacyMix
	if err := tx.Raw(
		"SELECT id, first_ingredient_id, second_ingredient_id FROM mixes WHERE duration_seconds = 0",
	).Scan(&mixes).Error; err != nil {
		return err
	}
	for _, mix := range mixes {
		base := gameconfig.MixerDiscoverySeconds
		if mix.FirstIngredientID.Valid && mix.SecondIngredientID.Valid {
			mixTime, found, err := recipeMixTime(tx, uint(mix.FirstIngredientID.Int64), uint(mix.SecondIngredientID.Int64))
			if err != nil {
				return fmt.Errorf("mix %d recipe lookup: %w", mix.ID, err)
			}
			if found {
				base = mixTime
				if base < 0 {
					base = 0
				}
			}
		}
		if err := tx.Exec(
			"UPDATE mixes SET duration_seconds = ? WHERE id = ? AND mixer_id IS NULL AND duration_seconds = 0",
			base, mix.ID,
		).Error; err != nil {
			return fmt.Errorf("mix %d: %w", mix.ID, err)
		}
	}
	return nil
}

// recipeMixTime looks up the material named by the ingredient pair (first,
// second). A NULL mix_time counts as 0, matching the domain mapping.
func recipeMixTime(tx *gorm.DB, firstID, secondID uint) (int, bool, error) {
	row := tx.Raw(
		"SELECT COALESCE(mix_time, 0) FROM materials WHERE first_ingredient_id = ? AND second_ingredient_id = ? LIMIT 1",
		firstID, secondID,
	).Row()
	var mixTime int
	if err := row.Scan(&mixTime); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return 0, false, nil
		}
		return 0, false, err
	}
	return mixTime, true, nil
}
