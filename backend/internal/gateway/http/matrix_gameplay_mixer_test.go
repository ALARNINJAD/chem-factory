package httpserver_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"testing"
	"time"
)

// --- Mixers / mixer types ----------------------------------------------------

type gmxNextTier struct {
	Key  string `json:"key"`
	Name string `json:"name"`
}

type gmxActiveMix struct {
	MixID            uint      `json:"mix_id"`
	Status           string    `json:"status"`
	ReadyAt          time.Time `json:"ready_at"`
	RemainingSeconds int       `json:"remaining_seconds"`
}

type gmxMixerState struct {
	Slot         int           `json:"slot"`
	Owned        bool          `json:"owned"`
	MixerID      *uint         `json:"mixer_id"`
	Tier         *int          `json:"tier"`
	TierKey      *string       `json:"tier_key"`
	TierName     *string       `json:"tier_name"`
	SpeedFactor  *float64      `json:"speed_factor"`
	NextTier     *gmxNextTier  `json:"next_tier"`
	UpgradeCost  *int          `json:"upgrade_cost"`
	PurchaseCost *int          `json:"purchase_cost"`
	ActiveMix    *gmxActiveMix `json:"active_mix"`
}

type gmxMixersResponse struct {
	Mixers []gmxMixerState `json:"mixers"`
}

type gmxBuyMixerResp struct {
	Message string        `json:"message"`
	Mixer   gmxMixerState `json:"mixer"`
	Balance int           `json:"balance"`
}

type gmxUpgradeMixerResp struct {
	Message string        `json:"message"`
	Mixer   gmxMixerState `json:"mixer"`
	Cost    int           `json:"cost"`
	Balance int           `json:"balance"`
}

type gmxMix struct {
	ID                   uint            `json:"id"`
	UserID               uint            `json:"user_id"`
	FirstIngredientID    uint            `json:"first_ingredient_id"`
	SecondIngredientID   uint            `json:"second_ingredient_id"`
	Username             string          `json:"username"`
	MaterialName         string          `json:"material_name"`
	FirstIngredientName  string          `json:"first_ingredient_name"`
	SecondIngredientName string          `json:"second_ingredient_name"`
	Amount               int             `json:"amount"`
	DateTime             time.Time       `json:"date_time"`
	RemainingSeconds     int             `json:"remaining_seconds"`
	IsNew                bool            `json:"is_new"`
	MixerID              *uint           `json:"mixer_id"`
	DurationSeconds      int             `json:"duration_seconds"`
	ReadyAt              time.Time       `json:"ready_at"`
	MaterialID           uint            `json:"material_id"`
	MaterialType         string          `json:"material_type"`
	MaterialLogo         json.RawMessage `json:"material_logo"`
	Favorite             bool            `json:"favorite"`
	SoldCount            int             `json:"sold_count"`
	MaterialPrice        int             `json:"material_price"`
	SuggestedPrice       int             `json:"suggested_price"`
	MaxPrice             int             `json:"max_price"`
	Message              string          `json:"message"`
}

type gmxMixesResponse struct {
	Mixes []gmxMix `json:"mixes"`
}

type gmxPickResp struct {
	IsPicked         bool   `json:"is_picked"`
	IsNew            bool   `json:"is_new"`
	RemainingSeconds int    `json:"remaining_seconds"`
	Message          string `json:"message"`
}

var (
	gmxMixerStateKeys = []string{"slot", "owned", "mixer_id", "tier", "tier_key", "tier_name", "speed_factor", "next_tier", "upgrade_cost", "purchase_cost", "active_mix"}
	gmxNextTierKeys   = []string{"key", "name"}
	gmxActiveMixKeys  = []string{"mix_id", "status", "ready_at", "remaining_seconds"}
	gmxMixKeys        = []string{
		"id", "user_id", "first_ingredient_id", "second_ingredient_id", "username", "material_name",
		"first_ingredient_name", "second_ingredient_name", "amount", "date_time", "remaining_seconds", "is_new",
		"mixer_id", "duration_seconds", "ready_at", "material_id",
		"material_type", "material_logo", "favorite", "sold_count", "material_price",
	}
	gmxMixMessageKeys        = append(append([]string{}, gmxMixKeys...), "message")
	gmxMixUnnamedKeys        = append(append([]string{}, gmxMixKeys...), "suggested_price", "max_price")
	gmxMixUnnamedMessageKeys = append(append([]string{}, gmxMixUnnamedKeys...), "message")
)

func gmxGetMixers(t *testing.T, app *testApp, token string) gmxMixersResponse {
	t.Helper()
	resp, raw := app.get("/api/mixers", token)
	requireStatus(t, resp, raw, http.StatusOK)
	requireJSONKeys(t, raw, "mixers")
	return decodeBody[gmxMixersResponse](t, raw)
}

func gmxRequireOwnedIdleState(t *testing.T, s gmxMixerState, slot int, mixerID uint) {
	t.Helper()
	if !s.Owned || s.Slot != slot || s.MixerID == nil || *s.MixerID != mixerID ||
		s.Tier == nil || *s.Tier != 0 || s.TierKey == nil || *s.TierKey != "woody" ||
		s.TierName == nil || *s.TierName != "Woody" || s.SpeedFactor == nil || *s.SpeedFactor != 1 ||
		s.NextTier == nil || s.NextTier.Key != "rocky" || s.NextTier.Name != "Rocky" ||
		s.UpgradeCost == nil || *s.UpgradeCost != 200 || s.PurchaseCost != nil || s.ActiveMix != nil {
		t.Fatalf("owned mixer slot %d = %+v, want idle tier-0 woody mixer %d", slot, s, mixerID)
	}
}

