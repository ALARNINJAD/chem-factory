package usecase

import (
	"context"
	"sort"
	"time"

	"chem-factory/internal/modules/inventory/core/dto"
	"chem-factory/internal/modules/inventory/core/port"
	"chem-factory/internal/modules/inventory/domain"
	materialdomain "chem-factory/internal/modules/material/domain"
	"chem-factory/pkg/apperr"
	pkgdto "chem-factory/pkg/dto"
	"chem-factory/pkg/gameconfig"
	"chem-factory/pkg/lang"
)

// materialCache memoizes material lookups within one operation so a material
// occupying several slots is loaded once.
type materialCache struct {
	repo  port.MaterialRepository
	items map[uint]materialdomain.Material
}

func newMaterialCache(repo port.MaterialRepository) *materialCache {
	return &materialCache{repo: repo, items: make(map[uint]materialdomain.Material)}
}

func (c *materialCache) find(ctx context.Context, id uint) (materialdomain.Material, error) {
	if m, ok := c.items[id]; ok {
		return m, nil
	}
	m, err := c.repo.FindByID(ctx, id)
	if err != nil {
		return materialdomain.Material{}, err
	}
	c.items[id] = m
	return m, nil
}

type inventoryUsecase struct {
	slotRepo     port.SlotRepository
	userRepo     port.UserRepository
	materialRepo port.MaterialRepository
	favoriteRepo port.FavoriteRepository
	transactor   port.Transactor
}

func NewInventoryUsecase(
	slotRepo port.SlotRepository,
	userRepo port.UserRepository,
	materialRepo port.MaterialRepository,
	favoriteRepo port.FavoriteRepository,
	transactor port.Transactor,
) *inventoryUsecase {
	return &inventoryUsecase{
		slotRepo:     slotRepo,
		userRepo:     userRepo,
		materialRepo: materialRepo,
		favoriteRepo: favoriteRepo,
		transactor:   transactor,
	}
}

// shelvesOwned applies the §4.2 formula: (slots_total - 10) / 10 when
// slots_total >= 10, otherwise 0.
func shelvesOwned(slotsTotal int) int {
	if slotsTotal < gameconfig.InventoryBaseSlots {
		return 0
	}
	return (slotsTotal - gameconfig.InventoryBaseSlots) / gameconfig.InventorySlotsPerShelf
}

// nextShelfCost returns the price of the next shelf or nil when no shelf can be
// bought at slotsTotal. A user without any slot rows (defensive read for
// direct-insert fixtures) is treated as owning the base 10 slots so the export
// reports 300 as specified in §4.2.
func nextShelfCost(slotsTotal int) *int {
	effective := slotsTotal
	if effective == 0 {
		effective = gameconfig.InventoryBaseSlots
	}
	cost, ok := gameconfig.ShelfCost(effective)
	if !ok {
		return nil
	}
	return &cost
}

// slotItem builds the SlotItem for one slot. An empty slot keeps zero meta
// (material_logo nil); a filled slot loads its material (missing material
// propagates the 404 from the repository) and embeds type/logo/favorite/sold
// count.
func (u *inventoryUsecase) slotItem(
	ctx context.Context,
	slot domain.Slot,
	favorites map[uint]bool,
	materials *materialCache,
) (dto.SlotItem, error) {
	item := dto.SlotItem{
		SlotIndex:        slot.SlotIndex,
		Capacity:         slot.Capacity,
		Amount:           slot.Amount,
		DateTime:         slot.DateTime,
		IsLegacyOverfull: slot.Amount > slot.Capacity,
	}
	if slot.MaterialID == nil {
		return item, nil
	}

	materialID := *slot.MaterialID
	material, err := materials.find(ctx, materialID)
	if err != nil {
		return dto.SlotItem{}, err
	}
	logo := material.Logo
	item.MaterialID = &materialID
	item.MaterialName = material.Name
	item.MaterialMeta = pkgdto.MaterialMeta{
		MaterialType:  material.Type,
		MaterialLogo:  &logo,
		Favorite:      favorites[materialID],
		SoldCount:     material.SoldCount,
		MaterialPrice: material.Price,
	}
	return item, nil
}

