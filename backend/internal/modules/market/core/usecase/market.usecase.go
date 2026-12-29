package usecase

import (
	"context"
	"fmt"
	"time"

	"chem-factory/internal/modules/market/core/dto"
	"chem-factory/internal/modules/market/core/port"
	robotdomain "chem-factory/internal/modules/robotevents/domain"
	"chem-factory/pkg/apperr"
	o "chem-factory/pkg/dto"
	"chem-factory/pkg/gameconfig"
	help "chem-factory/pkg/help"
	"chem-factory/pkg/lang"
)

const (
	// workshopSettleBatchSize caps how many due listings one SettleWorkshopBuys
	// call processes; the next tick picks up any remainder.
	workshopSettleBatchSize = 50
	// discovererXPDivisor splits Workshop buyout XP with the material discoverer.
	discovererXPDivisor = 10
)

var _ port.WorkshopSettler = (*marketUsecase)(nil)

type marketUsecase struct {
	materialRepo   port.MaterialRepository
	userRepo       port.UserRepository
	marketRepo     port.MarketRepository
	marketSlotRepo port.MarketSlotRepository
	inventoryRepo  port.InventoryRepository
	robotEventRepo port.RobotEventRepository
	favoriteRepo   port.FavoriteRepository
	transactor     port.Transactor
}

func NewMarketUsecase(
	materialRepo port.MaterialRepository,
	userRepo port.UserRepository,
	marketRepo port.MarketRepository,
	marketSlotRepo port.MarketSlotRepository,
	inventoryRepo port.InventoryRepository,
	robotEventRepo port.RobotEventRepository,
	favoriteRepo port.FavoriteRepository,
	transactor port.Transactor,
) *marketUsecase {
	return &marketUsecase{
		materialRepo:   materialRepo,
		userRepo:       userRepo,
		marketRepo:     marketRepo,
		marketSlotRepo: marketSlotRepo,
		inventoryRepo:  inventoryRepo,
		robotEventRepo: robotEventRepo,
		favoriteRepo:   favoriteRepo,
		transactor:     transactor,
	}
}

func (service *marketUsecase) Export(ctx context.Context, userID uint) (dto.MarketListResponse, error) {
	marketList, err := service.marketRepo.Export(ctx)
	if err != nil {
		return dto.MarketListResponse{}, err
	}

	favorites, err := service.favoriteRepo.FindFavoriteIDs(ctx, userID)
	if err != nil {
		return dto.MarketListResponse{}, err
	}

	used, err := service.marketRepo.CountUserListings(ctx, userID)
	if err != nil {
		return dto.MarketListResponse{}, err
	}
	total, err := service.marketSlotRepo.GetTotal(ctx, userID)
	if err != nil {
		return dto.MarketListResponse{}, err
	}

	var expansionCost *int
	if total == gameconfig.MarketBaseSlots {
		cost := gameconfig.MarketExpansionCost
		expansionCost = &cost
	}

	response := dto.MarketListResponse{
		MarketSlotsUsed:     used,
		MarketSlotsTotal:    total,
		MarketExpansionCost: expansionCost,
	}

	for _, market := range marketList {
		var username string

		if market.UserID != 0 {
			username, err = service.userRepo.FindUsernameByID(ctx, market.UserID)
			if err != nil {
				return dto.MarketListResponse{}, err
			}
		}

		materialName, err := service.materialRepo.FindNameByID(ctx, market.MaterialID)
		if err != nil {
			return dto.MarketListResponse{}, err
		}
		materialPrice, err := service.materialRepo.FindPriceByID(ctx, market.MaterialID)
		if err != nil {
			return dto.MarketListResponse{}, err
		}
		material, err := service.materialRepo.FindByID(ctx, market.MaterialID)
		if err != nil {
			return dto.MarketListResponse{}, err
		}

		response.MarketList = append(response.MarketList, dto.MarketResponse{
			ID:           market.ID,
			UserID:       market.UserID,
			MaterialID:   market.MaterialID,
			Username:     username,
			MaterialName: materialName,
			Amount:       market.Amount,
			Price:        materialPrice,
			DateTime:     market.DateTime,
			MaterialMeta: o.MaterialMeta{
				MaterialType:  material.Type,
				MaterialLogo:  &material.Logo,
				Favorite:      favorites[market.MaterialID],
				SoldCount:     material.SoldCount,
				MaterialPrice: material.Price,
			},
		})
	}

	return response, nil
}

