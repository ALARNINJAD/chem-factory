package httpserver_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"reflect"
	"testing"
	"time"
)

type matrixMarketResponse struct {
	MarketSlotsUsed     int                `json:"market_slots_used"`
	MarketSlotsTotal    int                `json:"market_slots_total"`
	MarketExpansionCost *int               `json:"market_expansion_cost"`
	MarketList          []matrixMarketItem `json:"market_list"`
}

type matrixMarketItem struct {
	ID            uint            `json:"id"`
	UserID        uint            `json:"user_id"`
	MaterialID    uint            `json:"material_id"`
	Username      string          `json:"username"`
	MaterialName  string          `json:"material_name"`
	Amount        int             `json:"amount"`
	Price         int             `json:"price"`
	DateTime      time.Time       `json:"date_time"`
	MaterialType  string          `json:"material_type"`
	MaterialLogo  json.RawMessage `json:"material_logo"`
	Favorite      bool            `json:"favorite"`
	SoldCount     int             `json:"sold_count"`
	MaterialPrice int             `json:"material_price"`
}

const marketAmountMessage = "amount must be between 1 and 10"

func TestMatrixMarketExport(t *testing.T) {
	t.Run("empty market serializes as null with slot metadata", func(t *testing.T) {
		app := newTestApp(t)
		_, token := app.registerAndLogin("empty", "password123")
		resp, raw := app.get("/api/market/export", token)
		requireStatus(t, resp, raw, http.StatusOK)
		requireExactBody(t, raw, `{"market_slots_used":0,"market_slots_total":10,"market_expansion_cost":500,"market_list":null}`)
		requireJSONKeys(t, raw, "market_slots_used", "market_slots_total", "market_expansion_cost", "market_list")
	})

	t.Run("rows carry seller username material name price and meta", func(t *testing.T) {
		app, f := newSeededApp(t)
		resp, raw := app.get("/api/market/export", f.aliceToken)
		requireStatus(t, resp, raw, http.StatusOK)
		requireJSONKeys(t, raw, "market_slots_used", "market_slots_total", "market_expansion_cost", "market_list")
		requireJSONKeys(t, firstListElement(t, raw, "market_list"),
			"id", "user_id", "material_id", "username", "material_name", "amount", "price", "date_time",
			"material_type", "material_logo", "favorite", "sold_count", "material_price")

		export := decodeBody[matrixMarketResponse](t, raw)
		// Alice owns one listing (aliceMud); admin rows never count toward usage.
		if export.MarketSlotsUsed != 1 || export.MarketSlotsTotal != 10 ||
			export.MarketExpansionCost == nil || *export.MarketExpansionCost != 500 {
			t.Fatalf("alice market metadata = used %d total %d expansion %v, want used 1 total 10 expansion 500",
				export.MarketSlotsUsed, export.MarketSlotsTotal, export.MarketExpansionCost)
		}

		list := export.MarketList
		if len(list) != 4 {
			t.Fatalf("market list has %d rows, want 4: %+v", len(list), list)
		}
		byID := make(map[uint]matrixMarketItem, len(list))
		for _, item := range list {
			if item.DateTime.IsZero() {
				t.Fatalf("market row has zero date_time: %+v", item)
			}
			byID[item.ID] = item
		}
		want := []matrixMarketItem{
			{ID: f.adminWaterID, UserID: 0, MaterialID: f.waterID, Username: "", MaterialName: "water", Amount: 5, Price: 5,
				MaterialType: "liquid", MaterialLogo: json.RawMessage(materialLogoJSON(t, "water")), Favorite: false, SoldCount: 0, MaterialPrice: 5},
			{ID: f.aliceMudID, UserID: f.aliceID, MaterialID: f.mudID, Username: "alice", MaterialName: "mud", Amount: 3, Price: 100,
				MaterialType: "solid", MaterialLogo: json.RawMessage(materialLogoJSON(t, "mud")), Favorite: false, SoldCount: 0, MaterialPrice: 100},
			{ID: f.bobMudID, UserID: f.bobID, MaterialID: f.mudID, Username: "bob", MaterialName: "mud", Amount: 2, Price: 100,
				MaterialType: "solid", MaterialLogo: json.RawMessage(materialLogoJSON(t, "mud")), Favorite: false, SoldCount: 0, MaterialPrice: 100},
			{ID: f.carolWaterID, UserID: f.carolID, MaterialID: f.waterID, Username: "carol", MaterialName: "water", Amount: 1, Price: 5,
				MaterialType: "liquid", MaterialLogo: json.RawMessage(materialLogoJSON(t, "water")), Favorite: false, SoldCount: 0, MaterialPrice: 5},
		}
		for _, w := range want {
			got, ok := byID[w.ID]
			if !ok {
				t.Fatalf("market export missing row id %d", w.ID)
			}
			got.DateTime = time.Time{}
			if !reflect.DeepEqual(got, w) {
				t.Fatalf("market row = %+v, want %+v", got, w)
			}
		}
	})
}