func TestGameplayMatrixMixersListStates(t *testing.T) {
	t.Run("fresh user always gets four entries with locked slots 2-4", func(t *testing.T) {
		app := newTestApp(t)
		uid, token := app.registerAndLogin("mixersfresh", "password123")
		resp, raw := app.get("/api/mixers", token)
		requireStatus(t, resp, raw, http.StatusOK)
		requireJSONKeys(t, raw, "mixers")
		requireJSONKeys(t, firstListElement(t, raw, "mixers"), gmxMixerStateKeys...)
		var rawObj struct {
			Mixers []json.RawMessage `json:"mixers"`
		}
		if err := json.Unmarshal(raw, &rawObj); err != nil || len(rawObj.Mixers) != 4 {
			t.Fatalf("mixers array len = %d (err %v), want 4", len(rawObj.Mixers), err)
		}
		for _, elem := range rawObj.Mixers {
			requireJSONKeys(t, elem, gmxMixerStateKeys...)
		}
		got := decodeBody[gmxMixersResponse](t, raw)
		mixers := app.mixerRows(uid)
		if len(mixers) != 1 || mixers[0].SlotIndex != 1 || mixers[0].Tier != 0 {
			t.Fatalf("provisioned mixer rows = %+v, want one slot-1 tier-0 row", mixers)
		}
		gmxRequireOwnedIdleState(t, got.Mixers[0], 1, mixers[0].ID)
		for i, wantCost := range []int{800, 1600, 3200} {
			slot := got.Mixers[i+1]
			if slot.Slot != i+2 || slot.Owned || slot.MixerID != nil || slot.Tier != nil || slot.TierKey != nil ||
				slot.TierName != nil || slot.SpeedFactor != nil || slot.NextTier != nil || slot.UpgradeCost != nil ||
				slot.PurchaseCost == nil || *slot.PurchaseCost != wantCost || slot.ActiveMix != nil {
				t.Fatalf("locked slot %d = %+v, want locked with purchase_cost %d", i+2, slot, wantCost)
			}
		}
	})

	t.Run("mixing and ready active states, legacy mixes do not occupy", func(t *testing.T) {
		app, f := newSeededApp(t)
		// Seeded alice has legacy mixes (mixer_id NULL) only: slot 1 is idle.
		before := gmxGetMixers(t, app, f.aliceToken)
		if len(before.Mixers) != 4 || before.Mixers[0].ActiveMix != nil || !before.Mixers[0].Owned {
			t.Fatalf("seeded mixers = %+v, want owned idle slot 1 and no active_mix from legacy mixes", before.Mixers)
		}
		mixer1 := app.mixerRows(f.aliceID)[0]
		mixer2 := app.insertMixer(f.aliceID, 2, 1)
		mixing := app.insertActiveMix(f.aliceID, mixer1.ID, f.waterID, f.dirtID, 1, time.Now().Add(-5*time.Second), 30)
		ready := app.insertActiveMix(f.aliceID, mixer2.ID, f.waterID, f.dirtID, 2, time.Now().Add(-2*time.Minute), 30)
		mixing, _ = app.mixRow(mixing.ID)
		ready, _ = app.mixRow(ready.ID)

		resp, raw := app.get("/api/mixers", f.aliceToken)
		requireStatus(t, resp, raw, http.StatusOK)
		requireJSONKeys(t, firstListElement(t, raw, "mixers"), gmxMixerStateKeys...)
		got := decodeBody[gmxMixersResponse](t, raw)
		s1 := got.Mixers[0]
		if s1.Slot != 1 || !s1.Owned || s1.MixerID == nil || *s1.MixerID != mixer1.ID || s1.ActiveMix == nil {
			t.Fatalf("slot 1 = %+v, want owned mixer %d with active_mix", s1, mixer1.ID)
		}
		am1 := s1.ActiveMix
		if am1.MixID != mixing.ID || am1.Status != "mixing" || am1.RemainingSeconds <= 0 || am1.RemainingSeconds > 25 ||
			!am1.ReadyAt.Equal(mixing.DateTime.Add(30*time.Second).UTC()) {
			t.Fatalf("slot 1 active_mix = %+v, want mixing mix %d ready_at date_time+30s remaining in (0,25]", am1, mixing.ID)
		}
		s2 := got.Mixers[1]
		if s2.Slot != 2 || !s2.Owned || s2.MixerID == nil || *s2.MixerID != mixer2.ID ||
			s2.Tier == nil || *s2.Tier != 1 || s2.TierKey == nil || *s2.TierKey != "rocky" ||
			s2.TierName == nil || *s2.TierName != "Rocky" || s2.SpeedFactor == nil || *s2.SpeedFactor != 1.25 ||
			s2.NextTier == nil || s2.NextTier.Key != "iron" || s2.NextTier.Name != "Iron" ||
			s2.UpgradeCost == nil || *s2.UpgradeCost != 400 || s2.PurchaseCost != nil || s2.ActiveMix == nil {
			t.Fatalf("slot 2 = %+v, want owned rocky mixer %d with ready active_mix", s2, mixer2.ID)
		}
		am2 := s2.ActiveMix
		if am2.MixID != ready.ID || am2.Status != "ready" || am2.RemainingSeconds != 0 ||
			!am2.ReadyAt.Equal(ready.DateTime.Add(30*time.Second).UTC()) {
			t.Fatalf("slot 2 active_mix = %+v, want ready mix %d remaining 0 ready_at date_time+30s", am2, ready.ID)
		}
		if got.Mixers[2].Owned || got.Mixers[2].PurchaseCost == nil || *got.Mixers[2].PurchaseCost != 1600 || got.Mixers[2].ActiveMix != nil ||
			got.Mixers[3].Owned || got.Mixers[3].PurchaseCost == nil || *got.Mixers[3].PurchaseCost != 3200 || got.Mixers[3].ActiveMix != nil {
			t.Fatalf("locked slots = %+v", got.Mixers[2:])
		}

		// Max tier owned mixer: next_tier/upgrade_cost null, speed factor 5.
		gmxExec(t, app, "UPDATE mixers SET tier = 7 WHERE id = ?", mixer1.ID)
		after := gmxGetMixers(t, app, f.aliceToken)
		m1 := after.Mixers[0]
		if m1.Tier == nil || *m1.Tier != 7 || m1.TierKey == nil || *m1.TierKey != "rainbow_magician" ||
			m1.TierName == nil || *m1.TierName != "Rainbow Magician" || m1.SpeedFactor == nil || *m1.SpeedFactor != 5 ||
			m1.NextTier != nil || m1.UpgradeCost != nil || m1.PurchaseCost != nil || m1.ActiveMix == nil {
			t.Fatalf("max-tier mixer state = %+v, want tier 7 rainbow_magician speed 5 next/upgrade null with active mix", m1)
		}
	})
}

