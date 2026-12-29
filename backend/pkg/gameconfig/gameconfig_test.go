package gameconfig

import "testing"

func TestConstants(t *testing.T) {
	t.Parallel()

	ints := []struct {
		name string
		got  int
		want int
	}{
		{"StartingBalance", StartingBalance, 500},
		{"InventoryBaseSlots", InventoryBaseSlots, 10},
		{"InventorySlotsPerShelf", InventorySlotsPerShelf, 10},
		{"InventoryMaxSlots", InventoryMaxSlots, 40},
		{"SlotBaseCapacity", SlotBaseCapacity, 10},
		{"SlotUpgradedCapacity", SlotUpgradedCapacity, 20},
		{"SlotUpgradeCost", SlotUpgradeCost, 150},
		{"MarketBaseSlots", MarketBaseSlots, 10},
		{"MarketMaxSlots", MarketMaxSlots, 20},
		{"MarketExpansionCost", MarketExpansionCost, 500},
		{"MarketListingMaxUnits", MarketListingMaxUnits, 10},
		{"MarketBuyMaxUnits", MarketBuyMaxUnits, 10},
		{"MarketSellMaxUnits", MarketSellMaxUnits, 10},
		{"MixerMaxSlots", MixerMaxSlots, 4},
		{"MixerMaxTier", MixerMaxTier, 7},
		{"MixerDiscoverySeconds", MixerDiscoverySeconds, 30},
		{"MixerMinDurationSeconds", MixerMinDurationSeconds, 1},
		{"WorkshopBuyDelaySeconds", WorkshopBuyDelaySeconds, 20},
	}
	for _, tc := range ints {
		if tc.got != tc.want {
			t.Errorf("%s = %d, want %d", tc.name, tc.got, tc.want)
		}
	}

	strs := []struct {
		name string
		got  string
		want string
	}{
		{"MaterialTypeSolid", MaterialTypeSolid, "solid"},
		{"MaterialTypeGas", MaterialTypeGas, "gas"},
		{"MaterialTypeLiquid", MaterialTypeLiquid, "liquid"},
	}
	for _, tc := range strs {
		if tc.got != tc.want {
			t.Errorf("%s = %q, want %q", tc.name, tc.got, tc.want)
		}
	}
}

func TestInventoryShelfCostsTable(t *testing.T) {
	t.Parallel()

	want := [...]int{300, 600, 1200}
	if len(InventoryShelfCosts) != len(want) {
		t.Fatalf("len(InventoryShelfCosts) = %d, want %d", len(InventoryShelfCosts), len(want))
	}
	wantLen := (InventoryMaxSlots - InventoryBaseSlots) / InventorySlotsPerShelf
	if len(InventoryShelfCosts) != wantLen {
		t.Errorf("len(InventoryShelfCosts) = %d, want %d shelves for max slots", len(InventoryShelfCosts), wantLen)
	}
	for i, w := range want {
		if InventoryShelfCosts[i] != w {
			t.Errorf("InventoryShelfCosts[%d] = %d, want %d", i, InventoryShelfCosts[i], w)
		}
	}
}

func TestMixerSlotCostsTable(t *testing.T) {
	t.Parallel()

	want := [...]int{800, 1600, 3200}
	if len(MixerSlotCosts) != len(want) {
		t.Fatalf("len(MixerSlotCosts) = %d, want %d", len(MixerSlotCosts), len(want))
	}
	if len(MixerSlotCosts) != MixerMaxSlots-1 {
		t.Errorf("len(MixerSlotCosts) = %d, want MixerMaxSlots-1 = %d", len(MixerSlotCosts), MixerMaxSlots-1)
	}
	for i, w := range want {
		if MixerSlotCosts[i] != w {
			t.Errorf("MixerSlotCosts[%d] = %d, want %d (mixer slot %d)", i, MixerSlotCosts[i], w, i+2)
		}
	}
}

func TestMaterialTypesTable(t *testing.T) {
	t.Parallel()

	want := [...]string{MaterialTypeSolid, MaterialTypeGas, MaterialTypeLiquid}
	if len(MaterialTypes) != len(want) {
		t.Fatalf("len(MaterialTypes) = %d, want %d", len(MaterialTypes), len(want))
	}
	for i, w := range want {
		if MaterialTypes[i] != w {
			t.Errorf("MaterialTypes[%d] = %q, want %q", i, MaterialTypes[i], w)
		}
	}
}

