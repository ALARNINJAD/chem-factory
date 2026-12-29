package usecase

import (
	"context"
	"math"
	"strings"
	"time"
	"unicode/utf8"

	materialdomain "chem-factory/internal/modules/material/domain"
	"chem-factory/internal/modules/mixer/core/dto"
	"chem-factory/internal/modules/mixer/core/port"
	mixdomain "chem-factory/internal/modules/mixer/domain"
	mixersdomain "chem-factory/internal/modules/mixers/domain"
	"chem-factory/pkg/apperr"
	pkgdto "chem-factory/pkg/dto"
	"chem-factory/pkg/gameconfig"
	"chem-factory/pkg/lang"
)

type mixerUsecase struct {
	mixerRepo     port.MixerRepository
	mixerSlotRepo port.MixerSlotRepository
	userRepo      port.UserRepository
	materialRepo  port.MaterialRepository
	favoriteRepo  port.FavoriteRepository
	inventoryRepo port.InventoryRepository
	transactor    port.Transactor
}

func NewMixerUsecase(
	mixerRepo port.MixerRepository,
	mixerSlotRepo port.MixerSlotRepository,
	userRepo port.UserRepository,
	materialRepo port.MaterialRepository,
	favoriteRepo port.FavoriteRepository,
	inventoryRepo port.InventoryRepository,
	transactor port.Transactor,
) *mixerUsecase {
	return &mixerUsecase{
		mixerRepo:     mixerRepo,
		mixerSlotRepo: mixerSlotRepo,
		userRepo:      userRepo,
		materialRepo:  materialRepo,
		favoriteRepo:  favoriteRepo,
		inventoryRepo: inventoryRepo,
		transactor:    transactor,
	}
}

func (service *mixerUsecase) Mixes(ctx context.Context, userID uint) (dto.MixesResponse, error) {
	mixes, err := service.mixerRepo.GetByUserID(ctx, userID)
	if err != nil {
		return dto.MixesResponse{}, apperr.From(err)
	}

	var response dto.MixesResponse
	if len(mixes) == 0 {
		return response, nil
	}

	// One favorites SELECT for the whole list (avoids N+1).
	favorites, err := service.favoriteRepo.FindFavoriteIDs(ctx, userID)
	if err != nil {
		return dto.MixesResponse{}, apperr.From(err)
	}

	for _, mix := range mixes {
		mixResponse, err := service.buildMixResponse(ctx, mix, userID, favorites, true)
		if err != nil {
			return dto.MixesResponse{}, err
		}
		response.Mixes = append(response.Mixes, mixResponse)
	}

	return response, nil
}

// validMixIngredientID reports whether id is a positive ingredient id within
// a signed 64-bit range. GORM maps uint to BIGINT UNSIGNED, so the mixer
// columns themselves are wider; this bound keeps ids inside math.MaxInt64 so
// they stay representable as signed 64-bit values wherever they are compared
// or bound, including the first_ingredient_id <= second_ingredient_id CHECK
// constraint.
func validMixIngredientID(id uint) bool {
	return id != 0 && uint64(id) <= math.MaxInt64
}