func (service *marketUsecase) Buy(ctx context.Context, request dto.BuyRequest, userID uint) (dto.BuyResponse, error) {
	if request.MarketID == 0 {
		return dto.BuyResponse{}, apperr.BadRequest(lang.ErrorInvalidMarketID, lang.MessageInvalidMarketID)
	}
	if request.Amount < 1 || request.Amount > gameconfig.MarketBuyMaxUnits {
		return dto.BuyResponse{}, apperr.BadRequest(lang.ErrorInvalidMarketAmount, lang.MessageInvalidMarketAmount)
	}

	market, err := service.marketRepo.FindByID(ctx, request.MarketID)
	if err != nil {
		return dto.BuyResponse{}, err
	}

	if userID == market.UserID {
		return dto.BuyResponse{}, apperr.Conflict(lang.ErrorCannotBuyOwnItem, lang.MessageCannotBuyOwnItem)
	}

	if request.Amount > market.Amount {
		return dto.BuyResponse{}, apperr.Conflict(lang.ErrorInsufficientItems, lang.MessageInsufficientItems)
	}

	material, err := service.materialRepo.FindByID(ctx, market.MaterialID)
	if err != nil {
		return dto.BuyResponse{}, err
	}

	cost, ok := help.MulInt(request.Amount, material.Price)
	if !ok {
		return dto.BuyResponse{}, apperr.Conflict(lang.ErrorInsufficientBalance, lang.MessageInsufficientBalance)
	}

	now := time.Now()
	var soldCount int
	var favorite bool

	err = service.transactor.WithTx(ctx, func(ctx context.Context) error {
		soldOut, err := service.marketRepo.Take(ctx, market.ID, request.Amount)
		if err != nil {
			return err
		}

		if err := service.userRepo.DebitBalance(ctx, userID, cost); err != nil {
			return err
		}

		// Player-to-player buys only move balance: no seller or discoverer XP
		// is granted here (Economy v2 workshop NPC buyouts handle that).
		if market.UserID != 0 {
			if err := service.userRepo.CreditBalance(ctx, market.UserID, cost); err != nil {
				return err
			}
		}

		if err := service.inventoryRepo.AddToSlots(ctx, userID, market.MaterialID, request.Amount, now); err != nil {
			return err
		}

		if err := service.materialRepo.IncrementSoldCount(ctx, market.MaterialID, request.Amount); err != nil {
			return err
		}
		soldCount, err = service.materialRepo.FindSoldCountByID(ctx, market.MaterialID)
		if err != nil {
			return err
		}

		if soldOut && market.UserID != 0 {
			event := robotdomain.RobotEvent{
				UserID:     market.UserID,
				MaterialID: market.MaterialID,
				MarketID:   market.ID,
				Amount:     request.Amount,
				Price:      material.Price,
				CreatedAt:  now,
			}
			if err := service.robotEventRepo.Create(ctx, event); err != nil {
				return err
			}
		}

		favorite, err = service.favoriteRepo.IsFavorite(ctx, userID, market.MaterialID)
		if err != nil {
			return err
		}

		return nil
	})
	if err != nil {
		return dto.BuyResponse{}, err
	}

	return dto.BuyResponse{
		MessageResponse: o.MessageResponse{Message: lang.MessageBuySuccessfully},
		MaterialID:      market.MaterialID,
		Amount:          request.Amount,
		SoldCount:       soldCount,
		Favorite:        favorite,
	}, nil
}

