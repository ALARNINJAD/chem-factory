package mysql

import (
	"context"
	"errors"
	"fmt"
	"time"

	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"chem-factory/internal/modules/inventory/domain"
	"chem-factory/pkg/apperr"
	"chem-factory/pkg/gameconfig"
	"chem-factory/pkg/lang"
	database "chem-factory/utils/mysql"
)

// InventoryRepo is the MySQL adapter for inventory slots (03 §5.2).
//
// Every query runs through r.db.Extract(ctx) so the repository joins the
// caller's transaction. AddToSlots, ConsumeFromSlots, AppendShelf and
// UpgradeSlot plan/read before writing and therefore require an active
// transaction (database.IsTx); they return an Internal error outside one.
// ProvisionSlots is idempotent and may run inside or outside a transaction.
type InventoryRepo struct{ db *database.Database }

func NewInventoryRepo(db *database.Database) *InventoryRepo { return &InventoryRepo{db: db} }

func errNotInTx(method string) error {
	return apperr.Internal(fmt.Errorf("inventory: %s requires an active transaction", method))
}

// ListSlots returns the user's slots ordered by slot_index ascending. The
// result is never nil (an empty slice when the user owns no slots).
func (r *InventoryRepo) ListSlots(ctx context.Context, userID uint) ([]domain.Slot, error) {
	var rows []InventorySlot
	if err := r.db.Extract(ctx).
		Where("user_id = ?", userID).
		Order("slot_index ASC").
		Find(&rows).Error; err != nil {
		return nil, apperr.Internal(err)
	}
	slots := make([]domain.Slot, len(rows))
	for i, row := range rows {
		slots[i] = toDomainSlot(row)
	}
	return slots, nil
}

// FindSlotByIndex returns one slot owned by userID. Missing (or foreign) slots
// return NotFound(ErrorSlotNotFound). It works inside or outside a transaction.
func (r *InventoryRepo) FindSlotByIndex(ctx context.Context, userID uint, slotIndex int) (domain.Slot, error) {
	var row InventorySlot
	err := r.db.Extract(ctx).
		Where("user_id = ? AND slot_index = ?", userID, slotIndex).
		First(&row).Error
	if err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return domain.Slot{}, apperr.NotFound(lang.ErrorSlotNotFound, lang.MessageSlotNotFound, err)
		}
		return domain.Slot{}, apperr.Internal(err)
	}
	return toDomainSlot(row), nil
}

// AddToSlots adds amount units of materialID to the user's slots, entirely or
// not at all. It requires an active transaction.
//
// Pass 1 fills matching partial slots (same material, amount < capacity) in
// slot_index order; overfull legacy slots (amount >= capacity) never match, so
// they stay frozen for additions. Pass 2 opens empty slots in slot_index order,
// setting material_id, amount and date_time = now. A slot whose material is
// already full is untouched; a duplicate stack of the same material appears
// only when every matching slot is full. If the planned space is insufficient
// it returns Conflict(ErrorInventoryFull) and writes nothing. Stacking on a
// partial slot keeps that slot's date_time. Conditional UPDATEs verify each
// planned row; any mismatch returns an Internal error and the caller's
// transaction rolls back.
func (r *InventoryRepo) AddToSlots(ctx context.Context, userID, materialID uint, amount int, now time.Time) error {
	if !database.IsTx(ctx) {
		return errNotInTx("AddToSlots")
	}
	if amount < 1 {
		return apperr.Internal(fmt.Errorf("inventory: add amount must be >= 1, got %d", amount))
	}
	if materialID == 0 {
		return apperr.Internal(errors.New("inventory: add material id must be > 0"))
	}

	db := r.db.Extract(ctx)
	var rows []InventorySlot
	if err := db.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("user_id = ?", userID).
		Order("slot_index ASC").
		Find(&rows).Error; err != nil {
		return apperr.Internal(err)
	}

	type addPlan struct {
		id        uint
		wasEmpty  bool
		newAmount int
	}
	plan := make([]addPlan, 0, len(rows))
	remaining := amount

	// Pass 1: matching partial slots, in slot_index order.
	for _, row := range rows {
		if remaining == 0 {
			break
		}
		if row.MaterialID == nil || *row.MaterialID != materialID {
			continue
		}
		if row.Amount >= row.Capacity {
			continue // full or overfull legacy slot: frozen for additions
		}
		take := min(row.Capacity-row.Amount, remaining)
		plan = append(plan, addPlan{id: row.ID, newAmount: row.Amount + take})
		remaining -= take
	}

	// Pass 2: empty slots, in slot_index order.
	for _, row := range rows {
		if remaining == 0 {
			break
		}
		if row.MaterialID != nil {
			continue
		}
		take := min(row.Capacity, remaining)
		plan = append(plan, addPlan{id: row.ID, wasEmpty: true, newAmount: take})
		remaining -= take
	}

	if remaining > 0 {
		return apperr.Conflict(lang.ErrorInventoryFull, lang.MessageInventoryFull)
	}

	for _, p := range plan {
		var res *gorm.DB
		if p.wasEmpty {
			// Single statement sets material_id, amount and date_time together so
			// the pair CHECK always sees a consistent row.
			res = db.Model(&InventorySlot{}).
				Where("id = ? AND user_id = ? AND material_id IS NULL AND amount = 0", p.id, userID).
				Updates(map[string]any{
					"material_id": materialID,
					"amount":      p.newAmount,
					"date_time":   now,
				})
		} else {
			res = db.Model(&InventorySlot{}).
				Where("id = ? AND user_id = ? AND material_id = ? AND amount < capacity", p.id, userID, materialID).
				Update("amount", p.newAmount)
		}
		if res.Error != nil {
			return apperr.Internal(res.Error)
		}
		if res.RowsAffected != 1 {
			return apperr.Internal(fmt.Errorf("inventory: add updated %d slots for user %d material %d (slot id %d)", res.RowsAffected, userID, materialID, p.id))
		}
	}
	return nil
}