func TestGameplayMatrixMixersBuyAndUpgrade(t *testing.T) {
	t.Run("buy slots costs max and insufficient balance", func(t *testing.T) {
		app := newTestApp(t)
		user := app.insertCheapUser("richmix", 10000)
		token := app.tokenFor(user)
		costs := []int{800, 1600, 3200}
		balances := []int{9200, 7600, 4400}
		for i, cost := range costs {
			wantSlot := i + 2
			resp, raw := gmxNoBody(app, http.MethodPost, "/api/mixers/slots", token)
			requireStatus(t, resp, raw, http.StatusOK)
			requireJSONKeys(t, raw, "message", "mixer", "balance")
			requireJSONKeys(t, gmxFieldRaw(t, raw, "mixer"), gmxMixerStateKeys...)
			got := decodeBody[gmxBuyMixerResp](t, raw)
			if got.Message != "mixer purchased successfully" || got.Balance != balances[i] {
				t.Fatalf("buy mixer slot %d = %+v, want message and balance %d", wantSlot, got, balances[i])
			}
			if wantSlot != 2 {
				if got.Mixer.UpgradeCost == nil || *got.Mixer.UpgradeCost != 200 {
					t.Fatalf("slot %d upgrade_cost = %v, want 200", wantSlot, got.Mixer.UpgradeCost)
				}
			}
			rows := app.mixerRows(user.ID)
			if len(rows) != wantSlot || rows[wantSlot-1].SlotIndex != wantSlot || rows[wantSlot-1].Tier != 0 || rows[wantSlot-1].ID != *got.Mixer.MixerID {
				t.Fatalf("mixer rows after buying slot %d = %+v, want slot %d tier 0 id %d (cost %d)", wantSlot, rows, wantSlot, *got.Mixer.MixerID, cost)
			}
			if got.Mixer.Slot != wantSlot || !got.Mixer.Owned || got.Mixer.Tier == nil || *got.Mixer.Tier != 0 ||
				got.Mixer.PurchaseCost != nil || got.Mixer.ActiveMix != nil {
				t.Fatalf("bought mixer state = %+v, want owned tier-0 idle slot %d", got.Mixer, wantSlot)
			}
		}
		resp, raw := gmxNoBody(app, http.MethodPost, "/api/mixers/slots", token)
		requireError(t, resp, raw, http.StatusConflict, "max mixers reached", "all mixer slots are already owned")
		if got := app.userRow(user.ID).Balance; got != 4400 {
			t.Fatalf("balance after max mixers error = %d, want 4400", got)
		}
		// Max check precedes balance: zero the balance of a 4-mixer user.
		gmxExec(t, app, "UPDATE users SET balance = 0 WHERE id = ?", user.ID)
		resp, raw = gmxNoBody(app, http.MethodPost, "/api/mixers/slots", token)
		requireError(t, resp, raw, http.StatusConflict, "max mixers reached", "all mixer slots are already owned")
		if n := len(app.mixerRows(user.ID)); n != 4 {
			t.Fatalf("mixer rows = %d, want 4", n)
		}
		listed := gmxGetMixers(t, app, token)
		for i, s := range listed.Mixers {
			if !s.Owned || s.Slot != i+1 || s.PurchaseCost != nil || s.ActiveMix != nil {
				t.Fatalf("owned slot %d = %+v, want owned without purchase_cost", i+1, s)
			}
		}

		poor := app.insertCheapUser("poorMix", 500)
		poorToken := app.tokenFor(poor)
		resp, raw = gmxNoBody(app, http.MethodPost, "/api/mixers/slots", poorToken)
		requireError(t, resp, raw, http.StatusConflict, "insufficient balance", "insufficient balance")
		if got := app.userRow(poor.ID).Balance; got != 500 {
			t.Fatalf("poor balance after failed buy = %d, want 500", got)
		}
		if n := len(app.mixerRows(poor.ID)); n != 1 {
			t.Fatalf("poor mixer rows = %d, want 1", n)
		}
	})

	t.Run("upgrade success tier zero to one", func(t *testing.T) {
		app := newTestApp(t)
		user := app.insertCheapUser("upmix", 1000)
		token := app.tokenFor(user)
		mixer := app.mixerRows(user.ID)[0]
		resp, raw := gmxNoBody(app, http.MethodPost, fmt.Sprintf("/api/mixers/%d/upgrade", mixer.ID), token)
		requireStatus(t, resp, raw, http.StatusOK)
		requireJSONKeys(t, raw, "message", "mixer", "cost", "balance")
		requireJSONKeys(t, gmxFieldRaw(t, raw, "mixer"), gmxMixerStateKeys...)
		got := decodeBody[gmxUpgradeMixerResp](t, raw)
		if got.Message != "mixer upgraded successfully" || got.Cost != 200 || got.Balance != 800 {
			t.Fatalf("upgrade response = %+v, want message, cost 200, balance 800", got)
		}
		m := got.Mixer
		if m.Slot != 1 || !m.Owned || m.MixerID == nil || *m.MixerID != mixer.ID ||
			m.Tier == nil || *m.Tier != 1 || m.TierKey == nil || *m.TierKey != "rocky" ||
			m.TierName == nil || *m.TierName != "Rocky" || m.SpeedFactor == nil || *m.SpeedFactor != 1.25 ||
			m.NextTier == nil || m.NextTier.Key != "iron" || m.NextTier.Name != "Iron" ||
			m.UpgradeCost == nil || *m.UpgradeCost != 400 || m.PurchaseCost != nil || m.ActiveMix != nil {
			t.Fatalf("upgraded mixer = %+v, want owned tier-1 rocky mixer %d cost-to-next 400", m, mixer.ID)
		}
		rows := app.mixerRows(user.ID)
		if rows[0].Tier != 1 || rows[0].UpgradedAt == nil {
			t.Fatalf("stored mixer after upgrade = %+v, want tier 1 with upgraded_at", rows[0])
		}
		listed := gmxGetMixers(t, app, token)
		if listed.Mixers[0].TierKey == nil || *listed.Mixers[0].TierKey != "rocky" {
			t.Fatalf("GET mixers after upgrade tier_key = %v, want rocky", listed.Mixers[0].TierKey)
		}
	})

	t.Run("busy and ready mixers reject upgrade; legacy mix does not block", func(t *testing.T) {
		app := newTestApp(t)
		water := app.insertMaterial("water", 5, nil, nil, nil, nil)
		dirt := app.insertMaterial("dirt", 15, nil, nil, nil, nil)
		user := app.insertCheapUser("busymix", 1000)
		token := app.tokenFor(user)
		mixer1 := app.mixerRows(user.ID)[0]
		mixer2 := app.insertMixer(user.ID, 2, 0)
		app.insertActiveMix(user.ID, mixer1.ID, water.ID, dirt.ID, 1, time.Now().Add(-2*time.Second), 30) // mixing
		app.insertActiveMix(user.ID, mixer2.ID, water.ID, dirt.ID, 1, time.Now().Add(-2*time.Minute), 30) // ready

		resp, raw := gmxNoBody(app, http.MethodPost, fmt.Sprintf("/api/mixers/%d/upgrade", mixer1.ID), token)
		requireError(t, resp, raw, http.StatusConflict, "mixer busy", "this mixer is already mixing")
		resp, raw = gmxNoBody(app, http.MethodPost, fmt.Sprintf("/api/mixers/%d/upgrade", mixer2.ID), token)
		requireError(t, resp, raw, http.StatusConflict, "mixer busy", "this mixer is already mixing")
		if got := app.userRow(user.ID).Balance; got != 1000 {
			t.Fatalf("balance after busy errors = %d, want 1000", got)
		}
		for _, row := range app.mixerRows(user.ID) {
			if row.Tier != 0 {
				t.Fatalf("busy mixer tier changed to %d", row.Tier)
			}
		}

		// Legacy mixes (mixer_id NULL) never occupy the mixer: upgrade succeeds.
		legacyUser := app.insertCheapUser("legacyUp", 1000)
		legacyToken := app.tokenFor(legacyUser)
		legacyMix := app.insertMix(legacyUser.ID, water.ID, dirt.ID, 1, time.Now().Add(-2*time.Minute))
		legacyMixer := app.mixerRows(legacyUser.ID)[0]
		resp, raw = gmxNoBody(app, http.MethodPost, fmt.Sprintf("/api/mixers/%d/upgrade", legacyMixer.ID), legacyToken)
		requireStatus(t, resp, raw, http.StatusOK)
		got := decodeBody[gmxUpgradeMixerResp](t, raw)
		if got.Mixer.Tier == nil || *got.Mixer.Tier != 1 || got.Cost != 200 || got.Balance != 800 {
			t.Fatalf("upgrade with legacy mix = %+v, want tier 1 cost 200 balance 800", got)
		}
		if _, ok := app.mixRow(legacyMix.ID); !ok {
			t.Fatalf("upgrade deleted legacy mix")
		}
	})

	t.Run("max tier and check order max before busy before balance", func(t *testing.T) {
		app := newTestApp(t)
		water := app.insertMaterial("water", 5, nil, nil, nil, nil)
		dirt := app.insertMaterial("dirt", 15, nil, nil, nil, nil)

		// Upgrade path 6 -> 7 with sufficient balance (cost 6000).
		user := app.insertCheapUser("maxUp", 6000)
		token := app.tokenFor(user)
		mixer := app.mixerRows(user.ID)[0]
		gmxExec(t, app, "UPDATE mixers SET tier = 6 WHERE id = ?", mixer.ID)
		resp, raw := gmxNoBody(app, http.MethodPost, fmt.Sprintf("/api/mixers/%d/upgrade", mixer.ID), token)
		requireStatus(t, resp, raw, http.StatusOK)
		got := decodeBody[gmxUpgradeMixerResp](t, raw)
		m := got.Mixer
		if got.Message != "mixer upgraded successfully" || got.Cost != 6000 || got.Balance != 0 ||
			m.Tier == nil || *m.Tier != 7 || m.TierKey == nil || *m.TierKey != "rainbow_magician" ||
			m.TierName == nil || *m.TierName != "Rainbow Magician" || m.SpeedFactor == nil || *m.SpeedFactor != 5 ||
			m.NextTier != nil || m.UpgradeCost != nil || m.PurchaseCost != nil {
			t.Fatalf("tier 6->7 upgrade = %+v, want tier 7 rainbow_magician cost 6000 balance 0 next/upgrade null", got)
		}
		resp, raw = gmxNoBody(app, http.MethodPost, fmt.Sprintf("/api/mixers/%d/upgrade", mixer.ID), token)
		requireError(t, resp, raw, http.StatusConflict, "mixer already at max tier", "this mixer is already at the maximum tier")

		// Max tier beats busy: tier 7 with an active mix still reports max tier.
		app.insertActiveMix(user.ID, mixer.ID, water.ID, dirt.ID, 1, time.Now(), 30)
		resp, raw = gmxNoBody(app, http.MethodPost, fmt.Sprintf("/api/mixers/%d/upgrade", mixer.ID), token)
		requireError(t, resp, raw, http.StatusConflict, "mixer already at max tier", "this mixer is already at the maximum tier")

		// Max tier beats balance: zero-balance tier-7 mixer.
		maxBal := app.insertCheapUser("maxBal", 0)
		maxBalMixer := app.mixerRows(maxBal.ID)[0]
		gmxExec(t, app, "UPDATE mixers SET tier = 7 WHERE id = ?", maxBalMixer.ID)
		resp, raw = gmxNoBody(app, http.MethodPost, fmt.Sprintf("/api/mixers/%d/upgrade", maxBalMixer.ID), app.tokenFor(maxBal))
		requireError(t, resp, raw, http.StatusConflict, "mixer already at max tier", "this mixer is already at the maximum tier")

		// Busy beats balance: zero-balance tier-0 mixer with an active mix.
		busyPoor := app.insertCheapUser("busyPoor", 0)
		busyPoorMixer := app.mixerRows(busyPoor.ID)[0]
		app.insertActiveMix(busyPoor.ID, busyPoorMixer.ID, water.ID, dirt.ID, 1, time.Now().Add(-2*time.Minute), 30)
		resp, raw = gmxNoBody(app, http.MethodPost, fmt.Sprintf("/api/mixers/%d/upgrade", busyPoorMixer.ID), app.tokenFor(busyPoor))
		requireError(t, resp, raw, http.StatusConflict, "mixer busy", "this mixer is already mixing")

		// Idle mixer but insufficient balance: 409, no tier change, no debit.
		poor := app.insertCheapUser("poorUpMix", 100)
		poorMixer := app.mixerRows(poor.ID)[0]
		resp, raw = gmxNoBody(app, http.MethodPost, fmt.Sprintf("/api/mixers/%d/upgrade", poorMixer.ID), app.tokenFor(poor))
		requireError(t, resp, raw, http.StatusConflict, "insufficient balance", "insufficient balance")
		if got := app.userRow(poor.ID).Balance; got != 100 {
			t.Fatalf("poor balance after failed upgrade = %d, want 100", got)
		}
		if got := app.mixerRows(poor.ID)[0].Tier; got != 0 {
			t.Fatalf("poor mixer tier after failed upgrade = %d, want 0", got)
		}
	})

	t.Run("foreign missing and invalid mixer ids", func(t *testing.T) {
		app, f := newSeededApp(t)
		bobMixer := app.mixerRows(f.bobID)[0]
		resp, raw := gmxNoBody(app, http.MethodPost, fmt.Sprintf("/api/mixers/%d/upgrade", bobMixer.ID), f.aliceToken)
		requireError(t, resp, raw, http.StatusNotFound, "mixer not found", "mixer not found")
		resp, raw = gmxNoBody(app, http.MethodPost, "/api/mixers/999999/upgrade", f.aliceToken)
		requireError(t, resp, raw, http.StatusNotFound, "mixer not found", "mixer not found")
		for _, id := range []string{"abc", "0", "-1", "1.5"} {
			resp, raw := gmxNoBody(app, http.MethodPost, "/api/mixers/"+id+"/upgrade", f.aliceToken)
			requireError(t, resp, raw, http.StatusBadRequest, "invalid mixer id", "mixer id must be a positive number")
		}
		if got := app.mixerRows(f.bobID)[0].Tier; got != 0 {
			t.Fatalf("bob mixer tier after foreign upgrade = %d, want 0", got)
		}
		if got := app.userRow(f.bobID).Balance; got != 100 {
			t.Fatalf("bob balance after foreign upgrade = %d, want 100", got)
		}
		if got := app.userRow(f.aliceID).Balance; got != 500 {
			t.Fatalf("alice balance after failed upgrades = %d, want 500", got)
		}
	})
}

