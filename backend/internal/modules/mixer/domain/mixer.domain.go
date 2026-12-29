package domain

import (
	"time"

	"chem-factory/pkg/gameconfig"
)

type Mix struct {
	ID                 uint      `json:"id"`
	UserID             uint      `json:"user_id"`
	FirstIngredientID  uint      `json:"first_ingredient_id"`
	SecondIngredientID uint      `json:"second_ingredient_id"`
	Amount             int       `json:"amount"`
	DateTime           time.Time `json:"date_time"`
	MixerID            uint      `json:"mixer_id"`
	DurationSeconds    int       `json:"duration_seconds"`
}

func (mixer Mix) RemainingSeconds(mixTime int) int {
	elapsed := int(time.Since(mixer.DateTime).Seconds())
	remaining := mixTime - elapsed
	if remaining < 0 {
		return 0
	}
	return remaining
}

// EffectiveDuration returns the number of seconds a mix takes.
//
// A stored duration wins when positive (all new mixes). Legacy rows with
// DurationSeconds == 0 fall back to the pre-change rule: a named recipe uses
// the material's mix time (a 0 mix time stays immediately ready, i.e. 0); an
// unnamed recipe uses gameconfig.MixerDiscoverySeconds. The result is never
// negative.
func (mixer Mix) EffectiveDuration(materialMixTime int, named bool) int {
	if mixer.DurationSeconds > 0 {
		return mixer.DurationSeconds
	}
	duration := gameconfig.MixerDiscoverySeconds
	if named {
		duration = materialMixTime
	}
	if duration < 0 {
		return 0
	}
	return duration
}

// EffectiveRemainingSeconds returns the seconds left until the mix is ready:
// max(0, EffectiveDuration - elapsed), where elapsed is the whole number of
// seconds since DateTime (same second-granularity math as RemainingSeconds).
func (mixer Mix) EffectiveRemainingSeconds(materialMixTime int, named bool) int {
	elapsed := int(time.Since(mixer.DateTime).Seconds())
	remaining := mixer.EffectiveDuration(materialMixTime, named) - elapsed
	if remaining < 0 {
		return 0
	}
	return remaining
}
