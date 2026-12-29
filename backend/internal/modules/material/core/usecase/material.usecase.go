package usecase

import (
	"context"
	"time"

	"chem-factory/internal/modules/material/core/dto"
	"chem-factory/internal/modules/material/core/port"
	"chem-factory/pkg/apperr"
	"chem-factory/pkg/lang"
)

type materialUsecase struct {
	materialRepo port.MaterialRepository
	favoriteRepo port.FavoriteRepository
}

func NewMaterialUsecase(materialRepo port.MaterialRepository, favoriteRepo port.FavoriteRepository) *materialUsecase {
	return &materialUsecase{
		materialRepo: materialRepo,
		favoriteRepo: favoriteRepo,
	}
}

// AddFavorite marks materialID as a favorite of userID. The material must
// exist (otherwise the repository's 404 material not found is propagated).
// Adding an already-favorited material is an idempotent success. Favorites are
// keyed by the caller, so cross-user isolation is inherent. No transaction is
// needed: the existence check is a read and the upsert is a single statement.
func (service *materialUsecase) AddFavorite(ctx context.Context, userID, materialID uint) (dto.FavoriteResponse, error) {
	if materialID == 0 {
		return dto.FavoriteResponse{}, apperr.BadRequest(lang.ErrorInvalidMaterialID, lang.MessageInvalidMaterialID)
	}

	if _, err := service.materialRepo.FindByID(ctx, materialID); err != nil {
		return dto.FavoriteResponse{}, err
	}

	if err := service.favoriteRepo.Add(ctx, userID, materialID, time.Now()); err != nil {
		return dto.FavoriteResponse{}, err
	}

	return dto.FavoriteResponse{
		MaterialID: materialID,
		Favorite:   true,
		Message:    lang.MessageFavoriteAddedSuccessfully,
	}, nil
}

// RemoveFavorite removes materialID from userID's favorites. The material must
// exist (otherwise the repository's 404 material not found is propagated).
// Removing a material that is not favorited is an idempotent success.
func (service *materialUsecase) RemoveFavorite(ctx context.Context, userID, materialID uint) (dto.FavoriteResponse, error) {
	if materialID == 0 {
		return dto.FavoriteResponse{}, apperr.BadRequest(lang.ErrorInvalidMaterialID, lang.MessageInvalidMaterialID)
	}

	if _, err := service.materialRepo.FindByID(ctx, materialID); err != nil {
		return dto.FavoriteResponse{}, err
	}

	if err := service.favoriteRepo.Remove(ctx, userID, materialID); err != nil {
		return dto.FavoriteResponse{}, err
	}

	return dto.FavoriteResponse{
		MaterialID: materialID,
		Favorite:   false,
		Message:    lang.MessageFavoriteRemovedSuccessfully,
	}, nil
}