func TestMixerTiersTable(t *testing.T) {
	t.Parallel()

	// Keys, names, exact speed factors and upgrade costs pinned from the design.
	want := [...]MixerTier{
		{"woody", "Woody", 1, 1, 200},
		{"rocky", "Rocky", 5, 4, 400},
		{"iron", "Iron", 8, 5, 800},
		{"bronze", "Bronze", 2, 1, 1500},
		{"silver", "Silver", 5, 2, 2500},
		{"golden", "Golden", 16, 5, 4000},
		{"diamond", "Diamond", 4, 1, 6000},
		{"rainbow_magician", "Rainbow Magician", 5, 1, 0},
	}
	if len(MixerTiers) != len(want) {
		t.Fatalf("len(MixerTiers) = %d, want %d", len(MixerTiers), len(want))
	}
	if len(MixerTiers) != MixerMaxTier+1 {
		t.Errorf("len(MixerTiers) = %d, want MixerMaxTier+1 = %d", len(MixerTiers), MixerMaxTier+1)
	}
	for i, w := range want {
		if MixerTiers[i] != w {
			t.Errorf("MixerTiers[%d] = %+v, want %+v", i, MixerTiers[i], w)
		}
		if MixerTiers[i].SpeedNum <= 0 || MixerTiers[i].SpeedDen <= 0 {
			t.Errorf("MixerTiers[%d] speed %d/%d must have positive numerator and denominator",
				i, MixerTiers[i].SpeedNum, MixerTiers[i].SpeedDen)
		}
	}

	// Speed factors in percent: x1.0, x1.25, x1.6, x2.0, x2.5, x3.2, x4.0, x5.0.
	wantFactorPct := [...]int{100, 125, 160, 200, 250, 320, 400, 500}
	for i, pct := range wantFactorPct {
		if got := MixerTiers[i].SpeedNum * 100; got != pct*MixerTiers[i].SpeedDen {
			t.Errorf("MixerTiers[%d] (%s) speed %d/%d = %d/100, want %d/100",
				i, MixerTiers[i].Key, MixerTiers[i].SpeedNum, MixerTiers[i].SpeedDen, got, pct)
		}
		if i > 0 {
			prev, cur := MixerTiers[i-1], MixerTiers[i]
			if prev.SpeedNum*cur.SpeedDen >= cur.SpeedNum*prev.SpeedDen {
				t.Errorf("MixerTiers[%d] (%s) is not faster than previous tier (%s)", i, cur.Key, prev.Key)
			}
		}
	}

	// Upgrade costs: 200/400/800/1500/2500/4000/6000, last tier has no next tier.
	wantCosts := [...]int{200, 400, 800, 1500, 2500, 4000, 6000}
	for i, w := range wantCosts {
		if MixerTiers[i].UpgradeCost != w {
			t.Errorf("MixerTiers[%d].UpgradeCost = %d, want %d", i, MixerTiers[i].UpgradeCost, w)
		}
	}
	if last := MixerTiers[MixerMaxTier].UpgradeCost; last != 0 {
		t.Errorf("MixerTiers[MixerMaxTier].UpgradeCost = %d, want 0", last)
	}
}

func TestValidMaterialType(t *testing.T) {
	t.Parallel()

	for _, mt := range MaterialTypes {
		if !ValidMaterialType(mt) {
			t.Errorf("ValidMaterialType(%q) = false, want true", mt)
		}
	}
	for _, s := range []string{"", " ", "SOLID", "Solid", "Gas", "Liquid", " solid", "solid ", "plasma", "unknown"} {
		if ValidMaterialType(s) {
			t.Errorf("ValidMaterialType(%q) = true, want false", s)
		}
	}
}

