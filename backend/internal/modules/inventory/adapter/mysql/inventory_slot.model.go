package mysql

import (
	"time"

	"chem-factory/internal/modules/inventory/domain"
)

// InventorySlot is the runtime inventory table model (03 §3.3).
//
// Pair invariant enforced by the Amount CHECK: an empty slot has
// material_id IS NULL and amount = 0; a filled slot has a material_id and
// amount >= 1. Capacity is only 10 or 20. Overfull legacy slots
// (amount > capacity) are deliberately allowed.
type InventorySlot struct {
	ID         uint      `gorm:"primaryKey;autoIncrement;not null;unique"`
	UserID     uint      `gorm:"not null;index;uniqueIndex:idx_inventory_slots_user_slot,priority:1"`
	SlotIndex  int       `gorm:"not null;uniqueIndex:idx_inventory_slots_user_slot,priority:2;check:slot_index >= 1"`
	Capacity   int       `gorm:"not null;default:10;check:capacity IN (10,20)"`
	MaterialID *uint     `gorm:"index"` // NULL = empty slot
	Amount     int       `gorm:"not null;default:0;check:(material_id IS NULL AND amount = 0) OR (material_id IS NOT NULL AND amount >= 1)"`
	DateTime   time.Time `gorm:"not null;default:CURRENT_TIMESTAMP(6);precision:6"`
}

func (InventorySlot) TableName() string {
	return "inventory_slots"
}

// toDomainSlot maps a row to the domain type, copying MaterialID so the domain
// value never aliases the model's pointer.
func toDomainSlot(row InventorySlot) domain.Slot {
	slot := domain.Slot{
		ID:        row.ID,
		UserID:    row.UserID,
		SlotIndex: row.SlotIndex,
		Capacity:  row.Capacity,
		Amount:    row.Amount,
		DateTime:  row.DateTime,
	}
	if row.MaterialID != nil {
		materialID := *row.MaterialID
		slot.MaterialID = &materialID
	}
	return slot
}
