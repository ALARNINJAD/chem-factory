package domain

import "time"

// RobotEvent is a durable notification for a seller whose player-owned market
// listing was emptied by a single purchase. Events are created in the same
// transaction as the sale, listed to the seller until acknowledged, and never
// deleted.
type RobotEvent struct {
	ID             uint       `json:"id"`
	UserID         uint       `json:"user_id"`
	MaterialID     uint       `json:"material_id"`
	MarketID       uint       `json:"market_id"`
	Amount         int        `json:"amount"`
	Price          int        `json:"price"`
	CreatedAt      time.Time  `json:"created_at"`
	AcknowledgedAt *time.Time `json:"acknowledged_at"`
}
