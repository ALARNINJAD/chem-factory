// Package gameconfig is the single source of truth for the game's economy
// constants, slot limits, mixer tiers and pure economy helpers. It must stay
// dependency-free: no imports from internal/ and no net/http.
package gameconfig

const (
	StartingBalance = 500 // replaces initialBalance in user/domain; XP formulas untouched

	InventoryBaseSlots     = 10
	InventorySlotsPerShelf = 10
	InventoryMaxSlots      = 40
	SlotBaseCapacity       = 10
	SlotUpgradedCapacity   = 20
	SlotUpgradeCost        = 150

	MarketBaseSlots       = 10
	MarketMaxSlots        = 20
	MarketExpansionCost   = 500
	MarketListingMaxUnits = 10 // per seller+material listing
	MarketBuyMaxUnits     = 10 // per Buy request
	MarketSellMaxUnits    = 10 // per SetForSell request

	MixerMaxSlots           = 4
	MixerMaxTier            = 7
	MixerDiscoverySeconds   = 30 // duration of an unnamed recipe (old defaultDiscoveryMixTimeSeconds)
	MixerMinDurationSeconds = 1

	WorkshopBuyDelaySeconds = 20 // delay before a workshop NPC buyout settles (Economy v2, Part 2)

	MaterialTypeSolid  = "solid"
	MaterialTypeGas    = "gas"
	MaterialTypeLiquid = "liquid"
)

// Indexed by slot order / tier index.
var InventoryShelfCosts = [...]int{300, 600, 1200} // shelf #2 (S1→S2, 300) → slots 11..20, shelf #3 (600) → slots 21..30, shelf #4 (1200) → slots 31..40
var MixerSlotCosts = [...]int{800, 1600, 3200}     // mixer slot 2, 3, 4
var MaterialTypes = [...]string{"solid", "gas", "liquid"}

type MixerTier struct {
	Key         string // "woody" ... "rainbow_magician"
	Name        string // display name
	SpeedNum    int    // speed factor = SpeedNum / SpeedDen (exact, no float drift)
	SpeedDen    int
	UpgradeCost int // cost to reach the NEXT tier; 0 for the last tier
}

var MixerTiers = [...]MixerTier{
	{"woody", "Woody", 1, 1, 200},
	{"rocky", "Rocky", 5, 4, 400},
	{"iron", "Iron", 8, 5, 800},
	{"bronze", "Bronze", 2, 1, 1500},
	{"silver", "Silver", 5, 2, 2500},
	{"golden", "Golden", 16, 5, 4000},
	{"diamond", "Diamond", 4, 1, 6000},
	{"rainbow_magician", "Rainbow Magician", 5, 1, 0},
}

// ValidMaterialType reports whether s is exactly one of MaterialTypes.
// Matching is case-sensitive; empty and unknown values return false.
func ValidMaterialType(s string) bool {
	for _, mt := range MaterialTypes {
		if s == mt {
			return true
		}
	}
	return false
}

// ShelfCost returns the cost of the next inventory shelf when the user owns
// ownedSlots slots. Only the exact pre-shelf totals 10 (→300), 20 (→600) and
// 30 (→1200) are purchasable; any other value (including already owning 40
// slots or more) returns (0, false).
func ShelfCost(ownedSlots int) (cost int, ok bool) {
	if ownedSlots < InventoryBaseSlots || ownedSlots >= InventoryMaxSlots {
		return 0, false
	}
	steps := ownedSlots - InventoryBaseSlots
	if steps%InventorySlotsPerShelf != 0 {
		return 0, false
	}
	idx := steps / InventorySlotsPerShelf
	if idx >= len(InventoryShelfCosts) {
		return 0, false
	}
	return InventoryShelfCosts[idx], true
}

// MixerSlotCost returns the cost of the next mixer slot when the user owns
// ownedMixers mixers: 1→800, 2→1600, 3→3200. Owning all MixerMaxSlots mixers,
// or any other count, returns (0, false).
func MixerSlotCost(ownedMixers int) (cost int, ok bool) {
	idx := ownedMixers - 1
	if idx < 0 || idx >= len(MixerSlotCosts) || ownedMixers >= MixerMaxSlots {
		return 0, false
	}
	return MixerSlotCosts[idx], true
}

