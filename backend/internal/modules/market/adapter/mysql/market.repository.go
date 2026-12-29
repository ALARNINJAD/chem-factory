package mysql

import (
	"context"
	"errors"
	"fmt"
	"time"

	"chem-factory/internal/modules/market/domain"
	"chem-factory/pkg/apperr"
	"chem-factory/pkg/lang"
	database "chem-factory/utils/mysql"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

type Market struct {
	ID         uint       `gorm:"primaryKey;autoIncrement;not null;unique"`
	UserID     *uint      `gorm:"index;uniqueIndex:idx_market_user_material,priority:1,where:user_id IS NOT NULL"`
	MaterialID uint       `gorm:"not null;index;uniqueIndex:idx_market_user_material,priority:2,where:user_id IS NOT NULL"`
	Amount     int        `gorm:"not null;check:amount >= 1"`
	DateTime   time.Time  `gorm:"not null;default:CURRENT_TIMESTAMP(6);precision:6"`
	NPCBuyAt   *time.Time `gorm:"index;precision:6"` // Workshop NPC buyout due time; NULL = never auto-settled (admin/legacy)
}

func (Market) TableName() string {
	return "market"
}

// toDomainMarket converts the persistence row to the domain model. A NULL
// user_id (admin listing) becomes UserID 0; a NULL npc_buy_at stays nil
// (legacy/admin rows are never auto-settled). NPCBuyAt is copied so the domain
// value never aliases row data.
func toDomainMarket(m Market) domain.Market {
	var uid uint
	if m.UserID != nil {
		uid = *m.UserID
	}
	var npcBuyAt *time.Time
	if m.NPCBuyAt != nil {
		t := *m.NPCBuyAt
		npcBuyAt = &t
	}
	return domain.Market{
		ID:         m.ID,
		UserID:     uid,
		MaterialID: m.MaterialID,
		Amount:     m.Amount,
		DateTime:   m.DateTime,
		NPCBuyAt:   npcBuyAt,
	}
}

// fromDomainMarket converts the domain model to the persistence row. UserID 0
// (admin listing) is stored as NULL so it never matches the partial unique
// index on user listings. NPCBuyAt nil is stored as NULL.
func fromDomainMarket(m domain.Market) Market {
	var uid *uint
	if m.UserID != 0 {
		id := m.UserID
		uid = &id
	}
	var npcBuyAt *time.Time
	if m.NPCBuyAt != nil {
		t := *m.NPCBuyAt
		npcBuyAt = &t
	}
	return Market{
		ID:         m.ID,
		UserID:     uid,
		MaterialID: m.MaterialID,
		Amount:     m.Amount,
		DateTime:   m.DateTime,
		NPCBuyAt:   npcBuyAt,
	}
}

type MarketRepo struct{ db *database.Database }

func NewMarketRepo(db *database.Database) *MarketRepo { return &MarketRepo{db: db} }

func (r *MarketRepo) Export(ctx context.Context) ([]domain.Market, error) {
	var ms []Market
	if err := r.db.Extract(ctx).Find(&ms).Error; err != nil {
		return nil, apperr.Internal(err)
	}
	list := make([]domain.Market, len(ms))
	for i, m := range ms {
		list[i] = toDomainMarket(m)
	}
	return list, nil
}

func (r *MarketRepo) FindByID(ctx context.Context, id uint) (domain.Market, error) {
	var m Market
	if err := r.db.Extract(ctx).First(&m, id).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return domain.Market{}, apperr.NotFound(lang.ErrorMarketNotFound, lang.MessageMarketNotFound, err)
		}
		return domain.Market{}, apperr.Internal(err)
	}
	return toDomainMarket(m), nil
}

