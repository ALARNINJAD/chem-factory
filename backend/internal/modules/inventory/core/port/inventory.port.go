package port

import (
	"context"
	"time"

	"chem-factory/internal/modules/inventory/core/dto"
	"chem-factory/internal/modules/inventory/domain"
	materialdomain "chem-factory/internal/modules/material/domain"
	userdomain "chem-factory/internal/modules/user/domain"
)

// SlotRepository is the inventory slot store (03 §5.2).
type SlotRepository interface {
	ListSlots(ctx context.Context, userID uint) ([]domain.Slot, error)
	FindSlotByIndex(ctx context.Context, userID uint, slotIndex int) (domain.Slot, error)
	AddToSlots(ctx context.Context, userID, materialID uint, amount int, now time.Time) error
	ConsumeFromSlots(ctx context.Context, userID, materialID uint, amount int) error
	CountSlots(ctx context.Context, userID uint) (int, error)
	AppendShelf(ctx context.Context, userID uint, count int, now time.Time) error
	UpgradeSlot(ctx context.Context, userID uint, slotIndex int) error
	ProvisionSlots(ctx context.Context, userID uint, slotIndexes []int, capacity int, now time.Time) error
}

type UserRepository interface {
	FindByID(ctx context.Context, id uint) (userdomain.User, error)
	DebitBalance(ctx context.Context, id uint, amount int) error
}

type MaterialRepository interface {
	FindByID(ctx context.Context, id uint) (materialdomain.Material, error)
}

type FavoriteRepository interface {
	FindFavoriteIDs(ctx context.Context, userID uint) (map[uint]bool, error)
}

type Transactor interface {
	WithTx(ctx context.Context, fn func(ctx context.Context) error) error
}

type InventoryService interface {
	Export(ctx context.Context, userID uint) (dto.ExportResponse, error)
	BuyShelf(ctx context.Context, userID uint) (dto.BuyShelfResponse, error)
	UpgradeSlot(ctx context.Context, userID uint, slotIndex int) (dto.UpgradeSlotResponse, error)
}