// Tier returns the mixer tier at index. Out-of-range indices return the zero
// MixerTier and false; callers must check ok instead of using the tier.
func Tier(index int) (MixerTier, bool) {
	if index < 0 || index >= len(MixerTiers) {
		return MixerTier{}, false
	}
	return MixerTiers[index], true
}

// MixDuration returns how many seconds a mix of baseSeconds takes at the given
// tier: max(MixerMinDurationSeconds, ceil(baseSeconds*SpeedDen/SpeedNum)),
// computed with int64 intermediate arithmetic only.
//
// Edge behavior: baseSeconds ≤ 0 is clamped to MixerMinDurationSeconds (1).
// An invalid tier index falls back to tier 0 ("woody", ×1.0) so the result is
// always deterministic and never divides by zero; usecases are expected to
// validate tiers with Tier first. baseSeconds is assumed to be within the
// naming-rule bound (≤ 3600), so int64 intermediate values cannot overflow.
func MixDuration(baseSeconds, tier int) int {
	t, ok := Tier(tier)
	if !ok {
		t, _ = Tier(0)
	}
	if baseSeconds <= 0 {
		return MixerMinDurationSeconds
	}
	num := int64(t.SpeedNum)
	den := int64(t.SpeedDen)
	raw := (int64(baseSeconds)*den + num - 1) / num
	if raw < int64(MixerMinDurationSeconds) {
		return MixerMinDurationSeconds
	}
	return int(raw)
}

const (
	priceBoundFloor    int64 = 10
	priceBoundMinMax   int64 = 25
	priceBoundCap      int64 = 100_000
	priceBoundInputCap int64 = 100_000 // any single input at or above this saturates both outputs
	namingXPCap        int64 = 5000
	namingXPInputCap   int64 = 1 << 40 // keeps int64 intermediates far from overflow
)

func clampInt64(v, lo, hi int64) int64 {
	if v < lo {
		return lo
	}
	if v > hi {
		return hi
	}
	return v
}

// PriceBounds returns the suggested and maximum naming price for a recipe
// made from ingredients priced priceA and priceB with a mix time of mixTime
// seconds:
//
//	max       = clamp((priceA+priceB)*3 + mixTime*2, 25, 100000)
//	suggested = clamp((priceA+priceB)*2 + mixTime*2, 10, max)
//
// All arithmetic is int64. Negative inputs are clamped to 0 before the math,
// and inputs are capped at the saturation point so huge values cannot
// overflow while still returning the documented caps.
func PriceBounds(priceA, priceB, mixTime int) (suggested, max int) {
	pa := clampInt64(int64(priceA), 0, priceBoundInputCap)
	pb := clampInt64(int64(priceB), 0, priceBoundInputCap)
	mt := clampInt64(int64(mixTime), 0, priceBoundInputCap)

	maxRaw := (pa+pb)*3 + mt*2
	max64 := clampInt64(maxRaw, priceBoundMinMax, priceBoundCap)

	suggestedRaw := (pa+pb)*2 + mt*2
	suggested64 := clampInt64(suggestedRaw, priceBoundFloor, max64)

	return int(suggested64), int(max64)
}

// NamingXP returns the XP granted for naming a new material:
//
//	min(5000, max(0, mixTime*5 + (priceA+priceB)/2))
//
// with integer floor division and int64 intermediates. Extreme inputs are
// clamped before the math so they cannot overflow; the result always lies in
// [0, 5000].
func NamingXP(priceA, priceB, mixTime int) int {
	pa := clampInt64(int64(priceA), -namingXPInputCap, namingXPInputCap)
	pb := clampInt64(int64(priceB), -namingXPInputCap, namingXPInputCap)
	mt := clampInt64(int64(mixTime), -namingXPInputCap, namingXPInputCap)

	xp := mt*5 + (pa+pb)/2
	if xp < 0 {
		return 0
	}
	if xp > namingXPCap {
		return int(namingXPCap)
	}
	return int(xp)
}