func (service *mixerUsecase) Mix(ctx context.Context, request dto.MixRequest, userID uint) (dto.MixResponse, error) {
	if !validMixIngredientID(request.FirstIngredientID) {
		return dto.MixResponse{}, apperr.BadRequest(lang.ErrorInvalidIngredientID, lang.MessageInvalidIngredientID)
	}
	if !validMixIngredientID(request.SecondIngredientID) {
		return dto.MixResponse{}, apperr.BadRequest(lang.ErrorInvalidIngredientID, lang.MessageInvalidIngredientID)
	}
	if request.Amount < 1 || request.Amount > 10 {
		return dto.MixResponse{}, apperr.BadRequest(lang.ErrorInvalidMixAmount, lang.MessageInvalidMixAmount)
	}

	first := request.FirstIngredientID
	second := request.SecondIngredientID
	if first > second {
		first, second = second, first
	}

	now := time.Now()
	var inserted mixdomain.Mix
	err := service.transactor.WithTx(ctx, func(txCtx context.Context) error {
		// 1. Resolve the mixer (owned explicit mixer or the lowest idle slot).
		var mixer mixersdomain.Mixer
		if request.MixerID > 0 {
			owned, err := service.mixerSlotRepo.FindOwned(txCtx, request.MixerID, userID)
			if err != nil {
				return err
			}
			busy, err := service.mixerSlotRepo.HasActiveMix(txCtx, owned.ID)
			if err != nil {
				return err
			}
			if busy {
				return apperr.Conflict(lang.ErrorMixerBusy, lang.MessageMixerBusy)
			}
			mixer = owned
		} else {
			idle, err := service.mixerSlotRepo.FindIdleForUser(txCtx, userID)
			if err != nil {
				if apperr.Is(err, apperr.KindNotFound) {
					return apperr.Conflict(lang.ErrorNoIdleMixer, lang.MessageNoIdleMixer)
				}
				return err
			}
			mixer = idle
		}

		// 2. Base duration from the recipe (if already named) and insert the
		// mix first: the unique partial index on mixer_id claims the mixer.
		base := gameconfig.MixerDiscoverySeconds
		material, err := service.materialRepo.FindByIngrID(txCtx, first, second)
		if err != nil {
			if !apperr.Is(err, apperr.KindNotFound) {
				return err
			}
		} else if material.MixTime > 0 {
			base = material.MixTime
		}

		inserted = mixdomain.Mix{
			UserID:             userID,
			FirstIngredientID:  first,
			SecondIngredientID: second,
			Amount:             request.Amount,
			DateTime:           now,
			MixerID:            mixer.ID,
			DurationSeconds:    gameconfig.MixDuration(base, mixer.Tier),
		}
		if err := service.mixerRepo.Add(txCtx, &inserted); err != nil {
			return err
		}

		// 3. Consume both ingredients (same id consumes twice).
		if err := service.inventoryRepo.ConsumeFromSlots(txCtx, userID, first, request.Amount); err != nil {
			return err
		}
		return service.inventoryRepo.ConsumeFromSlots(txCtx, userID, second, request.Amount)
	})
	if err != nil {
		return dto.MixResponse{}, apperr.From(err)
	}

	response, err := service.mixResponse(ctx, inserted, userID)
	if err != nil {
		return dto.MixResponse{}, err
	}

	response.Message = lang.MessageMixSuccessfully
	return response, nil
}

func (service *mixerUsecase) Check(ctx context.Context, request dto.CheckRequest, userID uint) (dto.MixResponse, error) {
	if request.ID == 0 {
		return dto.MixResponse{}, apperr.BadRequest(lang.ErrorInvalidMixID, lang.MessageInvalidMixID)
	}

	mix, err := service.mixerRepo.FindByID(ctx, request.ID)
	if err != nil {
		return dto.MixResponse{}, apperr.From(err)
	}

	return service.mixResponse(ctx, mix, userID)
}

func (service *mixerUsecase) Pick(ctx context.Context, request dto.PickRequest, userID uint) (dto.PickResponse, error) {
	if request.ID == 0 {
		return dto.PickResponse{}, apperr.BadRequest(lang.ErrorInvalidMixID, lang.MessageInvalidMixID)
	}

	mix, err := service.mixerRepo.FindByID(ctx, request.ID)
	if err != nil {
		return dto.PickResponse{}, apperr.From(err)
	}
	if mix.UserID != userID {
		return dto.PickResponse{}, apperr.Forbidden(lang.ErrorForbidden, lang.MessageForbidden)
	}

	material, err := service.materialRepo.FindByIngrID(ctx, mix.FirstIngredientID, mix.SecondIngredientID)
	if err != nil {
		if apperr.Is(err, apperr.KindNotFound) {
			return dto.PickResponse{
				IsPicked:         false,
				IsNew:            true,
				RemainingSeconds: 0,
				MessageResponse:  pkgdto.MessageResponse{Message: lang.MessagePickNewMaterial},
			}, nil
		}
		return dto.PickResponse{}, apperr.From(err)
	}

	remaining := mix.EffectiveRemainingSeconds(material.MixTime, true)
	if remaining > 0 {
		return dto.PickResponse{
			IsPicked:         false,
			IsNew:            false,
			RemainingSeconds: remaining,
			MessageResponse:  pkgdto.MessageResponse{Message: lang.MessagePickButRemaining},
		}, nil
	}

	err = service.transactor.WithTx(ctx, func(txCtx context.Context) error {
		// Delete first (frees the mixer); a later failure rolls it back.
		if err := service.mixerRepo.DeleteByIDOwned(txCtx, mix.ID, userID); err != nil {
			return err
		}
		if err := service.inventoryRepo.AddToSlots(txCtx, userID, material.ID, mix.Amount, time.Now()); err != nil {
			return err
		}
		user, err := service.userRepo.FindByID(txCtx, userID)
		if err != nil {
			return err
		}
		if err := user.GetXP(material.MixTime); err != nil {
			return err
		}
		return service.userRepo.UpdateLevelXPByID(txCtx, user)
	})
	if err != nil {
		return dto.PickResponse{}, apperr.From(err)
	}

	return dto.PickResponse{
		IsPicked:         true,
		IsNew:            false,
		RemainingSeconds: 0,
		MessageResponse:  pkgdto.MessageResponse{Message: lang.MessagePickSuccessfully},
	}, nil
}

