package httpserver_test

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
	"time"
)

type matrixMixesResponse struct {
	Mixes []matrixMix `json:"mixes"`
}

type matrixMix struct {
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

type matrixPick struct {
	IsPicked         bool   `json:"is_picked"`
	IsNew            bool   `json:"is_new"`
	RemainingSeconds int    `json:"remaining_seconds"`
	Message          string `json:"message"`
}

var (
	mixResponseKeys = []string{
		"id", "user_id", "first_ingredient_id", "second_ingredient_id", "username", "material_name",
		"first_ingredient_name", "second_ingredient_name", "amount", "date_time", "remaining_seconds", "is_new",
		"mixer_id", "duration_seconds", "ready_at", "material_id",
		"material_type", "material_logo", "favorite", "sold_count", "material_price",
	}
	mixMessageKeys        = append(append([]string{}, mixResponseKeys...), "message")
	mixUnnamedKeys        = append(append([]string{}, mixResponseKeys...), "suggested_price", "max_price")
	mixUnnamedMessageKeys = append(append([]string{}, mixUnnamedKeys...), "message")
)

// requireMixMeta asserts the MaterialMeta fields and material_id of a decoded mix.
func requireMixMeta(t *testing.T, m matrixMix, materialID uint, name, typ string, favorite bool, soldCount, materialPrice int) {
	t.Helper()
	if m.MaterialID != materialID || m.MaterialType != typ || m.Favorite != favorite || m.SoldCount != soldCount ||
		m.MaterialPrice != materialPrice {
		t.Fatalf("mix meta = id %d type %q favorite %v sold_count %d material_price %d, want id %d type %q favorite %v sold_count %d material_price %d (mix %+v)",
			m.MaterialID, m.MaterialType, m.Favorite, m.SoldCount, m.MaterialPrice, materialID, typ, favorite, soldCount, materialPrice, m)
	}
	if name == "" {
		if string(m.MaterialLogo) != "null" {
			t.Fatalf("unnamed mix material_logo = %s, want null", m.MaterialLogo)
		}
		return
	}
	if string(m.MaterialLogo) != materialLogoJSON(t, name) {
		t.Fatalf("mix material_logo = %s, want default logo of %q", m.MaterialLogo, name)
	}
}

func TestMatrixMixerList(t *testing.T) {
	t.Run("empty mixer serializes as null", func(t *testing.T) {
		app := newTestApp(t)
		_, token := app.registerAndLogin("empty", "password123")
		resp, raw := app.get("/api/mixer", token)
		requireStatus(t, resp, raw, http.StatusOK)
		requireExactBody(t, raw, `{"mixes":null}`)
	})

	t.Run("own mixes with discovery and timer states, others excluded", func(t *testing.T) {
		app, f := newSeededApp(t)
		resp, raw := app.get("/api/mixer", f.aliceToken)
		requireStatus(t, resp, raw, http.StatusOK)
		requireJSONKeys(t, firstListElement(t, raw, "mixes"), mixResponseKeys...)

		alice := decodeBody[matrixMixesResponse](t, raw).Mixes
		if len(alice) != 3 {
			t.Fatalf("alice mixes = %d, want 3: %+v", len(alice), alice)
		}
		// GET /api/mixer orders mixes by id ascending.
		for i := 1; i < len(alice); i++ {
			if alice[i-1].ID >= alice[i].ID {
				t.Fatalf("alice mixes not ordered by id asc: %+v", alice)
			}
		}
		byID := make(map[uint]matrixMix, len(alice))
		for _, m := range alice {
			if m.ID == f.mixBobID {
				t.Fatalf("alice sees bob's mix %d", m.ID)
			}
			byID[m.ID] = m
		}

		ready, ok := byID[f.mixReadyID]
		if !ok {
			t.Fatalf("alice mixes missing mixReady: %+v", alice)
		}
		if ready.UserID != f.aliceID || ready.FirstIngredientID != f.waterID || ready.SecondIngredientID != f.dirtID ||
			ready.Username != "alice" || ready.MaterialName != "mud" ||
			ready.FirstIngredientName != "water" || ready.SecondIngredientName != "dirt" ||
			ready.Amount != 2 || ready.IsNew || ready.RemainingSeconds != 0 || ready.DateTime.IsZero() {
			t.Fatalf("mixReady = %+v, want named mud mix (water+dirt, amount 2) ready with remaining 0", ready)
		}
		// Legacy fixture: mixer_id null, stored duration 0, effective mud mix_time 30.
		if ready.MixerID != nil || ready.DurationSeconds != 0 || !ready.ReadyAt.Equal(ready.DateTime.Add(30*time.Second)) {
			t.Fatalf("mixReady timing = %+v, want legacy mixer_id null duration 0 ready_at date_time+30s", ready)
		}
		requireMixMeta(t, ready, f.mudID, "mud", "solid", false, 0, 100)

		pending, ok := byID[f.mixPendingID]
		if !ok {
			t.Fatalf("alice mixes missing mixPending: %+v", alice)
		}
		if pending.MaterialName != "mud" || pending.IsNew || pending.Amount != 1 || pending.RemainingSeconds <= 0 || pending.RemainingSeconds > 3630 {
			t.Fatalf("mixPending = %+v, want named mud mix pending with 0 < remaining <= 3630", pending)
		}
		if pending.MixerID != nil || pending.DurationSeconds != 0 || !pending.ReadyAt.Equal(pending.DateTime.Add(30*time.Second)) {
			t.Fatalf("mixPending timing = %+v, want legacy mixer_id null duration 0 ready_at date_time+30s", pending)
		}
		requireMixMeta(t, pending, f.mudID, "mud", "solid", false, 0, 100)

		undiscovered, ok := byID[f.mixUndiscoveredID]
		if !ok {
			t.Fatalf("alice mixes missing mixUndiscovered: %+v", alice)
		}
		if undiscovered.FirstIngredientID != f.waterID || undiscovered.SecondIngredientID != f.waterID ||
			!undiscovered.IsNew || undiscovered.MaterialName != "" || undiscovered.RemainingSeconds != 0 ||
			undiscovered.Amount != 1 || undiscovered.FirstIngredientName != "water" || undiscovered.SecondIngredientName != "water" {
			t.Fatalf("mixUndiscovered = %+v, want unnamed water+water mix with is_new=true and remaining 0", undiscovered)
		}
		// Unnamed legacy mix: zero meta, 30s discovery fallback, mixer_id null.
		if undiscovered.MixerID != nil || undiscovered.DurationSeconds != 0 ||
			!undiscovered.ReadyAt.Equal(undiscovered.DateTime.Add(30*time.Second)) {
			t.Fatalf("mixUndiscovered timing = %+v, want legacy mixer_id null duration 0 ready_at date_time+30s", undiscovered)
		}
		requireMixMeta(t, undiscovered, 0, "", "", false, 0, 0)
		// Unnamed water+water mix at discovery 30s: suggested (5+5)*2+60=80, max (5+5)*3+60=90.
		if undiscovered.SuggestedPrice != 80 || undiscovered.MaxPrice != 90 {
			t.Fatalf("mixUndiscovered price bounds = (%d, %d), want (80, 90)", undiscovered.SuggestedPrice, undiscovered.MaxPrice)
		}

		// Bob only sees his own mix; alice's rows never leak.
		resp, raw = app.get("/api/mixer", f.bobToken)
		requireStatus(t, resp, raw, http.StatusOK)
		bob := decodeBody[matrixMixesResponse](t, raw).Mixes
		if len(bob) != 1 || bob[0].ID != f.mixBobID || bob[0].UserID != f.bobID || bob[0].Username != "bob" || bob[0].MaterialName != "mud" || bob[0].IsNew || bob[0].RemainingSeconds != 0 {
			t.Fatalf("bob mixes = %+v, want only mixBob (id %d) ready", bob, f.mixBobID)
		}
		requireMixMeta(t, bob[0], f.mudID, "mud", "solid", false, 0, 100)
	})
}

func TestMatrixMixerOwnership(t *testing.T) {
	app, f := newSeededApp(t)
	forbidden := func(t *testing.T, resp *http.Response, raw []byte) {
		requireError(t, resp, raw, http.StatusForbidden, "forbidden", "you do not have access to this resource")
	}
	notFound := func(t *testing.T, resp *http.Response, raw []byte) {
		requireError(t, resp, raw, http.StatusNotFound, "mix not found", "mix not found")
	}
	badID := func(t *testing.T, resp *http.Response, raw []byte) {
		requireError(t, resp, raw, http.StatusBadRequest, "invalid mix id", "mix id must be a positive number")
	}

	// Alice accessing bob's mix -> 403 on all three operations.
	resp, raw := app.post("/api/mixer/check", map[string]any{"id": f.mixBobID}, f.aliceToken)
	forbidden(t, resp, raw)
	resp, raw = app.patch("/api/mixer", map[string]any{"id": f.mixBobID}, f.aliceToken)
	forbidden(t, resp, raw)
	resp, raw = app.patch("/api/mixer/new", map[string]any{"id": f.mixBobID, "name": "stolen", "price": 10, "mix_time": 10}, f.aliceToken)
	forbidden(t, resp, raw)

	// bob's mix and state are untouched by the rejected calls.
	if _, ok := app.mixRow(f.mixBobID); !ok {
		t.Fatalf("mixBob was deleted by a forbidden call")
	}
	if got := app.userRow(f.bobID); got.Balance != 100 || got.XP != 0 {
		t.Fatalf("bob changed after forbidden calls: %+v", got)
	}
	if got := app.inventoryAmounts(f.bobID); len(got) != 2 || got[f.waterID] != 1 || got[f.mudID] != 2 {
		t.Fatalf("bob inventory changed by forbidden calls: %v", got)
	}
	if _, ok := app.materialRowByName("stolen"); ok {
		t.Fatalf("forbidden NewMaterial created material")
	}

	// Nonexistent mix id -> 404 for each operation.
	resp, raw = app.post("/api/mixer/check", map[string]any{"id": 999999}, f.aliceToken)
	notFound(t, resp, raw)
	resp, raw = app.patch("/api/mixer", map[string]any{"id": 999999}, f.aliceToken)
	notFound(t, resp, raw)
	resp, raw = app.patch("/api/mixer/new", map[string]any{"id": 999999, "name": "ghost", "price": 10, "mix_time": 10}, f.aliceToken)
	notFound(t, resp, raw)

	// Zero mix id -> 400 for each operation.
	resp, raw = app.post("/api/mixer/check", map[string]any{"id": 0}, f.aliceToken)
	badID(t, resp, raw)
	resp, raw = app.patch("/api/mixer", map[string]any{"id": 0}, f.aliceToken)
	badID(t, resp, raw)
	resp, raw = app.patch("/api/mixer/new", map[string]any{"id": 0, "name": "ghost", "price": 10, "mix_time": 10}, f.aliceToken)
	badID(t, resp, raw)
	if _, ok := app.materialRowByName("ghost"); ok {
		t.Fatalf("rejected NewMaterial created material")
	}
}

func TestMatrixMixerCheckAndPick(t *testing.T) {
	app, f := newSeededApp(t)

	// Check: named ready mix -> material name, is_new false, remaining 0, message omitted.
	resp, raw := app.post("/api/mixer/check", map[string]any{"id": f.mixReadyID}, f.aliceToken)
	requireStatus(t, resp, raw, http.StatusOK)
	requireJSONKeys(t, raw, mixResponseKeys...)
	checkReady := decodeBody[matrixMix](t, raw)
	if checkReady.ID != f.mixReadyID || checkReady.MaterialName != "mud" || checkReady.IsNew || checkReady.RemainingSeconds != 0 ||
		checkReady.Message != "" || checkReady.Username != "alice" || checkReady.Amount != 2 {
		t.Fatalf("check mixReady = %+v, want named mud mix ready with no message field", checkReady)
	}
	requireMixMeta(t, checkReady, f.mudID, "mud", "solid", false, 0, 100)
	if checkReady.SuggestedPrice != 0 || checkReady.MaxPrice != 0 {
		t.Fatalf("check mixReady price bounds = (%d, %d), want omitted (zero)", checkReady.SuggestedPrice, checkReady.MaxPrice)
	}

	// Check: pending mix -> named, remaining > 0.
	resp, raw = app.post("/api/mixer/check", map[string]any{"id": f.mixPendingID}, f.aliceToken)
	requireStatus(t, resp, raw, http.StatusOK)
	checkPending := decodeBody[matrixMix](t, raw)
	if checkPending.MaterialName != "mud" || checkPending.IsNew || checkPending.RemainingSeconds <= 0 || checkPending.RemainingSeconds > 3630 || checkPending.Message != "" {
		t.Fatalf("check mixPending = %+v, want named pending mud mix", checkPending)
	}
	requireMixMeta(t, checkPending, f.mudID, "mud", "solid", false, 0, 100)

	// Check: unnamed recipe -> is_new true, empty material name, remaining 0, zero meta,
	// suggested/max price for water+water at discovery 30s (80/90).
	resp, raw = app.post("/api/mixer/check", map[string]any{"id": f.mixUndiscoveredID}, f.aliceToken)
	requireStatus(t, resp, raw, http.StatusOK)
	requireJSONKeys(t, raw, mixUnnamedKeys...)
	checkNew := decodeBody[matrixMix](t, raw)
	if !checkNew.IsNew || checkNew.MaterialName != "" || checkNew.RemainingSeconds != 0 || checkNew.Message != "" ||
		checkNew.FirstIngredientID != f.waterID || checkNew.SecondIngredientID != f.waterID ||
		checkNew.SuggestedPrice != 80 || checkNew.MaxPrice != 90 {
		t.Fatalf("check mixUndiscovered = %+v, want is_new true with empty material name and bounds 80/90", checkNew)
	}
	requireMixMeta(t, checkNew, 0, "", "", false, 0, 0)

	// Pick: undiscovered recipe -> not picked, is_new true, mix kept.
	resp, raw = app.patch("/api/mixer", map[string]any{"id": f.mixUndiscoveredID}, f.aliceToken)
	requireStatus(t, resp, raw, http.StatusOK)
	requireJSONKeys(t, raw, "is_picked", "is_new", "remaining_seconds", "message")
	if got := decodeBody[matrixPick](t, raw); got != (matrixPick{IsPicked: false, IsNew: true, RemainingSeconds: 0, Message: "new material discovered! name it before picking"}) {
		t.Fatalf("pick undiscovered = %+v", got)
	}
	if _, ok := app.mixRow(f.mixUndiscoveredID); !ok {
		t.Fatalf("pick undiscovered deleted the mix")
	}

	// Pick: pending mix -> not picked, remaining > 0, mix kept.
	resp, raw = app.patch("/api/mixer", map[string]any{"id": f.mixPendingID}, f.aliceToken)
	requireStatus(t, resp, raw, http.StatusOK)
	pickPending := decodeBody[matrixPick](t, raw)
	if pickPending.IsPicked || pickPending.IsNew || pickPending.RemainingSeconds <= 0 || pickPending.RemainingSeconds > 3630 || pickPending.Message != "mixing not complete yet, please wait" {
		t.Fatalf("pick pending = %+v, want not picked with remaining > 0", pickPending)
	}
	if _, ok := app.mixRow(f.mixPendingID); !ok {
		t.Fatalf("pick pending deleted the mix")
	}
	if got := app.userRow(f.aliceID); got.XP != 0 || got.Level != 1 {
		t.Fatalf("non-ready picks changed XP: %+v", got)
	}
	if got := app.inventoryAmounts(f.aliceID); len(got) != 3 || got[f.waterID] != 10 || got[f.dirtID] != 4 || got[f.mudID] != 2 {
		t.Fatalf("non-ready picks changed inventory: %v", got)
	}

	// Pick: ready mix -> picked, +2 mud, +30 XP, mix deleted, second pick 404 with no side effects.
	resp, raw = app.patch("/api/mixer", map[string]any{"id": f.mixReadyID}, f.aliceToken)
	requireStatus(t, resp, raw, http.StatusOK)
	if got := decodeBody[matrixPick](t, raw); got != (matrixPick{IsPicked: true, IsNew: false, RemainingSeconds: 0, Message: "material picked successfully"}) {
		t.Fatalf("pick ready = %+v", got)
	}
	if got := app.inventoryAmounts(f.aliceID); len(got) != 3 || got[f.waterID] != 10 || got[f.dirtID] != 4 || got[f.mudID] != 4 {
		t.Fatalf("alice inventory after ready pick = %v, want water 10 dirt 4 mud 4", got)
	}
	if got := app.userRow(f.aliceID); got.XP != 30 || got.Level != 1 || got.Balance != 500 {
		t.Fatalf("alice after ready pick = %+v, want xp 30 level 1 balance 500", got)
	}
	if _, ok := app.mixRow(f.mixReadyID); ok {
		t.Fatalf("ready pick did not delete the mix")
	}

	resp, raw = app.patch("/api/mixer", map[string]any{"id": f.mixReadyID}, f.aliceToken)
	requireError(t, resp, raw, http.StatusNotFound, "mix not found", "mix not found")
	if got := app.inventoryAmounts(f.aliceID)[f.mudID]; got != 4 {
		t.Fatalf("second pick changed alice mud to %d, want 4", got)
	}
	if got := app.userRow(f.aliceID); got.XP != 30 {
		t.Fatalf("second pick changed alice XP to %d, want 30", got.XP)
	}
}

func TestMatrixMixerMix(t *testing.T) {
	t.Run("validation order", func(t *testing.T) {
		app, f := newSeededApp(t)
		cases := []struct {
			name    string
			body    any
			wantErr string
			wantMsg string
		}{
			{"missing fields", map[string]any{}, "invalid ingredient id", "ingredient id must be a positive number"},
			{"zero first ingredient", map[string]any{"first_ingredient_id": 0, "second_ingredient_id": f.waterID, "amount": 1}, "invalid ingredient id", "ingredient id must be a positive number"},
			{"first ingredient validated before second and amount", map[string]any{"first_ingredient_id": 0, "second_ingredient_id": 0, "amount": 0}, "invalid ingredient id", "ingredient id must be a positive number"},
			{"zero second ingredient", map[string]any{"first_ingredient_id": f.waterID, "second_ingredient_id": 0, "amount": 1}, "invalid ingredient id", "ingredient id must be a positive number"},
			{"second ingredient validated before amount", map[string]any{"first_ingredient_id": f.waterID, "second_ingredient_id": 0, "amount": 0}, "invalid ingredient id", "ingredient id must be a positive number"},
			{"zero amount", map[string]any{"first_ingredient_id": f.waterID, "second_ingredient_id": f.dirtID, "amount": 0}, "invalid mix amount", "amount must be between 1 and 10"},
			{"negative amount", map[string]any{"first_ingredient_id": f.waterID, "second_ingredient_id": f.dirtID, "amount": -1}, "invalid mix amount", "amount must be between 1 and 10"},
			{"amount above maximum", map[string]any{"first_ingredient_id": f.waterID, "second_ingredient_id": f.dirtID, "amount": 11}, "invalid mix amount", "amount must be between 1 and 10"},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				resp, raw := app.post("/api/mixer", tc.body, f.aliceToken)
				requireError(t, resp, raw, http.StatusBadRequest, tc.wantErr, tc.wantMsg)
			})
		}
		if got := app.inventoryAmounts(f.aliceID); len(got) != 3 || got[f.waterID] != 10 || got[f.dirtID] != 4 || got[f.mudID] != 2 {
			t.Fatalf("rejected Mix calls changed alice inventory: %v", got)
		}
	})

	t.Run("success normalization rollback and same-ingredient consumption", func(t *testing.T) {
		app := newTestApp(t)
		water := app.insertMaterial("water", 5, nil, nil, nil, nil)
		dirt := app.insertMaterial("dirt", 15, nil, nil, nil, nil)
		owner := app.insertCheapUser("owner", 500)
		mud := app.insertMaterial("mud", 100, &owner.ID, &water.ID, &dirt.ID, ptrInt(30))

		mixer := app.insertCheapUser("mixer", 500)
		mixerToken := app.tokenFor(mixer)
		// Slot 1 comes from registration provisioning; buy a second mixer so
		// the two sequential mixes each have their own idle mixer.
		secondMixer := app.insertMixer(mixer.ID, 2, 0)
		mixers := app.mixerRows(mixer.ID)
		if len(mixers) != 2 || mixers[0].SlotIndex != 1 || mixers[1].ID != secondMixer.ID {
			t.Fatalf("mixer fixtures = %+v, want provisioned slot 1 plus inserted slot 2", mixers)
		}
		firstMixerID := mixers[0].ID
		app.insertInventory(mixer.ID, water.ID, 10)
		app.insertInventory(mixer.ID, dirt.ID, 4)
		app.insertInventory(mixer.ID, mud.ID, 2)

		// Reversed ingredient order is normalized to (water, dirt) = ascending ids.
		resp, raw := app.post("/api/mixer", map[string]any{
			"first_ingredient_id":  dirt.ID,
			"second_ingredient_id": water.ID,
			"amount":               2,
		}, mixerToken)
		requireStatus(t, resp, raw, http.StatusOK)
		requireJSONKeys(t, raw, mixMessageKeys...)
		mixResp := decodeBody[matrixMix](t, raw)
		if mixResp.ID == 0 || mixResp.UserID != mixer.ID || mixResp.FirstIngredientID != water.ID || mixResp.SecondIngredientID != dirt.ID ||
			mixResp.Username != "mixer" || mixResp.MaterialName != "mud" ||
			mixResp.FirstIngredientName != "water" || mixResp.SecondIngredientName != "dirt" ||
			mixResp.Amount != 2 || mixResp.IsNew || mixResp.Message != "materials are mixing" ||
			mixResp.RemainingSeconds <= 0 || mixResp.RemainingSeconds > 30 || mixResp.DateTime.IsZero() {
			t.Fatalf("mix response = %+v, want normalized named mud mix with message", mixResp)
		}
		// Named mud (mix_time 30) on tier 0 woody: duration 30s, mixer slot 1 claimed.
		if mixResp.MixerID == nil || *mixResp.MixerID != firstMixerID || mixResp.DurationSeconds != 30 ||
			!mixResp.ReadyAt.Equal(mixResp.DateTime.Add(30*time.Second)) {
			t.Fatalf("named mix timing = %+v, want mixer %d duration 30 ready_at date_time+30s", mixResp, firstMixerID)
		}
		requireMixMeta(t, mixResp, mud.ID, "mud", "solid", false, 0, 100)
		if mixResp.SuggestedPrice != 0 || mixResp.MaxPrice != 0 {
			t.Fatalf("named mix price bounds = (%d, %d), want omitted (zero)", mixResp.SuggestedPrice, mixResp.MaxPrice)
		}
		if got := app.inventoryAmounts(mixer.ID); len(got) != 3 || got[water.ID] != 8 || got[dirt.ID] != 2 || got[mud.ID] != 2 {
			t.Fatalf("inventory after success mix = %v, want water 8 dirt 2 mud 2", got)
		}
		if row, ok := app.mixRow(mixResp.ID); !ok || row.UserID != mixer.ID ||
			row.FirstIngredientID == nil || *row.FirstIngredientID != water.ID ||
			row.SecondIngredientID == nil || *row.SecondIngredientID != dirt.ID || row.Amount != 2 ||
			row.MixerID == nil || *row.MixerID != firstMixerID || row.DurationSeconds != 30 {
			t.Fatalf("stored mix = %+v (present=%v), want normalized (water, dirt) amount 2 on mixer %d duration 30", row, ok, firstMixerID)
		}

		// Same-ingredient mix consumes 2x amount and records (water, water) on the
		// second idle mixer with the 30s discovery duration and zero meta.
		resp, raw = app.post("/api/mixer", map[string]any{
			"first_ingredient_id":  water.ID,
			"second_ingredient_id": water.ID,
			"amount":               2,
		}, mixerToken)
		requireStatus(t, resp, raw, http.StatusOK)
		requireJSONKeys(t, raw, mixUnnamedMessageKeys...)
		sameResp := decodeBody[matrixMix](t, raw)
		if sameResp.ID == 0 || sameResp.ID == mixResp.ID || sameResp.FirstIngredientID != water.ID || sameResp.SecondIngredientID != water.ID ||
			sameResp.Amount != 2 || !sameResp.IsNew || sameResp.MaterialName != "" || sameResp.Message != "materials are mixing" ||
			sameResp.RemainingSeconds <= 0 || sameResp.RemainingSeconds > 30 ||
			sameResp.FirstIngredientName != "water" || sameResp.SecondIngredientName != "water" || sameResp.Username != "mixer" {
			t.Fatalf("same-ingredient mix response = %+v, want unnamed water+water mix", sameResp)
		}
		if sameResp.MixerID == nil || *sameResp.MixerID != secondMixer.ID || sameResp.DurationSeconds != 30 ||
			!sameResp.ReadyAt.Equal(sameResp.DateTime.Add(30*time.Second)) {
			t.Fatalf("same-ingredient mix timing = %+v, want mixer %d duration 30 ready_at date_time+30s", sameResp, secondMixer.ID)
		}
		requireMixMeta(t, sameResp, 0, "", "", false, 0, 0)
		// Unnamed water+water mix: suggested (5+5)*2+60=80, max (5+5)*3+60=90.
		if sameResp.SuggestedPrice != 80 || sameResp.MaxPrice != 90 {
			t.Fatalf("same-ingredient mix price bounds = (%d, %d), want (80, 90)", sameResp.SuggestedPrice, sameResp.MaxPrice)
		}
		if got := app.inventoryAmounts(mixer.ID); len(got) != 3 || got[water.ID] != 4 || got[dirt.ID] != 2 || got[mud.ID] != 2 {
			t.Fatalf("inventory after same-ingredient mix = %v, want water 4 dirt 2 mud 2", got)
		}
		resp, raw = app.get("/api/mixer", mixerToken)
		requireStatus(t, resp, raw, http.StatusOK)
		if got := len(decodeBody[matrixMixesResponse](t, raw).Mixes); got != 2 {
			t.Fatalf("mixer has %d mixes after two mixes, want 2", got)
		}

		// Shortfall on the second consume rolls back the first consume and adds no mix.
		short := app.insertCheapUser("short", 500)
		shortToken := app.tokenFor(short)
		app.insertInventory(short.ID, water.ID, 5)
		app.insertInventory(short.ID, dirt.ID, 1)
		resp, raw = app.post("/api/mixer", map[string]any{
			"first_ingredient_id":  water.ID,
			"second_ingredient_id": dirt.ID,
			"amount":               2,
		}, shortToken)
		requireError(t, resp, raw, http.StatusConflict, "insufficient items", "not enough items")
		if got := app.inventoryAmounts(short.ID); len(got) != 2 || got[water.ID] != 5 || got[dirt.ID] != 1 {
			t.Fatalf("inventory after rolled-back mix = %v, want water 5 dirt 1", got)
		}

		// A missing ingredient inventory row (unknown material id) is also a 409 rollback.
		resp, raw = app.post("/api/mixer", map[string]any{
			"first_ingredient_id":  water.ID,
			"second_ingredient_id": 999999,
			"amount":               1,
		}, shortToken)
		requireError(t, resp, raw, http.StatusConflict, "insufficient items", "not enough items")
		if got := app.inventoryAmounts(short.ID); len(got) != 2 || got[water.ID] != 5 || got[dirt.ID] != 1 {
			t.Fatalf("inventory after missing-ingredient mix = %v, want water 5 dirt 1", got)
		}
		resp, raw = app.get("/api/mixer", shortToken)
		requireStatus(t, resp, raw, http.StatusOK)
		requireExactBody(t, raw, `{"mixes":null}`)

		// Same-ingredient shortfall: water 3 with amount 2 covers the first consume but not the second.
		half := app.insertCheapUser("half", 500)
		halfToken := app.tokenFor(half)
		app.insertInventory(half.ID, water.ID, 3)
		resp, raw = app.post("/api/mixer", map[string]any{
			"first_ingredient_id":  water.ID,
			"second_ingredient_id": water.ID,
			"amount":               2,
		}, halfToken)
		requireError(t, resp, raw, http.StatusConflict, "insufficient items", "not enough items")
		if got := app.inventoryAmounts(half.ID); len(got) != 1 || got[water.ID] != 3 {
			t.Fatalf("inventory after rolled-back same-ingredient mix = %v, want water 3", got)
		}
		resp, raw = app.get("/api/mixer", halfToken)
		requireStatus(t, resp, raw, http.StatusOK)
		requireExactBody(t, raw, `{"mixes":null}`)
	})
}