func TestGameplayMatrixMixerStartDurations(t *testing.T) {
	app := newTestApp(t)
	water := app.insertMaterial("water", 5, nil, nil, nil, nil)
	dirt := app.insertMaterial("dirt", 15, nil, nil, nil, nil)
	mud := app.insertMaterial("mud", 100, nil, &water.ID, &dirt.ID, ptrInt(30))
	user := app.insertCheapUser("mixstart", 1000)
	token := app.tokenFor(user)
	app.insertMixer(user.ID, 2, 1) // rocky: ceil(30*4/5)=24
	app.insertMixer(user.ID, 3, 2) // iron: ceil(30*5/8)=19
	rows := app.mixerRows(user.ID)
	if len(rows) != 3 {
		t.Fatalf("mixer rows = %d, want 3", len(rows))
	}
	slot1, slot2, slot3 := rows[0], rows[1], rows[2]
	app.insertInventory(user.ID, water.ID, 10)
	app.insertInventory(user.ID, dirt.ID, 10)

	// Explicit owned idle mixer slot 3 (tier 2 iron) with reversed ingredients normalized.
	resp, raw := app.post("/api/mixer", map[string]any{
		"first_ingredient_id": dirt.ID, "second_ingredient_id": water.ID, "amount": 1, "mixer_id": slot3.ID,
	}, token)
	requireStatus(t, resp, raw, http.StatusOK)
	requireJSONKeys(t, raw, gmxMixMessageKeys...)
	explicit := decodeBody[gmxMix](t, raw)
	if explicit.ID == 0 || explicit.UserID != user.ID || explicit.FirstIngredientID != water.ID || explicit.SecondIngredientID != dirt.ID ||
		explicit.MaterialName != "mud" || explicit.MaterialID != mud.ID || explicit.MaterialType != "solid" ||
		string(explicit.MaterialLogo) != materialLogoJSON(t, "mud") || explicit.Favorite || explicit.SoldCount != 0 ||
		explicit.MaterialPrice != 100 || explicit.SuggestedPrice != 0 || explicit.MaxPrice != 0 ||
		explicit.Message != "materials are mixing" || explicit.IsNew || explicit.Username != "mixstart" ||
		explicit.FirstIngredientName != "water" || explicit.SecondIngredientName != "dirt" ||
		explicit.MixerID == nil || *explicit.MixerID != slot3.ID || explicit.DurationSeconds != 19 ||
		!explicit.ReadyAt.Equal(explicit.DateTime.Add(19*time.Second)) ||
		explicit.RemainingSeconds <= 0 || explicit.RemainingSeconds > 19 {
		t.Fatalf("explicit mix response = %+v, want mud on mixer %d duration 19 ready_at date_time+19s", explicit, slot3.ID)
	}
	if stored, ok := app.mixRow(explicit.ID); !ok || stored.MixerID == nil || *stored.MixerID != slot3.ID || stored.DurationSeconds != 19 {
		t.Fatalf("stored explicit mix = %+v (present=%v), want mixer %d duration 19", stored, ok, slot3.ID)
	}

	// Auto-pick picks the lowest idle slot: slot 1 (tier 0 woody, base 30).
	resp, raw = app.post("/api/mixer", map[string]any{"first_ingredient_id": water.ID, "second_ingredient_id": dirt.ID, "amount": 1}, token)
	requireStatus(t, resp, raw, http.StatusOK)
	requireJSONKeys(t, raw, gmxMixMessageKeys...)
	auto1 := decodeBody[gmxMix](t, raw)
	if auto1.MixerID == nil || *auto1.MixerID != slot1.ID || auto1.DurationSeconds != 30 ||
		!auto1.ReadyAt.Equal(auto1.DateTime.Add(30*time.Second)) || auto1.MaterialName != "mud" ||
		auto1.RemainingSeconds <= 0 || auto1.RemainingSeconds > 30 {
		t.Fatalf("auto mix 1 = %+v, want slot 1 mixer %d duration 30", auto1, slot1.ID)
	}

	// Next auto-pick picks slot 2 (tier 1 rocky -> duration 24).
	resp, raw = app.post("/api/mixer", map[string]any{"first_ingredient_id": water.ID, "second_ingredient_id": dirt.ID, "amount": 1}, token)
	requireStatus(t, resp, raw, http.StatusOK)
	auto2 := decodeBody[gmxMix](t, raw)
	if auto2.MixerID == nil || *auto2.MixerID != slot2.ID || auto2.DurationSeconds != 24 ||
		!auto2.ReadyAt.Equal(auto2.DateTime.Add(24*time.Second)) || auto2.MaterialName != "mud" ||
		auto2.RemainingSeconds <= 0 || auto2.RemainingSeconds > 24 {
		t.Fatalf("auto mix 2 = %+v, want slot 2 mixer %d duration 24", auto2, slot2.ID)
	}

	// All three owned mixers busy: auto-pick -> 409 no idle mixer.
	resp, raw = app.post("/api/mixer", map[string]any{"first_ingredient_id": water.ID, "second_ingredient_id": dirt.ID, "amount": 1}, token)
	requireError(t, resp, raw, http.StatusConflict, "no idle mixer", "no idle mixer available")

	// Explicit busy mixer -> 409 mixer busy, no consumption.
	resp, raw = app.post("/api/mixer", map[string]any{"first_ingredient_id": water.ID, "second_ingredient_id": dirt.ID, "amount": 1, "mixer_id": slot1.ID}, token)
	requireError(t, resp, raw, http.StatusConflict, "mixer busy", "this mixer is already mixing")

	// Foreign and missing mixer ids -> 404 mixer not found, no consumption.
	other := app.insertCheapUser("othermixer", 500)
	otherMixer := app.mixerRows(other.ID)[0]
	resp, raw = app.post("/api/mixer", map[string]any{"first_ingredient_id": water.ID, "second_ingredient_id": dirt.ID, "amount": 1, "mixer_id": otherMixer.ID}, token)
	requireError(t, resp, raw, http.StatusNotFound, "mixer not found", "mixer not found")
	resp, raw = app.post("/api/mixer", map[string]any{"first_ingredient_id": water.ID, "second_ingredient_id": dirt.ID, "amount": 1, "mixer_id": 999999}, token)
	requireError(t, resp, raw, http.StatusNotFound, "mixer not found", "mixer not found")

	if got := app.inventoryAmounts(user.ID); len(got) != 2 || got[water.ID] != 7 || got[dirt.ID] != 7 {
		t.Fatalf("inventory after 3 mixes and failed mixes = %v, want water 7 dirt 7", got)
	}
	if n := gmxCountTable(t, app, "mixes", "user_id = ?", user.ID); n != 3 {
		t.Fatalf("mix rows for user = %d, want 3", n)
	}

	// GET /api/mixer returns own mixes across mixers ordered by id asc.
	resp, raw = app.get("/api/mixer", token)
	requireStatus(t, resp, raw, http.StatusOK)
	requireJSONKeys(t, firstListElement(t, raw, "mixes"), gmxMixKeys...)
	list := decodeBody[gmxMixesResponse](t, raw).Mixes
	if len(list) != 3 {
		t.Fatalf("GET /api/mixer len = %d, want 3", len(list))
	}
	wantMixerIDs := []uint{slot3.ID, slot1.ID, slot2.ID}
	wantDurations := []int{19, 30, 24}
	for i, m := range list {
		if i > 0 && list[i-1].ID >= m.ID {
			t.Fatalf("mixes not ordered by id asc: %+v", list)
		}
		if m.MixerID == nil || *m.MixerID != wantMixerIDs[i] || m.DurationSeconds != wantDurations[i] || m.MaterialName != "mud" ||
			m.MaterialPrice != 100 || m.SuggestedPrice != 0 || m.MaxPrice != 0 {
			t.Fatalf("GET mix[%d] = %+v, want mixer %d duration %d mud material_price 100 no bounds", i, m, wantMixerIDs[i], wantDurations[i])
		}
	}
	resp, raw = app.get("/api/mixer", app.tokenFor(other))
	requireStatus(t, resp, raw, http.StatusOK)
	requireExactBody(t, raw, `{"mixes":null}`)

	// Unnamed discovery mix: zero meta, mixer_id present, 30s discovery duration,
	// suggested/max price for water(5)+water(5) at discovery 30s → 80/90.
	disc := app.insertCheapUser("discover", 500)
	discToken := app.tokenFor(disc)
	app.insertInventory(disc.ID, water.ID, 10)
	resp, raw = app.post("/api/mixer", map[string]any{"first_ingredient_id": water.ID, "second_ingredient_id": water.ID, "amount": 1}, discToken)
	requireStatus(t, resp, raw, http.StatusOK)
	requireJSONKeys(t, raw, gmxMixUnnamedMessageKeys...)
	discMix := decodeBody[gmxMix](t, raw)
	discMixer := app.mixerRows(disc.ID)[0]
	if !discMix.IsNew || discMix.MaterialName != "" || discMix.MaterialID != 0 || discMix.MaterialType != "" ||
		string(discMix.MaterialLogo) != "null" || discMix.Favorite || discMix.SoldCount != 0 || discMix.MaterialPrice != 0 ||
		discMix.SuggestedPrice != 80 || discMix.MaxPrice != 90 ||
		discMix.Message != "materials are mixing" || discMix.MixerID == nil || *discMix.MixerID != discMixer.ID ||
		discMix.DurationSeconds != 30 || !discMix.ReadyAt.Equal(discMix.DateTime.Add(30*time.Second)) ||
		discMix.RemainingSeconds <= 0 || discMix.RemainingSeconds > 30 || discMix.Amount != 1 ||
		discMix.FirstIngredientName != "water" || discMix.SecondIngredientName != "water" {
		t.Fatalf("discovery mix response = %+v, want unnamed water+water on mixer %d duration 30 with zero meta", discMix, discMixer.ID)
	}
}