// Export returns the full inventory view (§4.2): every owned slot ordered by
// slot_index ascending, totals and the backward-compatible aggregated
// inventory_list (one entry per distinct material, ordered by the lowest
// slot_index holding it; nil when nothing is owned).
func (service *inventoryUsecase) Export(ctx context.Context, userID uint) (dto.ExportResponse, error) {
	slots, err := service.slotRepo.ListSlots(ctx, userID)
	if err != nil {
		return dto.ExportResponse{}, err
	}
	favorites, err := service.favoriteRepo.FindFavoriteIDs(ctx, userID)
	if err != nil {
		return dto.ExportResponse{}, err
	}
	user, err := service.userRepo.FindByID(ctx, userID)
	if err != nil {
		return dto.ExportResponse{}, err
	}

	// Defensive: the repository already orders by slot_index ascending, but
	// sorting here keeps the response deterministic for any SlotRepository.
	sort.SliceStable(slots, func(i, j int) bool { return slots[i].SlotIndex < slots[j].SlotIndex })

	materials := newMaterialCache(service.materialRepo)
	items := make([]dto.SlotItem, 0, len(slots))
	var inventoryList []dto.InventoryResponse
	indexByMaterial := make(map[uint]int)
	slotsUsed := 0

	for _, slot := range slots {
		item, err := service.slotItem(ctx, slot, favorites, materials)
		if err != nil {
			return dto.ExportResponse{}, err
		}
		items = append(items, item)
		if item.MaterialID == nil {
			continue
		}
		slotsUsed++

		materialID := *item.MaterialID
		if idx, ok := indexByMaterial[materialID]; ok {
			inventoryList[idx].Amount += item.Amount
			continue
		}
		indexByMaterial[materialID] = len(inventoryList)
		inventoryList = append(inventoryList, dto.InventoryResponse{
			ID:           slot.ID,
			UserID:       userID,
			MaterialID:   materialID,
			MaterialName: item.MaterialName,
			Amount:       item.Amount,
			MaterialMeta: item.MaterialMeta,
			DateTime:     slot.DateTime,
		})
	}

	return dto.ExportResponse{
		Slots:           items,
		SlotsTotal:      len(items),
		SlotsUsed:       slotsUsed,
		ShelvesOwned:    shelvesOwned(len(items)),
		NextShelfCost:   nextShelfCost(len(items)),
		SlotUpgradeCost: gameconfig.SlotUpgradeCost,
		Balance:         user.Balance,
		InventoryList:   inventoryList,
	}, nil
}

// BuyShelf buys the next shelf (10 empty slots) for the caller (§4.2). Order
// inside the transaction: count slots → shelf cost/limit check → debit →
// append slots → read balance. Any failure rolls the whole transaction back.
func (service *inventoryUsecase) BuyShelf(ctx context.Context, userID uint) (dto.BuyShelfResponse, error) {
	var response dto.BuyShelfResponse
	err := service.transactor.WithTx(ctx, func(txCtx context.Context) error {
		owned, err := service.slotRepo.CountSlots(txCtx, userID)
		if err != nil {
			return err
		}
		cost, ok := gameconfig.ShelfCost(owned)
		if !ok {
			return apperr.Conflict(lang.ErrorMaxInventoryShelves, lang.MessageMaxInventoryShelves)
		}
		if err := service.userRepo.DebitBalance(txCtx, userID, cost); err != nil {
			return err
		}
		if err := service.slotRepo.AppendShelf(txCtx, userID, gameconfig.InventorySlotsPerShelf, time.Now()); err != nil {
			return err
		}
		user, err := service.userRepo.FindByID(txCtx, userID)
		if err != nil {
			return err
		}

		slotsTotal := owned + gameconfig.InventorySlotsPerShelf
		response = dto.BuyShelfResponse{
			Message:       lang.MessageShelfPurchasedSuccessfully,
			SlotsAdded:    gameconfig.InventorySlotsPerShelf,
			SlotsTotal:    slotsTotal,
			ShelvesOwned:  shelvesOwned(slotsTotal),
			Cost:          cost,
			Balance:       user.Balance,
			NextShelfCost: nextShelfCost(slotsTotal),
		}
		return nil
	})
	if err != nil {
		return dto.BuyShelfResponse{}, err
	}
	return response, nil
}

// UpgradeSlot raises one owned slot's capacity from 10 to 20 for 150 coins
// (§4.2). Order inside the transaction: load slot (404) → capacity check (409
// before any debit) → debit (409 insufficient balance) → conditional upgrade →
// reload slot → read balance and material/favorite meta → commit. Any failure
// rolls the debit and the upgrade back.
func (service *inventoryUsecase) UpgradeSlot(ctx context.Context, userID uint, slotIndex int) (dto.UpgradeSlotResponse, error) {
	if slotIndex < 1 {
		return dto.UpgradeSlotResponse{}, apperr.BadRequest(lang.ErrorInvalidSlotIndex, lang.MessageInvalidSlotIndex)
	}

	var response dto.UpgradeSlotResponse
	err := service.transactor.WithTx(ctx, func(txCtx context.Context) error {
		slot, err := service.slotRepo.FindSlotByIndex(txCtx, userID, slotIndex)
		if err != nil {
			return err
		}
		if slot.Capacity == gameconfig.SlotUpgradedCapacity {
			return apperr.Conflict(lang.ErrorSlotAlreadyUpgraded, lang.MessageSlotAlreadyUpgraded)
		}
		if err := service.userRepo.DebitBalance(txCtx, userID, gameconfig.SlotUpgradeCost); err != nil {
			return err
		}
		if err := service.slotRepo.UpgradeSlot(txCtx, userID, slotIndex); err != nil {
			return err
		}
		updated, err := service.slotRepo.FindSlotByIndex(txCtx, userID, slotIndex)
		if err != nil {
			return err
		}
		favorites, err := service.favoriteRepo.FindFavoriteIDs(txCtx, userID)
		if err != nil {
			return err
		}
		user, err := service.userRepo.FindByID(txCtx, userID)
		if err != nil {
			return err
		}
		item, err := service.slotItem(txCtx, updated, favorites, newMaterialCache(service.materialRepo))
		if err != nil {
			return err
		}

		response = dto.UpgradeSlotResponse{
			Message: lang.MessageSlotUpgradedSuccessfully,
			Slot:    item,
			Cost:    gameconfig.SlotUpgradeCost,
			Balance: user.Balance,
		}
		return nil
	})
	if err != nil {
		return dto.UpgradeSlotResponse{}, err
	}
	return response, nil
}