func (service *mixerUsecase) NewMaterial(ctx context.Context, request dto.NewMaterialRequest, userID uint) (dto.MixResponse, error) {
	if request.MixID == 0 {
		return dto.MixResponse{}, apperr.BadRequest(lang.ErrorInvalidMixID, lang.MessageInvalidMixID)
	}
	if strings.TrimSpace(request.Name) == "" || utf8.RuneCountInString(request.Name) > 50 {
		return dto.MixResponse{}, apperr.BadRequest(lang.ErrorInvalidMaterialName, lang.MessageInvalidMaterialName)
	}
	if request.Price < 1 || request.Price > 1_000_000 {
		return dto.MixResponse{}, apperr.BadRequest(lang.ErrorInvalidMaterialPrice, lang.MessageInvalidMaterialPrice)
	}
	if request.MixTime <= 0 || request.MixTime > 3600 {
		return dto.MixResponse{}, apperr.BadRequest(lang.ErrorInvalidMaterialMixTime, lang.MessageInvalidMaterialMixTime)
	}

	materialType := request.Type
	if materialType == "" {
		materialType = gameconfig.MaterialTypeSolid
	} else if !gameconfig.ValidMaterialType(materialType) {
		return dto.MixResponse{}, apperr.BadRequest(lang.ErrorInvalidMaterialType, lang.MessageInvalidMaterialType)
	}

	grid, err := materialdomain.ParseLogo(request.Logo)
	if err != nil {
		return dto.MixResponse{}, apperr.From(err)
	}
	if materialdomain.IsZeroLogo(grid) {
		grid = materialdomain.DefaultLogo(request.Name)
	} else if err := materialdomain.ValidateLogo(grid); err != nil {
		return dto.MixResponse{}, apperr.From(err)
	}

	mix, err := service.mixerRepo.FindByID(ctx, request.MixID)
	if err != nil {
		return dto.MixResponse{}, apperr.From(err)
	}
	if mix.UserID != userID {
		return dto.MixResponse{}, apperr.Forbidden(lang.ErrorForbidden, lang.MessageForbidden)
	}

	_, err = service.materialRepo.FindByIngrID(ctx, mix.FirstIngredientID, mix.SecondIngredientID)
	switch {
	case err == nil:
		return dto.MixResponse{}, apperr.Conflict(lang.ErrorMixAlreadyNamed, lang.MessageMixAlreadyNamed)
	case apperr.Is(err, apperr.KindNotFound):
		// Recipe is not named yet: proceed.
	default:
		return dto.MixResponse{}, apperr.From(err)
	}

	firstPrice, secondPrice, err := service.ingredientPrices(ctx, mix.FirstIngredientID, mix.SecondIngredientID)
	if err != nil {
		return dto.MixResponse{}, err
	}
	if _, maxPrice := gameconfig.PriceBounds(firstPrice, secondPrice, request.MixTime); request.Price > maxPrice {
		return dto.MixResponse{}, apperr.BadRequest(lang.ErrorInvalidMaterialPrice, lang.MessageInvalidMaterialPrice)
	}

	err = service.transactor.WithTx(ctx, func(txCtx context.Context) error {
		material := materialdomain.Material{
			UserID:             userID,
			FirstIngredientID:  mix.FirstIngredientID,
			SecondIngredientID: mix.SecondIngredientID,
			Name:               request.Name,
			Price:              request.Price,
			MixTime:            request.MixTime,
			Type:               materialType,
			Logo:               grid,
			SoldCount:          0,
		}
		if err := service.materialRepo.Add(txCtx, &material); err != nil {
			return err
		}

		if request.Favorite {
			if err := service.favoriteRepo.Add(txCtx, userID, material.ID, time.Now()); err != nil {
				return err
			}
		}

		user, err := service.userRepo.FindByID(txCtx, userID)
		if err != nil {
			return err
		}
		if err := user.GetXP(gameconfig.NamingXP(firstPrice, secondPrice, request.MixTime)); err != nil {
			return err
		}
		return service.userRepo.UpdateLevelXPByID(txCtx, user)
	})
	if err != nil {
		return dto.MixResponse{}, apperr.From(err)
	}

	response, err := service.mixResponse(ctx, mix, userID)
	if err != nil {
		return dto.MixResponse{}, err
	}

	response.Message = lang.MessageMaterialNamedSuccessfully
	return response, nil
}