func TestGameplayMatrixMixerPickStoredTimerAndFullInventory(t *testing.T) {
	app := newTestApp(t)
	water := app.insertMaterial("water", 5, nil, nil, nil, nil)
	dirt := app.insertMaterial("dirt", 15, nil, nil, nil, nil)
	app.insertMaterial("mud", 100, nil, &water.ID, &dirt.ID, ptrInt(30))

	user := app.insertCheapUser("picker", 1000)
	token := app.tokenFor(user)
	mixer1 := app.mixerRows(user.ID)[0]
	mixer2 := app.insertMixer(user.ID, 2, 0)
	app.insertInventory(user.ID, water.ID, 10)
	app.insertInventory(user.ID, dirt.ID, 10)

	// Pending mix: stored duration 60 wins over legacy mud mix_time 30.
	pending := app.insertActiveMix(user.ID, mixer1.ID, water.ID, dirt.ID, 1, time.Now().Add(-2*time.Second), 60)
	resp, raw := app.patch("/api/mixer", map[string]any{"id": pending.ID}, token)
	requireStatus(t, resp, raw, http.StatusOK)
	requireJSONKeys(t, raw, "is_picked", "is_new", "remaining_seconds", "message")
	notReady := decodeBody[gmxPickResp](t, raw)
	if notReady.IsPicked || notReady.IsNew || notReady.Message != "mixing not complete yet, please wait" ||
		notReady.RemainingSeconds <= 30 || notReady.RemainingSeconds > 60 {
		t.Fatalf("pending pick = %+v, want not picked remaining > 30 (stored duration 60), message", notReady)
	}
	if _, ok := app.mixRow(pending.ID); !ok {
		t.Fatalf("pending pick deleted the mix")
	}
	if got := app.inventoryAmounts(user.ID); got[water.ID] != 10 || got[dirt.ID] != 10 {
		t.Fatalf("pending pick changed inventory: %v", got)
	}
	if got := app.userRow(user.ID).XP; got != 0 {
		t.Fatalf("pending pick changed XP to %d", got)
	}
	listed := gmxGetMixers(t, app, token)
	if listed.Mixers[0].ActiveMix == nil || listed.Mixers[0].ActiveMix.Status != "mixing" || listed.Mixers[0].ActiveMix.MixID != pending.ID {
		t.Fatalf("mixer 1 state while pending = %+v, want active mixing mix %d", listed.Mixers[0].ActiveMix, pending.ID)
	}

	// Ready mix with stored duration 10 and date_time 20s ago: legacy fallback
	// (mud mix_time 30 -> remaining 10) would refuse, stored duration makes it ready.
	ready := app.insertActiveMix(user.ID, mixer2.ID, water.ID, dirt.ID, 2, time.Now().Add(-20*time.Second), 10)
	resp, raw = app.patch("/api/mixer", map[string]any{"id": ready.ID}, token)
	requireStatus(t, resp, raw, http.StatusOK)
	requireJSONKeys(t, raw, "is_picked", "is_new", "remaining_seconds", "message")
	picked := decodeBody[gmxPickResp](t, raw)
	if !picked.IsPicked || picked.IsNew || picked.RemainingSeconds != 0 || picked.Message != "material picked successfully" {
		t.Fatalf("ready pick = %+v, want picked success remaining 0", picked)
	}
	if _, ok := app.mixRow(ready.ID); ok {
		t.Fatalf("picked mix row still exists")
	}
	if got := app.inventoryAmounts(user.ID); got[water.ID] != 10 || got[dirt.ID] != 10 {
		t.Fatalf("ingredient inventory changed by pick: %v", got)
	}
	mudMat, ok := app.materialRowByName("mud")
	if !ok {
		t.Fatalf("mud material missing")
	}
	if got := app.inventoryAmounts(user.ID); got[mudMat.ID] != 2 {
		t.Fatalf("mud inventory after pick = %d, want 2 (inventory %v)", got[mudMat.ID], got)
	}
	if got := app.userRow(user.ID).XP; got != 30 {
		t.Fatalf("XP after pick = %d, want 30", got)
	}
	listed = gmxGetMixers(t, app, token)
	if listed.Mixers[1].ActiveMix != nil {
		t.Fatalf("slot 2 active_mix after pick = %+v, want null (mixer freed)", listed.Mixers[1].ActiveMix)
	}
	if listed.Mixers[0].ActiveMix == nil || listed.Mixers[0].ActiveMix.MixID != pending.ID {
		t.Fatalf("slot 1 active_mix changed by picking slot 2: %+v", listed.Mixers[0].ActiveMix)
	}

	// Pick into a completely full inventory: 409 inventory full, mix stays ready,
	// mixer stays occupied, no XP and no lost items; freeing space allows pick.
	fullUser := app.insertCheapUser("fullpick", 1000)
	fullToken := app.tokenFor(fullUser)
	for i := 1; i <= 10; i++ {
		app.setSlot(fullUser.ID, i, water.ID, 10)
	}
	fullMixer := app.mixerRows(fullUser.ID)[0]
	blocked := app.insertActiveMix(fullUser.ID, fullMixer.ID, water.ID, dirt.ID, 2, time.Now().Add(-2*time.Minute), 30)
	resp, raw = app.patch("/api/mixer", map[string]any{"id": blocked.ID}, fullToken)
	requireError(t, resp, raw, http.StatusConflict, "inventory full", "not enough space in inventory slots")
	if _, ok := app.mixRow(blocked.ID); !ok {
		t.Fatalf("inventory-full pick deleted the ready mix")
	}
	if got := app.userRow(fullUser.ID).XP; got != 0 {
		t.Fatalf("inventory-full pick changed XP to %d", got)
	}
	if got := app.inventoryAmounts(fullUser.ID); len(got) != 1 || got[water.ID] != 100 {
		t.Fatalf("inventory-full pick changed inventory: %v", got)
	}
	listed = gmxGetMixers(t, app, fullToken)
	if listed.Mixers[0].ActiveMix == nil || listed.Mixers[0].ActiveMix.MixID != blocked.ID || listed.Mixers[0].ActiveMix.Status != "ready" {
		t.Fatalf("mixer after inventory-full pick = %+v, want active ready mix %d", listed.Mixers[0].ActiveMix, blocked.ID)
	}
	app.setSlot(fullUser.ID, 1, 0, 0)
	resp, raw = app.patch("/api/mixer", map[string]any{"id": blocked.ID}, fullToken)
	requireStatus(t, resp, raw, http.StatusOK)
	if got := decodeBody[gmxPickResp](t, raw); !got.IsPicked || got.Message != "material picked successfully" {
		t.Fatalf("pick after freeing slot = %+v, want picked", got)
	}
	if got := app.inventoryAmounts(fullUser.ID)[mudMat.ID]; got != 2 {
		t.Fatalf("mud after recovered pick = %d, want 2", got)
	}
	if got := app.userRow(fullUser.ID).XP; got != 30 {
		t.Fatalf("XP after recovered pick = %d, want 30", got)
	}
	if listed = gmxGetMixers(t, app, fullToken); listed.Mixers[0].ActiveMix != nil {
		t.Fatalf("mixer after recovered pick = %+v, want idle", listed.Mixers[0].ActiveMix)
	}
}

