package mysql

import (
	"time"

	"chem-factory/internal/modules/inventory/domain"
)

// Inventory is the legacy archive model for the `inventory` table. It is kept
// for migration and archive tests only: runtime inventory lives in
// InventorySlot (`inventory_slots`), and no runtime method in this package
// reads or writes the legacy table.
//
// UserID and MaterialID carry plain indexes only. Legacy databases may contain
// duplicate (user_id, material_id) archive rows, so the schema must never try
// to create a UNIQUE index on this table (it would fail and block migration).
// Any unique index already present on an existing database is left untouched.
type Inventory struct {
	ID         uint      `gorm:"primaryKey;autoIncrement;not null;unique"`
	UserID     uint      `gorm:"not null;index"`
	MaterialID uint      `gorm:"not null;index"`
	Amount     int       `gorm:"not null;check:amount >= 1"`
	DateTime   time.Time `gorm:"not null;default:CURRENT_TIMESTAMP(6);precision:6"`
}

func (Inventory) TableName() string {
	return "inventory"
}

// toDomainInventory maps a legacy archive row to the domain archive type.
func toDomainInventory(inv Inventory) domain.Inventory {
	return domain.Inventory{
		ID:         inv.ID,
		UserID:     inv.UserID,
		MaterialID: inv.MaterialID,
		Amount:     inv.Amount,
		DateTime:   inv.DateTime,
	}
}