func TestMatrixBuyValidation(t *testing.T) {
	app, f := newSeededApp(t)
	cases := []struct {
		name    string
		token   string
		body    any
		status  int
		wantErr string
		wantMsg string
	}{
		{"zero market id", f.bobToken, map[string]any{"market_id": 0, "amount": 1}, 400, "invalid market id", "market id must be a positive number"},
		{"missing fields", f.bobToken, map[string]any{}, 400, "invalid market id", "market id must be a positive number"},
		{"market id validated before amount", f.bobToken, map[string]any{"market_id": 0, "amount": 0}, 400, "invalid market id", "market id must be a positive number"},
		{"zero amount", f.bobToken, map[string]any{"market_id": f.aliceMudID, "amount": 0}, 400, "invalid market amount", marketAmountMessage},
		{"negative amount", f.bobToken, map[string]any{"market_id": f.aliceMudID, "amount": -1}, 400, "invalid market amount", marketAmountMessage},
		{"amount above maximum", f.bobToken, map[string]any{"market_id": f.aliceMudID, "amount": 11}, 400, "invalid market amount", marketAmountMessage},
		{"old upper bound rejected", f.bobToken, map[string]any{"market_id": f.aliceMudID, "amount": 1000000}, 400, "invalid market amount", marketAmountMessage},
		{"ancient upper bound rejected", f.bobToken, map[string]any{"market_id": f.aliceMudID, "amount": 1000001}, 400, "invalid market amount", marketAmountMessage},
		{"amount validated before market lookup", f.bobToken, map[string]any{"market_id": 999999, "amount": 0}, 400, "invalid market amount", marketAmountMessage},
		{"nonexistent market", f.bobToken, map[string]any{"market_id": 999999, "amount": 1}, 404, "market not found", "market listing not found"},
		{"self-buy beats insufficient items", f.aliceToken, map[string]any{"market_id": f.aliceMudID, "amount": 10}, 409, "cannot buy own item", "you cannot buy your own item"},
		{"self-buy", f.aliceToken, map[string]any{"market_id": f.aliceMudID, "amount": 1}, 409, "cannot buy own item", "you cannot buy your own item"},
		{"amount exceeds listing", f.bobToken, map[string]any{"market_id": f.aliceMudID, "amount": 4}, 409, "insufficient items", "not enough items"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			resp, raw := app.post("/api/market/buy", tc.body, tc.token)
			requireError(t, resp, raw, tc.status, tc.wantErr, tc.wantMsg)
		})
	}

	// Negative-amount exploit closure: rejected buys leave balances, inventory and listing untouched.
	resp, raw := app.post("/api/market/buy", map[string]any{"market_id": f.aliceMudID, "amount": -5}, f.bobToken)
	requireError(t, resp, raw, http.StatusBadRequest, "invalid market amount", marketAmountMessage)

	alice, bob := app.userRow(f.aliceID), app.userRow(f.bobID)
	if alice.Balance != 500 || alice.XP != 0 || bob.Balance != 100 {
		t.Fatalf("balances changed by rejected buys: alice=%+v bob=%+v", alice, bob)
	}
	if row, ok := app.marketRow(f.aliceMudID); !ok || row.Amount != 3 {
		t.Fatalf("aliceMud listing = %+v (present=%v), want amount 3 untouched", row, ok)
	}
	if got := app.inventoryAmounts(f.bobID); len(got) != 2 || got[f.waterID] != 1 || got[f.mudID] != 2 {
		t.Fatalf("bob inventory changed by rejected buys: %v", got)
	}
	if got := app.inventoryAmounts(f.aliceID); len(got) != 3 || got[f.waterID] != 10 || got[f.dirtID] != 4 || got[f.mudID] != 2 {
		t.Fatalf("alice inventory changed by rejected buys: %v", got)
	}
	if mud, ok := app.materialRowByName("mud"); !ok || mud.SoldCount != 0 {
		t.Fatalf("mud sold_count changed by rejected buys: %+v (present=%v)", mud, ok)
	}
}