// ingredientPrices loads the prices of the two recipe ingredients. The second
// lookup is reused when both ingredient ids are identical. Errors are
// propagated as application errors (a missing ingredient surfaces as 404).
func (service *mixerUsecase) ingredientPrices(ctx context.Context, firstID, secondID uint) (int, int, error) {
	first, err := service.materialRepo.FindByID(ctx, firstID)
	if err != nil {
		return 0, 0, apperr.From(err)
	}
	if secondID == firstID {
		return first.Price, first.Price, nil
	}
	second, err := service.materialRepo.FindByID(ctx, secondID)
	if err != nil {
		return 0, 0, apperr.From(err)
	}
	return first.Price, second.Price, nil
}

// mixResponse builds the response for one mix using a per-call favorites
// lookup (used by Mix, Check and NewMaterial).
func (service *mixerUsecase) mixResponse(ctx context.Context, mix mixdomain.Mix, userID uint) (dto.MixResponse, error) {
	return service.buildMixResponse(ctx, mix, userID, nil, false)
}

// buildMixResponse owns the response shape for a mix. Ownership (403) is
// always checked before any lookup. When favoritesLoaded is true the caller
// supplies the requesting user's favorite set (Mixes loads it once).
func (service *mixerUsecase) buildMixResponse(ctx context.Context, mix mixdomain.Mix, userID uint, favorites map[uint]bool, favoritesLoaded bool) (dto.MixResponse, error) {
	if mix.UserID != userID {
		return dto.MixResponse{}, apperr.Forbidden(lang.ErrorForbidden, lang.MessageForbidden)
	}

	response := dto.MixResponse{
		ID:                 mix.ID,
		UserID:             mix.UserID,
		FirstIngredientID:  mix.FirstIngredientID,
		SecondIngredientID: mix.SecondIngredientID,
		Amount:             mix.Amount,
		DateTime:           mix.DateTime,
		DurationSeconds:    mix.DurationSeconds,
	}
	if mix.MixerID != 0 {
		mixerID := mix.MixerID
		response.MixerID = &mixerID
	}

	var err error
	response.Username, err = service.userRepo.FindUsernameByID(ctx, userID)
	if err != nil {
		return dto.MixResponse{}, apperr.From(err)
	}

	response.FirstIngredientName, err = service.materialRepo.FindNameByID(ctx, mix.FirstIngredientID)
	if err != nil {
		return dto.MixResponse{}, apperr.From(err)
	}

	response.SecondIngredientName, err = service.materialRepo.FindNameByID(ctx, mix.SecondIngredientID)
	if err != nil {
		return dto.MixResponse{}, apperr.From(err)
	}

	var effectiveDuration int
	material, err := service.materialRepo.FindByIngrID(ctx, mix.FirstIngredientID, mix.SecondIngredientID)
	if err != nil {
		if !apperr.Is(err, apperr.KindNotFound) {
			return dto.MixResponse{}, apperr.From(err)
		}
		response.IsNew = true
		response.RemainingSeconds = mix.EffectiveRemainingSeconds(0, false)
		effectiveDuration = mix.EffectiveDuration(0, false)
		firstPrice, secondPrice, priceErr := service.ingredientPrices(ctx, mix.FirstIngredientID, mix.SecondIngredientID)
		if priceErr != nil {
			return dto.MixResponse{}, priceErr
		}
		response.SuggestedPrice, response.MaxPrice = gameconfig.PriceBounds(firstPrice, secondPrice, gameconfig.MixerDiscoverySeconds)
	} else {
		if !favoritesLoaded {
			favorites, err = service.favoriteRepo.FindFavoriteIDs(ctx, userID)
			if err != nil {
				return dto.MixResponse{}, apperr.From(err)
			}
		}
		logo := material.Logo
		response.MaterialName = material.Name
		response.IsNew = false
		response.MaterialID = material.ID
		response.MaterialMeta = pkgdto.MaterialMeta{
			MaterialType:  material.Type,
			MaterialLogo:  &logo,
			Favorite:      favorites[material.ID],
			SoldCount:     material.SoldCount,
			MaterialPrice: material.Price,
		}
		response.RemainingSeconds = mix.EffectiveRemainingSeconds(material.MixTime, true)
		effectiveDuration = mix.EffectiveDuration(material.MixTime, true)
	}

	response.ReadyAt = mix.DateTime.Add(time.Duration(effectiveDuration) * time.Second).UTC()

	return response, nil
}