func (service *marketUsecase) SetForSell(ctx context.Context, request dto.SetForSellRequest, userID uint) (dto.SetForSellResponse, error) {
	if request.MaterialID == 0 {
		return dto.SetForSellResponse{}, apperr.BadRequest(lang.ErrorInvalidMaterialID, lang.MessageInvalidMaterialID)
	}
	if request.Amount < 1 || request.Amount > gameconfig.MarketSellMaxUnits {
		return dto.SetForSellResponse{}, apperr.BadRequest(lang.ErrorInvalidMarketAmount, lang.MessageInvalidMarketAmount)
	}

	if _, err := service.materialRepo.FindByID(ctx, request.MaterialID); err != nil {
		return dto.SetForSellResponse{}, err
	}

	now := time.Now()
	// Every listing upload (new or accumulated) restarts the Workshop NPC
	// buyout timer: the Workshop buys it at material price once due unless a
	// player buys it first.
	npcBuyAt := now.Add(time.Duration(gameconfig.WorkshopBuyDelaySeconds) * time.Second)

	err := service.transactor.WithTx(ctx, func(ctx context.Context) error {
		if err := service.inventoryRepo.ConsumeFromSlots(ctx, userID, request.MaterialID, request.Amount); err != nil {
			return err
		}
		total, err := service.marketSlotRepo.GetTotal(ctx, userID)
		if err != nil {
			return err
		}
		if err := service.marketRepo.AddOrIncreaseCapped(ctx, userID, request.MaterialID, request.Amount, gameconfig.MarketListingMaxUnits, total, npcBuyAt, now); err != nil {
			return err
		}
		return nil
	})
	if err != nil {
		return dto.SetForSellResponse{}, err
	}

	return dto.SetForSellResponse{MessageResponse: o.MessageResponse{Message: lang.MessageSetForSellSuccessfully}}, nil
}

// SettleWorkshopBuys purchases every player listing whose Workshop NPC buyout
// due time has passed. Due listings are read in one batch (oldest due first,
// up to workshopSettleBatchSize) and each one is settled in its own
// transaction so one bad listing never blocks or partially affects the others.
//
// It returns how many listings were processed without error (listings skipped
// as already gone/changed/no longer due also return no error, so they count
// here as processed) and the first error encountered (nil when none). The
// next call retries whatever failed or was left beyond the batch.
func (service *marketUsecase) SettleWorkshopBuys(ctx context.Context) (int, error) {
	now := time.Now()
	due, err := service.marketRepo.FindDueForWorkshopBuy(ctx, now, workshopSettleBatchSize)
	if err != nil {
		return 0, err
	}

	settled := 0
	var firstErr error
	for _, candidate := range due {
		marketID := candidate.ID
		err := service.transactor.WithTx(ctx, func(txCtx context.Context) error {
			return service.settleWorkshopListing(txCtx, marketID, now)
		})
		if err != nil {
			if firstErr == nil {
				firstErr = err
			}
			continue
		}
		settled++
	}
	return settled, firstErr
}