// ConsumeFromSlots removes exactly amount units of materialID from the user's
// slots, entirely or not at all. It requires an active transaction.
//
// Slots holding the material are read highest slot_index first and drained in
// that order. A slot consumed down to 0 is emptied in one UPDATE
// (amount = 0, material_id = NULL); slot_index, capacity and date_time are
// kept and no row is deleted. If the user owns fewer than amount units the
// method returns Conflict(ErrorInsufficientItems) and writes nothing.
func (r *InventoryRepo) ConsumeFromSlots(ctx context.Context, userID, materialID uint, amount int) error {
	if !database.IsTx(ctx) {
		return errNotInTx("ConsumeFromSlots")
	}
	if amount < 1 {
		return apperr.Internal(fmt.Errorf("inventory: consume amount must be >= 1, got %d", amount))
	}

	db := r.db.Extract(ctx)
	var rows []InventorySlot
	if err := db.Clauses(clause.Locking{Strength: "UPDATE"}).
		Where("user_id = ? AND material_id = ?", userID, materialID).
		Order("slot_index DESC").
		Find(&rows).Error; err != nil {
		return apperr.Internal(err)
	}

	var total int64
	for _, row := range rows {
		total += int64(row.Amount)
	}
	if total < int64(amount) {
		return apperr.Conflict(lang.ErrorInsufficientItems, lang.MessageInsufficientItems)
	}

	remaining := amount
	for _, row := range rows {
		if remaining == 0 {
			break
		}
		take := min(row.Amount, remaining)
		if take <= 0 {
			continue
		}
		remaining -= take

		var res *gorm.DB
		if row.Amount-take == 0 {
			// Clear both columns in one statement so the pair CHECK passes.
			res = db.Model(&InventorySlot{}).
				Where("id = ? AND user_id = ? AND material_id = ? AND amount = ?", row.ID, userID, materialID, row.Amount).
				Updates(map[string]any{
					"amount":      0,
					"material_id": nil,
				})
		} else {
			res = db.Model(&InventorySlot{}).
				Where("id = ? AND user_id = ? AND material_id = ? AND amount = ?", row.ID, userID, materialID, row.Amount).
				Update("amount", row.Amount-take)
		}
		if res.Error != nil {
			return apperr.Internal(res.Error)
		}
		if res.RowsAffected != 1 {
			return apperr.Internal(fmt.Errorf("inventory: consume updated %d slots for user %d material %d (slot id %d)", res.RowsAffected, userID, materialID, row.ID))
		}
	}
	return nil
}

// CountSlots returns the number of slot rows the user owns.
func (r *InventoryRepo) CountSlots(ctx context.Context, userID uint) (int, error) {
	var n int64
	if err := r.db.Extract(ctx).
		Model(&InventorySlot{}).
		Where("user_id = ?", userID).
		Count(&n).Error; err != nil {
		return 0, apperr.Internal(err)
	}
	return int(n), nil
}

