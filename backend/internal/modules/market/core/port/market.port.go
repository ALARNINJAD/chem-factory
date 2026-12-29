package port

import (
	"context"
	"time"

	"chem-factory/internal/modules/market/core/dto"
	marketdomain "chem-factory/internal/modules/market/domain"
	materialdomain "chem-factory/internal/modules/material/domain"
	robotdomain "chem-factory/internal/modules/robotevents/domain"
	userdomain "chem-factory/internal/modules/user/domain"
)

type UserRepository interface {
	FindUsernameByID(ctx context.Context, id uint) (string, error)
	FindByID(ctx context.Context, id uint) (userdomain.User, error)
	DebitBalance(ctx context.Context, id uint, amount int) error
	CreditBalance(ctx context.Context, id uint, amount int) error
	UpdateLevelXPByID(ctx context.Context, user userdomain.User) error
}

type Transactor interface {
	WithTx(ctx context.Context, fn func(ctx context.Context) error) error
}

type MaterialRepository interface {
	FindNameByID(ctx context.Context, id uint) (string, error)
	FindPriceByID(ctx context.Context, id uint) (int, error)
	FindByID(ctx context.Context, id uint) (materialdomain.Material, error)
	IncrementSoldCount(ctx context.Context, materialID uint, amount int) error
	FindSoldCountByID(ctx context.Context, materialID uint) (int, error)
}

type MarketRepository interface {
	Export(ctx context.Context) ([]marketdomain.Market, error)
	FindByID(ctx context.Context, id uint) (marketdomain.Market, error)
	Take(ctx context.Context, id uint, amount int) (soldOut bool, err error)
	// AddOrIncreaseCapped inserts or accumulates a player listing and sets its
	// Workshop NPC buyout due time (npcBuyAt); now is the creation timestamp.
	AddOrIncreaseCapped(ctx context.Context, userID, materialID uint, amount, maxListed, maxListings int, npcBuyAt time.Time, now time.Time) error
	// FindDueForWorkshopBuy returns player listings whose Workshop due time is
	// at or before now, oldest due first, capped at limit rows.
	FindDueForWorkshopBuy(ctx context.Context, now time.Time, limit int) ([]marketdomain.Market, error)
	CountUserListings(ctx context.Context, userID uint) (int, error)
	Add(ctx context.Context, market marketdomain.Market) error
	CheckAdminMarketExists(ctx context.Context, materialID uint) (bool, error)
}

type MarketSlotRepository interface {
	GetTotal(ctx context.Context, userID uint) (int, error)
	EnsureRow(ctx context.Context, userID uint) error
	Expand(ctx context.Context, userID uint) error
}

type InventoryRepository interface {
	ConsumeFromSlots(ctx context.Context, userID, materialID uint, amount int) error
	AddToSlots(ctx context.Context, userID, materialID uint, amount int, now time.Time) error
}

type RobotEventRepository interface {
	Create(ctx context.Context, event robotdomain.RobotEvent) error
}

type FavoriteRepository interface {
	FindFavoriteIDs(ctx context.Context, userID uint) (map[uint]bool, error)
	IsFavorite(ctx context.Context, userID, materialID uint) (bool, error)
}

// WorkshopSettler settles player market listings that were not bought by a
// player before their Workshop NPC buyout due time.
type WorkshopSettler interface {
	SettleWorkshopBuys(ctx context.Context) (int, error)
}

type MarketService interface {
	Export(ctx context.Context, userID uint) (dto.MarketListResponse, error)
	Buy(ctx context.Context, request dto.BuyRequest, userID uint) (dto.BuyResponse, error)
	SetForSell(ctx context.Context, request dto.SetForSellRequest, userID uint) (dto.SetForSellResponse, error)
	Expand(ctx context.Context, userID uint) (dto.ExpandResponse, error)
}