// settleWorkshopListing performs one Workshop NPC buyout inside the ambient
// transaction. The listing is re-read and re-validated first; a listing that
// vanished, is admin-owned, has no due time or is no longer due is skipped
// with a nil error (the transaction commits as a no-op). Any real failure is
// returned so the transaction rolls back and the listing stays for retry.
//
// On success the full listing is removed, the seller is credited
// amount × material.Price and gains amount × (MixTime + Price) XP, the
// discoverer (if any) gains 1/10 of that XP (integer floor), sold_count
// increases by amount, and a robot event is recorded for the seller. No buyer
// is debited and no inventory is created.
func (service *marketUsecase) settleWorkshopListing(ctx context.Context, marketID uint, now time.Time) error {
	market, err := service.marketRepo.FindByID(ctx, marketID)
	if err != nil {
		if apperr.Is(err, apperr.KindNotFound) {
			return nil
		}
		return err
	}

	if market.UserID == 0 || market.NPCBuyAt == nil || market.NPCBuyAt.After(now) {
		return nil
	}

	material, err := service.materialRepo.FindByID(ctx, market.MaterialID)
	if err != nil {
		return err
	}

	// The Workshop always buys the whole remaining listing. Take deletes the
	// row only when the remaining amount still equals market.Amount, so a
	// concurrent player sale or accumulation turns this into a safe skip.
	soldOut, err := service.marketRepo.Take(ctx, market.ID, market.Amount)
	if err != nil {
		if apperr.Is(err, apperr.KindNotFound) {
			return nil
		}
		if ae := apperr.From(err); ae.Kind == apperr.KindConflict && ae.Name == lang.ErrorInsufficientItems {
			return nil
		}
		return err
	}
	if !soldOut {
		return apperr.Internal(fmt.Errorf("market: workshop settlement listing %d: taking %d units did not remove the listing", market.ID, market.Amount))
	}

	cost, ok := help.MulInt(market.Amount, material.Price)
	if !ok {
		return apperr.Internal(fmt.Errorf("market: workshop settlement listing %d: cost overflow", market.ID))
	}
	if err := service.userRepo.CreditBalance(ctx, market.UserID, cost); err != nil {
		return err
	}

	seller, err := service.userRepo.FindByID(ctx, market.UserID)
	if err != nil {
		return err
	}
	base, ok := help.AddInt(material.MixTime, material.Price)
	if !ok {
		return apperr.Internal(fmt.Errorf("market: workshop settlement listing %d: xp base overflow", market.ID))
	}
	gain, ok := help.MulInt(market.Amount, base)
	if !ok {
		return apperr.Internal(fmt.Errorf("market: workshop settlement listing %d: seller xp gain overflow", market.ID))
	}
	if err := seller.GetXP(gain); err != nil {
		return err
	}
	if err := service.userRepo.UpdateLevelXPByID(ctx, seller); err != nil {
		return err
	}

	// When the seller is also the discoverer, the discoverer steps run
	// sequentially after the seller update (re-reading the persisted user), so
	// the second XP increment applies on top of the seller gain.
	if material.UserID != 0 {
		discoverer, err := service.userRepo.FindByID(ctx, material.UserID)
		if err != nil {
			return err
		}
		if err := discoverer.GetXP(gain / discovererXPDivisor); err != nil {
			return err
		}
		if err := service.userRepo.UpdateLevelXPByID(ctx, discoverer); err != nil {
			return err
		}
	}

	if err := service.materialRepo.IncrementSoldCount(ctx, market.MaterialID, market.Amount); err != nil {
		return err
	}

	event := robotdomain.RobotEvent{
		UserID:     market.UserID,
		MaterialID: market.MaterialID,
		MarketID:   market.ID,
		Amount:     market.Amount,
		Price:      material.Price,
		CreatedAt:  now,
	}
	if err := service.robotEventRepo.Create(ctx, event); err != nil {
		return err
	}
	return nil
}

func (service *marketUsecase) Expand(ctx context.Context, userID uint) (dto.ExpandResponse, error) {
	var balance, used int

	err := service.transactor.WithTx(ctx, func(ctx context.Context) error {
		if err := service.marketSlotRepo.EnsureRow(ctx, userID); err != nil {
			return err
		}
		total, err := service.marketSlotRepo.GetTotal(ctx, userID)
		if err != nil {
			return err
		}
		if total == gameconfig.MarketMaxSlots {
			return apperr.Conflict(lang.ErrorMarketAlreadyExpanded, lang.MessageMarketAlreadyExpanded)
		}
		if err := service.userRepo.DebitBalance(ctx, userID, gameconfig.MarketExpansionCost); err != nil {
			return err
		}
		if err := service.marketSlotRepo.Expand(ctx, userID); err != nil {
			return err
		}
		user, err := service.userRepo.FindByID(ctx, userID)
		if err != nil {
			return err
		}
		balance = user.Balance
		used, err = service.marketRepo.CountUserListings(ctx, userID)
		if err != nil {
			return err
		}
		return nil
	})
	if err != nil {
		return dto.ExpandResponse{}, err
	}

	return dto.ExpandResponse{
		MessageResponse:  o.MessageResponse{Message: lang.MessageMarketExpandedSuccessfully},
		MarketSlotsUsed:  used,
		MarketSlotsTotal: gameconfig.MarketMaxSlots,
		Cost:             gameconfig.MarketExpansionCost,
		Balance:          balance,
	}, nil
}
