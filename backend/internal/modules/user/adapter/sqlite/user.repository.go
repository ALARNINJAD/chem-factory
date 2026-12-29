package sqlite

import (
	"context"
	"errors"
	"time"

	inventorysqlite "chem-factory/internal/modules/inventory/adapter/sqlite"
	marketsqlite "chem-factory/internal/modules/market/adapter/sqlite"
	mixersqlite "chem-factory/internal/modules/mixers/adapter/sqlite"
	"chem-factory/internal/modules/user/domain"
	"chem-factory/pkg/apperr"
	"chem-factory/pkg/gameconfig"
	"chem-factory/pkg/lang"
	database "chem-factory/utils/sqlite"
	"gorm.io/gorm"
)

type User struct {
	ID       uint   `gorm:"primaryKey;autoIncrement;not null;unique"`
	Username string `gorm:"not null;unique"`
	Password string `gorm:"not null"`
	Balance  int    `gorm:"default:0;check:balance >= 0"`
	XP       int    `gorm:"default:0;check:xp >= 0"`
	Level    int    `gorm:"default:1;check:level >= 1"`
}

func (User) TableName() string {
	return "users"
}

func toDomainUser(u User) domain.User {
	return domain.User{
		ID:       u.ID,
		Username: u.Username,
		Password: u.Password,
		Balance:  u.Balance,
		XP:       u.XP,
		Level:    u.Level,
	}
}

func fromDomainUser(u domain.User) User {
	return User{
		ID:       u.ID,
		Username: u.Username,
		Password: u.Password,
		Balance:  u.Balance,
		XP:       u.XP,
		Level:    u.Level,
	}
}

type UserRepo struct{ db *database.Database }

func NewUserRepo(db *database.Database) *UserRepo { return &UserRepo{db: db} }

func (r *UserRepo) FindByID(ctx context.Context, id uint) (domain.User, error) {
	var u User
	err := r.db.Extract(ctx).First(&u, id).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return domain.User{}, apperr.NotFound(lang.ErrorUserNotFound, lang.MessageUserNotFound, err)
		}
		return domain.User{}, apperr.Internal(err)
	}
	return toDomainUser(u), nil
}

func (r *UserRepo) FindUsernameByID(ctx context.Context, id uint) (string, error) {
	var u User
	err := r.db.Extract(ctx).Select("username").First(&u, id).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return "", apperr.NotFound(lang.ErrorUserNotFound, lang.MessageUserNotFound, err)
		}
		return "", apperr.Internal(err)
	}
	return u.Username, nil
}

// FindCredentialsByUsername loads the id and password hash for username in a
// single SELECT so callers do not need a second lookup by id.
func (r *UserRepo) FindCredentialsByUsername(ctx context.Context, username string) (id uint, passwordHash string, err error) {
	var u User
	err = r.db.Extract(ctx).Select("id, password").Where("username = ?", username).First(&u).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return 0, "", apperr.NotFound(lang.ErrorUserNotFound, lang.MessageUserNotFound, err)
		}
		return 0, "", apperr.Internal(err)
	}
	return u.ID, u.Password, nil
}

// Add creates the user and provisions the starting game state atomically
// (03 §5.1): 10 empty inventory slots (1..10, capacity 10), the market_slots
// row (total 10) and mixer slot 1 at tier 0. Everything runs in one
// transaction, so a provisioning failure rolls the user row back and no
// half-created player is left behind. When ctx already carries an active
// transaction the user is created inside it instead of nesting (the pool of
// one connection would deadlock on a nested transaction). A duplicate
// username maps to Forbidden(ErrorUserAlreadyExists).
func (r *UserRepo) Add(ctx context.Context, user domain.User) error {
	u := fromDomainUser(user)
	provision := func(txCtx context.Context) error {
		if err := r.db.Extract(txCtx).Create(&u).Error; err != nil {
			if errors.Is(err, gorm.ErrDuplicatedKey) {
				return apperr.Forbidden(lang.ErrorUserAlreadyExists, lang.MessageUserAlreadyExists, err)
			}
			return apperr.Internal(err)
		}
		return r.provisionNewUser(txCtx, u.ID, time.Now())
	}
	if database.IsTx(ctx) {
		return provision(ctx)
	}
	return r.db.WithTx(ctx, provision)
}

