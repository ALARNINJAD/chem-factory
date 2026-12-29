// Package mysql is the MySQL persistence adapter for the mixers module.
package mysql

import (
	"context"
	"errors"
	"fmt"
	"time"

	domain "chem-factory/internal/modules/mixers/domain"
	"chem-factory/pkg/apperr"
	"chem-factory/pkg/lang"
	database "chem-factory/utils/mysql"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

const (
	minSlotIndex = 1
	maxSlotIndex = 4
	minTier      = 0
	maxTier      = 7
)

// Mixer is the persistence model for the mixers table (§3.5 of the gameplay
// design). (user_id, slot_index) is unique, so a user owns at most one mixer
// per slot; slot_index and tier are guarded by CHECK constraints as well.
type Mixer struct {
	ID         uint       `gorm:"primaryKey;autoIncrement;not null;unique"`
	UserID     uint       `gorm:"not null;index;uniqueIndex:idx_mixers_user_slot,priority:1"`
	SlotIndex  int        `gorm:"not null;uniqueIndex:idx_mixers_user_slot,priority:2;check:slot_index >= 1 AND slot_index <= 4"`
	Tier       int        `gorm:"not null;default:0;check:tier >= 0 AND tier <= 7"`
	CreatedAt  time.Time  `gorm:"not null;default:CURRENT_TIMESTAMP(6);precision:6"`
	UpgradedAt *time.Time `gorm:"precision:6"`
}

func (Mixer) TableName() string {
	return "mixers"
}

// copyTimePtr returns an independent copy of t so domain values never alias
// persistence-row pointers (and vice versa).
func copyTimePtr(t *time.Time) *time.Time {
	if t == nil {
		return nil
	}
	v := *t
	return &v
}

func toDomainMixer(m Mixer) domain.Mixer {
	return domain.Mixer{
		ID:         m.ID,
		UserID:     m.UserID,
		SlotIndex:  m.SlotIndex,
		Tier:       m.Tier,
		CreatedAt:  m.CreatedAt,
		UpgradedAt: copyTimePtr(m.UpgradedAt),
	}
}

type MixersRepo struct{ db *database.Database }

func NewMixersRepo(db *database.Database) *MixersRepo { return &MixersRepo{db: db} }

// ListByUser returns every mixer owned by userID ordered by slot_index
// ascending. The result is always a non-nil slice (empty when none are owned).
func (r *MixersRepo) ListByUser(ctx context.Context, userID uint) ([]domain.Mixer, error) {
	var rows []Mixer
	if err := r.db.Extract(ctx).
		Where("user_id = ?", userID).
		Order("slot_index ASC").
		Find(&rows).Error; err != nil {
		return nil, apperr.Internal(err)
	}
	list := make([]domain.Mixer, len(rows))
	for i, row := range rows {
		list[i] = toDomainMixer(row)
	}
	return list, nil
}

// FindOwned loads mixer mixerID only when it belongs to userID. A missing
// mixer and a mixer owned by another user produce the same NotFound error so
// callers cannot distinguish the two cases.
func (r *MixersRepo) FindOwned(ctx context.Context, mixerID, userID uint) (domain.Mixer, error) {
	var row Mixer
	q := r.db.Extract(ctx).Where("id = ? AND user_id = ?", mixerID, userID)
	if database.IsTx(ctx) {
		q = q.Clauses(clause.Locking{Strength: "UPDATE"})
	}
	err := q.First(&row).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return domain.Mixer{}, apperr.NotFound(lang.ErrorMixerNotFound, lang.MessageMixerNotFound, err)
		}
		return domain.Mixer{}, apperr.Internal(err)
	}
	return toDomainMixer(row), nil
}

// CountOwned returns how many mixers userID owns. Used by the slot purchase
// flow to find the next slot index and to enforce the 4-mixer limit.
func (r *MixersRepo) CountOwned(ctx context.Context, userID uint) (int, error) {
	q := r.db.Extract(ctx).Model(&Mixer{}).Where("user_id = ?", userID)
	if database.IsTx(ctx) {
		// Lock the owned mixer rows so concurrent purchases for the same user
		// serialize and see each other's newly inserted slots.
		q = q.Clauses(clause.Locking{Strength: "UPDATE"})
	}
	var ids []uint
	if err := q.Pluck("id", &ids).Error; err != nil {
		return 0, apperr.Internal(err)
	}
	return len(ids), nil
}

