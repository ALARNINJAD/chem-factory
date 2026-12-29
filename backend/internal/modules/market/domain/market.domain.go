package domain

import (
	"time"
)

type Market struct {
	ID         uint      `json:"id"`
	UserID     uint      `json:"user_id"`
	MaterialID uint      `json:"material_id"`
	Amount     int       `json:"amount"`
	DateTime   time.Time `json:"date_time"`
	// NPCBuyAt is the Workshop NPC buyout due time for player listings. It is
	// internal state and never exposed through the API. Nil (legacy rows or
	// admin listings) means the listing is never auto-settled.
	NPCBuyAt *time.Time `json:"-"`
}

func (market *Market) IsAdmin() bool { return market.UserID == 0 }