// Take removes exactly amount units from listing id. A partial take decrements
// the row (strict amount > ? keeps it >= 1) and reports soldOut=false; an exact
// take deletes it and reports soldOut=true. When neither conditional write
// matches, the listing vanished or its remaining amount changed, which is
// reported as a 409 insufficient items conflict.
func (r *MarketRepo) Take(ctx context.Context, id uint, amount int) (soldOut bool, err error) {
	if amount < 1 {
		return false, apperr.Internal(fmt.Errorf("market: take id %d: amount %d must be >= 1", id, amount))
	}

	db := r.db.Extract(ctx)

	res := db.Model(&Market{}).
		Where("id = ? AND amount > ?", id, amount).
		Update("amount", gorm.Expr("amount - ?", amount))
	if res.Error != nil {
		return false, apperr.Internal(res.Error)
	}
	switch {
	case res.RowsAffected == 1:
		return false, nil
	case res.RowsAffected > 1:
		return false, apperr.Internal(fmt.Errorf("market: take id %d: update affected %d rows", id, res.RowsAffected))
	}

	res = db.Where("id = ? AND amount = ?", id, amount).Delete(&Market{})
	if res.Error != nil {
		return false, apperr.Internal(res.Error)
	}
	switch {
	case res.RowsAffected == 1:
		return true, nil
	case res.RowsAffected > 1:
		return false, apperr.Internal(fmt.Errorf("market: take id %d: delete affected %d rows", id, res.RowsAffected))
	}

	return false, apperr.Conflict(lang.ErrorInsufficientItems, lang.MessageInsufficientItems)
}

// AddOrIncreaseCapped is the SetForSell write path (design 03 §4.3/§5.3). It
// must run inside a transaction (WithTx) so the conditional update, the cap
// probe and the slot count are serialized with the insert. npcBuyAt is the
// Workshop NPC buyout due time; both insert and accumulate (re)set it, so
// adding units to an existing listing restarts its Workshop timer. now is the
// listing creation timestamp (kept unchanged on accumulate). Steps:
//
//	a. update the user's existing (user_id, material_id) listing while the new
//	   amount stays <= maxListed (amount += ?, npc_buy_at = ?); 1 row done.
//	b. otherwise, if the listing exists it would exceed the cap → 409 listing
//	   limit reached.
//	c. otherwise, if the user already has >= maxListings listings → 409 no free
//	   market spaces.
//	d. otherwise insert a new listing with npc_buy_at; a duplicate key
//	   (defensive) → 409 listing limit reached.
//
// Admin rows (user_id NULL) never match these predicates because userID > 0.
func (r *MarketRepo) AddOrIncreaseCapped(ctx context.Context, userID, materialID uint, amount, maxListed, maxListings int, npcBuyAt time.Time, now time.Time) error {
	if userID == 0 {
		return apperr.Internal(fmt.Errorf("market: add material %d: user id must be > 0", materialID))
	}
	if amount < 1 {
		return apperr.Internal(fmt.Errorf("market: add user %d material %d: amount %d must be >= 1", userID, materialID, amount))
	}
	if maxListed < 1 {
		return apperr.Internal(fmt.Errorf("market: add user %d material %d: max listed %d must be >= 1", userID, materialID, maxListed))
	}
	if maxListings < 1 {
		return apperr.Internal(fmt.Errorf("market: add user %d material %d: max listings %d must be >= 1", userID, materialID, maxListings))
	}
	if npcBuyAt.IsZero() {
		return apperr.Internal(fmt.Errorf("market: add user %d material %d: npc buy time must not be zero", userID, materialID))
	}
	if !database.IsTx(ctx) {
		return apperr.Internal(fmt.Errorf("market: add user %d material %d: must be called inside a transaction", userID, materialID))
	}

	db := r.db.Extract(ctx)

	// Serialize concurrent listing changes for the same user by locking the
	// user's existing market rows (InnoDB row locks; the following writes then
	// see the latest committed listing state).
	var lockedIDs []uint
	if err := db.Clauses(clause.Locking{Strength: "UPDATE"}).
		Model(&Market{}).
		Where("user_id = ?", userID).
		Pluck("id", &lockedIDs).Error; err != nil {
		return apperr.Internal(err)
	}

	// (a) Accumulate into the existing listing while within the cap. The due
	// time is reset to the new npcBuyAt so the Workshop buys the combined
	// amount only after a fresh full delay.
	res := db.Model(&Market{}).
		Where("user_id = ? AND material_id = ? AND amount + ? <= ?", userID, materialID, amount, maxListed).
		Updates(map[string]any{
			"amount":     gorm.Expr("amount + ?", amount),
			"npc_buy_at": npcBuyAt,
		})
	if res.Error != nil {
		return apperr.Internal(res.Error)
	}
	switch {
	case res.RowsAffected == 1:
		return nil
	case res.RowsAffected > 1:
		return apperr.Internal(fmt.Errorf("market: add user %d material %d: update affected %d rows", userID, materialID, res.RowsAffected))
	}

	// (b) The listing exists but the added amount would exceed the cap.
	_, found, err := r.GetUserListingAmount(ctx, userID, materialID)
	if err != nil {
		return err
	}
	if found {
		return apperr.Conflict(lang.ErrorListingLimitReached, lang.MessageListingLimitReached)
	}

	// (c) The user has used all of their market listing spaces.
	used, err := r.CountUserListings(ctx, userID)
	if err != nil {
		return err
	}
	if used >= maxListings {
		return apperr.Conflict(lang.ErrorMarketSlotsFull, lang.MessageMarketSlotsFull)
	}

	// (d) Insert a new listing. A duplicate key here is defensive only: step (b)
	// already checked the pair in the same immediate transaction.
	uid := userID
	due := npcBuyAt
	m := Market{
		UserID:     &uid,
		MaterialID: materialID,
		Amount:     amount,
		DateTime:   now,
		NPCBuyAt:   &due,
	}
	if err := db.Create(&m).Error; err != nil {
		if errors.Is(err, gorm.ErrDuplicatedKey) {
			return apperr.Conflict(lang.ErrorListingLimitReached, lang.MessageListingLimitReached, err)
		}
		return apperr.Internal(err)
	}
	return nil
}

