package mysql

import (
	"context"
	"errors"
	"fmt"
	"time"

	"chem-factory/internal/modules/mixer/domain"
	"chem-factory/pkg/apperr"
	"chem-factory/pkg/lang"
	database "chem-factory/utils/mysql"

	"gorm.io/gorm"
)

type Mix struct {
	ID                 uint      `gorm:"primaryKey;autoIncrement;not null;unique"`
	UserID             uint      `gorm:"not null;index"`
	FirstIngredientID  *uint     `gorm:"check:first_ingredient_id <= second_ingredient_id;index"`
	SecondIngredientID *uint     `gorm:"check:first_ingredient_id <= second_ingredient_id;index"`
	Amount             int       `gorm:"not null;check:10 >= amount AND amount >= 1"`
	DateTime           time.Time `gorm:"not null;default:CURRENT_TIMESTAMP(6);precision:6"`
	MixerID            *uint     `gorm:"index;uniqueIndex:idx_mixes_mixer_active,where:mixer_id IS NOT NULL"`
	DurationSeconds    int       `gorm:"not null;default:0;check:duration_seconds >= 0"`
}

func (Mix) TableName() string {
	return "mixes"
}

func toDomainMix(m Mix) domain.Mix {
	var fid, sid, mid uint
	if m.FirstIngredientID != nil {
		fid = *m.FirstIngredientID
	}
	if m.SecondIngredientID != nil {
		sid = *m.SecondIngredientID
	}
	if m.MixerID != nil {
		mid = *m.MixerID
	}
	return domain.Mix{
		ID:                 m.ID,
		UserID:             m.UserID,
		FirstIngredientID:  fid,
		SecondIngredientID: sid,
		Amount:             m.Amount,
		DateTime:           m.DateTime,
		MixerID:            mid,
		DurationSeconds:    m.DurationSeconds,
	}
}

func fromDomainMix(m domain.Mix) Mix {
	var fid, sid, mid *uint
	if m.FirstIngredientID != 0 {
		fid = &m.FirstIngredientID
	}
	if m.SecondIngredientID != 0 {
		sid = &m.SecondIngredientID
	}
	if m.MixerID != 0 {
		mid = &m.MixerID
	}
	return Mix{
		ID:                 m.ID,
		UserID:             m.UserID,
		FirstIngredientID:  fid,
		SecondIngredientID: sid,
		Amount:             m.Amount,
		DateTime:           m.DateTime,
		MixerID:            mid,
		DurationSeconds:    m.DurationSeconds,
	}
}

type MixerRepo struct{ db *database.Database }

func NewMixerRepo(db *database.Database) *MixerRepo { return &MixerRepo{db: db} }

func (r *MixerRepo) FindByID(ctx context.Context, id uint) (domain.Mix, error) {
	var mix Mix
	err := r.db.Extract(ctx).First(&mix, id).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return domain.Mix{}, apperr.NotFound(lang.ErrorMixNotFound, lang.MessageMixNotFound, err)
		}
		return domain.Mix{}, apperr.Internal(err)
	}
	return toDomainMix(mix), nil
}

// Add inserts mix and writes the generated id back to mix.ID.
//
// The only unique constraint that can reject an insert is the partial index
// idx_mixes_mixer_active (one active mix per non-NULL mixer_id), so a
// duplicate-key error always means the mixer is busy.
func (r *MixerRepo) Add(ctx context.Context, mix *domain.Mix) error {
	if mix == nil {
		return apperr.Internal(errors.New("mixer: Add called with nil mix"))
	}
	m := fromDomainMix(*mix)
	if err := r.db.Extract(ctx).Create(&m).Error; err != nil {
		if errors.Is(err, gorm.ErrDuplicatedKey) {
			return apperr.Conflict(lang.ErrorMixerBusy, lang.MessageMixerBusy, err)
		}
		return apperr.Internal(err)
	}
	mix.ID = m.ID
	return nil
}

func (r *MixerRepo) GetByUserID(ctx context.Context, userID uint) ([]domain.Mix, error) {
	var mixes []Mix
	err := r.db.Extract(ctx).Where("user_id = ?", userID).Order("id ASC").Find(&mixes).Error
	if err != nil {
		return nil, apperr.Internal(err)
	}
	list := make([]domain.Mix, len(mixes))
	for i, m := range mixes {
		list[i] = toDomainMix(m)
	}
	return list, nil
}

func (r *MixerRepo) FindByUserIDIngrID(ctx context.Context, userID, firstID, secID uint) (domain.Mix, error) {
	var mix Mix
	err := r.db.Extract(ctx).Where("user_id = ? AND first_ingredient_id = ? AND second_ingredient_id = ?", userID, firstID, secID).First(&mix).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return domain.Mix{}, apperr.NotFound(lang.ErrorMixNotFound, lang.MessageMixNotFound, err)
		}
		return domain.Mix{}, apperr.Internal(err)
	}
	return toDomainMix(mix), nil
}

// FindActiveByMixerID returns the mix currently occupying mixerID (mixing or
// ready); NotFound when the mixer is idle. Legacy rows with a NULL mixer_id
// never match.
func (r *MixerRepo) FindActiveByMixerID(ctx context.Context, mixerID uint) (domain.Mix, error) {
	var mix Mix
	err := r.db.Extract(ctx).Where("mixer_id = ?", mixerID).First(&mix).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return domain.Mix{}, apperr.NotFound(lang.ErrorMixNotFound, lang.MessageMixNotFound, err)
		}
		return domain.Mix{}, apperr.Internal(err)
	}
	return toDomainMix(mix), nil
}

// DeleteByIDOwned deletes only an owned mix; 0 rows ->
// apperr.NotFound(lang.ErrorMixNotFound, lang.MessageMixNotFound).
//
// A mix that does not exist and a mix owned by another user produce the same
// NotFound error so the caller cannot distinguish the two cases.
func (r *MixerRepo) DeleteByIDOwned(ctx context.Context, id, userID uint) error {
	res := r.db.Extract(ctx).Where("id = ? AND user_id = ?", id, userID).Delete(&Mix{})
	if res.Error != nil {
		return apperr.Internal(res.Error)
	}
	switch res.RowsAffected {
	case 1:
		return nil
	case 0:
		return apperr.NotFound(lang.ErrorMixNotFound, lang.MessageMixNotFound)
	default:
		return apperr.Internal(fmt.Errorf("mixer: delete owned mix %d for user %d: expected at most 1 row affected, got %d", id, userID, res.RowsAffected))
	}
}