func TestShelfCost(t *testing.T) {
	t.Parallel()

	cases := []struct {
		owned int
		cost  int
		ok    bool
	}{
		{-10, 0, false},
		{-1, 0, false},
		{0, 0, false},
		{1, 0, false},
		{9, 0, false},
		{10, 300, true},
		{11, 0, false},
		{15, 0, false},
		{19, 0, false},
		{20, 600, true},
		{21, 0, false},
		{29, 0, false},
		{30, 1200, true},
		{31, 0, false},
		{35, 0, false},
		{39, 0, false},
		{40, 0, false},
		{50, 0, false},
	}
	for _, tc := range cases {
		cost, ok := ShelfCost(tc.owned)
		if cost != tc.cost || ok != tc.ok {
			t.Errorf("ShelfCost(%d) = (%d, %v), want (%d, %v)", tc.owned, cost, ok, tc.cost, tc.ok)
		}
	}

	// Each purchasable shelf purchase cost must match the table at its step.
	for i, wantCost := range InventoryShelfCosts {
		owned := InventoryBaseSlots + i*InventorySlotsPerShelf
		cost, ok := ShelfCost(owned)
		if !ok || cost != wantCost {
			t.Errorf("ShelfCost(%d) = (%d, %v), want (%d, true)", owned, cost, ok, wantCost)
		}
	}
}

func TestMixerSlotCost(t *testing.T) {
	t.Parallel()

	cases := []struct {
		owned int
		cost  int
		ok    bool
	}{
		{-1, 0, false},
		{0, 0, false},
		{1, 800, true},
		{2, 1600, true},
		{3, 3200, true},
		{4, 0, false},
		{5, 0, false},
	}
	for _, tc := range cases {
		cost, ok := MixerSlotCost(tc.owned)
		if cost != tc.cost || ok != tc.ok {
			t.Errorf("MixerSlotCost(%d) = (%d, %v), want (%d, %v)", tc.owned, cost, ok, tc.cost, tc.ok)
		}
	}

	// Buying mixer slot n+2 from n owned mixers must cost MixerSlotCosts[n].
	for i, wantCost := range MixerSlotCosts {
		owned := i + 1
		cost, ok := MixerSlotCost(owned)
		if !ok || cost != wantCost {
			t.Errorf("MixerSlotCost(%d) = (%d, %v), want (%d, true)", owned, cost, ok, wantCost)
		}
	}
}

func TestTier(t *testing.T) {
	t.Parallel()

	for i := range MixerTiers {
		got, ok := Tier(i)
		if !ok {
			t.Errorf("Tier(%d) ok = false, want true", i)
		}
		if got != MixerTiers[i] {
			t.Errorf("Tier(%d) = %+v, want %+v", i, got, MixerTiers[i])
		}
	}
	for _, idx := range []int{-100, -1, len(MixerTiers), MixerMaxTier + 1, 100} {
		got, ok := Tier(idx)
		if ok {
			t.Errorf("Tier(%d) ok = true, want false", idx)
		}
		if got != (MixerTier{}) {
			t.Errorf("Tier(%d) = %+v, want zero MixerTier", idx, got)
		}
	}
}

func TestMixDurationDiscoveryAndBoundaries(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name string
		base int
		tier int
		want int
	}{
		// Design brief boundaries.
		{"brief 30@rocky", 30, 1, 24},
		{"brief 5@silver", 5, 4, 2},
		{"brief 1@rainbow", 1, 7, 1},

		// 30s discovery duration at every tier.
		{"30@woody", 30, 0, 30},
		{"30@rocky", 30, 1, 24},
		{"30@iron", 30, 2, 19},
		{"30@bronze", 30, 3, 15},
		{"30@silver", 30, 4, 12},
		{"30@golden", 30, 5, 10},
		{"30@diamond", 30, 6, 8},
		{"30@rainbow", 30, 7, 6},

		// Exact division stays exact; fractional results round up.
		{"5@rocky exact", 5, 1, 4},
		{"6@rocky ceil", 6, 1, 5},
		{"8@iron exact", 8, 2, 5},
		{"5@iron ceil", 5, 2, 4},
		{"6@bronze exact", 6, 3, 3},
		{"7@bronze ceil", 7, 3, 4},
		{"5@silver exact", 5, 4, 2},
		{"7@silver ceil", 7, 4, 3},
		{"16@golden exact", 16, 5, 5},
		{"17@golden ceil", 17, 5, 6},
		{"4@diamond exact", 4, 6, 1},
		{"5@diamond ceil", 5, 6, 2},
		{"5@rainbow exact", 5, 7, 1},
		{"6@rainbow ceil", 6, 7, 2},
		{"11@rainbow ceil", 11, 7, 3},

		// One second never becomes zero regardless of tier.
		{"1@woody", 1, 0, 1},
		{"1@rocky", 1, 1, 1},
		{"1@iron", 1, 2, 1},
		{"1@bronze", 1, 3, 1},
		{"1@silver", 1, 4, 1},
		{"1@golden", 1, 5, 1},
		{"1@diamond", 1, 6, 1},

		// Naming-rule upper bound (3600s) across tiers.
		{"3600@woody", 3600, 0, 3600},
		{"3600@rocky", 3600, 1, 2880},
		{"3600@iron", 3600, 2, 2250},
		{"3600@bronze", 3600, 3, 1800},
		{"3600@silver", 3600, 4, 1440},
		{"3600@golden", 3600, 5, 1125},
		{"3600@diamond", 3600, 6, 900},
		{"3600@rainbow", 3600, 7, 720},
		{"3601@rainbow", 3601, 7, 721},

		// Zero and negative base values clamp to the 1s minimum.
		{"0@woody", 0, 0, 1},
		{"0@silver", 0, 4, 1},
		{"0@rainbow", 0, 7, 1},
		{"-1@woody", -1, 0, 1},
		{"-30@rainbow", -30, 7, 1},
		{"-3600@iron", -3600, 2, 1},

		// Invalid tiers fall back to tier 0 (woody, x1.0).
		{"30@tier -1", 30, -1, 30},
		{"30@tier 8", 30, len(MixerTiers), 30},
		{"30@tier 99", 30, 99, 30},
		{"0@invalid tier", 0, -1, 1},
	}
	for _, tc := range cases {
		tc := tc
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			if got := MixDuration(tc.base, tc.tier); got != tc.want {
				t.Fatalf("MixDuration(%d, %d) = %d, want %d", tc.base, tc.tier, got, tc.want)
			}
		})
	}

	// The constant discovery duration is 30s at tier 0.
	if got := MixDuration(MixerDiscoverySeconds, 0); got != MixerDiscoverySeconds {
		t.Errorf("MixDuration(MixerDiscoverySeconds, 0) = %d, want %d", got, MixerDiscoverySeconds)
	}
}