// FindDueForWorkshopBuy returns up to limit player listings whose Workshop NPC
// buyout due time is at or before now, ordered by npc_buy_at ASC, id ASC.
// Admin listings (user_id NULL) and grandfathered rows with NULL npc_buy_at are
// never returned. The result is always a non-nil slice; a non-positive limit
// yields an empty slice. Database errors map to Internal.
func (r *MarketRepo) FindDueForWorkshopBuy(ctx context.Context, now time.Time, limit int) ([]domain.Market, error) {
	if limit < 1 {
		return []domain.Market{}, nil
	}
	var ms []Market
	err := r.db.Extract(ctx).
		Where("user_id IS NOT NULL AND npc_buy_at IS NOT NULL AND npc_buy_at <= ?", now).
		Order("npc_buy_at ASC, id ASC").
		Limit(limit).
		Find(&ms).Error
	if err != nil {
		return nil, apperr.Internal(err)
	}
	list := make([]domain.Market, len(ms))
	for i, m := range ms {
		list[i] = toDomainMarket(m)
	}
	return list, nil
}

// CountUserListings returns how many market listings belong to userID. Admin
// listings (user_id NULL) are excluded and never count toward any user.
func (r *MarketRepo) CountUserListings(ctx context.Context, userID uint) (int, error) {
	q := r.db.Extract(ctx).Model(&Market{}).Where("user_id = ?", userID)
	if database.IsTx(ctx) {
		q = q.Clauses(clause.Locking{Strength: "UPDATE"})
	}
	var count int64
	if err := q.Count(&count).Error; err != nil {
		return 0, apperr.Internal(err)
	}
	return int(count), nil
}

// GetUserListingAmount returns the amount of the user's listing for materialID.
// A missing listing returns (0, false, nil); admin listings never match.
func (r *MarketRepo) GetUserListingAmount(ctx context.Context, userID, materialID uint) (int, bool, error) {
	q := r.db.Extract(ctx).Select("amount").Where("user_id = ? AND material_id = ?", userID, materialID)
	if database.IsTx(ctx) {
		q = q.Clauses(clause.Locking{Strength: "UPDATE"})
	}
	var m Market
	err := q.Take(&m).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return 0, false, nil
		}
		return 0, false, apperr.Internal(err)
	}
	return m.Amount, true, nil
}

// Add performs a plain insert. It is used by the seed for admin listings
// (UserID 0 is stored as NULL).
func (r *MarketRepo) Add(ctx context.Context, market domain.Market) error {
	m := fromDomainMarket(market)
	if err := r.db.Extract(ctx).Create(&m).Error; err != nil {
		return apperr.Internal(err)
	}
	return nil
}

func (r *MarketRepo) CheckAdminMarketExists(ctx context.Context, materialID uint) (bool, error) {
	var count int64
	err := r.db.Extract(ctx).Model(&Market{}).
		Where("user_id IS NULL AND material_id = ?", materialID).
		Count(&count).Error
	if err != nil {
		return false, apperr.Internal(err)
	}
	return count > 0, nil
}
