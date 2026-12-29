package mysql

import (
	"context"
	"errors"
	"fmt"

	"chem-factory/pkg/apperr"
	"chem-factory/pkg/gameconfig"
	"chem-factory/pkg/lang"
	database "chem-factory/utils/mysql"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// MarketSlot stores the number of market listing spaces a user owns. A missing
// row means the user still has the base allowance (gameconfig.MarketBaseSlots).
type MarketSlot struct {
	UserID uint `gorm:"primaryKey;not null"`
	Total  int  `gorm:"not null;default:10;check:total IN (10,20)"`
}

func (MarketSlot) TableName() string {
	return "market_slots"
}

type MarketSlotRepo struct{ db *database.Database }

func NewMarketSlotRepo(db *database.Database) *MarketSlotRepo { return &MarketSlotRepo{db: db} }

// GetTotal returns the user's market slot total. A missing row reads as the
// base allowance without creating a row.
func (r *MarketSlotRepo) GetTotal(ctx context.Context, userID uint) (int, error) {
	var slot MarketSlot
	err := r.db.Extract(ctx).
		Select("total").
		Where("user_id = ?", userID).
		Take(&slot).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return gameconfig.MarketBaseSlots, nil
		}
		return 0, apperr.Internal(err)
	}
	return slot.Total, nil
}

// EnsureRow inserts the user's market_slots row at the base allowance. An
// existing row (for example an already expanded one) is left untouched.
func (r *MarketSlotRepo) EnsureRow(ctx context.Context, userID uint) error {
	slot := MarketSlot{UserID: userID, Total: gameconfig.MarketBaseSlots}
	err := r.db.Extract(ctx).Clauses(clause.OnConflict{
		DoUpdates: clause.Assignments(map[string]any{"user_id": gorm.Expr("user_id")}),
	}).Create(&slot).Error
	if err != nil {
		return apperr.Internal(err)
	}
	return nil
}

// Expand upgrades the user's slot total from the base allowance to the max.
// When no base row is updated (already expanded or missing) it reports the
// 409 market-already-expanded conflict.
func (r *MarketSlotRepo) Expand(ctx context.Context, userID uint) error {
	res := r.db.Extract(ctx).Model(&MarketSlot{}).
		Where("user_id = ? AND total = ?", userID, gameconfig.MarketBaseSlots).
		Update("total", gameconfig.MarketMaxSlots)
	if res.Error != nil {
		return apperr.Internal(res.Error)
	}
	switch {
	case res.RowsAffected == 1:
		return nil
	case res.RowsAffected == 0:
		return apperr.Conflict(lang.ErrorMarketAlreadyExpanded, lang.MessageMarketAlreadyExpanded)
	default:
		return apperr.Internal(fmt.Errorf("market slot: expand user %d affected %d rows", userID, res.RowsAffected))
	}
}