func TestPriceBounds(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name          string
		priceA        int
		priceB        int
		mixTime       int
		wantSuggested int
		wantMax       int
	}{
		// Design example: water 5 + dirt 15, mixTime 30 → 100 / 120.
		{"water and dirt 30s", 5, 15, 30, 100, 120},
		// Cheap values clamp to the minimum bounds.
		{"zero everything", 0, 0, 0, 10, 25},
		{"one and one zero time", 1, 1, 0, 10, 25},
		{"negative inputs clamp to zero", -100, 0, 0, 10, 25},
		{"all negative", -5, -15, -30, 10, 25},
		{"negative mix time clamps to zero", 5, 5, -30, 20, 30},
		// Exact formula boundaries (not clamped).
		{"max boundary small", 0, 0, 13, 26, 26}, // max raw 26, suggested raw 26 → both 26
		{"max floor with suggested above floor", 0, 0, 10, 20, 25},
		{"suggested below floor inside max floor", 0, 0, 2, 10, 25},
		// Huge values cap at 100000 for both outputs.
		{"huge values", 1_000_000, 1_000_000, 3600, 100_000, 100_000},
		{"max int inputs", int(^uint(0) >> 1), int(^uint(0) >> 1), int(^uint(0) >> 1), 100_000, 100_000},
		{"single huge price", 1_000_000, 0, 0, 100_000, 100_000},
		{"huge mix time", 0, 0, 100_000, 100_000, 100_000},
		// Realistic mid-range recipe: suggested below max.
		{"mid range", 100, 200, 60, 720, 1020},
	}
	for _, tc := range cases {
		tc := tc
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			suggested, max := PriceBounds(tc.priceA, tc.priceB, tc.mixTime)
			if suggested != tc.wantSuggested || max != tc.wantMax {
				t.Fatalf("PriceBounds(%d, %d, %d) = (%d, %d), want (%d, %d)",
					tc.priceA, tc.priceB, tc.mixTime, suggested, max, tc.wantSuggested, tc.wantMax)
			}
		})
	}
}