func TestMatrixBuyInsufficientBalanceRollback(t *testing.T) {
	app, f := newSeededApp(t)
	resp, raw := app.post("/api/market/buy", map[string]any{"market_id": f.aliceMudID, "amount": 1}, f.carolToken)
	requireError(t, resp, raw, http.StatusConflict, "insufficient balance", "insufficient balance")

	if got := app.userRow(f.carolID); got.Balance != 50 || got.XP != 0 {
		t.Fatalf("carol after failed buy = %+v, want balance 50 xp 0", got)
	}
	if got := app.userRow(f.aliceID); got.Balance != 500 || got.XP != 0 {
		t.Fatalf("alice after failed buy = %+v, want balance 500 xp 0", got)
	}
	if row, ok := app.marketRow(f.aliceMudID); !ok || row.Amount != 3 {
		t.Fatalf("aliceMud after rolled-back buy = %+v (present=%v), want amount 3", row, ok)
	}
	if got := app.inventoryAmounts(f.carolID); len(got) != 0 {
		t.Fatalf("carol inventory after failed buy = %v, want empty", got)
	}
	if got := app.inventoryAmounts(f.aliceID); len(got) != 3 || got[f.mudID] != 2 {
		t.Fatalf("alice inventory changed by failed buy: %v", got)
	}
	if mud, ok := app.materialRowByName("mud"); !ok || mud.SoldCount != 0 {
		t.Fatalf("mud sold_count after failed buy = %+v (present=%v), want 0", mud, ok)
	}
}

func TestMatrixBuyCostOverflow(t *testing.T) {
	app, f := newSeededApp(t)
	overflowPrice := int(^uint(0)>>1)/2 + 1
	gold := app.insertMaterial("gold", overflowPrice, nil, nil, nil, nil)
	listing := app.insertMarket(nil, gold.ID, 5)

	// amount * price overflows int -> 409 insufficient balance before any write.
	resp, raw := app.post("/api/market/buy", map[string]any{"market_id": listing.ID, "amount": 2}, f.bobToken)
	requireError(t, resp, raw, http.StatusConflict, "insufficient balance", "insufficient balance")
	if row, ok := app.marketRow(listing.ID); !ok || row.Amount != 5 {
		t.Fatalf("overflow buy changed listing: %+v (present=%v), want amount 5", row, ok)
	}
	if got := app.userRow(f.bobID); got.Balance != 100 {
		t.Fatalf("bob balance after overflow buy = %d, want 100", got.Balance)
	}
	if got := app.inventoryAmounts(f.bobID); len(got) != 2 {
		t.Fatalf("bob inventory after overflow buy = %v, want unchanged", got)
	}
	if goldRow, ok := app.materialRowByName("gold"); !ok || goldRow.SoldCount != 0 {
		t.Fatalf("gold sold_count after overflow buy = %+v (present=%v), want 0", goldRow, ok)
	}

	// A non-overflowing but unaffordable cost also rolls the Take back.
	resp, raw = app.post("/api/market/buy", map[string]any{"market_id": listing.ID, "amount": 1}, f.bobToken)
	requireError(t, resp, raw, http.StatusConflict, "insufficient balance", "insufficient balance")
	if row, ok := app.marketRow(listing.ID); !ok || row.Amount != 5 {
		t.Fatalf("unaffordable buy changed listing: %+v (present=%v), want amount 5", row, ok)
	}
	if _, ok := app.inventoryAmounts(f.bobID)[gold.ID]; ok {
		t.Fatalf("bob received gold despite failed buy")
	}
}