// AppendShelf appends count new empty slots (capacity 10, date_time = now)
// numbered n+1..n+count after the user's current slot count n. It requires an
// active transaction; the caller checks shelf limits and debits the balance in
// the same transaction. A duplicate slot index (for example a gap in existing
// numbering) is reported as Internal so the caller's transaction rolls back.
func (r *InventoryRepo) AppendShelf(ctx context.Context, userID uint, count int, now time.Time) error {
	if !database.IsTx(ctx) {
		return errNotInTx("AppendShelf")
	}
	if count < 1 {
		return apperr.Internal(fmt.Errorf("inventory: append shelf count must be >= 1, got %d", count))
	}

	n, err := r.CountSlots(ctx, userID)
	if err != nil {
		return err
	}
	rows := make([]InventorySlot, 0, count)
	for i := 1; i <= count; i++ {
		rows = append(rows, InventorySlot{
			UserID:    userID,
			SlotIndex: n + i,
			Capacity:  gameconfig.SlotBaseCapacity,
			DateTime:  now,
		})
	}
	if err := r.db.Extract(ctx).Create(&rows).Error; err != nil {
		return apperr.Internal(err)
	}
	return nil
}

// UpgradeSlot raises one owned slot's capacity from 10 to 20. It requires an
// active transaction (the caller debits the upgrade cost in the same tx).
//
// The slot is read first: a missing (or foreign) slot returns
// NotFound(ErrorSlotNotFound); a slot already at capacity 20 returns
// Conflict(ErrorSlotAlreadyUpgraded). The conditional UPDATE repeats
// capacity = 10 as its predicate: 0 rows means another writer upgraded the slot
// first → Conflict(ErrorSlotAlreadyUpgraded); more than 1 row → Internal.
// Empty, partial, full and overfull legacy slots may all be upgraded.
func (r *InventoryRepo) UpgradeSlot(ctx context.Context, userID uint, slotIndex int) error {
	if !database.IsTx(ctx) {
		return errNotInTx("UpgradeSlot")
	}

	slot, err := r.FindSlotByIndex(ctx, userID, slotIndex)
	if err != nil {
		return err
	}
	if slot.Capacity == gameconfig.SlotUpgradedCapacity {
		return apperr.Conflict(lang.ErrorSlotAlreadyUpgraded, lang.MessageSlotAlreadyUpgraded)
	}

	res := r.db.Extract(ctx).
		Model(&InventorySlot{}).
		Where("id = ? AND user_id = ? AND capacity = ?", slot.ID, userID, gameconfig.SlotBaseCapacity).
		Update("capacity", gameconfig.SlotUpgradedCapacity)
	if res.Error != nil {
		return apperr.Internal(res.Error)
	}
	switch {
	case res.RowsAffected == 1:
		return nil
	case res.RowsAffected == 0:
		return apperr.Conflict(lang.ErrorSlotAlreadyUpgraded, lang.MessageSlotAlreadyUpgraded)
	default:
		return apperr.Internal(fmt.Errorf("inventory: upgrade updated %d slots for user %d slot %d", res.RowsAffected, userID, slotIndex))
	}
}

// ProvisionSlots inserts empty slots for the given slot indexes with the given
// capacity (10 or 20), skipping any (user_id, slot_index) pair that already
// exists (MySQL ON DUPLICATE KEY UPDATE no-op). It is idempotent, never overwrites existing
// slots, and works inside or outside a transaction (registration and migration
// call it inside theirs). Invalid capacity or a slot index < 1 returns an
// Internal error before any write.
func (r *InventoryRepo) ProvisionSlots(ctx context.Context, userID uint, slotIndexes []int, capacity int, now time.Time) error {
	if capacity != gameconfig.SlotBaseCapacity && capacity != gameconfig.SlotUpgradedCapacity {
		return apperr.Internal(fmt.Errorf("inventory: slot capacity must be %d or %d, got %d", gameconfig.SlotBaseCapacity, gameconfig.SlotUpgradedCapacity, capacity))
	}
	for _, slotIndex := range slotIndexes {
		if slotIndex < 1 {
			return apperr.Internal(fmt.Errorf("inventory: slot index must be >= 1, got %d", slotIndex))
		}
	}
	if len(slotIndexes) == 0 {
		return nil
	}

	rows := make([]InventorySlot, 0, len(slotIndexes))
	for _, slotIndex := range slotIndexes {
		rows = append(rows, InventorySlot{
			UserID:    userID,
			SlotIndex: slotIndex,
			Capacity:  capacity,
			DateTime:  now,
		})
	}
	err := r.db.Extract(ctx).Clauses(clause.OnConflict{
		DoUpdates: clause.Assignments(map[string]any{"user_id": gorm.Expr("user_id")}),
	}).Create(&rows).Error
	if err != nil {
		return apperr.Internal(err)
	}
	return nil
}