func TestPriceBoundsProperties(t *testing.T) {
	t.Parallel()

	// Suggested never falls below 10 and never exceeds max; max stays within
	// [25, 100000]; negative inputs produce the same result as zero inputs.
	for _, pa := range []int{-50, 0, 1, 5, 15, 100, 1000, 50_000, 1_000_000} {
		for _, pb := range []int{-50, 0, 2, 15, 250, 30_000, 1_000_000} {
			for _, mt := range []int{-10, 0, 1, 30, 60, 600, 3600, 100_000} {
				suggested, max := PriceBounds(pa, pb, mt)
				if max < 25 || max > 100_000 {
					t.Fatalf("PriceBounds(%d,%d,%d) max = %d, want in [25,100000]", pa, pb, mt, max)
				}
				if suggested < 10 || suggested > max {
					t.Fatalf("PriceBounds(%d,%d,%d) suggested = %d, want in [10,%d]", pa, pb, mt, suggested, max)
				}
				clampZero := func(v int) int {
					if v < 0 {
						return 0
					}
					return v
				}
				s2, m2 := PriceBounds(clampZero(pa), clampZero(pb), clampZero(mt))
				if suggested != s2 || max != m2 {
					t.Fatalf("negative inputs differ from zero-clamped: (%d,%d,%d) → (%d,%d) vs (%d,%d)",
						pa, pb, mt, suggested, max, s2, m2)
				}
			}
		}
	}
}

func TestNamingXP(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name    string
		priceA  int
		priceB  int
		mixTime int
		want    int
	}{
		// Design example: water 5 + dirt 15, mixTime 30 → 30*5 + 20/2 = 160.
		{"water and dirt 30s", 5, 15, 30, 160},
		{"integer floor on odd sum", 1, 2, 1, 6}, // 5 + 3/2 = 6
		{"floor drops half", 5, 6, 1, 10},        // 5 + 11/2 = 5 + 5 = 10
		{"zero inputs", 0, 0, 0, 0},
		{"negative result clamps to zero", -10, -10, 1, 0},
		{"negative mix time can still be clamped", 0, 0, -10, 0},
		{"cap 5000", 1_000_000, 1_000_000, 3600, 5000},
		{"cap boundary exact", 0, 0, 1000, 5000},
		{"just under cap", 0, 0, 999, 4995},
		{"huge inputs cap without overflow", int(^uint(0) >> 1), int(^uint(0) >> 1), int(^uint(0) >> 1), 5000},
		{"minimum huge negative", -int(^uint(0)>>1) - 1, -int(^uint(0)>>1) - 1, -int(^uint(0)>>1) - 1, 0},
	}
	for _, tc := range cases {
		tc := tc
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			if got := NamingXP(tc.priceA, tc.priceB, tc.mixTime); got != tc.want {
				t.Fatalf("NamingXP(%d, %d, %d) = %d, want %d", tc.priceA, tc.priceB, tc.mixTime, got, tc.want)
			}
		})
	}

	// Symmetry and bounds across realistic ranges.
	for pa := 0; pa <= 500; pa += 50 {
		for pb := 0; pb <= 500; pb += 50 {
			for mt := 1; mt <= 3600; mt *= 10 {
				got := NamingXP(pa, pb, mt)
				if got < 0 || got > 5000 {
					t.Fatalf("NamingXP(%d,%d,%d) = %d, want in [0,5000]", pa, pb, mt, got)
				}
				if rev := NamingXP(pb, pa, mt); rev != got {
					t.Fatalf("NamingXP not symmetric: (%d,%d,%d) = %d vs %d", pa, pb, mt, got, rev)
				}
				want := mt*5 + (pa+pb)/2
				if want > 5000 {
					want = 5000
				}
				if got != want {
					t.Fatalf("NamingXP(%d,%d,%d) = %d, want %d", pa, pb, mt, got, want)
				}
			}
		}
	}
}

func TestMixDurationCeilProperty(t *testing.T) {
	t.Parallel()

	// Independently verify ceil semantics for every tier and base 1..120:
	// result is the smallest integer >= 1 with result*speedNum >= base*speedDen.
	for tier := range MixerTiers {
		mt := MixerTiers[tier]
		num := int64(mt.SpeedNum)
		den := int64(mt.SpeedDen)
		for base := 1; base <= 120; base++ {
			got := int64(MixDuration(base, tier))
			target := int64(base) * den
			if got < 1 {
				t.Errorf("MixDuration(%d, %d) = %d, want >= 1", base, tier, got)
			}
			if got*num < target {
				t.Errorf("MixDuration(%d, %d) = %d is less than ceil(%d*%d/%d)", base, tier, got, base, den, num)
			}
			if got > 1 && (got-1)*num >= target {
				t.Errorf("MixDuration(%d, %d) = %d is not the smallest ceil(%d*%d/%d)", base, tier, got, base, den, num)
			}
		}
	}
}
