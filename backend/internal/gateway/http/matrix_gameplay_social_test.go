package httpserver_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"
)

type gmxFavoriteResp struct {
	MaterialID uint   `json:"material_id"`
	Favorite   bool   `json:"favorite"`
	Message    string `json:"message"`
}

type gmxEvent struct {
	ID             uint            `json:"id"`
	MaterialID     uint            `json:"material_id"`
	MaterialName   string          `json:"material_name"`
	MaterialType   string          `json:"material_type"`
	MaterialLogo   json.RawMessage `json:"material_logo"`
	Favorite       bool            `json:"favorite"`
	SoldCount      int             `json:"sold_count"`
	MaterialPrice  int             `json:"material_price"`
	Amount         int             `json:"amount"`
	Price          int             `json:"price"`
	MarketID       uint            `json:"market_id"`
	CreatedAt      time.Time       `json:"created_at"`
	AcknowledgedAt *time.Time      `json:"acknowledged_at"`
}

type gmxEventsResponse struct {
	Events []gmxEvent `json:"events"`
}

type gmxAckResp struct {
	Message        string    `json:"message"`
	ID             uint      `json:"id"`
	AcknowledgedAt time.Time `json:"acknowledged_at"`
}

var gmxEventKeys = []string{
	"acknowledged_at", "amount", "created_at", "favorite", "id", "market_id",
	"material_id", "material_logo", "material_name", "material_price", "material_type", "price", "sold_count",
}

func gmxGetEvents(t *testing.T, app *testApp, path, token string) gmxEventsResponse {
	t.Helper()
	resp, raw := app.get(path, token)
	requireStatus(t, resp, raw, http.StatusOK)
	requireJSONKeys(t, raw, "events")
	return decodeBody[gmxEventsResponse](t, raw)
}

