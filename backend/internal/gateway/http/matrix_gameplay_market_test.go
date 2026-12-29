package httpserver_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"
)

type gmxMarketExport struct {
	MarketSlotsUsed     int             `json:"market_slots_used"`
	MarketSlotsTotal    int             `json:"market_slots_total"`
	MarketExpansionCost *int            `json:"market_expansion_cost"`
	MarketList          []gmxMarketItem `json:"market_list"`
}

type gmxMarketItem struct {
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

type gmxExpandResp struct {
	Message          string `json:"message"`
	MarketSlotsUsed  int    `json:"market_slots_used"`
	MarketSlotsTotal int    `json:"market_slots_total"`
	Cost             int    `json:"cost"`
	Balance          int    `json:"balance"`
}

var gmxMarketTopKeys = []string{"market_slots_used", "market_slots_total", "market_expansion_cost", "market_list"}

func TestGameplayMatrixMarketExportAndExpand(t *testing.T) {
	t.Run("export top-level fields and favorite requester-specific", func(t *testing.T) {
		app, f := newSeededApp(t)

		// Alice favorites mud; bob does not yet.
		resp, raw := gmxNoBody(app, http.MethodPut, fmt.Sprintf("/api/materials/%d/favorite", f.mudID), f.aliceToken)
		requireStatus(t, resp, raw, http.StatusOK)
		gmxExec(t, app, "UPDATE materials SET sold_count = ? WHERE id = ?", 9, f.mudID)

		checkExport := func(t *testing.T, token string, wantUsed int, wantMudFav bool, wantSold int) {
			t.Helper()
			resp, raw := app.get("/api/market/export", token)
			requireStatus(t, resp, raw, http.StatusOK)
			requireJSONKeys(t, raw, gmxMarketTopKeys...)
			requireJSONKeys(t, firstListElement(t, raw, "market_list"),
				"id", "user_id", "material_id", "username", "material_name", "amount", "price", "date_time",
				"material_type", "material_logo", "favorite", "sold_count", "material_price")
			exp := decodeBody[gmxMarketExport](t, raw)
			if exp.MarketSlotsUsed != wantUsed || exp.MarketSlotsTotal != 10 ||
				exp.MarketExpansionCost == nil || *exp.MarketExpansionCost != 500 {
				t.Fatalf("market top-level = used %d total %d cost %v, want used %d total 10 cost 500",
					exp.MarketSlotsUsed, exp.MarketSlotsTotal, exp.MarketExpansionCost, wantUsed)
			}
			if len(exp.MarketList) != 4 {
				t.Fatalf("market_list len = %d, want 4", len(exp.MarketList))
			}
			for _, item := range exp.MarketList {
				wantFav := item.MaterialID == f.mudID && wantMudFav
				if item.Favorite != wantFav {
					t.Fatalf("market row material %d favorite = %v, want %v", item.MaterialID, item.Favorite, wantFav)
				}
				if item.MaterialID == f.mudID {
					if item.MaterialType != "solid" || string(item.MaterialLogo) != materialLogoJSON(t, "mud") ||
						item.SoldCount != wantSold || item.MaterialPrice != 100 {
						t.Fatalf("mud market row meta = type %q logo %s sold %d price %d, want solid/default/9/100",
							item.MaterialType, item.MaterialLogo, item.SoldCount, item.MaterialPrice)
					}
				}
				if item.ID == f.adminWaterID {
					if item.UserID != 0 || item.Username != "" || item.MaterialType != "liquid" ||
						string(item.MaterialLogo) != materialLogoJSON(t, "water") || item.SoldCount != 0 || item.MaterialPrice != 5 {
						t.Fatalf("admin water row = %+v, want admin liquid water price 5 with zero sold count", item)
					}
				}
			}
		}

		checkExport(t, f.aliceToken, 1, true, 9)
		checkExport(t, f.bobToken, 1, false, 9)
		checkExport(t, f.carolToken, 1, false, 9)

		// Bob favorites mud too: bob sees true, alice still true, carol still false.
		resp, raw = gmxNoBody(app, http.MethodPut, fmt.Sprintf("/api/materials/%d/favorite", f.mudID), f.bobToken)
		requireStatus(t, resp, raw, http.StatusOK)
		checkExport(t, f.bobToken, 1, true, 9)
		checkExport(t, f.aliceToken, 1, true, 9)
		checkExport(t, f.carolToken, 1, false, 9)
	})

	t.Run("expand success conflicts and check order", func(t *testing.T) {
		app := newTestApp(t)
		user := app.insertCheapUser("expander", 500)
		token := app.tokenFor(user)
		water := app.insertMaterial("water", 5, nil, nil, nil, nil)
		app.insertMarket(nil, water.ID, 5)      // admin row: excluded from usage
		app.insertMarket(&user.ID, water.ID, 2) // requester row: counted as used

		resp, raw := gmxNoBody(app, http.MethodPost, "/api/market/expand", token)
		requireStatus(t, resp, raw, http.StatusOK)
		requireJSONKeys(t, raw, "message", "market_slots_used", "market_slots_total", "cost", "balance")
		got := decodeBody[gmxExpandResp](t, raw)
		if got.Message != "market expanded successfully" || got.MarketSlotsUsed != 1 ||
			got.MarketSlotsTotal != 20 || got.Cost != 500 || got.Balance != 0 {
			t.Fatalf("expand response = %+v, want message/used 1/total 20/cost 500/balance 0", got)
		}
		resp, raw = app.get("/api/market/export", token)
		requireStatus(t, resp, raw, http.StatusOK)
		if got := strings.TrimSpace(string(gmxFieldRaw(t, raw, "market_expansion_cost"))); got != "null" {
			t.Fatalf("market_expansion_cost after expand = %s, want null", got)
		}
		exp := decodeBody[gmxMarketExport](t, raw)
		if exp.MarketSlotsTotal != 20 || exp.MarketSlotsUsed != 1 || exp.MarketExpansionCost != nil {
			t.Fatalf("export after expand = %+v, want total 20 used 1 cost null", exp)
		}

		// Second expand with zero balance: already-expanded wins before debit.
		resp, raw = gmxNoBody(app, http.MethodPost, "/api/market/expand", token)
		requireError(t, resp, raw, http.StatusConflict, "market already expanded", "market is already fully expanded")
		if got := app.userRow(user.ID).Balance; got != 0 {
			t.Fatalf("balance after already-expanded error = %d, want 0", got)
		}

		// Insufficient balance leaves total 10 and balance untouched.
		poor := app.insertCheapUser("poorExpand", 100)
		poorToken := app.tokenFor(poor)
		resp, raw = gmxNoBody(app, http.MethodPost, "/api/market/expand", poorToken)
		requireError(t, resp, raw, http.StatusConflict, "insufficient balance", "insufficient balance")
		if got := app.userRow(poor.ID).Balance; got != 100 {
			t.Fatalf("poor balance after failed expand = %d, want 100", got)
		}
		resp, raw = app.get("/api/market/export", poorToken)
		requireStatus(t, resp, raw, http.StatusOK)
		poorExp := decodeBody[gmxMarketExport](t, raw)
		if poorExp.MarketSlotsTotal != 10 || poorExp.MarketExpansionCost == nil || *poorExp.MarketExpansionCost != 500 {
			t.Fatalf("poor export after failed expand = %+v, want total 10 cost 500", poorExp)
		}
		var total int
		if err := app.db.DB().Raw("SELECT total FROM market_slots WHERE user_id = ?", poor.ID).Scan(&total).Error; err != nil || total != 10 {
			t.Fatalf("poor market_slots.total = %d (err %v), want 10", total, err)
		}

		// Already expanded beats insufficient balance: total 20 with balance 100.
		gmxExec(t, app, "UPDATE market_slots SET total = 20 WHERE user_id = ?", poor.ID)
		resp, raw = gmxNoBody(app, http.MethodPost, "/api/market/expand", poorToken)
		requireError(t, resp, raw, http.StatusConflict, "market already expanded", "market is already fully expanded")
	})
}

func TestGameplayMatrixMarketBuyRules(t *testing.T) {
	t.Run("bounds max ten and buyer-specific favorite", func(t *testing.T) {
		app := newTestApp(t)
		water := app.insertMaterial("water", 5, nil, nil, nil, nil)
		listing := app.insertMarket(nil, water.ID, 10)
		buyer := app.insertCheapUser("buyer10", 1000)
		buyerToken := app.tokenFor(buyer)

		resp, raw := app.post("/api/market/buy", map[string]any{"market_id": listing.ID, "amount": 10}, buyerToken)
		requireStatus(t, resp, raw, http.StatusOK)
		requireBuyResponse(t, raw, water.ID, 10, 10, false)
		if _, ok := app.marketRow(listing.ID); ok {
			t.Fatalf("sold-out admin listing still exists")
		}
		if got := app.inventoryAmounts(buyer.ID)[water.ID]; got != 10 {
			t.Fatalf("buyer water = %d, want 10", got)
		}
		if got := app.userRow(buyer.ID).Balance; got != 950 {
			t.Fatalf("buyer balance = %d, want 950", got)
		}

		// Validation matrix on a fresh admin listing.
		listing2 := app.insertMarket(nil, water.ID, 5)
		badCases := []struct {
			name    string
			body    any
			status  int
			wantErr string
			wantMsg string
		}{
			{"amount 11", map[string]any{"market_id": listing2.ID, "amount": 11}, 400, "invalid market amount", "amount must be between 1 and 10"},
			{"amount 0", map[string]any{"market_id": listing2.ID, "amount": 0}, 400, "invalid market amount", "amount must be between 1 and 10"},
			{"amount -1", map[string]any{"market_id": listing2.ID, "amount": -1}, 400, "invalid market amount", "amount must be between 1 and 10"},
			{"negative market id binds 400", map[string]any{"market_id": -1, "amount": 1}, 400, "invalid request body", "request body is missing or malformed"},
			{"zero market id", map[string]any{"market_id": 0, "amount": 1}, 400, "invalid market id", "market id must be a positive number"},
			{"missing fields", map[string]any{}, 400, "invalid market id", "market id must be a positive number"},
			{"nonexistent market", map[string]any{"market_id": 999999, "amount": 1}, 404, "market not found", "market listing not found"},
		}
		for _, tc := range badCases {
			t.Run(tc.name, func(t *testing.T) {
				resp, raw := app.post("/api/market/buy", tc.body, buyerToken)
				requireError(t, resp, raw, tc.status, tc.wantErr, tc.wantMsg)
			})
		}
		if got := app.userRow(buyer.ID).Balance; got != 950 {
			t.Fatalf("buyer balance after rejected buys = %d, want 950", got)
		}
		if row, ok := app.marketRow(listing2.ID); !ok || row.Amount != 5 {
			t.Fatalf("listing2 after rejected buys = %+v (present=%v), want amount 5", row, ok)
		}
		if got := gmxMaterialSoldCount(t, app, "water"); got != 10 {
			t.Fatalf("water sold_count after rejected buys = %d, want 10", got)
		}

		// Buyer favorites water; purchase echoes favorite true and increments sold_count.
		resp, raw = gmxNoBody(app, http.MethodPut, fmt.Sprintf("/api/materials/%d/favorite", water.ID), buyerToken)
		requireStatus(t, resp, raw, http.StatusOK)
		resp, raw = app.post("/api/market/buy", map[string]any{"market_id": listing2.ID, "amount": 1}, buyerToken)
		requireStatus(t, resp, raw, http.StatusOK)
		requireBuyResponse(t, raw, water.ID, 1, 11, true)
		if got := app.inventoryAmounts(buyer.ID)[water.ID]; got != 11 {
			t.Fatalf("buyer water after favorite buy = %d, want 11", got)
		}
		if got := app.userRow(buyer.ID).Balance; got != 945 {
			t.Fatalf("buyer balance after favorite buy = %d, want 945", got)
		}

		// A different buyer without the favorite gets favorite false; admin sold_count keeps rising.
		other := app.insertCheapUser("buyerOther", 100)
		otherToken := app.tokenFor(other)
		resp, raw = app.post("/api/market/buy", map[string]any{"market_id": listing2.ID, "amount": 1}, otherToken)
		requireStatus(t, resp, raw, http.StatusOK)
		requireBuyResponse(t, raw, water.ID, 1, 12, false)
		if row, ok := app.marketRow(listing2.ID); !ok || row.Amount != 3 {
			t.Fatalf("listing2 after partial buys = %+v (present=%v), want amount 3", row, ok)
		}
	})

	t.Run("inventory full rolls back listing balance xp sold_count and events", func(t *testing.T) {
		app, f := newSeededApp(t)
		buyer := app.insertCheapUser("fullslots", 1000)
		buyerToken := app.tokenFor(buyer)
		for i := 1; i <= 10; i++ {
			app.setSlot(buyer.ID, i, f.waterID, 10)
		}
		beforeAlice := app.userRow(f.aliceID)
		beforeListing, ok := app.marketRow(f.aliceMudID)
		if !ok || beforeListing.Amount != 3 {
			t.Fatalf("aliceMud before buy = %+v (present=%v), want amount 3", beforeListing, ok)
		}
		if n := gmxCountTable(t, app, "robot_events", ""); n != 0 {
			t.Fatalf("robot_events before buy = %d, want 0", n)
		}
		beforeRows := app.marketRowCount()

		// Buy the entire listing (would be soldOut if it succeeded): every step must roll back.
		resp, raw := app.post("/api/market/buy", map[string]any{"market_id": f.aliceMudID, "amount": 3}, buyerToken)
		requireError(t, resp, raw, http.StatusConflict, "inventory full", "not enough space in inventory slots")

		if row, ok := app.marketRow(f.aliceMudID); !ok || row.Amount != 3 {
			t.Fatalf("aliceMud after rolled-back buy = %+v (present=%v), want amount 3 restored", row, ok)
		}
		if got := app.marketRowCount(); got != beforeRows {
			t.Fatalf("market row count after rollback = %d, want %d", got, beforeRows)
		}
		if got := app.userRow(buyer.ID); got.Balance != 1000 || got.XP != 0 {
			t.Fatalf("buyer after rollback = %+v, want balance 1000 xp 0", got)
		}
		afterAlice := app.userRow(f.aliceID)
		if afterAlice.Balance != beforeAlice.Balance || afterAlice.XP != beforeAlice.XP || afterAlice.Level != beforeAlice.Level {
			t.Fatalf("seller/discoverer after rollback = %+v, want unchanged %+v", afterAlice, beforeAlice)
		}
		if got := gmxMaterialSoldCount(t, app, "mud"); got != 0 {
			t.Fatalf("mud sold_count after rollback = %d, want 0", got)
		}
		if n := gmxCountTable(t, app, "robot_events", ""); n != 0 {
			t.Fatalf("robot_events after rollback = %d, want 0", n)
		}
		inv := app.inventoryAmounts(buyer.ID)
		if len(inv) != 1 || inv[f.waterID] != 100 {
			t.Fatalf("buyer inventory after rollback = %v, want only water 100", inv)
		}
	})

	t.Run("robot events only for sold-out player listings and no XP on player buys", func(t *testing.T) {
		app, f := newSeededApp(t)
		buyer := app.insertCheapUser("evbuyer", 1000)
		buyerToken := app.tokenFor(buyer)

		// Partial buy of alice's mud listing: no event, seller credited, no XP for alice.
		resp, raw := app.post("/api/market/buy", map[string]any{"market_id": f.aliceMudID, "amount": 1}, buyerToken)
		requireStatus(t, resp, raw, http.StatusOK)
		requireBuyResponse(t, raw, f.mudID, 1, 1, false)
		if n := gmxCountTable(t, app, "robot_events", ""); n != 0 {
			t.Fatalf("robot_events after partial buy = %d, want 0", n)
		}
		if row, ok := app.marketRow(f.aliceMudID); !ok || row.Amount != 2 {
			t.Fatalf("aliceMud after partial buy = %+v (present=%v), want amount 2", row, ok)
		}
		if alice := app.userRow(f.aliceID); alice.Balance != 600 || alice.XP != 0 || alice.Level != 1 {
			t.Fatalf("alice after partial buy = %+v, want balance 600 xp 0 level 1 (seller credited, no XP)", alice)
		}

		// Sold-out admin listing: no robot event, no seller credit, sold_count still increments.
		resp, raw = app.post("/api/market/buy", map[string]any{"market_id": f.adminWaterID, "amount": 5}, buyerToken)
		requireStatus(t, resp, raw, http.StatusOK)
		requireBuyResponse(t, raw, f.waterID, 5, 5, false)
		if _, ok := app.marketRow(f.adminWaterID); ok {
			t.Fatalf("adminWater listing still exists after full buy")
		}
		if n := gmxCountTable(t, app, "robot_events", ""); n != 0 {
			t.Fatalf("robot_events after sold-out admin buy = %d, want 0", n)
		}

		// Sold-out player listing (carol): one event for carol, seller credit, no XP.
		resp, raw = app.post("/api/market/buy", map[string]any{"market_id": f.carolWaterID, "amount": 1}, buyerToken)
		requireStatus(t, resp, raw, http.StatusOK)
		requireBuyResponse(t, raw, f.waterID, 1, 6, false)
		if carol := app.userRow(f.carolID); carol.Balance != 55 || carol.XP != 0 || carol.Level != 1 {
			t.Fatalf("carol after sold-out sale = %+v, want balance 55 xp 0 level 1", carol)
		}
		if n := gmxCountTable(t, app, "robot_events", "user_id = ?", f.carolID); n != 1 {
			t.Fatalf("carol robot events = %d, want 1", n)
		}
		if n := gmxCountTable(t, app, "robot_events", "user_id = ?", f.aliceID); n != 0 {
			t.Fatalf("alice robot events after carol sale = %d, want 0", n)
		}

		// Seller != discoverer: bob's mud listing partially? Buy bob's full listing (amount 2).
		resp, raw = app.post("/api/market/buy", map[string]any{"market_id": f.bobMudID, "amount": 2}, buyerToken)
		requireStatus(t, resp, raw, http.StatusOK)
		requireBuyResponse(t, raw, f.mudID, 2, 3, false)
		if bob := app.userRow(f.bobID); bob.Balance != 300 || bob.XP != 0 || bob.Level != 1 {
			t.Fatalf("bob after sold-out sale = %+v, want balance 300 xp 0 level 1 (seller credited, no XP)", bob)
		}
		// Alice was already credited by her own sale; as discoverer she earns no XP on player buys.
		if alice := app.userRow(f.aliceID); alice.Balance != 600 || alice.XP != 0 || alice.Level != 1 {
			t.Fatalf("alice after bob sale = %+v, want balance 600 xp 0 level 1 (no discoverer XP)", alice)
		}
		if got := gmxMaterialSoldCount(t, app, "mud"); got != 3 {
			t.Fatalf("mud sold_count = %d, want 3", got)
		}
		if n := gmxCountTable(t, app, "robot_events", "user_id = ?", f.bobID); n != 1 {
			t.Fatalf("bob robot events = %d, want 1", n)
		}
		if n := gmxCountTable(t, app, "robot_events", ""); n != 2 {
			t.Fatalf("total robot events = %d, want 2", n)
		}
	})
}

func TestGameplayMatrixSetForSellRules(t *testing.T) {
	t.Run("bounds accumulation cap and rollback", func(t *testing.T) {
		app := newTestApp(t)
		seller := app.insertCheapUser("seller1", 500)
		token := app.tokenFor(seller)
		water := app.insertMaterial("water", 5, nil, nil, nil, nil)
		app.insertInventory(seller.ID, water.ID, 12) // slot1 10 + slot2 2

		badCases := []struct {
			name    string
			body    any
			status  int
			wantErr string
			wantMsg string
		}{
			{"material id 0", map[string]any{"material_id": 0, "amount": 1}, 400, "invalid material id", "material id must be a positive number"},
			{"amount 11", map[string]any{"material_id": water.ID, "amount": 11}, 400, "invalid market amount", "amount must be between 1 and 10"},
			{"amount 0", map[string]any{"material_id": water.ID, "amount": 0}, 400, "invalid market amount", "amount must be between 1 and 10"},
			{"amount -1", map[string]any{"material_id": water.ID, "amount": -1}, 400, "invalid market amount", "amount must be between 1 and 10"},
			{"nonexistent material", map[string]any{"material_id": 999999, "amount": 1}, 404, "material not found", "material not found"},
		}
		for _, tc := range badCases {
			t.Run(tc.name, func(t *testing.T) {
				resp, raw := app.post("/api/market/set-for-sell", tc.body, token)
				requireError(t, resp, raw, tc.status, tc.wantErr, tc.wantMsg)
			})
		}
		noInv := app.insertCheapUser("sellerNoInv", 500)
		resp, raw := app.post("/api/market/set-for-sell", map[string]any{"material_id": water.ID, "amount": 1}, app.tokenFor(noInv))
		requireError(t, resp, raw, http.StatusConflict, "insufficient items", "not enough items")
		if got := app.inventoryAmounts(seller.ID)[water.ID]; got != 12 {
			t.Fatalf("seller water after rejected sells = %d, want 12", got)
		}
		if n := gmxCountTable(t, app, "market", ""); n != 0 {
			t.Fatalf("market rows after rejected sells = %d, want 0", n)
		}

		// Accumulate to the cap 10 in two sells.
		resp, raw = app.post("/api/market/set-for-sell", map[string]any{"material_id": water.ID, "amount": 4}, token)
		requireStatus(t, resp, raw, http.StatusOK)
		requireExactBody(t, raw, `{"message":"item listed for sale successfully"}`)
		resp, raw = app.post("/api/market/set-for-sell", map[string]any{"material_id": water.ID, "amount": 6}, token)
		requireStatus(t, resp, raw, http.StatusOK)
		listing, ok := app.marketRowFor(seller.ID, water.ID)
		if !ok || listing.Amount != 10 {
			t.Fatalf("seller listing after accumulation = %+v (present=%v), want amount 10", listing, ok)
		}
		if got := app.inventoryAmounts(seller.ID)[water.ID]; got != 2 {
			t.Fatalf("seller water after selling 10 = %d, want 2", got)
		}

		// Selling one more unit exceeds the listing cap and rolls the consume back.
		resp, raw = app.post("/api/market/set-for-sell", map[string]any{"material_id": water.ID, "amount": 1}, token)
		requireError(t, resp, raw, http.StatusConflict, "listing limit reached", "listing amount cannot exceed 10 units")
		if got := app.inventoryAmounts(seller.ID)[water.ID]; got != 2 {
			t.Fatalf("seller water after listing-limit rollback = %d, want 2", got)
		}
		if listing, ok = app.marketRowFor(seller.ID, water.ID); !ok || listing.Amount != 10 {
			t.Fatalf("seller listing after listing-limit error = %+v (present=%v), want amount 10", listing, ok)
		}
		if n := gmxCountTable(t, app, "market", ""); n != 1 {
			t.Fatalf("market rows after listing-limit error = %d, want 1", n)
		}
	})

	t.Run("eleventh listing rollback admin exempt foreign independent expand unlocks", func(t *testing.T) {
		app := newTestApp(t)
		seller := app.insertCheapUser("bigseller", 2000)
		token := app.tokenFor(seller)
		var mats []uint
		for i := 0; i < 12; i++ {
			m := app.insertMaterial(fmt.Sprintf("mat%02d", i), 10, nil, nil, nil, nil)
			mats = append(mats, m.ID)
		}
		adminListing := app.insertMarket(nil, mats[0], 25) // admin row: exempt from usage/caps

		// Buy the first shelf so the seller can hold 11 distinct materials.
		resp, raw := gmxNoBody(app, http.MethodPost, "/api/inventory/shelves", token)
		requireStatus(t, resp, raw, http.StatusOK)
		for i := 0; i < 12; i++ {
			app.insertInventory(seller.ID, mats[i], 1)
		}

		for i := 0; i < 10; i++ {
			resp, raw = app.post("/api/market/set-for-sell", map[string]any{"material_id": mats[i], "amount": 1}, token)
			requireStatus(t, resp, raw, http.StatusOK)
		}
		// Admin row for mats[0] is untouched and separate from the seller's row.
		if row, ok := app.marketRow(adminListing.ID); !ok || row.Amount != 25 || row.UserID != nil {
			t.Fatalf("admin listing after user sells = %+v (present=%v), want amount 25 with NULL user_id", row, ok)
		}
		if row, ok := app.marketRowFor(seller.ID, mats[0]); !ok || row.Amount != 1 {
			t.Fatalf("seller listing for mats[0] = %+v (present=%v), want own row amount 1", row, ok)
		}
		resp, raw = app.get("/api/market/export", token)
		requireStatus(t, resp, raw, http.StatusOK)
		exp := decodeBody[gmxMarketExport](t, raw)
		if exp.MarketSlotsUsed != 10 || exp.MarketSlotsTotal != 10 {
			t.Fatalf("seller market usage = %d/%d, want 10/10 (admin row excluded)", exp.MarketSlotsUsed, exp.MarketSlotsTotal)
		}
		if got := gmxCountTable(t, app, "market", ""); got != 11 {
			t.Fatalf("market rows = %d, want 11 (10 seller + 1 admin)", got)
		}

		// 11th distinct listing -> 409 no free market spaces, consumed item restored.
		resp, raw = app.post("/api/market/set-for-sell", map[string]any{"material_id": mats[10], "amount": 1}, token)
		requireError(t, resp, raw, http.StatusConflict, "no free market spaces", "all market spaces are in use")
		if _, ok := app.marketRowFor(seller.ID, mats[10]); ok {
			t.Fatalf("seller got an 11th listing despite full spaces")
		}
		if got := app.inventoryAmounts(seller.ID)[mats[10]]; got != 1 {
			t.Fatalf("seller inventory mats[10] after rollback = %d, want 1", got)
		}
		if got := gmxCountTable(t, app, "market", ""); got != 11 {
			t.Fatalf("market rows after space error = %d, want 11", got)
		}

		// Foreign user is independent: their own 10 spaces are free.
		other := app.insertCheapUser("otherSeller", 500)
		otherToken := app.tokenFor(other)
		app.insertInventory(other.ID, mats[11], 1)
		resp, raw = app.post("/api/market/set-for-sell", map[string]any{"material_id": mats[11], "amount": 1}, otherToken)
		requireStatus(t, resp, raw, http.StatusOK)
		if listing, ok := app.marketRowFor(other.ID, mats[11]); !ok || listing.Amount != 1 {
			t.Fatalf("other seller listing = %+v (present=%v), want amount 1", listing, ok)
		}
		if exp := decodeBody[gmxMarketExport](t, func() []byte {
			_, raw := app.get("/api/market/export", token)
			return raw
		}()); exp.MarketSlotsUsed != 10 {
			t.Fatalf("seller used after foreign sell = %d, want 10", exp.MarketSlotsUsed)
		}

		// Expand unlocks the 11th listing; balance 2000-300 shelf-500 expand = 1200.
		resp, raw = gmxNoBody(app, http.MethodPost, "/api/market/expand", token)
		requireStatus(t, resp, raw, http.StatusOK)
		expand := decodeBody[gmxExpandResp](t, raw)
		if expand.MarketSlotsUsed != 10 || expand.MarketSlotsTotal != 20 || expand.Cost != 500 || expand.Balance != 1200 {
			t.Fatalf("expand response = %+v, want used 10 total 20 cost 500 balance 1200", expand)
		}
		resp, raw = app.post("/api/market/set-for-sell", map[string]any{"material_id": mats[10], "amount": 1}, token)
		requireStatus(t, resp, raw, http.StatusOK)
		if listing, ok := app.marketRowFor(seller.ID, mats[10]); !ok || listing.Amount != 1 {
			t.Fatalf("seller 11th listing after expand = %+v (present=%v), want amount 1", listing, ok)
		}
		if _, exists := app.inventoryAmounts(seller.ID)[mats[10]]; exists {
			t.Fatalf("seller mats[10] inventory survives successful sell")
		}
		_, raw = app.get("/api/market/export", token)
		exp = decodeBody[gmxMarketExport](t, raw)
		if exp.MarketSlotsUsed != 11 || exp.MarketSlotsTotal != 20 || exp.MarketExpansionCost != nil {
			t.Fatalf("seller export after 11th listing = %+v, want used 11 total 20 cost null", exp)
		}
	})

	t.Run("sold-out listing frees a space", func(t *testing.T) {
		app := newTestApp(t)
		seller := app.insertCheapUser("freespace", 500)
		token := app.tokenFor(seller)
		buyer := app.insertCheapUser("spacebuyer", 1000)
		buyerToken := app.tokenFor(buyer)
		var mats []uint
		for i := 0; i < 11; i++ {
			m := app.insertMaterial(fmt.Sprintf("free%02d", i), 10, nil, nil, nil, nil)
			mats = append(mats, m.ID)
		}
		for i := 0; i < 10; i++ {
			app.insertInventory(seller.ID, mats[i], 1)
			resp, raw := app.post("/api/market/set-for-sell", map[string]any{"material_id": mats[i], "amount": 1}, token)
			requireStatus(t, resp, raw, http.StatusOK)
		}
		// All seller slots are free again; add the 11th material.
		app.insertInventory(seller.ID, mats[10], 1)
		resp, raw := app.post("/api/market/set-for-sell", map[string]any{"material_id": mats[10], "amount": 1}, token)
		requireError(t, resp, raw, http.StatusConflict, "no free market spaces", "all market spaces are in use")

		// Buyer empties one listing -> row deleted -> space freed.
		listing, ok := app.marketRowFor(seller.ID, mats[0])
		if !ok {
			t.Fatalf("seller listing for free00 missing")
		}
		resp, raw = app.post("/api/market/buy", map[string]any{"market_id": listing.ID, "amount": 1}, buyerToken)
		requireStatus(t, resp, raw, http.StatusOK)
		requireBuyResponse(t, raw, mats[0], 1, 1, false)
		if _, ok := app.marketRow(listing.ID); ok {
			t.Fatalf("sold-out listing still exists")
		}

		resp, raw = app.post("/api/market/set-for-sell", map[string]any{"material_id": mats[10], "amount": 1}, token)
		requireStatus(t, resp, raw, http.StatusOK)
		if listing, ok := app.marketRowFor(seller.ID, mats[10]); !ok || listing.Amount != 1 {
			t.Fatalf("seller listing after freed space = %+v (present=%v), want amount 1", listing, ok)
		}
		_, raw = app.get("/api/market/export", token)
		exp := decodeBody[gmxMarketExport](t, raw)
		if exp.MarketSlotsUsed != 10 {
			t.Fatalf("seller used after freed space = %d, want 10", exp.MarketSlotsUsed)
		}
	})
}

func gmxMaterialSoldCount(t *testing.T, app *testApp, name string) int {
	t.Helper()
	m, ok := app.materialRowByName(name)
	if !ok {
		t.Fatalf("material %q missing", name)
	}
	return m.SoldCount
}
