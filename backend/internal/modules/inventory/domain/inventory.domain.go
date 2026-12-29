package domain

import (
	"time"
)

// Inventory is the legacy inventory archive row. Runtime inventory lives in
// Slot; this type is kept for the migration archive and archive-model mapping.
type Inventory struct {
	ID         uint      `json:"id"`
	UserID     uint      `json:"user_id"`
	MaterialID uint      `json:"material_id"`
	Amount     int       `json:"amount"`
	DateTime   time.Time `json:"date_time"`
}

// Slot is one physical inventory slot owned by a user. MaterialID is nil for an
// empty slot (Amount is then 0). Capacity is 10 or 20. A legacy-migrated slot
// may hold more than its capacity ("overfull"): it is frozen for additions but
// remains consumable.
type Slot struct {
	ID         uint      `json:"id"`
	UserID     uint      `json:"user_id"`
	SlotIndex  int       `json:"slot_index"`
	Capacity   int       `json:"capacity"`
	MaterialID *uint     `json:"material_id"`
	Amount     int       `json:"amount"`
	DateTime   time.Time `json:"date_time"`
}

// IsLegacyOverfull reports whether the slot holds more units than its capacity.
func (s Slot) IsLegacyOverfull() bool {
	return s.Amount > s.Capacity
}