func TestMatrixBuySuccessPaths(t *testing.T) {
	t.Run("partial buy credits seller only, grants no XP, and increases inventory", func(t *testing.T) {
		app, f := newSeededApp(t)
		resp, raw := app.post("/api/market/buy", map[string]any{"market_id": f.aliceMudID, "amount": 1}, f.bobToken)
		requireStatus(t, resp, raw, http.StatusOK)
		requireExactBody(t, raw, fmt.Sprintf(`{"message":"purchase completed successfully","material_id":%d,"amount":1,"sold_count":1,"favorite":false}`, f.mudID))
		requireBuyResponse(t, raw, f.mudID, 1, 1, false)

		bob, alice := app.userRow(f.bobID), app.userRow(f.aliceID)
		if bob.Balance != 0 || bob.XP != 0 || bob.Level != 1 {
			t.Fatalf("bob after partial buy = %+v, want balance 0 xp 0 level 1", bob)
		}
		// alice is seller (+100 credited) and discoverer; player buys grant no XP.
		if alice.Balance != 600 || alice.XP != 0 || alice.Level != 1 {
			t.Fatalf("alice after partial buy = %+v, want balance 600 xp 0 level 1", alice)
		}
		if row, ok := app.marketRow(f.aliceMudID); !ok || row.Amount != 2 {
			t.Fatalf("aliceMud after partial buy = %+v (present=%v), want amount 2", row, ok)
		}
		if got := app.inventoryAmounts(f.bobID); got[f.waterID] != 1 || got[f.mudID] != 3 {
			t.Fatalf("bob inventory after partial buy = %v, want water 1 mud 3", got)
		}
		if mud, ok := app.materialRowByName("mud"); !ok || mud.SoldCount != 1 {
			t.Fatalf("mud sold_count after partial buy = %+v (present=%v), want 1", mud, ok)
		}
	})

	t.Run("full buy deletes listing and credits seller without XP", func(t *testing.T) {
		app, f := newSeededApp(t)
		resp, raw := app.post("/api/market/buy", map[string]any{"market_id": f.carolWaterID, "amount": 1}, f.bobToken)
		requireStatus(t, resp, raw, http.StatusOK)
		requireExactBody(t, raw, fmt.Sprintf(`{"message":"purchase completed successfully","material_id":%d,"amount":1,"sold_count":1,"favorite":false}`, f.waterID))
		requireBuyResponse(t, raw, f.waterID, 1, 1, false)

		if _, ok := app.marketRow(f.carolWaterID); ok {
			t.Fatalf("carolWater listing still exists after full buy")
		}
		if got := app.marketRowCount(); got != 3 {
			t.Fatalf("market row count = %d, want 3", got)
		}
		bob, carol, alice := app.userRow(f.bobID), app.userRow(f.carolID), app.userRow(f.aliceID)
		if bob.Balance != 95 || bob.XP != 0 {
			t.Fatalf("bob after full buy = %+v, want balance 95 xp 0", bob)
		}
		// carol is seller (+5 credited); neither seller, discoverer nor buyer gets XP.
		if carol.Balance != 55 || carol.XP != 0 || carol.Level != 1 {
			t.Fatalf("carol after full buy = %+v, want balance 55 xp 0 level 1", carol)
		}
		if alice.Balance != 500 || alice.XP != 0 {
			t.Fatalf("alice changed by unrelated buy: %+v", alice)
		}
		if got := app.inventoryAmounts(f.bobID); got[f.waterID] != 2 || got[f.mudID] != 2 {
			t.Fatalf("bob inventory after full buy = %v, want water 2 mud 2 (stacks incremented)", got)
		}
		if water, ok := app.materialRowByName("water"); !ok || water.SoldCount != 1 {
			t.Fatalf("water sold_count after full buy = %+v (present=%v), want 1", water, ok)
		}
	})

	t.Run("admin listing credits nobody and inserts a new inventory row", func(t *testing.T) {
		app, f := newSeededApp(t)
		resp, raw := app.post("/api/market/buy", map[string]any{"market_id": f.adminWaterID, "amount": 2}, f.bobToken)
		requireStatus(t, resp, raw, http.StatusOK)
		requireBuyResponse(t, raw, f.waterID, 2, 2, false)

		row, ok := app.marketRow(f.adminWaterID)
		if !ok || row.Amount != 3 || row.UserID != nil {
			t.Fatalf("adminWater after partial buy = %+v (present=%v), want amount 3 and NULL user_id", row, ok)
		}
		bob, alice, carol := app.userRow(f.bobID), app.userRow(f.aliceID), app.userRow(f.carolID)
		if bob.Balance != 90 || bob.XP != 0 {
			t.Fatalf("bob after admin buy = %+v, want balance 90 xp 0", bob)
		}
		if alice.Balance != 500 || alice.XP != 0 || carol.Balance != 50 || carol.XP != 0 {
			t.Fatalf("admin buy changed other users: alice=%+v carol=%+v", alice, carol)
		}
		if got := app.inventoryAmounts(f.bobID); got[f.waterID] != 3 {
			t.Fatalf("bob water after admin buy = %d, want 3 (existing stack increased)", got[f.waterID])
		}

		// A buyer with no water stack gets units in a new empty slot.
		daveID, daveToken := app.registerAndLogin("dave", "password123")
		resp, raw = app.post("/api/market/buy", map[string]any{"market_id": f.adminWaterID, "amount": 1}, daveToken)
		requireStatus(t, resp, raw, http.StatusOK)
		requireBuyResponse(t, raw, f.waterID, 1, 3, false)
		if row, ok := app.marketRow(f.adminWaterID); !ok || row.Amount != 2 {
			t.Fatalf("adminWater after second buy = %+v (present=%v), want amount 2", row, ok)
		}
		if got := app.userRow(daveID); got.Balance != 495 || got.XP != 0 {
			t.Fatalf("dave after admin buy = %+v, want balance 495 xp 0", got)
		}
		if got := app.inventoryAmounts(daveID); len(got) != 1 || got[f.waterID] != 1 {
			t.Fatalf("dave inventory after admin buy = %v, want water 1", got)
		}
		if water, ok := app.materialRowByName("water"); !ok || water.SoldCount != 3 {
			t.Fatalf("water sold_count after admin buys = %+v (present=%v), want 3", water, ok)
		}
	})

	t.Run("admin listing credits nobody and grants no discoverer XP", func(t *testing.T) {
		app, f := newSeededApp(t)
		adminMud := app.insertMarket(nil, f.mudID, 2)
		resp, raw := app.post("/api/market/buy", map[string]any{"market_id": adminMud.ID, "amount": 1}, f.bobToken)
		requireStatus(t, resp, raw, http.StatusOK)
		requireBuyResponse(t, raw, f.mudID, 1, 1, false)

		if row, ok := app.marketRow(adminMud.ID); !ok || row.Amount != 1 || row.UserID != nil {
			t.Fatalf("adminMud after buy = %+v (present=%v), want amount 1 and NULL user_id", row, ok)
		}
		bob, alice := app.userRow(f.bobID), app.userRow(f.aliceID)
		if bob.Balance != 0 || bob.XP != 0 {
			t.Fatalf("bob after admin mud buy = %+v, want balance 0 xp 0", bob)
		}
		// No seller credit for the admin listing and no discoverer XP on player buys.
		if alice.Balance != 500 || alice.XP != 0 || alice.Level != 1 {
			t.Fatalf("alice after admin mud buy = %+v, want balance 500 xp 0 level 1", alice)
		}
		if got := app.inventoryAmounts(f.bobID); got[f.mudID] != 3 {
			t.Fatalf("bob mud after admin mud buy = %d, want 3", got[f.mudID])
		}
	})
}

