package port

import (
	"context"
	"time"

	"chem-factory/internal/modules/material/core/dto"
	materialdomain "chem-factory/internal/modules/material/domain"
)

// MaterialRepository loads materials needed to verify that a favorite target
// exists. A missing material is reported as apperr.NotFound (material not
// found) by the implementation.
type MaterialRepository interface {
	FindByID(ctx context.Context, id uint) (materialdomain.Material, error)
}

// FavoriteRepository stores per-user material favorites. Both Add and Remove
// are idempotent at the repository level: repeating either for the same
// (userID, materialID) pair succeeds without error.
type FavoriteRepository interface {
	Add(ctx context.Context, userID, materialID uint, now time.Time) error
	Remove(ctx context.Context, userID, materialID uint) error
}

// MaterialService is the favorite use-case surface consumed by the HTTP handler.
type MaterialService interface {
	AddFavorite(ctx context.Context, userID, materialID uint) (dto.FavoriteResponse, error)
	RemoveFavorite(ctx context.Context, userID, materialID uint) (dto.FavoriteResponse, error)
}