func TestGameplayMatrixFavorites(t *testing.T) {
	t.Run("add remove idempotent envelopes errors and auth", func(t *testing.T) {
		app, f := newSeededApp(t)
		path := fmt.Sprintf("/api/materials/%d/favorite", f.mudID)

		resp, raw := gmxNoBody(app, http.MethodPut, path, f.aliceToken)
		requireStatus(t, resp, raw, http.StatusOK)
		requireJSONKeys(t, raw, "material_id", "favorite", "message")
		got := decodeBody[gmxFavoriteResp](t, raw)
		if got != (gmxFavoriteResp{MaterialID: f.mudID, Favorite: true, Message: "favorite added successfully"}) {
			t.Fatalf("PUT favorite = %+v, want added envelope", got)
		}
		// Repeat PUT is idempotent and writes no duplicate row.
		resp, raw = gmxNoBody(app, http.MethodPut, path, f.aliceToken)
		requireStatus(t, resp, raw, http.StatusOK)
		if got := decodeBody[gmxFavoriteResp](t, raw); got != (gmxFavoriteResp{MaterialID: f.mudID, Favorite: true, Message: "favorite added successfully"}) {
			t.Fatalf("repeat PUT favorite = %+v, want same envelope", got)
		}
		if n := gmxCountTable(t, app, "material_favorites", "user_id = ? AND material_id = ?", f.aliceID, f.mudID); n != 1 {
			t.Fatalf("favorite rows after repeat PUT = %d, want 1", n)
		}

		resp, raw = gmxNoBody(app, http.MethodDelete, path, f.aliceToken)
		requireStatus(t, resp, raw, http.StatusOK)
		requireJSONKeys(t, raw, "material_id", "favorite", "message")
		if got := decodeBody[gmxFavoriteResp](t, raw); got != (gmxFavoriteResp{MaterialID: f.mudID, Favorite: false, Message: "favorite removed successfully"}) {
			t.Fatalf("DELETE favorite = %+v, want removed envelope", got)
		}
		resp, raw = gmxNoBody(app, http.MethodDelete, path, f.aliceToken)
		requireStatus(t, resp, raw, http.StatusOK)
		if got := decodeBody[gmxFavoriteResp](t, raw); got != (gmxFavoriteResp{MaterialID: f.mudID, Favorite: false, Message: "favorite removed successfully"}) {
			t.Fatalf("repeat DELETE favorite = %+v, want same envelope", got)
		}
		if n := gmxCountTable(t, app, "material_favorites", "user_id = ? AND material_id = ?", f.aliceID, f.mudID); n != 0 {
			t.Fatalf("favorite rows after DELETE = %d, want 0", n)
		}

		// Missing material -> 404 on both methods.
		resp, raw = gmxNoBody(app, http.MethodPut, "/api/materials/999999/favorite", f.aliceToken)
		requireError(t, resp, raw, http.StatusNotFound, "material not found", "material not found")
		resp, raw = gmxNoBody(app, http.MethodDelete, "/api/materials/999999/favorite", f.aliceToken)
		requireError(t, resp, raw, http.StatusNotFound, "material not found", "material not found")

		// Invalid ids -> 400 on both methods.
		for _, id := range []string{"abc", "0", "-1", "1.5"} {
			for _, method := range []string{http.MethodPut, http.MethodDelete} {
				resp, raw := gmxNoBody(app, method, "/api/materials/"+id+"/favorite", f.aliceToken)
				requireError(t, resp, raw, http.StatusBadRequest, "invalid material id", "material id must be a positive number")
			}
		}

		// Body is ignored (no binding): malformed body still succeeds.
		resp, raw = app.do(http.MethodPut, path, strings.NewReader(`{"not":`), map[string]string{
			"Content-Type": "application/json", "Authorization": "Bearer " + f.aliceToken,
		})
		requireStatus(t, resp, raw, http.StatusOK)

		// Missing token -> 401 on both methods.
		resp, raw = gmxNoBody(app, http.MethodPut, path, "")
		requireError(t, resp, raw, http.StatusUnauthorized, "missing token", "authorization token is required")
		resp, raw = gmxNoBody(app, http.MethodDelete, path, "")
		requireError(t, resp, raw, http.StatusUnauthorized, "missing token", "authorization token is required")
	})

	t.Run("cross-user isolation across inventory market and mixer responses", func(t *testing.T) {
		app, f := newSeededApp(t)
		mudPath := fmt.Sprintf("/api/materials/%d/favorite", f.mudID)
		resp, raw := gmxNoBody(app, http.MethodPut, mudPath, f.aliceToken)
		requireStatus(t, resp, raw, http.StatusOK)

		inventoryFavorite := func(t *testing.T, token string, materialID uint) (bool, bool) {
			t.Helper()
			resp, raw := app.get("/api/inventory/export", token)
			requireStatus(t, resp, raw, http.StatusOK)
			exp := decodeBody[gmxInvExport](t, raw)
			for _, item := range exp.InventoryList {
				if item.MaterialID == materialID {
					return item.Favorite, true
				}
			}
			return false, false
		}
		marketFavorite := func(t *testing.T, token string, materialID uint) map[uint]bool {
			t.Helper()
			resp, raw := app.get("/api/market/export", token)
			requireStatus(t, resp, raw, http.StatusOK)
			out := make(map[uint]bool)
			for _, item := range decodeBody[gmxMarketExport](t, raw).MarketList {
				if item.MaterialID == materialID {
					out[item.ID] = item.Favorite
				}
			}
			if len(out) == 0 {
				t.Fatalf("market export missing rows for material %d", materialID)
			}
			return out
		}
		mixerFavorite := func(t *testing.T, token string, mixID uint) bool {
			t.Helper()
			resp, raw := app.get("/api/mixer", token)
			requireStatus(t, resp, raw, http.StatusOK)
			for _, m := range decodeBody[gmxMixesResponse](t, raw).Mixes {
				if m.ID == mixID {
					if m.MaterialName != "mud" {
						t.Fatalf("mix %d material = %q, want mud", mixID, m.MaterialName)
					}
					return m.Favorite
				}
			}
			t.Fatalf("mix %d missing from GET /api/mixer", mixID)
			return false
		}

		if fav, ok := inventoryFavorite(t, f.aliceToken, f.mudID); !ok || !fav {
			t.Fatalf("alice inventory mud favorite = %v (present=%v), want true", fav, ok)
		}
		if fav, ok := inventoryFavorite(t, f.bobToken, f.mudID); !ok || fav {
			t.Fatalf("bob inventory mud favorite = %v (present=%v), want false", fav, ok)
		}
		for id, fav := range marketFavorite(t, f.aliceToken, f.mudID) {
			if !fav {
				t.Fatalf("alice market mud row %d favorite = false, want true", id)
			}
		}
		for id, fav := range marketFavorite(t, f.bobToken, f.mudID) {
			if fav {
				t.Fatalf("bob market mud row %d favorite = true, want false", id)
			}
		}
		for id, fav := range marketFavorite(t, f.carolToken, f.mudID) {
			if fav {
				t.Fatalf("carol market mud row %d favorite = true, want false", id)
			}
		}
		if !mixerFavorite(t, f.aliceToken, f.mixReadyID) {
			t.Fatalf("alice mixer mud mix favorite = false, want true")
		}
		if mixerFavorite(t, f.bobToken, f.mixBobID) {
			t.Fatalf("bob mixer mud mix favorite = true, want false")
		}

		// Bob favorites mud independently; alice removes her favorite.
		resp, raw = gmxNoBody(app, http.MethodPut, mudPath, f.bobToken)
		requireStatus(t, resp, raw, http.StatusOK)
		resp, raw = gmxNoBody(app, http.MethodDelete, mudPath, f.aliceToken)
		requireStatus(t, resp, raw, http.StatusOK)

		if fav, _ := inventoryFavorite(t, f.aliceToken, f.mudID); fav {
			t.Fatalf("alice inventory mud favorite = true after DELETE, want false")
		}
		if fav, _ := inventoryFavorite(t, f.bobToken, f.mudID); !fav {
			t.Fatalf("bob inventory mud favorite = false after own PUT, want true")
		}
		for id, fav := range marketFavorite(t, f.bobToken, f.mudID) {
			if !fav {
				t.Fatalf("bob market mud row %d favorite = false, want true", id)
			}
		}
		for id, fav := range marketFavorite(t, f.aliceToken, f.mudID) {
			if fav {
				t.Fatalf("alice market mud row %d favorite = true after DELETE, want false", id)
			}
		}
		if mixerFavorite(t, f.bobToken, f.mixBobID) != true {
			t.Fatalf("bob mixer mud mix favorite = false after PUT, want true")
		}
		if mixerFavorite(t, f.aliceToken, f.mixReadyID) != false {
			t.Fatalf("alice mixer mud mix favorite = true after DELETE, want false")
		}

		// Carol can favorite a material she does not own; only her market view changes.
		resp, raw = gmxNoBody(app, http.MethodPut, mudPath, f.carolToken)
		requireStatus(t, resp, raw, http.StatusOK)
		for id, fav := range marketFavorite(t, f.carolToken, f.mudID) {
			if !fav {
				t.Fatalf("carol market mud row %d favorite = false, want true", id)
			}
		}
		for id, fav := range marketFavorite(t, f.aliceToken, f.mudID) {
			if fav {
				t.Fatalf("alice market mud row %d favorite = true after carol PUT, want false", id)
			}
		}
		if n := gmxCountTable(t, app, "material_favorites", "user_id = ? AND material_id = ?", f.bobID, f.mudID); n != 1 {
			t.Fatalf("bob favorite rows = %d, want 1", n)
		}
		if n := gmxCountTable(t, app, "material_favorites", "user_id = ? AND material_id = ?", f.carolID, f.mudID); n != 1 {
			t.Fatalf("carol favorite rows = %d, want 1", n)
		}
		if n := gmxCountTable(t, app, "material_favorites", "user_id = ? AND material_id = ?", f.aliceID, f.mudID); n != 0 {
			t.Fatalf("alice favorite rows = %d, want 0", n)
		}
	})

	t.Run("CORS preflight allows PUT and DELETE", func(t *testing.T) {
		app := newTestApp(t)
		for _, method := range []string{http.MethodPut, http.MethodDelete} {
			resp, raw := app.do(http.MethodOptions, "/api/materials/1/favorite", nil, map[string]string{
				"Origin":                         testAllowedOrigin,
				"Access-Control-Request-Method":  method,
				"Access-Control-Request-Headers": "Authorization, Content-Type",
			})
			requireStatus(t, resp, raw, http.StatusNoContent)
			if len(raw) != 0 {
				t.Fatalf("%s preflight body = %q, want empty", method, raw)
			}
			if got := resp.Header.Get("Access-Control-Allow-Methods"); got != "GET, POST, PATCH, PUT, DELETE, OPTIONS" {
				t.Fatalf("%s preflight Allow-Methods = %q", method, got)
			}
			if got := resp.Header.Get("Access-Control-Allow-Origin"); got != testAllowedOrigin {
				t.Fatalf("%s preflight ACAO = %q, want %q", method, got, testAllowedOrigin)
			}
			if got := resp.Header.Get("Access-Control-Allow-Headers"); got != "Authorization, Content-Type" {
				t.Fatalf("%s preflight Allow-Headers = %q", method, got)
			}
		}
	})
}