// FindIdleForUser returns the lowest-slot owned mixer of userID that has no
// row in mixes (neither mixing nor ready). A mixer is idle exactly when no
// mixes row references it; legacy mixes with mixer_id NULL never block a
// mixer.
//
// When the user owns no idle mixer this method returns
// apperr.NotFound(lang.ErrorMixerNotFound, lang.MessageMixerNotFound). The
// mix start usecase (U-MIX) maps that NotFound to the 409 "no idle mixer"
// response; the repo deliberately does not return the Conflict itself so the
// caller keeps control of the HTTP mapping.
//
// SQL (design §5.4):
//
//	SELECT m.* FROM mixers m
//	WHERE m.user_id = ?
//	  AND NOT EXISTS (SELECT 1 FROM mixes x WHERE x.mixer_id = m.id)
//	ORDER BY m.slot_index ASC LIMIT 1
func (r *MixersRepo) FindIdleForUser(ctx context.Context, userID uint) (domain.Mixer, error) {
	var row Mixer
	q := r.db.Extract(ctx).
		Table("mixers AS m").
		Select("m.*").
		Where("m.user_id = ? AND NOT EXISTS (SELECT 1 FROM mixes x WHERE x.mixer_id = m.id)", userID).
		Order("m.slot_index ASC")
	if database.IsTx(ctx) {
		q = q.Clauses(clause.Locking{Strength: "UPDATE"})
	}
	err := q.Take(&row).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return domain.Mixer{}, apperr.NotFound(lang.ErrorMixerNotFound, lang.MessageMixerNotFound, err)
		}
		return domain.Mixer{}, apperr.Internal(err)
	}
	return toDomainMixer(row), nil
}

// InsertSlot inserts a newly purchased mixer (slotIndex 1..4, tier 0..7) with
// created_at = now and returns the stored row (including its generated ID).
//
// A duplicate (user_id, slot_index) key means the user already owns that slot
// and is reported as Conflict(max mixers reached). Out-of-range slot/tier
// values are rejected as Internal before touching the database; callers
// compute both values themselves, so a violation is a programming error.
func (r *MixersRepo) InsertSlot(ctx context.Context, userID uint, slotIndex, tier int, now time.Time) (domain.Mixer, error) {
	if slotIndex < minSlotIndex || slotIndex > maxSlotIndex {
		return domain.Mixer{}, apperr.Internal(fmt.Errorf("mixers: insert slot: slot index %d out of range [%d,%d]", slotIndex, minSlotIndex, maxSlotIndex))
	}
	if tier < minTier || tier > maxTier {
		return domain.Mixer{}, apperr.Internal(fmt.Errorf("mixers: insert slot: tier %d out of range [%d,%d]", tier, minTier, maxTier))
	}

	row := Mixer{
		UserID:    userID,
		SlotIndex: slotIndex,
		Tier:      tier,
		CreatedAt: now,
	}
	if err := r.db.Extract(ctx).Create(&row).Error; err != nil {
		if errors.Is(err, gorm.ErrDuplicatedKey) {
			return domain.Mixer{}, apperr.Conflict(lang.ErrorMaxMixerSlots, lang.MessageMaxMixerSlots, err)
		}
		return domain.Mixer{}, apperr.Internal(err)
	}
	return toDomainMixer(row), nil
}

// UpgradeTier atomically raises a mixer from fromTier to fromTier+1 and
// stamps upgraded_at = now. The conditional UPDATE (id, tier, tier < 7)
// guarantees a tier is never skipped and the maximum tier is never exceeded.
//
// Callers pre-check ownership, max tier and busy state inside the purchase
// transaction, so touching 0 rows (missing mixer, stale fromTier, tier at max)
// or more than 1 row is an Internal error per design §4.4/§5.4.
func (r *MixersRepo) UpgradeTier(ctx context.Context, mixerID uint, fromTier int, now time.Time) error {
	res := r.db.Extract(ctx).
		Model(&Mixer{}).
		Where("id = ? AND tier = ? AND tier < ?", mixerID, fromTier, maxTier).
		Updates(map[string]any{
			"tier":        gorm.Expr("tier + 1"),
			"upgraded_at": now,
		})
	if res.Error != nil {
		return apperr.Internal(res.Error)
	}
	switch res.RowsAffected {
	case 1:
		return nil
	case 0:
		return apperr.Internal(fmt.Errorf("mixers: upgrade tier: mixer %d not updated from tier %d (missing mixer or stale tier)", mixerID, fromTier))
	default:
		return apperr.Internal(fmt.Errorf("mixers: upgrade tier: mixer %d: expected 1 row affected, got %d", mixerID, res.RowsAffected))
	}
}

// HasActiveMix reports whether any mixes row references mixerID. "Active"
// means mixing or ready: a row exists until Pick deletes it. Rows with
// mixer_id NULL (legacy mixes) never match.
func (r *MixersRepo) HasActiveMix(ctx context.Context, mixerID uint) (bool, error) {
	var exists int
	if err := r.db.Extract(ctx).
		Raw("SELECT EXISTS(SELECT 1 FROM mixes WHERE mixer_id = ?)", mixerID).
		Scan(&exists).Error; err != nil {
		return false, apperr.Internal(err)
	}
	return exists != 0, nil
}
