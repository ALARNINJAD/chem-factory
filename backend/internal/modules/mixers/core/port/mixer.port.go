// Package port declares the boundaries of the mixers usecase: the persistence
// capabilities it needs and the service contract exposed to the HTTP adapter.
package port

import (
	"context"
	"time"

	mixdomain "chem-factory/internal/modules/mixer/domain"
	"chem-factory/internal/modules/mixers/core/dto"
	mixersdomain "chem-factory/internal/modules/mixers/domain"
	userdomain "chem-factory/internal/modules/user/domain"
)

// MixersRepository is the owned-mixer store (03-gameplay-backend §5.4).
type MixersRepository interface {
	ListByUser(ctx context.Context, userID uint) ([]mixersdomain.Mixer, error)
	FindOwned(ctx context.Context, mixerID, userID uint) (mixersdomain.Mixer, error)
	CountOwned(ctx context.Context, userID uint) (int, error)
	InsertSlot(ctx context.Context, userID uint, slotIndex, tier int, now time.Time) (mixersdomain.Mixer, error)
	UpgradeTier(ctx context.Context, mixerID uint, fromTier int, now time.Time) error
	HasActiveMix(ctx context.Context, mixerID uint) (bool, error)
}

// ActiveMixReader reads the mix currently occupying a mixer. It is implemented
// by the mixer module's MixerRepo; FindActiveByMixerID returns NotFound when
// the mixer is idle and never returns legacy mixes (mixer_id NULL).
type ActiveMixReader interface {
	FindActiveByMixerID(ctx context.Context, mixerID uint) (mixdomain.Mix, error)
}

// UserRepository is the subset of the user store needed for payments and the
// resulting balance.
type UserRepository interface {
	FindByID(ctx context.Context, id uint) (userdomain.User, error)
	DebitBalance(ctx context.Context, id uint, amount int) error
}

// Transactor runs a unit of work inside one database transaction.
type Transactor interface {
	WithTx(ctx context.Context, fn func(ctx context.Context) error) error
}

// MixerService is the mixers usecase contract.
type MixerService interface {
	List(ctx context.Context, userID uint) (dto.MixersResponse, error)
	BuySlot(ctx context.Context, userID uint) (dto.BuyMixerResponse, error)
	Upgrade(ctx context.Context, userID, mixerID uint) (dto.UpgradeMixerResponse, error)
}
