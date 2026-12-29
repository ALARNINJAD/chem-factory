// Package dto defines the HTTP-facing payloads of the mixers module
// (03-gameplay-backend §4.4). It has no dependencies beyond time so it can be
// used by the core, the HTTP adapter and tests alike.
package dto

import "time"

// NextTier describes the tier a mixer moves to after the next upgrade.
type NextTier struct {
	Key  string `json:"key"`
	Name string `json:"name"`
}

// ActiveMix is the mix currently occupying an owned mixer. Status is "mixing"
// while RemainingSeconds > 0 and "ready" once it reaches 0; a ready mix keeps
// the mixer occupied until it is picked. ReadyAt is DateTime + duration in UTC.
type ActiveMix struct {
	MixID            uint      `json:"mix_id"`
	Status           string    `json:"status"`
	ReadyAt          time.Time `json:"ready_at"`
	RemainingSeconds int       `json:"remaining_seconds"`
}

// MixerState is one of the four mixer slots of the requesting user.
//
// Locked slot: Owned=false, MixerID/Tier/TierKey/TierName/SpeedFactor/
// NextTier/UpgradeCost/ActiveMix are null and PurchaseCost holds the slot
// price. Owned slot: PurchaseCost is null, ActiveMix is null while idle, and
// at the maximum tier NextTier and UpgradeCost are null.
type MixerState struct {
	Slot         int        `json:"slot"`
	Owned        bool       `json:"owned"`
	MixerID      *uint      `json:"mixer_id"`
	Tier         *int       `json:"tier"`
	TierKey      *string    `json:"tier_key"`
	TierName     *string    `json:"tier_name"`
	SpeedFactor  *float64   `json:"speed_factor"`
	NextTier     *NextTier  `json:"next_tier"`
	UpgradeCost  *int       `json:"upgrade_cost"`
	PurchaseCost *int       `json:"purchase_cost"`
	ActiveMix    *ActiveMix `json:"active_mix"`
}

// MixersResponse is the GET /api/mixers payload: always four entries ordered
// slot 1..4.
type MixersResponse struct {
	Mixers []MixerState `json:"mixers"`
}

// BuyMixerResponse is the POST /api/mixers/slots payload.
type BuyMixerResponse struct {
	Message string     `json:"message"`
	Mixer   MixerState `json:"mixer"`
	Balance int        `json:"balance"`
}

// UpgradeMixerResponse is the POST /api/mixers/:id/upgrade payload. Cost is
// the price paid to reach the mixer's new tier.
type UpgradeMixerResponse struct {
	Message string     `json:"message"`
	Mixer   MixerState `json:"mixer"`
	Cost    int        `json:"cost"`
	Balance int        `json:"balance"`
}