func TestGameplayMatrixMixerLegacyFallback(t *testing.T) {
	app := newTestApp(t)
	water := app.insertMaterial("water", 5, nil, nil, nil, nil)
	dirt := app.insertMaterial("dirt", 15, nil, nil, nil, nil)
	app.insertMaterial("mud", 100, nil, &water.ID, &dirt.ID, ptrInt(30))
	user := app.insertCheapUser("legacymix", 500)
	token := app.tokenFor(user)
	legacy := app.insertMix(user.ID, water.ID, dirt.ID, 1, time.Now().Add(-2*time.Minute))
	legacy, _ = app.mixRow(legacy.ID)

	resp, raw := app.get("/api/mixer", token)
	requireStatus(t, resp, raw, http.StatusOK)
	list := decodeBody[gmxMixesResponse](t, raw).Mixes
	if len(list) != 1 {
		t.Fatalf("legacy mixer list len = %d, want 1", len(list))
	}
	m := list[0]
	if m.ID != legacy.ID || m.MixerID != nil || m.DurationSeconds != 0 || m.MaterialName != "mud" ||
		m.RemainingSeconds != 0 || !m.ReadyAt.Equal(legacy.DateTime.Add(30*time.Second).UTC()) {
		t.Fatalf("legacy mix response = %+v, want mixer_id null duration 0 ready_at date_time+30s", m)
	}
	// Legacy mix occupies no mixer.
	listed := gmxGetMixers(t, app, token)
	if listed.Mixers[0].ActiveMix != nil {
		t.Fatalf("legacy mix appeared as active_mix: %+v", listed.Mixers[0].ActiveMix)
	}
	// Picking a legacy mix uses the fallback duration and awards XP.
	resp, raw = app.patch("/api/mixer", map[string]any{"id": legacy.ID}, token)
	requireStatus(t, resp, raw, http.StatusOK)
	if got := decodeBody[gmxPickResp](t, raw); !got.IsPicked || got.Message != "material picked successfully" {
		t.Fatalf("legacy pick = %+v, want picked", got)
	}
	mudMat, _ := app.materialRowByName("mud")
	if got := app.inventoryAmounts(user.ID)[mudMat.ID]; got != 1 {
		t.Fatalf("mud after legacy pick = %d, want 1", got)
	}
	if got := app.userRow(user.ID).XP; got != 30 {
		t.Fatalf("XP after legacy pick = %d, want 30", got)
	}
}