func TestGameplayMatrixRobotEvents(t *testing.T) {
	app, f := newSeededApp(t)

	// Empty list -> events null (default and include_acknowledged).
	resp, raw := app.get("/api/robot-events", f.aliceToken)
	requireStatus(t, resp, raw, http.StatusOK)
	requireExactBody(t, raw, `{"events":null}`)
	resp, raw = app.get("/api/robot-events?include_acknowledged=true", f.aliceToken)
	requireStatus(t, resp, raw, http.StatusOK)
	requireExactBody(t, raw, `{"events":null}`)

	buyer := app.insertCheapUser("evbuyer", 1000)
	buyerToken := app.tokenFor(buyer)
	resp, raw = gmxNoBody(app, http.MethodPut, fmt.Sprintf("/api/materials/%d/favorite", f.mudID), buyerToken)
	requireStatus(t, resp, raw, http.StatusOK)

	// Sold-out player listing creates exactly one event for the seller (alice).
	resp, raw = app.post("/api/market/buy", map[string]any{"market_id": f.aliceMudID, "amount": 3}, buyerToken)
	requireStatus(t, resp, raw, http.StatusOK)
	requireBuyResponse(t, raw, f.mudID, 3, 3, true)
	if n := gmxCountTable(t, app, "robot_events", ""); n != 1 {
		t.Fatalf("robot_events after sold-out player buy = %d, want 1", n)
	}

	resp, raw = app.get("/api/robot-events", f.aliceToken)
	requireStatus(t, resp, raw, http.StatusOK)
	requireJSONKeys(t, raw, "events")
	requireJSONKeys(t, firstListElement(t, raw, "events"), gmxEventKeys...)
	first := decodeBody[gmxEventsResponse](t, raw).Events
	if len(first) != 1 {
		t.Fatalf("alice events len = %d, want 1", len(first))
	}
	ev1 := first[0]
	if ev1.ID == 0 || ev1.MaterialID != f.mudID || ev1.MaterialName != "mud" || ev1.MaterialType != "solid" ||
		string(ev1.MaterialLogo) != materialLogoJSON(t, "mud") || ev1.Favorite || ev1.SoldCount != 3 ||
		ev1.MaterialPrice != 100 || ev1.Amount != 3 || ev1.Price != 100 || ev1.MarketID != f.aliceMudID ||
		ev1.CreatedAt.IsZero() || ev1.AcknowledgedAt != nil {
		t.Fatalf("event 1 = %+v, want mud sold-out event amount 3 price 100 market %d sold_count 3 favorite false unacked", ev1, f.aliceMudID)
	}

	// Other user's default and include lists ignore alice's event; ack -> 404.
	resp, raw = app.get("/api/robot-events", f.bobToken)
	requireStatus(t, resp, raw, http.StatusOK)
	requireExactBody(t, raw, `{"events":null}`)
	resp, raw = app.get("/api/robot-events?include_acknowledged=true", f.bobToken)
	requireStatus(t, resp, raw, http.StatusOK)
	requireExactBody(t, raw, `{"events":null}`)
	resp, raw = gmxNoBody(app, http.MethodPatch, fmt.Sprintf("/api/robot-events/%d/ack", ev1.ID), f.bobToken)
	requireError(t, resp, raw, http.StatusNotFound, "robot event not found", "robot event not found")
	if events := gmxGetEvents(t, app, "/api/robot-events", f.aliceToken).Events; len(events) != 1 || events[0].AcknowledgedAt != nil {
		t.Fatalf("alice event changed by bob ack: %+v", events)
	}

	// Alice favorites mud: her event meta favorite flips true (requester-specific).
	resp, raw = gmxNoBody(app, http.MethodPut, fmt.Sprintf("/api/materials/%d/favorite", f.mudID), f.aliceToken)
	requireStatus(t, resp, raw, http.StatusOK)
	if events := gmxGetEvents(t, app, "/api/robot-events", f.aliceToken).Events; len(events) != 1 || !events[0].Favorite || events[0].SoldCount != 3 {
		t.Fatalf("alice event after favorite = %+v, want favorite true sold_count 3", events)
	}

	// Second event: alice lists dirt, buyer empties it.
	resp, raw = app.post("/api/market/set-for-sell", map[string]any{"material_id": f.dirtID, "amount": 2}, f.aliceToken)
	requireStatus(t, resp, raw, http.StatusOK)
	dirtListing, ok := app.marketRowFor(f.aliceID, f.dirtID)
	if !ok || dirtListing.Amount != 2 {
		t.Fatalf("alice dirt listing = %+v (present=%v), want amount 2", dirtListing, ok)
	}
	resp, raw = app.post("/api/market/buy", map[string]any{"market_id": dirtListing.ID, "amount": 2}, buyerToken)
	requireStatus(t, resp, raw, http.StatusOK)
	requireBuyResponse(t, raw, f.dirtID, 2, 2, false)
	if n := gmxCountTable(t, app, "robot_events", ""); n != 2 {
		t.Fatalf("robot_events after second sold-out buy = %d, want 2", n)
	}

	// Partial sale creates no event; sold_count meta reflects the material row.
	resp, raw = app.post("/api/market/set-for-sell", map[string]any{"material_id": f.mudID, "amount": 2}, f.aliceToken)
	requireStatus(t, resp, raw, http.StatusOK)
	mudListing, ok := app.marketRowFor(f.aliceID, f.mudID)
	if !ok || mudListing.Amount != 2 {
		t.Fatalf("alice mud listing = %+v (present=%v), want amount 2", mudListing, ok)
	}
	resp, raw = app.post("/api/market/buy", map[string]any{"market_id": mudListing.ID, "amount": 1}, buyerToken)
	requireStatus(t, resp, raw, http.StatusOK)
	requireBuyResponse(t, raw, f.mudID, 1, 4, true)
	if n := gmxCountTable(t, app, "robot_events", ""); n != 2 {
		t.Fatalf("robot_events after partial buy = %d, want 2 (no event)", n)
	}

	events := gmxGetEvents(t, app, "/api/robot-events", f.aliceToken).Events
	if len(events) != 2 || events[0].ID >= events[1].ID {
		t.Fatalf("alice events = %+v, want 2 ordered by id asc", events)
	}
	ev1, ev2 := events[0], events[1]
	if ev1.MaterialID != f.mudID || !ev1.Favorite || ev1.SoldCount != 4 || ev1.AcknowledgedAt != nil {
		t.Fatalf("event 1 after partial buy = %+v, want mud favorite true sold_count 4 unacked", ev1)
	}
	if ev2.ID == ev1.ID || ev2.MaterialID != f.dirtID || ev2.MaterialName != "dirt" || ev2.MaterialType != "solid" ||
		string(ev2.MaterialLogo) != materialLogoJSON(t, "dirt") || ev2.Favorite || ev2.SoldCount != 2 ||
		ev2.MaterialPrice != 15 || ev2.Amount != 2 || ev2.Price != 15 || ev2.MarketID != dirtListing.ID || ev2.CreatedAt.IsZero() || ev2.AcknowledgedAt != nil {
		t.Fatalf("event 2 = %+v, want dirt event amount 2 price 15 market %d sold_count 2", ev2, dirtListing.ID)
	}

	// Ack event 1: response envelope, idempotent timestamp, default filter.
	resp, raw = gmxNoBody(app, http.MethodPatch, fmt.Sprintf("/api/robot-events/%d/ack", ev1.ID), f.aliceToken)
	requireStatus(t, resp, raw, http.StatusOK)
	requireJSONKeys(t, raw, "message", "id", "acknowledged_at")
	ack1 := decodeBody[gmxAckResp](t, raw)
	if ack1.Message != "robot event acknowledged" || ack1.ID != ev1.ID || ack1.AcknowledgedAt.IsZero() {
		t.Fatalf("ack response = %+v, want message, id %d, acknowledged_at set", ack1, ev1.ID)
	}
	if n := gmxCountTable(t, app, "robot_events", "id = ? AND acknowledged_at IS NOT NULL", ev1.ID); n != 1 {
		t.Fatalf("acked event row not persisted")
	}
	resp, raw = gmxNoBody(app, http.MethodPatch, fmt.Sprintf("/api/robot-events/%d/ack", ev1.ID), f.aliceToken)
	requireStatus(t, resp, raw, http.StatusOK)
	requireJSONKeys(t, raw, "message", "id", "acknowledged_at")
	ack1Repeat := decodeBody[gmxAckResp](t, raw)
	if ack1Repeat.ID != ev1.ID || ack1Repeat.Message != "robot event acknowledged" || !ack1Repeat.AcknowledgedAt.Equal(ack1.AcknowledgedAt) {
		t.Fatalf("repeat ack = %+v, want same timestamp %v (first %+v)", ack1Repeat, ack1.AcknowledgedAt, ack1)
	}

	resp, raw = app.get("/api/robot-events", f.aliceToken)
	requireStatus(t, resp, raw, http.StatusOK)
	defaultList := decodeBody[gmxEventsResponse](t, raw).Events
	if len(defaultList) != 1 || defaultList[0].ID != ev2.ID || defaultList[0].AcknowledgedAt != nil {
		t.Fatalf("default list after ack = %+v, want only unacked event %d", defaultList, ev2.ID)
	}

	// include_acknowledged=true (and trimmed/case variants) shows both; false-y values hide acked.
	for _, query := range []string{"?include_acknowledged=true", "?include_acknowledged=TRUE", "?include_acknowledged=%20TrUe%20"} {
		all := gmxGetEvents(t, app, "/api/robot-events"+query, f.aliceToken).Events
		if len(all) != 2 || all[0].ID != ev1.ID || all[1].ID != ev2.ID {
			t.Fatalf("include list %s = %+v, want both events id asc", query, all)
		}
		if all[0].AcknowledgedAt == nil || !all[0].AcknowledgedAt.Equal(ack1.AcknowledgedAt) || all[1].AcknowledgedAt != nil {
			t.Fatalf("include list %s ack fields = %+v / %+v", query, all[0].AcknowledgedAt, all[1].AcknowledgedAt)
		}
	}
	for _, query := range []string{"", "?include_acknowledged=false", "?include_acknowledged=1", "?include_acknowledged=yes", "?include_acknowledged=truee"} {
		list := gmxGetEvents(t, app, "/api/robot-events"+query, f.aliceToken).Events
		if len(list) != 1 || list[0].ID != ev2.ID {
			t.Fatalf("default list %q = %+v, want only unacked event %d", query, list, ev2.ID)
		}
	}

	// Bob still cannot ack alice's event 2; alice acks it, default list becomes null.
	resp, raw = gmxNoBody(app, http.MethodPatch, fmt.Sprintf("/api/robot-events/%d/ack", ev2.ID), f.bobToken)
	requireError(t, resp, raw, http.StatusNotFound, "robot event not found", "robot event not found")
	if list := gmxGetEvents(t, app, "/api/robot-events", f.aliceToken).Events; len(list) != 1 || list[0].ID != ev2.ID {
		t.Fatalf("alice unacked list changed by bob ack attempt: %+v", list)
	}
	resp, raw = gmxNoBody(app, http.MethodPatch, fmt.Sprintf("/api/robot-events/%d/ack", ev2.ID), f.aliceToken)
	requireStatus(t, resp, raw, http.StatusOK)
	ack2 := decodeBody[gmxAckResp](t, raw)
	if ack2.ID != ev2.ID || ack2.AcknowledgedAt.IsZero() {
		t.Fatalf("ack 2 = %+v, want id %d with timestamp", ack2, ev2.ID)
	}
	resp, raw = app.get("/api/robot-events", f.aliceToken)
	requireStatus(t, resp, raw, http.StatusOK)
	requireExactBody(t, raw, `{"events":null}`)
	all := gmxGetEvents(t, app, "/api/robot-events?include_acknowledged=true", f.aliceToken).Events
	if len(all) != 2 || all[0].AcknowledgedAt == nil || all[1].AcknowledgedAt == nil ||
		!all[0].AcknowledgedAt.Equal(ack1.AcknowledgedAt) || !all[1].AcknowledgedAt.Equal(ack2.AcknowledgedAt) {
		t.Fatalf("include list after both acks = %+v, want both acked with stored timestamps", all)
	}

	// Missing and invalid event ids.
	resp, raw = gmxNoBody(app, http.MethodPatch, "/api/robot-events/999999/ack", f.aliceToken)
	requireError(t, resp, raw, http.StatusNotFound, "robot event not found", "robot event not found")
	for _, id := range []string{"abc", "0", "-1", "1.5"} {
		resp, raw := gmxNoBody(app, http.MethodPatch, "/api/robot-events/"+id+"/ack", f.aliceToken)
		requireError(t, resp, raw, http.StatusBadRequest, "invalid event id", "event id must be a positive number")
	}

	// Missing material row on an event propagates 404 material not found.
	app2 := newTestApp(t)
	uid, token := app2.registerAndLogin("ghostevent", "password123")
	gmxExec(t, app2, "INSERT INTO robot_events (user_id, material_id, market_id, amount, price, created_at) VALUES (?, ?, ?, ?, ?, ?)",
		uid, 999999, 1, 1, 10, time.Now())
	resp, raw = app2.get("/api/robot-events", token)
	requireError(t, resp, raw, http.StatusNotFound, "material not found", "material not found")
}