func TestMatrixSetForSell(t *testing.T) {
	t.Run("validation missing inventory and shortfall leave state untouched", func(t *testing.T) {
		app, f := newSeededApp(t)
		cases := []struct {
			name    string
			token   string
			body    any
			status  int
			wantErr string
			wantMsg string
		}{
			{"zero material id", f.aliceToken, map[string]any{"material_id": 0, "amount": 1}, 400, "invalid material id", "material id must be a positive number"},
			{"missing fields", f.aliceToken, map[string]any{}, 400, "invalid material id", "material id must be a positive number"},
			{"material id validated before amount", f.aliceToken, map[string]any{"material_id": 0, "amount": 0}, 400, "invalid material id", "material id must be a positive number"},
			{"zero amount", f.aliceToken, map[string]any{"material_id": f.waterID, "amount": 0}, 400, "invalid market amount", marketAmountMessage},
			{"negative amount", f.aliceToken, map[string]any{"material_id": f.waterID, "amount": -1}, 400, "invalid market amount", marketAmountMessage},
			{"amount above maximum", f.aliceToken, map[string]any{"material_id": f.waterID, "amount": 11}, 400, "invalid market amount", marketAmountMessage},
			{"old upper bound rejected", f.aliceToken, map[string]any{"material_id": f.waterID, "amount": 1000000}, 400, "invalid market amount", marketAmountMessage},
			{"ancient upper bound rejected", f.aliceToken, map[string]any{"material_id": f.waterID, "amount": 1000001}, 400, "invalid market amount", marketAmountMessage},
			{"amount validated before material lookup", f.aliceToken, map[string]any{"material_id": 999999, "amount": 0}, 400, "invalid market amount", marketAmountMessage},
			{"nonexistent material", f.aliceToken, map[string]any{"material_id": 999999, "amount": 1}, 404, "material not found", "material not found"},
			{"no inventory stack", f.bobToken, map[string]any{"material_id": f.dirtID, "amount": 1}, 409, "insufficient items", "not enough items"},
			{"shortfall rolls back", f.aliceToken, map[string]any{"material_id": f.mudID, "amount": 3}, 409, "insufficient items", "not enough items"},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				resp, raw := app.post("/api/market/set-for-sell", tc.body, tc.token)
				requireError(t, resp, raw, tc.status, tc.wantErr, tc.wantMsg)
			})
		}

		if got := app.marketRowCount(); got != 4 {
			t.Fatalf("market row count after rejected sells = %d, want 4", got)
		}
		if row, ok := app.marketRow(f.aliceMudID); !ok || row.Amount != 3 {
			t.Fatalf("shortfall sell changed aliceMud listing: %+v (present=%v), want amount 3", row, ok)
		}
		if _, ok := app.marketRowFor(f.bobID, f.dirtID); ok {
			t.Fatalf("sell without inventory created a bob dirt listing")
		}
		if got := app.inventoryAmounts(f.aliceID); len(got) != 3 || got[f.waterID] != 10 || got[f.dirtID] != 4 || got[f.mudID] != 2 {
			t.Fatalf("alice inventory changed by rejected sells: %v", got)
		}
		if got := app.inventoryAmounts(f.bobID); len(got) != 2 || got[f.waterID] != 1 || got[f.mudID] != 2 {
			t.Fatalf("bob inventory changed by rejected sells: %v", got)
		}
	})

	t.Run("partial consume inserts listing accumulates and leaves admin rows untouched", func(t *testing.T) {
		app, f := newSeededApp(t)
		resp, raw := app.post("/api/market/set-for-sell", map[string]any{"material_id": f.waterID, "amount": 3}, f.aliceToken)
		requireStatus(t, resp, raw, http.StatusOK)
		requireExactBody(t, raw, `{"message":"item listed for sale successfully"}`)
		requireJSONKeys(t, raw, "message")

		if got := app.inventoryAmounts(f.aliceID)[f.waterID]; got != 7 {
			t.Fatalf("alice water after first sell = %d, want 7", got)
		}
		listing, ok := app.marketRowFor(f.aliceID, f.waterID)
		if !ok || listing.Amount != 3 {
			t.Fatalf("alice water listing = %+v (present=%v), want amount 3", listing, ok)
		}
		firstListingID := listing.ID
		admin, ok := app.marketRow(f.adminWaterID)
		if !ok || admin.Amount != 5 || admin.UserID != nil {
			t.Fatalf("adminWater after user sell = %+v (present=%v), want amount 5 and NULL user_id", admin, ok)
		}
		if got := app.marketRowCount(); got != 5 {
			t.Fatalf("market row count = %d, want 5", got)
		}

		// Selling the same material again accumulates into the existing user listing.
		resp, raw = app.post("/api/market/set-for-sell", map[string]any{"material_id": f.waterID, "amount": 4}, f.aliceToken)
		requireStatus(t, resp, raw, http.StatusOK)
		if got := app.inventoryAmounts(f.aliceID)[f.waterID]; got != 3 {
			t.Fatalf("alice water after second sell = %d, want 3", got)
		}
		listing, ok = app.marketRowFor(f.aliceID, f.waterID)
		if !ok || listing.ID != firstListingID || listing.Amount != 7 {
			t.Fatalf("alice water listing after accumulate = %+v (present=%v), want id %d amount 7", listing, ok, firstListingID)
		}
		if admin, ok = app.marketRow(f.adminWaterID); !ok || admin.Amount != 5 || admin.UserID != nil {
			t.Fatalf("adminWater changed after accumulate: %+v (present=%v)", admin, ok)
		}
		if got := app.marketRowCount(); got != 5 {
			t.Fatalf("market row count after accumulate = %d, want 5", got)
		}

		// A new material pair inserts its own listing; exact consume empties the slot.
		resp, raw = app.post("/api/market/set-for-sell", map[string]any{"material_id": f.dirtID, "amount": 2}, f.aliceToken)
		requireStatus(t, resp, raw, http.StatusOK)
		if got := app.inventoryAmounts(f.aliceID)[f.dirtID]; got != 2 {
			t.Fatalf("alice dirt after first dirt sell = %d, want 2", got)
		}
		dirtListing, ok := app.marketRowFor(f.aliceID, f.dirtID)
		if !ok || dirtListing.Amount != 2 {
			t.Fatalf("alice dirt listing = %+v (present=%v), want amount 2", dirtListing, ok)
		}
		if got := app.marketRowCount(); got != 6 {
			t.Fatalf("market row count = %d, want 6", got)
		}

		resp, raw = app.post("/api/market/set-for-sell", map[string]any{"material_id": f.dirtID, "amount": 2}, f.aliceToken)
		requireStatus(t, resp, raw, http.StatusOK)
		dirtInv := app.inventoryAmounts(f.aliceID)
		if _, exists := dirtInv[f.dirtID]; exists {
			t.Fatalf("alice dirt inventory survives exact sell: %v", dirtInv)
		}
		if dirtListing, ok = app.marketRowFor(f.aliceID, f.dirtID); !ok || dirtListing.Amount != 4 {
			t.Fatalf("alice dirt listing after accumulate = %+v (present=%v), want amount 4", dirtListing, ok)
		}
		if got := app.marketRowCount(); got != 6 {
			t.Fatalf("market row count = %d, want 6", got)
		}
	})
}
