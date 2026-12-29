package dto

import (
	"time"

	pkgdto "chem-factory/pkg/dto"
)

// InventoryResponse is one aggregated material entry in inventory_list: one
// entry per distinct material owned, amount summed across slots, id/date_time
// taken from the lowest slot_index slot holding that material.
type InventoryResponse struct {
	ID           uint   `json:"id"`
	UserID       uint   `json:"user_id"`
	MaterialID   uint   `json:"material_id"`
	MaterialName string `json:"material_name"`
	Amount       int    `json:"amount"`
	pkgdto.MaterialMeta
	DateTime time.Time `json:"date_time"`
}

// SlotItem is one physical inventory slot as exposed by the inventory API
// (GET /api/inventory/export and POST /api/inventory/slots/:slot_index/upgrade).
// An empty slot has a null material_id, an empty material_name and zero meta
// (material_type "", material_logo null, favorite false, sold_count 0).
type SlotItem struct {
	SlotIndex    int    `json:"slot_index"`
	Capacity     int    `json:"capacity"`
	MaterialID   *uint  `json:"material_id"`
	MaterialName string `json:"material_name"`
	Amount       int    `json:"amount"`
	pkgdto.MaterialMeta
	DateTime         time.Time `json:"date_time"`
	IsLegacyOverfull bool      `json:"is_legacy_overfull"`
}

// ExportResponse is the GET /api/inventory/export payload (03 §4.2). Slots is
// always a non-nil array ordered by slot_index ascending; InventoryList is
// null when no material is owned.
type ExportResponse struct {
	Slots           []SlotItem          `json:"slots"`
	SlotsTotal      int                 `json:"slots_total"`
	SlotsUsed       int                 `json:"slots_used"`
	ShelvesOwned    int                 `json:"shelves_owned"`
	NextShelfCost   *int                `json:"next_shelf_cost"`
	SlotUpgradeCost int                 `json:"slot_upgrade_cost"`
	Balance         int                 `json:"balance"`
	InventoryList   []InventoryResponse `json:"inventory_list"`
}

// BuyShelfResponse is the POST /api/inventory/shelves payload.
type BuyShelfResponse struct {
	Message       string `json:"message"`
	SlotsAdded    int    `json:"slots_added"`
	SlotsTotal    int    `json:"slots_total"`
	ShelvesOwned  int    `json:"shelves_owned"`
	Cost          int    `json:"cost"`
	Balance       int    `json:"balance"`
	NextShelfCost *int   `json:"next_shelf_cost"`
}

// UpgradeSlotResponse is the POST /api/inventory/slots/:slot_index/upgrade
// payload.
type UpgradeSlotResponse struct {
	Message string   `json:"message"`
	Slot    SlotItem `json:"slot"`
	Cost    int      `json:"cost"`
	Balance int      `json:"balance"`
}