func TestGameplayMatrixNewRoutesAuth(t *testing.T) {
	app := newTestApp(t)
	routes := []struct {
		method string
		path   string
	}{
		{http.MethodGet, "/api/inventory/export"},
		{http.MethodPost, "/api/inventory/shelves"},
		{http.MethodPost, "/api/inventory/slots/1/upgrade"},
		{http.MethodGet, "/api/market/export"},
		{http.MethodPost, "/api/market/buy"},
		{http.MethodPost, "/api/market/set-for-sell"},
		{http.MethodPost, "/api/market/expand"},
		{http.MethodGet, "/api/mixer"},
		{http.MethodPost, "/api/mixer"},
		{http.MethodPost, "/api/mixer/check"},
		{http.MethodPatch, "/api/mixer"},
		{http.MethodPatch, "/api/mixer/new"},
		{http.MethodGet, "/api/mixers"},
		{http.MethodPost, "/api/mixers/slots"},
		{http.MethodPost, "/api/mixers/1/upgrade"},
		{http.MethodPut, "/api/materials/1/favorite"},
		{http.MethodDelete, "/api/materials/1/favorite"},
		{http.MethodGet, "/api/robot-events"},
		{http.MethodPatch, "/api/robot-events/1/ack"},
	}
	for _, rt := range routes {
		t.Run(rt.method+" "+rt.path, func(t *testing.T) {
			resp, raw := app.do(rt.method, rt.path, nil, nil)
			requireError(t, resp, raw, http.StatusUnauthorized, errMissingToken, msgMissingToken)
		})
	}
}
