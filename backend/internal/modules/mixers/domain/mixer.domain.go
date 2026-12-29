package domain

import "time"

// Mixer is one owned mixer slot of a user. SlotIndex is 1..4 and Tier is 0..7
// (see pkg/gameconfig for tier names, speed factors and costs). UpgradedAt is
// nil until the mixer has been upgraded at least once.
type Mixer struct {
	ID         uint       `json:"id"`
	UserID     uint       `json:"user_id"`
	SlotIndex  int        `json:"slot_index"`
	Tier       int        `json:"tier"`
	CreatedAt  time.Time  `json:"created_at"`
	UpgradedAt *time.Time `json:"upgraded_at"`
}
