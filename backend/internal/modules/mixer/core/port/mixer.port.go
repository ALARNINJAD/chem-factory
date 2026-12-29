package port

import (
	"context"
	"time"

	materialdomain "chem-factory/internal/modules/material/domain"
	"chem-factory/internal/modules/mixer/core/dto"
	mixdomain "chem-factory/internal/modules/mixer/domain"
	mixersdomain "chem-factory/internal/modules/mixers/domain"
	userdomain "chem-factory/internal/modules/user/domain"
)

type MixerRepository interface {
	FindByID(ctx context.Context, id uint) (mixdomain.Mix, error)
	Add(ctx context.Context, mix *mixdomain.Mix) error
	GetByUserID(ctx context.Context, userID uint) ([]mixdomain.Mix, error)
	FindByUserIDIngrID(ctx context.Context, userID, firstID, secID uint) (mixdomain.Mix, error)
	DeleteByIDOwned(ctx context.Context, id, userID uint) error
}

// MixerSlotRepository is implemented by the mixers module repository: it owns
// the mixers table (ownership, idle lookup and active-mix detection).
type MixerSlotRepository interface {
	FindOwned(ctx context.Context, mixerID, userID uint) (mixersdomain.Mixer, error)
	FindIdleForUser(ctx context.Context, userID uint) (mixersdomain.Mixer, error)
	HasActiveMix(ctx context.Context, mixerID uint) (bool, error)
}

type UserRepository interface {
	FindUsernameByID(ctx context.Context, id uint) (string, error)
	FindByID(ctx context.Context, id uint) (userdomain.User, error)
	UpdateLevelXPByID(ctx context.Context, user userdomain.User) error
}

type MaterialRepository interface {
	FindNameByID(ctx context.Context, id uint) (string, error)
	FindByIngrID(ctx context.Context, firstID, secondID uint) (materialdomain.Material, error)
	FindByID(ctx context.Context, id uint) (materialdomain.Material, error)
	Add(ctx context.Context, material *materialdomain.Material) error
}

type FavoriteRepository interface {
	Add(ctx context.Context, userID, materialID uint, now time.Time) error
	FindFavoriteIDs(ctx context.Context, userID uint) (map[uint]bool, error)
}

type InventoryRepository interface {
	ConsumeFromSlots(ctx context.Context, userID, materialID uint, amount int) error
	AddToSlots(ctx context.Context, userID, materialID uint, amount int, now time.Time) error
}

type Transactor interface {
	WithTx(ctx context.Context, fn func(ctx context.Context) error) error
}

type MixerService interface {
	Mixes(ctx context.Context, userID uint) (dto.MixesResponse, error)
	Mix(ctx context.Context, request dto.MixRequest, userID uint) (dto.MixResponse, error)
	Check(ctx context.Context, request dto.CheckRequest, userID uint) (dto.MixResponse, error)
	Pick(ctx context.Context, request dto.PickRequest, userID uint) (dto.PickResponse, error)
	NewMaterial(ctx context.Context, request dto.NewMaterialRequest, userID uint) (dto.MixResponse, error)
}