func gmxUniformLogo(fill string) [][]string {
	grid := make([][]string, 10)
	for r := range grid {
		grid[r] = make([]string, 10)
		for c := range grid[r] {
			grid[r][c] = fill
		}
	}
	return grid
}

func gmxStartUnnamedMix(t *testing.T, app *testApp, waterID uint, token string) (uint, uint) {
	t.Helper()
	resp, raw := app.post("/api/mixer", map[string]any{"first_ingredient_id": waterID, "second_ingredient_id": waterID, "amount": 1}, token)
	requireStatus(t, resp, raw, http.StatusOK)
	requireJSONKeys(t, raw, gmxMixUnnamedMessageKeys...)
	mix := decodeBody[gmxMix](t, raw)
	// Water+water at discovery 30s: suggested 80, max 90, zero material meta.
	if !mix.IsNew || mix.MixerID == nil || mix.SuggestedPrice != 80 || mix.MaxPrice != 90 || mix.MaterialPrice != 0 ||
		mix.MaterialType != "" || mix.SoldCount != 0 {
		t.Fatalf("unnamed mix start = %+v, want is_new true with mixer_id, bounds 80/90 and zero meta", mix)
	}
	return mix.ID, *mix.MixerID
}

func TestGameplayMatrixMixerNewMaterial(t *testing.T) {
	t.Run("old payload defaults keep mixer occupied and duplicate name conflicts", func(t *testing.T) {
		app := newTestApp(t)
		water := app.insertMaterial("water", 5, nil, nil, nil, nil)
		user := app.insertCheapUser("namer", 500)
		token := app.tokenFor(user)
		app.insertInventory(user.ID, water.ID, 10)
		mixID, mixerID := gmxStartUnnamedMix(t, app, water.ID, token)

		// Duplicate name "water": 409, mix stays unnamed, mixer stays occupied.
		resp, raw := app.patch("/api/mixer/new", map[string]any{"id": mixID, "name": "water", "price": 10, "mix_time": 10}, token)
		requireError(t, resp, raw, http.StatusConflict, "material name already taken", "a material with this name already exists")
		if _, ok := app.mixRow(mixID); !ok {
			t.Fatalf("duplicate-name naming deleted the mix")
		}
		if got := gmxGetMixers(t, app, token); got.Mixers[0].ActiveMix == nil || got.Mixers[0].ActiveMix.MixID != mixID {
			t.Fatalf("mixer after duplicate-name error = %+v, want still occupied by mix %d", got.Mixers[0].ActiveMix, mixID)
		}

		// Old payload (id, name, price, mix_time only) fills defaults.
		resp, raw = app.patch("/api/mixer/new", map[string]any{"id": mixID, "name": "hydrogen", "price": 40, "mix_time": 20}, token)
		requireStatus(t, resp, raw, http.StatusOK)
		requireJSONKeys(t, raw, gmxMixMessageKeys...)
		got := decodeBody[gmxMix](t, raw)
		if got.ID != mixID || got.UserID != user.ID || got.MaterialName != "hydrogen" || got.IsNew ||
			got.Message != "material named successfully" || got.FirstIngredientID != water.ID || got.SecondIngredientID != water.ID ||
			got.Amount != 1 || got.Username != "namer" || got.FirstIngredientName != "water" || got.SecondIngredientName != "water" {
			t.Fatalf("NewMaterial response = %+v, want named hydrogen mix %d", got, mixID)
		}
		if got.MaterialID == 0 || got.MaterialType != "solid" || string(got.MaterialLogo) != materialLogoJSON(t, "hydrogen") ||
			got.Favorite || got.SoldCount != 0 || got.MaterialPrice != 40 || got.SuggestedPrice != 0 || got.MaxPrice != 0 {
			t.Fatalf("NewMaterial default meta = %+v, want material_id, solid default logo, favorite false, sold 0, material_price 40, no bounds", got)
		}
		// Naming XP: mix_time 20*5 + (water 5 + water 5)/2 = 105, not price*mix_time (800).
		if got := app.userRow(user.ID); got.XP != 105 || got.Level != 1 || got.Balance != 500 {
			t.Fatalf("namer after default naming = %+v, want XP 105 level 1 balance 500", got)
		}
		if got.MixerID == nil || *got.MixerID != mixerID || got.DurationSeconds != 30 ||
			!got.ReadyAt.Equal(got.DateTime.Add(30*time.Second)) {
			t.Fatalf("NewMaterial timing = %+v, want mixer %d stored duration 30 ready_at date_time+30s (naming keeps mixer)", got, mixerID)
		}
		mat, ok := app.materialRowByName("hydrogen")
		if !ok || mat.Type != "solid" || mat.Logo != materialLogoJSON(t, "hydrogen") || mat.SoldCount != 0 {
			t.Fatalf("stored hydrogen = %+v (present=%v), want solid/default logo/sold 0", mat, ok)
		}
		if _, ok := app.mixRow(mixID); !ok {
			t.Fatalf("naming deleted the mix row (should stay until pick)")
		}
		if got := gmxGetMixers(t, app, token); got.Mixers[0].ActiveMix == nil || got.Mixers[0].ActiveMix.MixID != mixID {
			t.Fatalf("mixer after naming = %+v, want still occupied by mix %d (naming does not free mixer)", got.Mixers[0].ActiveMix, mixID)
		}
		if got := gmxCountTable(t, app, "material_favorites", "user_id = ?", user.ID); got != 0 {
			t.Fatalf("default naming created %d favorite rows, want 0", got)
		}
	})

	t.Run("custom type logo favorite persisted to response mixer and inventory export", func(t *testing.T) {
		app := newTestApp(t)
		water := app.insertMaterial("water", 5, nil, nil, nil, nil)
		user := app.insertCheapUser("customnamer", 500)
		token := app.tokenFor(user)
		app.insertInventory(user.ID, water.ID, 10)
		mixID, _ := gmxStartUnnamedMix(t, app, water.ID, token)
		upperLogo := gmxUniformLogo("#AABBCC")
		lowerLogo := gmxUniformLogo("#aabbcc")
		expectedLogo, err := json.Marshal(lowerLogo)
		if err != nil {
			t.Fatalf("marshal logo: %v", err)
		}

		resp, raw := app.patch("/api/mixer/new", map[string]any{
			"id": mixID, "name": "vapor", "price": 25, "mix_time": 15,
			"type": "gas", "logo": upperLogo, "favorite": true,
		}, token)
		requireStatus(t, resp, raw, http.StatusOK)
		requireJSONKeys(t, raw, gmxMixMessageKeys...)
		got := decodeBody[gmxMix](t, raw)
		if got.MaterialID == 0 || got.MaterialName != "vapor" || got.MaterialType != "gas" ||
			string(got.MaterialLogo) != string(expectedLogo) || !got.Favorite || got.SoldCount != 0 ||
			got.MaterialPrice != 25 || got.SuggestedPrice != 0 || got.MaxPrice != 0 ||
			got.DurationSeconds != 30 || got.Message != "material named successfully" {
			t.Fatalf("custom NewMaterial = %+v, want vapor gas lowercase logo favorite true sold 0 material_price 25 no bounds stored duration 30", got)
		}
		mat, ok := app.materialRowByName("vapor")
		if !ok || mat.Type != "gas" || mat.Logo != string(expectedLogo) || mat.SoldCount != 0 {
			t.Fatalf("stored vapor = %+v (present=%v), want gas/lowercase logo/sold 0", mat, ok)
		}
		if n := gmxCountTable(t, app, "material_favorites", "user_id = ? AND material_id = ?", user.ID, mat.ID); n != 1 {
			t.Fatalf("favorite rows for vapor = %d, want 1", n)
		}

		// GET /api/mixer reflects the new material and favorite flag.
		resp, raw = app.get("/api/mixer", token)
		requireStatus(t, resp, raw, http.StatusOK)
		var found bool
		for _, m := range decodeBody[gmxMixesResponse](t, raw).Mixes {
			if m.ID == mixID {
				found = true
				if m.IsNew || m.MaterialName != "vapor" || m.MaterialID != mat.ID || m.MaterialType != "gas" ||
					string(m.MaterialLogo) != string(expectedLogo) || !m.Favorite || m.MixerID == nil || m.DurationSeconds != 30 {
					t.Fatalf("mixer list after custom naming = %+v", m)
				}
			}
		}
		if !found {
			t.Fatalf("mixer list missing named mix %d", mixID)
		}

		// Make the mix ready and pick it: inventory export carries gas/custom logo/favorite.
		gmxExec(t, app, "UPDATE mixes SET date_time = ? WHERE id = ?", time.Now().Add(-2*time.Minute), mixID)
		resp, raw = app.patch("/api/mixer", map[string]any{"id": mixID}, token)
		requireStatus(t, resp, raw, http.StatusOK)
		if pick := decodeBody[gmxPickResp](t, raw); !pick.IsPicked {
			t.Fatalf("pick vapor mix = %+v, want picked", pick)
		}
		resp, raw = app.get("/api/inventory/export", token)
		requireStatus(t, resp, raw, http.StatusOK)
		export := gmxDecodeInventory(t, raw)
		var slot *gmxInvSlot
		for i := range export.Slots {
			if export.Slots[i].MaterialID != nil && *export.Slots[i].MaterialID == mat.ID {
				slot = &export.Slots[i]
				break
			}
		}
		if slot == nil || slot.MaterialName != "vapor" || slot.Amount != 1 || slot.MaterialType != "gas" ||
			string(slot.MaterialLogo) != string(expectedLogo) || !slot.Favorite || slot.SoldCount != 0 || slot.MaterialPrice != 25 {
			t.Fatalf("inventory slot for vapor = %+v, want gas/custom lowercase logo/favorite true/material_price 25", slot)
		}
	})

	t.Run("invalid type and logo shapes or colors are rejected without side effects", func(t *testing.T) {
		app := newTestApp(t)
		water := app.insertMaterial("water", 5, nil, nil, nil, nil)
		user := app.insertCheapUser("badlogo", 500)
		token := app.tokenFor(user)
		app.insertInventory(user.ID, water.ID, 10)
		mixID, _ := gmxStartUnnamedMix(t, app, water.ID, token)

		badGridColor := gmxUniformLogo("#zzzzzz")
		badGridWord := gmxUniformLogo("red")
		nineRows := gmxUniformLogo("#aabbcc")[:9]
		nineCols := gmxUniformLogo("#aabbcc")
		for r := range nineCols {
			nineCols[r] = nineCols[r][:9]
		}
		cases := []struct {
			name    string
			extra   map[string]any
			wantErr string
			wantMsg string
		}{
			{"invalid type", map[string]any{"type": "plasma"}, "invalid material type", "material type must be solid, gas or liquid"},
			{"logo not a grid", map[string]any{"logo": "not-a-grid"}, "invalid material logo", "material logo must be a 10x10 grid of #rrggbb colors"},
			{"logo nine rows", map[string]any{"logo": nineRows}, "invalid material logo", "material logo must be a 10x10 grid of #rrggbb colors"},
			{"logo nine columns", map[string]any{"logo": nineCols}, "invalid material logo", "material logo must be a 10x10 grid of #rrggbb colors"},
			{"logo bad hex", map[string]any{"logo": badGridColor}, "invalid material logo", "material logo must be a 10x10 grid of #rrggbb colors"},
			{"logo color word", map[string]any{"logo": badGridWord}, "invalid material logo", "material logo must be a 10x10 grid of #rrggbb colors"},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				body := map[string]any{"id": mixID, "name": "badmat", "price": 10, "mix_time": 10}
				for k, v := range tc.extra {
					body[k] = v
				}
				resp, raw := app.patch("/api/mixer/new", body, token)
				requireError(t, resp, raw, http.StatusBadRequest, tc.wantErr, tc.wantMsg)
			})
		}
		// mix_time validation still precedes type validation.
		resp, raw := app.patch("/api/mixer/new", map[string]any{"id": mixID, "name": "badmat", "price": 10, "mix_time": 0, "type": "plasma"}, token)
		requireError(t, resp, raw, http.StatusBadRequest, "invalid material mix time", "material mix time is not valid")

		if got := app.materialCount(); got != 1 {
			t.Fatalf("material count after rejected namings = %d, want 1 (only water)", got)
		}
		if _, ok := app.materialRowByName("badmat"); ok {
			t.Fatalf("rejected naming created material badmat")
		}
		if _, ok := app.mixRow(mixID); !ok {
			t.Fatalf("rejected naming deleted the mix")
		}
		if got := app.userRow(user.ID).XP; got != 0 {
			t.Fatalf("rejected naming changed XP to %d", got)
		}
		if got := gmxCountTable(t, app, "material_favorites", "user_id = ?", user.ID); got != 0 {
			t.Fatalf("rejected naming created %d favorite rows", got)
		}
		// logo null counts as not provided -> default logo success.
		resp, raw = app.patch("/api/mixer/new", map[string]any{"id": mixID, "name": "nullmat", "price": 10, "mix_time": 10, "logo": nil}, token)
		requireStatus(t, resp, raw, http.StatusOK)
		got := decodeBody[gmxMix](t, raw)
		if got.MaterialType != "solid" || string(got.MaterialLogo) != materialLogoJSON(t, "nullmat") || got.Favorite ||
			got.MaterialPrice != 10 || got.SuggestedPrice != 0 || got.MaxPrice != 0 {
			t.Fatalf("null logo naming = %+v, want solid default logo favorite false material_price 10 no bounds", got)
		}
	})

	t.Run("already-named recipe conflicts with no side effects", func(t *testing.T) {
		app, f := newSeededApp(t)
		resp, raw := app.patch("/api/mixer/new", map[string]any{"id": f.mixReadyID, "name": "newmud", "price": 10, "mix_time": 10}, f.aliceToken)
		requireError(t, resp, raw, http.StatusConflict, "mix already named", "this mix has already been named")
		if got := app.materialCount(); got != 3 {
			t.Fatalf("material count after already-named error = %d, want 3", got)
		}
		if _, ok := app.mixRow(f.mixReadyID); !ok {
			t.Fatalf("already-named error deleted the mix")
		}
		if got := app.userRow(f.aliceID).XP; got != 0 {
			t.Fatalf("already-named error changed alice XP to %d", got)
		}
	})
}
