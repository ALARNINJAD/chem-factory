package mysql

import (
	"context"
	"fmt"
	"time"

	"chem-factory/pkg/apperr"
	database "chem-factory/utils/mysql"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// MaterialFavorite is one per-user favorite material. The unique pair
// (user_id, material_id) makes favorite/unfavorite idempotent; there is no
// global favorite column on materials. No foreign keys (consistent with the
// rest of the schema; material existence is checked by the usecase).
type MaterialFavorite struct {
	ID         uint      `gorm:"primaryKey;autoIncrement;not null;unique"`
	UserID     uint      `gorm:"not null;index;uniqueIndex:idx_favorites_user_material,priority:1"`
	MaterialID uint      `gorm:"not null;index;uniqueIndex:idx_favorites_user_material,priority:2"`
	CreatedAt  time.Time `gorm:"not null;default:CURRENT_TIMESTAMP(6);precision:6"`
}

func (MaterialFavorite) TableName() string {
	return "material_favorites"
}

type FavoriteRepo struct{ db *database.Database }

func NewFavoriteRepo(db *database.Database) *FavoriteRepo { return &FavoriteRepo{db: db} }

// Add marks materialID as a favorite of userID. Inserting an already existing
// pair is a no-op success (MySQL ON DUPLICATE KEY UPDATE no-op), so
// repeated PUT requests stay idempotent. A zero user id or material id is a
// caller bug and maps to Internal; any other database error maps to Internal.
func (r *FavoriteRepo) Add(ctx context.Context, userID, materialID uint, now time.Time) error {
	if userID == 0 || materialID == 0 {
		return apperr.Internal(fmt.Errorf("favorite: Add requires userID > 0 and materialID > 0, got userID=%d materialID=%d", userID, materialID))
	}
	fav := MaterialFavorite{
		UserID:     userID,
		MaterialID: materialID,
		CreatedAt:  now,
	}
	err := r.db.Extract(ctx).Clauses(clause.OnConflict{
		DoUpdates: clause.Assignments(map[string]any{"user_id": gorm.Expr("user_id")}),
	}).Create(&fav).Error
	if err != nil {
		return apperr.Internal(err)
	}
	return nil
}

// Remove deletes the user's favorite for materialID. Removing a pair that does
// not exist is a no-op success; database errors map to Internal.
func (r *FavoriteRepo) Remove(ctx context.Context, userID, materialID uint) error {
	err := r.db.Extract(ctx).
		Where("user_id = ? AND material_id = ?", userID, materialID).
		Delete(&MaterialFavorite{}).Error
	if err != nil {
		return apperr.Internal(err)
	}
	return nil
}

// IsFavorite reports whether userID has favorited materialID.
func (r *FavoriteRepo) IsFavorite(ctx context.Context, userID, materialID uint) (bool, error) {
	var count int64
	err := r.db.Extract(ctx).Model(&MaterialFavorite{}).
		Where("user_id = ? AND material_id = ?", userID, materialID).
		Count(&count).Error
	if err != nil {
		return false, apperr.Internal(err)
	}
	return count > 0, nil
}

// FindFavoriteIDs returns the set of material ids userID has favorited, using
// a single SELECT so exports avoid N+1 queries. The returned map is always
// non-nil. Database errors map to Internal.
func (r *FavoriteRepo) FindFavoriteIDs(ctx context.Context, userID uint) (map[uint]bool, error) {
	ids := make(map[uint]bool)
	var materialIDs []uint
	err := r.db.Extract(ctx).Model(&MaterialFavorite{}).
		Where("user_id = ?", userID).
		Pluck("material_id", &materialIDs).Error
	if err != nil {
		return ids, apperr.Internal(err)
	}
	for _, id := range materialIDs {
		ids[id] = true
	}
	return ids, nil
}