// provisionNewUser inserts the starting rows for a freshly created user using
// the caller's transaction handle. All rows belong to userID; any failure is
// returned as Internal so the surrounding transaction rolls back.
func (r *UserRepo) provisionNewUser(ctx context.Context, userID uint, now time.Time) error {
	db := r.db.Extract(ctx)

	slots := make([]inventorysqlite.InventorySlot, 0, gameconfig.InventoryBaseSlots)
	for i := 1; i <= gameconfig.InventoryBaseSlots; i++ {
		slots = append(slots, inventorysqlite.InventorySlot{
			UserID:    userID,
			SlotIndex: i,
			Capacity:  gameconfig.SlotBaseCapacity,
			DateTime:  now,
		})
	}
	if err := db.Create(&slots).Error; err != nil {
		return apperr.Internal(err)
	}

	marketSlot := marketsqlite.MarketSlot{
		UserID: userID,
		Total:  gameconfig.MarketBaseSlots,
	}
	if err := db.Create(&marketSlot).Error; err != nil {
		return apperr.Internal(err)
	}

	mixer := mixersqlite.Mixer{
		UserID:    userID,
		SlotIndex: 1,
		Tier:      0,
		CreatedAt: now,
	}
	if err := db.Create(&mixer).Error; err != nil {
		return apperr.Internal(err)
	}
	return nil
}

// DebitBalance atomically subtracts amount from the user's balance only when
// the current balance is sufficient, so the balance can never go negative.
// A zero amount succeeds for an existing user. A negative amount is rejected
// as an internal error (callers validate input) so it can never credit the
// balance; a missing user reports insufficient balance (0 rows affected).
func (r *UserRepo) DebitBalance(ctx context.Context, id uint, amount int) error {
	if amount < 0 {
		return apperr.Internal(errors.New("user: debit amount must not be negative"))
	}
	res := r.db.Extract(ctx).Model(&User{}).
		Where("id = ? AND balance >= ?", id, amount).
		Update("balance", gorm.Expr("balance - ?", amount))
	if res.Error != nil {
		return apperr.Internal(res.Error)
	}
	if res.RowsAffected == 0 {
		return apperr.Conflict(lang.ErrorInsufficientBalance, lang.MessageInsufficientBalance, nil)
	}
	return nil
}

// CreditBalance atomically adds amount to the user's balance. A zero amount
// succeeds for an existing user. A negative amount is rejected as an internal
// error (callers validate input) so it cannot debit the balance; a missing
// user reports not found (0 rows affected).
func (r *UserRepo) CreditBalance(ctx context.Context, id uint, amount int) error {
	if amount < 0 {
		return apperr.Internal(errors.New("user: credit amount must not be negative"))
	}
	res := r.db.Extract(ctx).Model(&User{}).
		Where("id = ?", id).
		Update("balance", gorm.Expr("balance + ?", amount))
	if res.Error != nil {
		return apperr.Internal(res.Error)
	}
	if res.RowsAffected == 0 {
		return apperr.NotFound(lang.ErrorUserNotFound, lang.MessageUserNotFound, nil)
	}
	return nil
}

// UpdateLevelXPByID writes only the level and xp columns; a missing user
// reports not found (0 rows affected).
func (r *UserRepo) UpdateLevelXPByID(ctx context.Context, user domain.User) error {
	res := r.db.Extract(ctx).Model(&User{}).Where("id = ?", user.ID).Updates(map[string]any{
		"level": user.Level,
		"xp":    user.XP,
	})
	if res.Error != nil {
		return apperr.Internal(res.Error)
	}
	if res.RowsAffected == 0 {
		return apperr.NotFound(lang.ErrorUserNotFound, lang.MessageUserNotFound, nil)
	}
	return nil
}
