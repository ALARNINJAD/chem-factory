package mysql

import (
	"context"
	"errors"
	"fmt"
	"time"

	domain "chem-factory/internal/modules/robotevents/domain"
	"chem-factory/pkg/apperr"
	"chem-factory/pkg/lang"
	database "chem-factory/utils/mysql"

	"gorm.io/gorm"
)

// RobotEvent is the persistence model for the robot_events table. A row is
// created only when a single purchase empties a player-owned market listing;
// MarketID keeps the (deleted) listing id for reference and there are no
// foreign keys (consistent with the rest of the schema).
type RobotEvent struct {
	ID             uint       `gorm:"primaryKey;autoIncrement;not null;unique"`
	UserID         uint       `gorm:"not null;index:idx_robot_events_user_ack,priority:1"` // seller
	MaterialID     uint       `gorm:"not null;index"`
	MarketID       uint       `gorm:"not null"`                   // listing id at the time of sale (row is deleted)
	Amount         int        `gorm:"not null;check:amount >= 1"` // units in the purchase that emptied the listing
	Price          int        `gorm:"not null;check:price >= 0"`  // unit price used for that purchase
	CreatedAt      time.Time  `gorm:"not null;default:CURRENT_TIMESTAMP(6);precision:6"`
	AcknowledgedAt *time.Time `gorm:"index:idx_robot_events_user_ack,priority:2;precision:6"`
}

func (RobotEvent) TableName() string {
	return "robot_events"
}

// toDomainRobotEvent converts a persistence row to the domain model. The
// AcknowledgedAt pointer is copied so the domain value never aliases row data.
func toDomainRobotEvent(e RobotEvent) domain.RobotEvent {
	var ack *time.Time
	if e.AcknowledgedAt != nil {
		t := *e.AcknowledgedAt
		ack = &t
	}
	return domain.RobotEvent{
		ID:             e.ID,
		UserID:         e.UserID,
		MaterialID:     e.MaterialID,
		MarketID:       e.MarketID,
		Amount:         e.Amount,
		Price:          e.Price,
		CreatedAt:      e.CreatedAt,
		AcknowledgedAt: ack,
	}
}

func fromDomainRobotEvent(e domain.RobotEvent) RobotEvent {
	var ack *time.Time
	if e.AcknowledgedAt != nil {
		t := *e.AcknowledgedAt
		ack = &t
	}
	return RobotEvent{
		ID:             e.ID,
		UserID:         e.UserID,
		MaterialID:     e.MaterialID,
		MarketID:       e.MarketID,
		Amount:         e.Amount,
		Price:          e.Price,
		CreatedAt:      e.CreatedAt,
		AcknowledgedAt: ack,
	}
}

type RobotEventRepo struct{ db *database.Database }

func NewRobotEventRepo(db *database.Database) *RobotEventRepo { return &RobotEventRepo{db: db} }

// Create performs a plain INSERT of an event row. No conflict is possible
// because the id is a surrogate key; any database error is internal.
func (r *RobotEventRepo) Create(ctx context.Context, event domain.RobotEvent) error {
	row := fromDomainRobotEvent(event)
	if err := r.db.Extract(ctx).Create(&row).Error; err != nil {
		return apperr.Internal(err)
	}
	return nil
}

// ListByUser returns the events of userID ordered by id ascending. Unless
// includeAcked is true, acknowledged events are filtered out. The result is
// always a non-nil slice (empty when there are no matching rows).
func (r *RobotEventRepo) ListByUser(ctx context.Context, userID uint, includeAcked bool) ([]domain.RobotEvent, error) {
	q := r.db.Extract(ctx).Model(&RobotEvent{}).Where("user_id = ?", userID)
	if !includeAcked {
		q = q.Where("acknowledged_at IS NULL")
	}
	var rows []RobotEvent
	if err := q.Order("id ASC").Find(&rows).Error; err != nil {
		return nil, apperr.Internal(err)
	}
	list := make([]domain.RobotEvent, len(rows))
	for i, row := range rows {
		list[i] = toDomainRobotEvent(row)
	}
	return list, nil
}

// AckOwned acknowledges event id owned by userID at now.
//
// The write is a single conditional UPDATE over an unacknowledged owned row, so
// a timestamp is never overwritten and concurrent acks converge on one value.
// When the UPDATE touches 0 rows, the row is read back by (id, user_id): a
// missing or foreign event yields NotFound (non-disclosure), while an owned
// event that already carries acknowledged_at returns that stored timestamp
// (idempotent success).
func (r *RobotEventRepo) AckOwned(ctx context.Context, id, userID uint, now time.Time) (time.Time, error) {
	if id == 0 {
		return time.Time{}, apperr.NotFound(lang.ErrorRobotEventNotFound, lang.MessageRobotEventNotFound)
	}
	// MySQL DATETIME(6) stores microseconds; normalize so the first ack
	// response matches the stored value returned by later idempotent acks.
	now = now.UTC().Truncate(time.Microsecond)

	db := r.db.Extract(ctx)

	res := db.Model(&RobotEvent{}).
		Where("id = ? AND user_id = ? AND acknowledged_at IS NULL", id, userID).
		Update("acknowledged_at", now)
	if res.Error != nil {
		return time.Time{}, apperr.Internal(res.Error)
	}
	switch {
	case res.RowsAffected == 1:
		return now, nil
	case res.RowsAffected > 1:
		return time.Time{}, apperr.Internal(fmt.Errorf("robot events: ack id %d for user %d: expected at most 1 row affected, got %d", id, userID, res.RowsAffected))
	}

	var row RobotEvent
	if err := db.Where("id = ? AND user_id = ?", id, userID).First(&row).Error; err != nil {
		if errors.Is(err, gorm.ErrRecordNotFound) {
			return time.Time{}, apperr.NotFound(lang.ErrorRobotEventNotFound, lang.MessageRobotEventNotFound, err)
		}
		return time.Time{}, apperr.Internal(err)
	}
	if row.AcknowledgedAt != nil {
		return *row.AcknowledgedAt, nil
	}
	return time.Time{}, apperr.Internal(fmt.Errorf("robot events: ack id %d for user %d: conditional update affected 0 rows but row is unacknowledged", id, userID))
}