func TestMatrixMixerNewMaterial(t *testing.T) {
	t.Run("validation precedence runs before any database lookup", func(t *testing.T) {
		app, f := newSeededApp(t)
		longName := strings.Repeat("é", 51)
		cases := []struct {
			name    string
			body    any
			wantErr string
			wantMsg string
		}{
			{"missing fields", map[string]any{}, "invalid mix id", "mix id must be a positive number"},
			{"zero id wins over invalid name price and mix time", map[string]any{"id": 0, "name": "   ", "price": -1, "mix_time": 0}, "invalid mix id", "mix id must be a positive number"},
			{"blank name", map[string]any{"id": f.mixUndiscoveredID, "name": "   ", "price": 10, "mix_time": 10}, "invalid material name", "material name is not valid"},
			{"blank name beats ownership check", map[string]any{"id": f.mixBobID, "name": "  ", "price": 10, "mix_time": 10}, "invalid material name", "material name is not valid"},
			{"blank name validated before nonexistent mix lookup", map[string]any{"id": 999999, "name": "  ", "price": 10, "mix_time": 10}, "invalid material name", "material name is not valid"},
			{"51 rune name", map[string]any{"id": f.mixUndiscoveredID, "name": longName, "price": 10, "mix_time": 10}, "invalid material name", "material name is not valid"},
			{"name validated before price", map[string]any{"id": f.mixUndiscoveredID, "name": "", "price": -1, "mix_time": 0}, "invalid material name", "material name is not valid"},
			{"negative price", map[string]any{"id": f.mixUndiscoveredID, "name": "x", "price": -1, "mix_time": 10}, "invalid material price", "material price is not valid"},
			{"zero price", map[string]any{"id": f.mixUndiscoveredID, "name": "x", "price": 0, "mix_time": 10}, "invalid material price", "material price is not valid"},
			{"price above maximum", map[string]any{"id": f.mixUndiscoveredID, "name": "x", "price": 1000001, "mix_time": 10}, "invalid material price", "material price is not valid"},
			// water(5)+water(5) at mix_time 10 → max 50; 51 is rejected after recipe/ingredient lookups.
			{"price above recipe maximum", map[string]any{"id": f.mixUndiscoveredID, "name": "x", "price": 51, "mix_time": 10}, "invalid material price", "material price is not valid"},
			{"price validated before mix time", map[string]any{"id": f.mixUndiscoveredID, "name": "x", "price": 1000001, "mix_time": 0}, "invalid material price", "material price is not valid"},
			{"zero mix time", map[string]any{"id": f.mixUndiscoveredID, "name": "x", "price": 10, "mix_time": 0}, "invalid material mix time", "material mix time is not valid"},
			{"mix time above maximum", map[string]any{"id": f.mixUndiscoveredID, "name": "x", "price": 10, "mix_time": 3601}, "invalid material mix time", "material mix time is not valid"},
			{"mix time validated before type", map[string]any{"id": f.mixUndiscoveredID, "name": "x", "price": 10, "mix_time": 0, "type": "plasma"}, "invalid material mix time", "material mix time is not valid"},
			{"invalid material type", map[string]any{"id": f.mixUndiscoveredID, "name": "x", "price": 10, "mix_time": 10, "type": "plasma"}, "invalid material type", "material type must be solid, gas or liquid"},
			{"invalid type validated before logo", map[string]any{"id": f.mixUndiscoveredID, "name": "x", "price": 10, "mix_time": 10, "type": "plasma", "logo": "not-a-grid"}, "invalid material type", "material type must be solid, gas or liquid"},
			{"invalid logo shape", map[string]any{"id": f.mixUndiscoveredID, "name": "x", "price": 10, "mix_time": 10, "logo": "not-a-grid"}, "invalid material logo", "material logo must be a 10x10 grid of #rrggbb colors"},
			{"invalid logo dimensions", map[string]any{"id": f.mixUndiscoveredID, "name": "x", "price": 10, "mix_time": 10, "logo": [][]string{{"#000000"}}}, "invalid material logo", "material logo must be a 10x10 grid of #rrggbb colors"},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				resp, raw := app.patch("/api/mixer/new", tc.body, f.aliceToken)
				requireError(t, resp, raw, http.StatusBadRequest, tc.wantErr, tc.wantMsg)
			})
		}
		if got := app.materialCount(); got != 3 {
			t.Fatalf("material count after rejected namings = %d, want 3", got)
		}
		if got := app.userRow(f.aliceID); got.XP != 0 {
			t.Fatalf("alice XP after rejected namings = %d, want 0", got.XP)
		}
		if _, ok := app.mixRow(f.mixUndiscoveredID); !ok {
			t.Fatalf("rejected namings deleted the mix")
		}
	})

	t.Run("already-named recipe and duplicate name conflict without side effects", func(t *testing.T) {
		app, f := newSeededApp(t)

		// The mud recipe is already named: conflict even for a fresh name and bounded payload.
		resp, raw := app.patch("/api/mixer/new", map[string]any{"id": f.mixReadyID, "name": "mud2", "price": 10, "mix_time": 10}, f.aliceToken)
		requireError(t, resp, raw, http.StatusConflict, "mix already named", "this mix has already been named")
		resp, raw = app.patch("/api/mixer/new", map[string]any{"id": f.mixPendingID, "name": "mud3", "price": 10, "mix_time": 10}, f.aliceToken)
		requireError(t, resp, raw, http.StatusConflict, "mix already named", "this mix has already been named")

		// Duplicate material name (existing raw material "water") via the tx duplicate mapping.
		resp, raw = app.patch("/api/mixer/new", map[string]any{"id": f.mixUndiscoveredID, "name": "water", "price": 10, "mix_time": 10}, f.aliceToken)
		requireError(t, resp, raw, http.StatusConflict, "material name already taken", "a material with this name already exists")

		if got := app.materialCount(); got != 3 {
			t.Fatalf("material count after conflicts = %d, want 3", got)
		}
		if got := app.userRow(f.aliceID); got.XP != 0 || got.Level != 1 {
			t.Fatalf("alice after conflicts = %+v, want xp 0 level 1", got)
		}
		if _, ok := app.mixRow(f.mixUndiscoveredID); !ok {
			t.Fatalf("conflicting naming deleted the mix")
		}
		for _, name := range []string{"mud2", "mud3"} {
			if _, ok := app.materialRowByName(name); ok {
				t.Fatalf("conflicting naming created material %q", name)
			}
		}
	})

	t.Run("success names the recipe awards XP keeps the mix and blocks renaming", func(t *testing.T) {
		app, f := newSeededApp(t)
		resp, raw := app.patch("/api/mixer/new", map[string]any{"id": f.mixUndiscoveredID, "name": "hydrogen", "price": 40, "mix_time": 20}, f.aliceToken)
		requireStatus(t, resp, raw, http.StatusOK)
		requireJSONKeys(t, raw, mixMessageKeys...)
		got := decodeBody[matrixMix](t, raw)
		if got.ID != f.mixUndiscoveredID || got.UserID != f.aliceID || got.FirstIngredientID != f.waterID || got.SecondIngredientID != f.waterID ||
			got.Username != "alice" || got.MaterialName != "hydrogen" ||
			got.FirstIngredientName != "water" || got.SecondIngredientName != "water" ||
			got.Amount != 1 || got.IsNew || got.RemainingSeconds != 0 || got.Message != "material named successfully" {
			t.Fatalf("NewMaterial response = %+v", got)
		}

		// Naming XP: mix_time 20*5 + (water 5 + water 5)/2 = 105 (request price 40 ignored).
		alice := app.userRow(f.aliceID)
		if alice.XP != 105 || alice.Level != 1 || alice.Balance != 500 {
			t.Fatalf("alice after naming = %+v, want xp 105 level 1 balance 500", alice)
		}
		mat, ok := app.materialRowByName("hydrogen")
		if !ok || mat.UserID == nil || *mat.UserID != f.aliceID ||
			mat.FirstIngredientID == nil || *mat.FirstIngredientID != f.waterID ||
			mat.SecondIngredientID == nil || *mat.SecondIngredientID != f.waterID ||
			mat.Price != 40 || mat.MixTime == nil || *mat.MixTime != 20 {
			t.Fatalf("stored material hydrogen = %+v (present=%v), want alice recipe (water, water) price 40 mix_time 20", mat, ok)
		}
		if mat.Type != "solid" || mat.Logo != materialLogoJSON(t, "hydrogen") || mat.SoldCount != 0 {
			t.Fatalf("stored hydrogen defaults = type %q logo %s sold_count %d, want solid/default logo/0", mat.Type, mat.Logo, mat.SoldCount)
		}
		// Naming does not consume the (legacy) mixer and fills meta from the new material.
		if got.MixerID != nil || got.DurationSeconds != 0 || !got.ReadyAt.Equal(got.DateTime.Add(20*time.Second)) {
			t.Fatalf("NewMaterial timing = %+v, want legacy mixer_id null duration 0 ready_at date_time+20s (hydrogen mix_time)", got)
		}
		requireMixMeta(t, got, mat.ID, "hydrogen", "solid", false, 0, 40)
		if got.SuggestedPrice != 0 || got.MaxPrice != 0 {
			t.Fatalf("named NewMaterial price bounds = (%d, %d), want omitted (zero)", got.SuggestedPrice, got.MaxPrice)
		}

		if got := app.materialCount(); got != 4 {
			t.Fatalf("material count after naming = %d, want 4", got)
		}
		if _, ok := app.mixRow(f.mixUndiscoveredID); !ok {
			t.Fatalf("naming consumed/deleted the mix row")
		}
		if inv := app.inventoryAmounts(f.aliceID); len(inv) != 3 || inv[f.waterID] != 10 || inv[f.dirtID] != 4 || inv[f.mudID] != 2 {
			t.Fatalf("naming changed alice inventory: %v", inv)
		}

		// The mixer listing now shows the named material and its meta for that mix.
		resp, raw = app.get("/api/mixer", f.aliceToken)
		requireStatus(t, resp, raw, http.StatusOK)
		foundNamed := false
		for _, m := range decodeBody[matrixMixesResponse](t, raw).Mixes {
			if m.ID == f.mixUndiscoveredID {
				foundNamed = true
				if m.IsNew || m.MaterialName != "hydrogen" {
					t.Fatalf("mixer listing after naming mixUndiscovered = %+v, want is_new false material hydrogen", m)
				}
				requireMixMeta(t, m, mat.ID, "hydrogen", "solid", false, 0, 40)
			}
		}
		if !foundNamed {
			t.Fatalf("mixer listing missing mixUndiscovered after naming")
		}

		// Second naming of the same mix is rejected as already named; no XP/material change.
		resp, raw = app.patch("/api/mixer/new", map[string]any{"id": f.mixUndiscoveredID, "name": "helium", "price": 10, "mix_time": 10}, f.aliceToken)
		requireError(t, resp, raw, http.StatusConflict, "mix already named", "this mix has already been named")
		if _, ok := app.materialRowByName("helium"); ok {
			t.Fatalf("second naming created material helium")
		}
		if got := app.userRow(f.aliceID); got.XP != 105 {
			t.Fatalf("second naming changed alice XP to %d, want 105", got.XP)
		}
	})

	t.Run("50 rune name with minimum price 1 is accepted with default type and logo", func(t *testing.T) {
		app, f := newSeededApp(t)
		name50 := strings.Repeat("n", 50)
		// water(5)+water(5) at mix_time 1 → max 32, suggested 20; XP = 1*5 + 10/2 = 10.
		resp, raw := app.patch("/api/mixer/new", map[string]any{"id": f.mixUndiscoveredID, "name": name50, "price": 1, "mix_time": 1}, f.aliceToken)
		requireStatus(t, resp, raw, http.StatusOK)
		requireJSONKeys(t, raw, mixMessageKeys...)
		got := decodeBody[matrixMix](t, raw)
		if got.MaterialName != name50 || got.Message != "material named successfully" {
			t.Fatalf("50-rune naming response = %+v, want material_name %q", got, name50)
		}
		mat, ok := app.materialRowByName(name50)
		if !ok || mat.Price != 1 || mat.MixTime == nil || *mat.MixTime != 1 {
			t.Fatalf("stored 50-rune material = %+v (present=%v), want price 1 mix_time 1", mat, ok)
		}
		if mat.Type != "solid" || mat.Logo != materialLogoJSON(t, name50) || mat.SoldCount != 0 {
			t.Fatalf("stored 50-rune material defaults = type %q logo %s sold_count %d, want solid/default logo/0", mat.Type, mat.Logo, mat.SoldCount)
		}
		requireMixMeta(t, got, mat.ID, name50, "solid", false, 0, 1)
		if got := app.userRow(f.aliceID); got.XP != 10 || got.Level != 1 {
			t.Fatalf("alice after 50-rune naming = %+v, want XP 10 level 1", got)
		}
	})

	t.Run("price 0 is rejected while newly named materials cannot cost less than 1", func(t *testing.T) {
		app, f := newSeededApp(t)
		resp, raw := app.patch("/api/mixer/new", map[string]any{"id": f.mixUndiscoveredID, "name": "zero_priced", "price": 0, "mix_time": 1}, f.aliceToken)
		requireError(t, resp, raw, http.StatusBadRequest, "invalid material price", "material price is not valid")
		if got := app.materialCount(); got != 3 {
			t.Fatalf("material count after price-0 naming = %d, want 3", got)
		}
		if got := app.userRow(f.aliceID); got.XP != 0 || got.Level != 1 {
			t.Fatalf("alice after price-0 naming = %+v, want XP 0 level 1", got)
		}
		if _, ok := app.mixRow(f.mixUndiscoveredID); !ok {
			t.Fatalf("price-0 naming deleted the mix")
		}
	})

	t.Run("recipe max price boundary with 400 above and 200 at max", func(t *testing.T) {
		app, f := newSeededApp(t)
		// water(5)+water(5) at mix_time 10 → max (10*3)+20 = 50, suggested 40.
		resp, raw := app.patch("/api/mixer/new", map[string]any{"id": f.mixUndiscoveredID, "name": "too_expensive", "price": 51, "mix_time": 10}, f.aliceToken)
		requireError(t, resp, raw, http.StatusBadRequest, "invalid material price", "material price is not valid")
		if _, ok := app.materialRowByName("too_expensive"); ok {
			t.Fatalf("above-max naming created material too_expensive")
		}
		if got := app.userRow(f.aliceID); got.XP != 0 {
			t.Fatalf("alice XP after above-max naming = %d, want 0", got.XP)
		}

		resp, raw = app.patch("/api/mixer/new", map[string]any{"id": f.mixUndiscoveredID, "name": "at_max", "price": 50, "mix_time": 10}, f.aliceToken)
		requireStatus(t, resp, raw, http.StatusOK)
		requireJSONKeys(t, raw, mixMessageKeys...)
		atMax, ok := app.materialRowByName("at_max")
		if !ok {
			t.Fatalf("at_max material missing after boundary naming")
		}
		requireMixMeta(t, decodeBody[matrixMix](t, raw), atMax.ID, "at_max", "solid", false, 0, 50)
		// XP = 10*5 + (5+5)/2 = 55, independent of the chosen price 50.
		if got := app.userRow(f.aliceID); got.XP != 55 || got.Level != 1 {
			t.Fatalf("alice after at-max naming = %+v, want XP 55 level 1", got)
		}
	})

	t.Run("explicit type logo and favorite are stored echoed and favorited", func(t *testing.T) {
		app, f := newSeededApp(t)
		logo := make([][]string, 10)
		for r := range logo {
			logo[r] = make([]string, 10)
			for c := range logo[r] {
				logo[r][c] = "#aabbcc"
			}
		}
		logoRaw, err := json.Marshal(logo)
		if err != nil {
			t.Fatalf("marshal logo: %v", err)
		}
		resp, raw := app.patch("/api/mixer/new", map[string]any{
			"id": f.mixUndiscoveredID, "name": "vapor", "price": 25, "mix_time": 15,
			"type": "gas", "logo": logo, "favorite": true,
		}, f.aliceToken)
		requireStatus(t, resp, raw, http.StatusOK)
		requireJSONKeys(t, raw, mixMessageKeys...)
		got := decodeBody[matrixMix](t, raw)
		mat, ok := app.materialRowByName("vapor")
		if !ok {
			t.Fatalf("explicit type/logo naming did not create material vapor")
		}
		if mat.Type != "gas" || mat.Logo != string(logoRaw) {
			t.Fatalf("stored vapor type/logo = %q / %s, want gas / %s", mat.Type, mat.Logo, logoRaw)
		}
		if got.MaterialType != "gas" || string(got.MaterialLogo) != string(logoRaw) || !got.Favorite || got.MaterialID != mat.ID ||
			got.SoldCount != 0 || got.MaterialPrice != 25 || got.SuggestedPrice != 0 || got.MaxPrice != 0 {
			t.Fatalf("vapor response meta = type %q logo %s favorite %v material_id %d material_price %d, want gas/custom logo/favorite true/id %d/price 25/no bounds",
				got.MaterialType, got.MaterialLogo, got.Favorite, got.MaterialID, got.MaterialPrice, mat.ID)
		}

		// The creator's favorite row was written for the new material.
		var favRows int64
		if err := app.db.DB().Table("material_favorites").
			Where("user_id = ? AND material_id = ?", f.aliceID, mat.ID).Count(&favRows).Error; err != nil {
			t.Fatalf("count favorite rows: %v", err)
		}
		if favRows != 1 {
			t.Fatalf("favorite rows for vapor = %d, want 1", favRows)
		}

		// The formerly undiscovered water+water mix now resolves to vapor with
		// the requester's favorite flag set.
		resp, raw = app.get("/api/mixer", f.aliceToken)
		requireStatus(t, resp, raw, http.StatusOK)
		foundVapor := false
		for _, m := range decodeBody[matrixMixesResponse](t, raw).Mixes {
			if m.ID == f.mixUndiscoveredID {
				foundVapor = true
				if m.IsNew || m.MaterialName != "vapor" || m.MaterialID != mat.ID || m.MaterialType != "gas" ||
					string(m.MaterialLogo) != string(logoRaw) || !m.Favorite || m.SoldCount != 0 {
					t.Fatalf("mix after naming = %+v, want named vapor mix with gas/custom logo/favorite true", m)
				}
			}
		}
		if !foundVapor {
			t.Fatalf("mixer listing missing mixUndiscovered after naming")
		}
	})
}
