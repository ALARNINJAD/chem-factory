package httpserver_test

import (
	"context"
	"net/http"
	"testing"
	"time"

	marketsqlite "chem-factory/internal/modules/market/adapter/sqlite"
)

// --- Workshop settlement helpers --------------------------------------------
//
// These integration tests drive the real market module (HTTP handlers + SQLite
// repositories + usecases) and invoke the Workshop settler directly. No
// background worker runs in tests; cmd/server is the only place that starts
// the ticker.

// wsSettle runs one Workshop NPC buyout settlement pass against the app's real
// database.
func wsSettle(t *testing.T, app *testApp) (int, error) {
	t.Helper()
	return app.market.Settler.SettleWorkshopBuys(context.Background())
}

// wsSetDue forces a market row's npc_buy_at column to at (bypassing SetForSell)
// so a test does not have to wait out the 20 second Workshop delay.
func wsSetDue(t *testing.T, app *testApp, marketID uint, at time.Time) {
	t.Helper()
	res := app.db.DB().Model(&marketsqlite.Market{}).Where("id = ?", marketID).Update("npc_buy_at", at)
	if res.Error != nil {
		t.Fatalf("set market %d npc_buy_at: %v", marketID, res.Error)
	}
	if res.RowsAffected != 1 {
		t.Fatalf("set market %d npc_buy_at: %d rows affected, want 1", marketID, res.RowsAffected)
	}
}

// wsList posts SetForSell for the seller and returns the resulting market row.
func wsList(t *testing.T, app *testApp, sellerID uint, token string, materialID uint, amount int) marketsqlite.Market {
	t.Helper()
	resp, raw := app.post("/api/market/set-for-sell", map[string]any{"material_id": materialID, "amount": amount}, token)
	requireStatus(t, resp, raw, http.StatusOK)
	requireJSONKeys(t, raw, "message")
	row, ok := app.marketRowFor(sellerID, materialID)
	if !ok {
		t.Fatalf("listing for seller %d material %d missing after SetForSell: %s", sellerID, materialID, raw)
	}
	if row.Amount != amount {
		t.Fatalf("listing amount after SetForSell = %d, want %d", row.Amount, amount)
	}
	return row
}

// wsRequireNPCBuyAtWithin asserts the row's Workshop due time is want plus the
// 20 second Workshop delay, inside [before+delay, after+delay].
func wsRequireNPCBuyAtWithin(t *testing.T, row marketsqlite.Market, before, after time.Time) {
	t.Helper()
	delay := 20 * time.Second
	if row.NPCBuyAt == nil {
		t.Fatalf("market %d npc_buy_at = NULL, want %v..%v", row.ID, before.Add(delay), after.Add(delay))
	}
	if row.NPCBuyAt.Before(before.Add(delay)) || row.NPCBuyAt.After(after.Add(delay)) {
		t.Fatalf("market %d npc_buy_at = %v, want within [%v, %v] (listing time + 20s)",
			row.ID, *row.NPCBuyAt, before.Add(delay), after.Add(delay))
	}
}

func wsRequireUser(t *testing.T, app *testApp, userID uint, wantBalance, wantXP, wantLevel int) {
	t.Helper()
	u := app.userRow(userID)
	if u.Balance != wantBalance || u.XP != wantXP || u.Level != wantLevel {
		t.Fatalf("user %d = balance %d xp %d level %d, want balance %d xp %d level %d",
			userID, u.Balance, u.XP, u.Level, wantBalance, wantXP, wantLevel)
	}
}

// --- Tests -------------------------------------------------------------------

func TestWorkshopSettlementEndToEnd(t *testing.T) {
	t.Run("HTTP listing settles after due time: credit, XP, sold_count, robot event, listing gone, no buyer mutation", func(t *testing.T) {
		app := newTestApp(t)
		sellerID, sellerToken := app.registerAndLogin("seller", "password123")
		discovererID, discovererToken := app.registerAndLogin("discoverer", "password123")
		buyerID, buyerToken := app.registerAndLogin("buyer", "password123")

		const price, mixTime, amount = 120, 30, 3
		material := app.insertMaterial("mud", price, &discovererID, nil, nil, ptrInt(mixTime))
		app.insertInventory(sellerID, material.ID, 5)

		// List through the public API: the row gets npc_buy_at = now + 20s.
		beforeList := time.Now()
		resp, raw := app.post("/api/market/set-for-sell", map[string]any{"material_id": material.ID, "amount": amount}, sellerToken)
		afterList := time.Now()
		requireStatus(t, resp, raw, http.StatusOK)
		requireJSONKeys(t, raw, "message")

		row, ok := app.marketRowFor(sellerID, material.ID)
		if !ok {
			t.Fatalf("listing missing after SetForSell")
		}
		if row.Amount != amount {
			t.Fatalf("listing amount = %d, want %d", row.Amount, amount)
		}
		wsRequireNPCBuyAtWithin(t, row, beforeList, afterList)

		// npc_buy_at is internal: the public market export row keeps its exact
		// key set and never leaks it.
		resp, raw = app.get("/api/market/export", buyerToken)
		requireStatus(t, resp, raw, http.StatusOK)
		requireJSONKeys(t, raw, gmxMarketTopKeys...)
		requireJSONKeys(t, firstListElement(t, raw, "market_list"),
			"id", "user_id", "material_id", "username", "material_name", "amount", "price", "date_time",
			"material_type", "material_logo", "favorite", "sold_count", "material_price")

		// Before the due time the settler does nothing.
		n, err := wsSettle(t, app)
		if err != nil || n != 0 {
			t.Fatalf("settle before due = (%d, %v), want (0, nil)", n, err)
		}
		if after, ok := app.marketRow(row.ID); !ok || after.Amount != amount {
			t.Fatalf("listing before due = %+v (present=%v), want untouched amount %d", after, ok, amount)
		}
		wsRequireUser(t, app, sellerID, 500, 0, 1)
		wsRequireUser(t, app, discovererID, 500, 0, 1)
		if got := gmxCountTable(t, app, "robot_events", ""); got != 0 {
			t.Fatalf("robot_events before settlement = %d, want 0", got)
		}

		// Force the timer into the past instead of sleeping 20 seconds.
		wsSetDue(t, app, row.ID, time.Now().Add(-time.Second))

		beforeSettle := time.Now()
		n, err = wsSettle(t, app)
		afterSettle := time.Now()
		if err != nil || n != 1 {
			t.Fatalf("settle after due = (%d, %v), want (1, nil)", n, err)
		}

		// Listing is gone from the table and from the export.
		if _, ok := app.marketRow(row.ID); ok {
			t.Fatalf("listing %d still exists after Workshop buyout", row.ID)
		}
		resp, raw = app.get("/api/market/export", sellerToken)
		requireStatus(t, resp, raw, http.StatusOK)
		if exp := decodeBody[gmxMarketExport](t, raw); len(exp.MarketList) != 0 {
			t.Fatalf("market_list after settlement = %+v, want empty", exp.MarketList)
		}

		// Seller: balance += 3*120 = 360 → 860; XP += 3*(30+120) = 450 (level 1).
		wsRequireUser(t, app, sellerID, 500+amount*price, amount*(mixTime+price), 1)
		// Discoverer: XP += 450/10 = 45; balance unchanged.
		wsRequireUser(t, app, discovererID, 500, (amount*(mixTime+price))/10, 1)
		// No buyer is debited or credited with inventory.
		wsRequireUser(t, app, buyerID, 500, 0, 1)
		if inv := app.inventoryAmounts(buyerID); len(inv) != 0 {
			t.Fatalf("buyer inventory after Workshop buyout = %v, want empty", inv)
		}
		// sold_count reflects the Workshop purchase.
		if got := gmxMaterialSoldCount(t, app, "mud"); got != amount {
			t.Fatalf("mud sold_count = %d, want %d", got, amount)
		}

		// Robot event via the public seller endpoint: one event with the full
		// listing amount, material price and up-to-date material meta.
		resp, raw = app.get("/api/robot-events", sellerToken)
		requireStatus(t, resp, raw, http.StatusOK)
		requireJSONKeys(t, raw, "events")
		requireJSONKeys(t, firstListElement(t, raw, "events"), gmxEventKeys...)
		events := decodeBody[gmxEventsResponse](t, raw).Events
		if len(events) != 1 {
			t.Fatalf("seller robot events = %+v, want exactly 1", events)
		}
		ev := events[0]
		if ev.MaterialID != material.ID || ev.MaterialName != "mud" || ev.MaterialType != "solid" {
			t.Fatalf("event material = id %d name %q type %q, want %d mud solid", ev.MaterialID, ev.MaterialName, ev.MaterialType, material.ID)
		}
		if ev.Amount != amount || ev.Price != price || ev.MarketID != row.ID {
			t.Fatalf("event = amount %d price %d market %d, want amount %d price %d market %d",
				ev.Amount, ev.Price, ev.MarketID, amount, price, row.ID)
		}
		if ev.MaterialPrice != price || ev.SoldCount != amount || ev.Favorite {
			t.Fatalf("event meta = material_price %d sold_count %d favorite %v, want %d/%d/false",
				ev.MaterialPrice, ev.SoldCount, ev.Favorite, price, amount)
		}
		if ev.AcknowledgedAt != nil {
			t.Fatalf("event acknowledged_at = %v, want nil", ev.AcknowledgedAt)
		}
		if ev.CreatedAt.Before(beforeSettle.Add(-time.Second)) || ev.CreatedAt.After(afterSettle.Add(time.Second)) {
			t.Fatalf("event created_at = %v, want within settlement window [%v, %v]", ev.CreatedAt, beforeSettle, afterSettle)
		}
		if len(ev.MaterialLogo) == 0 || string(ev.MaterialLogo) == "null" {
			t.Fatalf("event material_logo = %s, want canonical grid", ev.MaterialLogo)
		}

		// Only the seller receives an event.
		for name, token := range map[string]string{"discoverer": discovererToken, "buyer": buyerToken} {
			resp, raw = app.get("/api/robot-events", token)
			requireStatus(t, resp, raw, http.StatusOK)
			if list := decodeBody[gmxEventsResponse](t, raw).Events; len(list) != 0 {
				t.Fatalf("%s robot events = %+v, want none", name, list)
			}
		}

		// Idempotent: a second pass finds nothing due and changes nothing.
		n, err = wsSettle(t, app)
		if err != nil || n != 0 {
			t.Fatalf("second settle = (%d, %v), want (0, nil)", n, err)
		}
		wsRequireUser(t, app, sellerID, 500+amount*price, amount*(mixTime+price), 1)
		wsRequireUser(t, app, discovererID, 500, (amount*(mixTime+price))/10, 1)
		if got := gmxMaterialSoldCount(t, app, "mud"); got != amount {
			t.Fatalf("mud sold_count after second settle = %d, want %d", got, amount)
		}
		if got := gmxCountTable(t, app, "robot_events", ""); got != 1 {
			t.Fatalf("robot_events after second settle = %d, want 1", got)
		}
	})

	t.Run("seller is discoverer: both XP increments apply sequentially", func(t *testing.T) {
		app := newTestApp(t)
		sellerID, sellerToken := app.registerAndLogin("sellerdisc", "password123")

		const price, mixTime, amount = 50, 20, 2
		material := app.insertMaterial("glue", price, &sellerID, nil, nil, ptrInt(mixTime))
		app.insertInventory(sellerID, material.ID, amount)

		row := wsList(t, app, sellerID, sellerToken, material.ID, amount)
		wsSetDue(t, app, row.ID, time.Now().Add(-time.Second))

		n, err := wsSettle(t, app)
		if err != nil || n != 1 {
			t.Fatalf("settle = (%d, %v), want (1, nil)", n, err)
		}
		// cost 2*50 = 100 → 600. gain = 2*(20+50) = 140; discoverer share = 14.
		// Seller/discoverer: 140 then +14 = 154 XP, level 1.
		wsRequireUser(t, app, sellerID, 500+amount*price, amount*(mixTime+price)+amount*(mixTime+price)/10, 1)
		if got := gmxMaterialSoldCount(t, app, "glue"); got != amount {
			t.Fatalf("glue sold_count = %d, want %d", got, amount)
		}
		events := gmxGetEvents(t, app, "/api/robot-events", sellerToken).Events
		if len(events) != 1 || events[0].Amount != amount || events[0].Price != price || events[0].MarketID != row.ID {
			t.Fatalf("robot events = %+v, want one event amount %d price %d market %d", events, amount, price, row.ID)
		}
		if _, ok := app.marketRow(row.ID); ok {
			t.Fatalf("listing %d still exists after settlement", row.ID)
		}
	})

	t.Run("large buyout levels the seller up and credits the full cost", func(t *testing.T) {
		app := newTestApp(t)
		sellerID, sellerToken := app.registerAndLogin("levelseller", "password123")
		discovererID, _ := app.registerAndLogin("leveldisc", "password123")

		const price, mixTime, amount = 400, 100, 10
		material := app.insertMaterial("alloy", price, &discovererID, nil, nil, ptrInt(mixTime))
		app.insertInventory(sellerID, material.ID, amount)

		row := wsList(t, app, sellerID, sellerToken, material.ID, amount)
		wsSetDue(t, app, row.ID, time.Now().Add(-time.Second))

		n, err := wsSettle(t, app)
		if err != nil || n != 1 {
			t.Fatalf("settle = (%d, %v), want (1, nil)", n, err)
		}
		// cost 10*400 = 4000 → balance 4500. gain 10*(100+400) = 5000 XP:
		// 5000-1000=4000 at level 2, -2000=2000 at level 3 (next threshold 3000).
		wsRequireUser(t, app, sellerID, 500+amount*price, 2000, 3)
		// Discoverer share 5000/10 = 500 XP, level 1.
		wsRequireUser(t, app, discovererID, 500, 500, 1)
		if got := gmxMaterialSoldCount(t, app, "alloy"); got != amount {
			t.Fatalf("alloy sold_count = %d, want %d", got, amount)
		}
	})

	t.Run("adding units resets the Workshop timer and settles the combined listing", func(t *testing.T) {
		app := newTestApp(t)
		sellerID, sellerToken := app.registerAndLogin("adders", "password123")
		discovererID, _ := app.registerAndLogin("adderdisc", "password123")

		const price, mixTime = 100, 10
		material := app.insertMaterial("resin", price, &discovererID, nil, nil, ptrInt(mixTime))
		app.insertInventory(sellerID, material.ID, 5)

		before1 := time.Now()
		resp, raw := app.post("/api/market/set-for-sell", map[string]any{"material_id": material.ID, "amount": 1}, sellerToken)
		after1 := time.Now()
		requireStatus(t, resp, raw, http.StatusOK)
		row1, ok := app.marketRowFor(sellerID, material.ID)
		if !ok || row1.Amount != 1 {
			t.Fatalf("first listing = %+v (present=%v), want amount 1", row1, ok)
		}
		wsRequireNPCBuyAtWithin(t, row1, before1, after1)
		firstDue := *row1.NPCBuyAt

		// Push the first timer into the past, then add another unit while the
		// listing is already overdue: the timer must be reset to a fresh 20s.
		wsSetDue(t, app, row1.ID, time.Now().Add(-time.Hour))

		before2 := time.Now()
		resp, raw = app.post("/api/market/set-for-sell", map[string]any{"material_id": material.ID, "amount": 1}, sellerToken)
		after2 := time.Now()
		requireStatus(t, resp, raw, http.StatusOK)

		row2, ok := app.marketRowFor(sellerID, material.ID)
		if !ok {
			t.Fatalf("listing missing after adding units")
		}
		if row2.ID != row1.ID {
			t.Fatalf("listing id after adding units = %d, want same row %d", row2.ID, row1.ID)
		}
		if row2.Amount != 2 {
			t.Fatalf("listing amount after adding units = %d, want 2", row2.Amount)
		}
		if !row2.DateTime.Equal(row1.DateTime) {
			t.Fatalf("listing date_time after adding units = %v, want original %v", row2.DateTime, row1.DateTime)
		}
		wsRequireNPCBuyAtWithin(t, row2, before2, after2)
		if !row2.NPCBuyAt.After(firstDue) {
			t.Fatalf("reset npc_buy_at %v is not after the original due %v", *row2.NPCBuyAt, firstDue)
		}

		// Reset timer is in the future: the settler must not buy yet.
		n, err := wsSettle(t, app)
		if err != nil || n != 0 {
			t.Fatalf("settle right after timer reset = (%d, %v), want (0, nil)", n, err)
		}
		if row, ok := app.marketRow(row2.ID); !ok || row.Amount != 2 {
			t.Fatalf("listing after early settle = %+v (present=%v), want intact amount 2", row, ok)
		}
		wsRequireUser(t, app, sellerID, 500, 0, 1)

		// Let the timer expire: the Workshop buys the combined 2 units.
		wsSetDue(t, app, row2.ID, time.Now().Add(-time.Second))
		n, err = wsSettle(t, app)
		if err != nil || n != 1 {
			t.Fatalf("settle combined listing = (%d, %v), want (1, nil)", n, err)
		}
		if _, ok := app.marketRow(row2.ID); ok {
			t.Fatalf("combined listing still exists after settlement")
		}
		wsRequireUser(t, app, sellerID, 500+2*price, 2*(mixTime+price), 1)
		wsRequireUser(t, app, discovererID, 500, 2*(mixTime+price)/10, 1)
		if got := gmxMaterialSoldCount(t, app, "resin"); got != 2 {
			t.Fatalf("resin sold_count = %d, want 2", got)
		}
		// Seller listed 2 of 5 units; 3 remain in inventory.
		if got := app.inventoryAmounts(sellerID)[material.ID]; got != 3 {
			t.Fatalf("seller inventory after listing 2 units = %d, want 3", got)
		}
		events := gmxGetEvents(t, app, "/api/robot-events", sellerToken).Events
		if len(events) != 1 || events[0].Amount != 2 || events[0].Price != price || events[0].MarketID != row1.ID {
			t.Fatalf("robot events = %+v, want one event for the combined amount 2 price %d market %d", events, price, row1.ID)
		}
	})

	t.Run("admin and legacy listings are never auto-bought", func(t *testing.T) {
		app := newTestApp(t)
		sellerID, sellerToken := app.registerAndLogin("legacyseller", "password123")
		discovererID, _ := app.registerAndLogin("legacydisc", "password123")

		const price, mixTime = 80, 10
		material := app.insertMaterial("wax", price, &discovererID, nil, nil, ptrInt(mixTime))
		app.insertInventory(sellerID, material.ID, 3)

		// Admin listing (user_id NULL) with a forced past due time: the
		// due query excludes admin rows regardless of npc_buy_at.
		admin := app.insertMarket(nil, material.ID, 4)
		wsSetDue(t, app, admin.ID, time.Now().Add(-time.Hour))
		// Legacy player listing seeded without the new column (NULL) is
		// grandfathered and never auto-settled. It belongs to another seller so
		// the SetForSell listing below creates a fresh row instead of
		// accumulating into this legacy one.
		otherSellerID, _ := app.registerAndLogin("legacyother", "password123")
		legacy := app.insertMarket(&otherSellerID, material.ID, 2)

		// A fresh player listing through SetForSell is due once forced.
		row := wsList(t, app, sellerID, sellerToken, material.ID, 1)
		wsSetDue(t, app, row.ID, time.Now().Add(-time.Second))

		n, err := wsSettle(t, app)
		if err != nil || n != 1 {
			t.Fatalf("settle = (%d, %v), want (1, nil) (only the due player listing)", n, err)
		}

		if got, ok := app.marketRow(admin.ID); !ok || got.Amount != 4 || got.UserID != nil {
			t.Fatalf("admin listing after settlement = %+v (present=%v), want preserved amount 4 with NULL user", got, ok)
		}
		if got, ok := app.marketRow(legacy.ID); !ok || got.Amount != 2 || got.NPCBuyAt != nil {
			t.Fatalf("legacy listing after settlement = %+v (present=%v), want preserved amount 2 with NULL npc_buy_at", got, ok)
		}
		if _, ok := app.marketRow(row.ID); ok {
			t.Fatalf("due player listing %d still exists after settlement", row.ID)
		}

		// Only the single due unit was settled: 1*(10+80)=90 seller XP, 9 discoverer XP.
		wsRequireUser(t, app, sellerID, 500+price, 1*(mixTime+price), 1)
		wsRequireUser(t, app, discovererID, 500, (mixTime+price)/10, 1)
		wsRequireUser(t, app, otherSellerID, 500, 0, 1)
		if got := gmxMaterialSoldCount(t, app, "wax"); got != 1 {
			t.Fatalf("wax sold_count = %d, want 1", got)
		}
		events := gmxGetEvents(t, app, "/api/robot-events", sellerToken).Events
		if len(events) != 1 || events[0].MarketID != row.ID || events[0].Amount != 1 || events[0].Price != price {
			t.Fatalf("robot events = %+v, want one event for the due listing only", events)
		}

		// Another pass settles nothing further.
		n, err = wsSettle(t, app)
		if err != nil || n != 0 {
			t.Fatalf("second settle = (%d, %v), want (0, nil)", n, err)
		}
		if _, ok := app.marketRow(admin.ID); !ok {
			t.Fatalf("admin listing vanished after second settle")
		}
		if _, ok := app.marketRow(legacy.ID); !ok {
			t.Fatalf("legacy listing vanished after second settle")
		}
		wsRequireUser(t, app, sellerID, 500+price, 1*(mixTime+price), 1)
	})

	t.Run("failure rolls back every change and the listing settles on retry", func(t *testing.T) {
		app := newTestApp(t)
		sellerID, sellerToken := app.registerAndLogin("rollbackseller", "password123")
		discovererID, _ := app.registerAndLogin("rollbackdisc", "password123")

		const price, mixTime, amount = 120, 30, 3
		material := app.insertMaterial("tar", price, &discovererID, nil, nil, ptrInt(mixTime))
		app.insertInventory(sellerID, material.ID, amount)

		row := wsList(t, app, sellerID, sellerToken, material.ID, amount)
		forcedDue := time.Now().Add(-time.Second)
		wsSetDue(t, app, row.ID, forcedDue)

		// Make the final step (robot event insert) fail inside the transaction.
		gmxExec(t, app, `CREATE TRIGGER fail_workshop_robot_insert
BEFORE INSERT ON robot_events
BEGIN
	SELECT RAISE(ABORT, 'robot insert blocked');
END`)

		n, err := wsSettle(t, app)
		if err == nil {
			t.Fatalf("settle with failing robot event insert returned nil error, want failure")
		}
		if n != 0 {
			t.Fatalf("settled = %d, want 0 when the transaction fails", n)
		}

		// The listing is intact (still due) and every side effect rolled back.
		after, ok := app.marketRow(row.ID)
		if !ok {
			t.Fatalf("listing %d was deleted despite rollback", row.ID)
		}
		if after.Amount != amount || after.UserID == nil || *after.UserID != sellerID || after.NPCBuyAt == nil || !after.NPCBuyAt.Equal(forcedDue) {
			t.Fatalf("listing after rollback = %+v, want intact amount %d seller %d due %v", after, amount, sellerID, forcedDue)
		}
		wsRequireUser(t, app, sellerID, 500, 0, 1)
		wsRequireUser(t, app, discovererID, 500, 0, 1)
		if got := gmxMaterialSoldCount(t, app, "tar"); got != 0 {
			t.Fatalf("tar sold_count after rollback = %d, want 0", got)
		}
		if got := gmxCountTable(t, app, "robot_events", ""); got != 0 {
			t.Fatalf("robot_events after rollback = %d, want 0", got)
		}

		// Remove the fault and retry: the same listing now settles exactly once.
		gmxExec(t, app, `DROP TRIGGER fail_workshop_robot_insert`)
		n, err = wsSettle(t, app)
		if err != nil || n != 1 {
			t.Fatalf("retry settle = (%d, %v), want (1, nil)", n, err)
		}
		if _, ok := app.marketRow(row.ID); ok {
			t.Fatalf("listing %d still exists after successful retry", row.ID)
		}
		wsRequireUser(t, app, sellerID, 500+amount*price, amount*(mixTime+price), 1)
		wsRequireUser(t, app, discovererID, 500, amount*(mixTime+price)/10, 1)
		if got := gmxMaterialSoldCount(t, app, "tar"); got != amount {
			t.Fatalf("tar sold_count after retry = %d, want %d", got, amount)
		}
		if got := gmxCountTable(t, app, "robot_events", ""); got != 1 {
			t.Fatalf("robot_events after retry = %d, want 1", got)
		}
	})
}

func TestWorkshopSettlementPlayerBuyPriority(t *testing.T) {
	t.Run("player buys the whole due listing first: workshop does not double pay or grant XP", func(t *testing.T) {
		app := newTestApp(t)
		sellerID, sellerToken := app.registerAndLogin("pseller", "password123")
		discovererID, discovererToken := app.registerAndLogin("pdisc", "password123")
		buyerID, buyerToken := app.registerAndLogin("pbuyer", "password123")

		const price, mixTime, amount = 120, 30, 2
		material := app.insertMaterial("pitch", price, &discovererID, nil, nil, ptrInt(mixTime))
		app.insertInventory(sellerID, material.ID, amount)
		row := wsList(t, app, sellerID, sellerToken, material.ID, amount)
		// The listing is already due, but the settler has not run yet.
		wsSetDue(t, app, row.ID, time.Now().Add(-time.Second))

		resp, raw := app.post("/api/market/buy", map[string]any{"market_id": row.ID, "amount": amount}, buyerToken)
		requireStatus(t, resp, raw, http.StatusOK)
		requireBuyResponse(t, raw, material.ID, amount, amount, false)

		// Player-to-player buy: seller credited once, no seller or discoverer XP.
		wsRequireUser(t, app, sellerID, 500+amount*price, 0, 1)
		wsRequireUser(t, app, discovererID, 500, 0, 1)
		wsRequireUser(t, app, buyerID, 500-amount*price, 0, 1)
		if got := app.inventoryAmounts(buyerID)[material.ID]; got != amount {
			t.Fatalf("buyer inventory = %d, want %d", got, amount)
		}
		if got := gmxMaterialSoldCount(t, app, "pitch"); got != amount {
			t.Fatalf("pitch sold_count after player buy = %d, want %d", got, amount)
		}
		if _, ok := app.marketRow(row.ID); ok {
			t.Fatalf("listing still exists after full player buy")
		}
		events := gmxGetEvents(t, app, "/api/robot-events", sellerToken).Events
		if len(events) != 1 || events[0].Amount != amount || events[0].Price != price || events[0].MarketID != row.ID {
			t.Fatalf("seller events after player buy = %+v, want one event amount %d price %d market %d", events, amount, price, row.ID)
		}

		// Settler runs afterwards: nothing is due, nothing is paid twice.
		n, err := wsSettle(t, app)
		if err != nil || n != 0 {
			t.Fatalf("settle after full player buy = (%d, %v), want (0, nil)", n, err)
		}
		wsRequireUser(t, app, sellerID, 500+amount*price, 0, 1)
		wsRequireUser(t, app, discovererID, 500, 0, 1)
		wsRequireUser(t, app, buyerID, 500-amount*price, 0, 1)
		if got := gmxMaterialSoldCount(t, app, "pitch"); got != amount {
			t.Fatalf("pitch sold_count after settle = %d, want %d", got, amount)
		}
		if got := gmxCountTable(t, app, "robot_events", ""); got != 1 {
			t.Fatalf("robot_events after settle = %d, want 1 (no workshop event)", got)
		}
		// Discoverer still has no events.
		if list := gmxGetEvents(t, app, "/api/robot-events", discovererToken).Events; len(list) != 0 {
			t.Fatalf("discoverer events = %+v, want none", list)
		}
	})

	t.Run("partial player buy first, then workshop buys the remaining units with XP on those units only", func(t *testing.T) {
		app := newTestApp(t)
		sellerID, sellerToken := app.registerAndLogin("pseller2", "password123")
		discovererID, _ := app.registerAndLogin("pdisc2", "password123")
		buyerID, buyerToken := app.registerAndLogin("pbuyer2", "password123")

		const price, mixTime, listed = 120, 30, 3
		material := app.insertMaterial("pitch", price, &discovererID, nil, nil, ptrInt(mixTime))
		app.insertInventory(sellerID, material.ID, listed)
		row := wsList(t, app, sellerID, sellerToken, material.ID, listed)
		wsSetDue(t, app, row.ID, time.Now().Add(-time.Second))

		// Player buys 1 unit: partial, so no robot event and no XP yet.
		resp, raw := app.post("/api/market/buy", map[string]any{"market_id": row.ID, "amount": 1}, buyerToken)
		requireStatus(t, resp, raw, http.StatusOK)
		requireBuyResponse(t, raw, material.ID, 1, 1, false)

		if after, ok := app.marketRow(row.ID); !ok || after.Amount != 2 {
			t.Fatalf("listing after partial buy = %+v (present=%v), want remaining amount 2", after, ok)
		}
		if got := gmxCountTable(t, app, "robot_events", ""); got != 0 {
			t.Fatalf("robot_events after partial player buy = %d, want 0", got)
		}
		wsRequireUser(t, app, sellerID, 500+price, 0, 1)
		wsRequireUser(t, app, discovererID, 500, 0, 1)
		wsRequireUser(t, app, buyerID, 500-price, 0, 1)
		if got := gmxMaterialSoldCount(t, app, "pitch"); got != 1 {
			t.Fatalf("pitch sold_count after partial player buy = %d, want 1", got)
		}

		// Workshop buys the remaining 2 units at material price.
		n, err := wsSettle(t, app)
		if err != nil || n != 1 {
			t.Fatalf("settle remaining listing = (%d, %v), want (1, nil)", n, err)
		}
		if _, ok := app.marketRow(row.ID); ok {
			t.Fatalf("listing still exists after workshop bought the remainder")
		}
		// Seller total credit = 3 * 120 = 360 (120 from player + 240 from workshop).
		// Seller XP = 2 * (30 + 120) = 300 (workshop-bought units only).
		wsRequireUser(t, app, sellerID, 500+listed*price, 2*(mixTime+price), 1)
		wsRequireUser(t, app, discovererID, 500, 2*(mixTime+price)/10, 1)
		// Buyer keeps exactly the 1 unit bought from the player market.
		wsRequireUser(t, app, buyerID, 500-price, 0, 1)
		if got := app.inventoryAmounts(buyerID)[material.ID]; got != 1 {
			t.Fatalf("buyer inventory after workshop remainder = %d, want 1", got)
		}
		if got := gmxMaterialSoldCount(t, app, "pitch"); got != listed {
			t.Fatalf("pitch sold_count after workshop remainder = %d, want %d", got, listed)
		}
		events := gmxGetEvents(t, app, "/api/robot-events", sellerToken).Events
		if len(events) != 1 {
			t.Fatalf("seller events = %+v, want exactly one workshop event", events)
		}
		ev := events[0]
		if ev.Amount != 2 || ev.Price != price || ev.MarketID != row.ID || ev.MaterialPrice != price || ev.SoldCount != listed {
			t.Fatalf("workshop event = %+v, want amount 2 price %d market %d material_price %d sold_count %d", ev, price, row.ID, price, listed)
		}

		// Nothing remains due.
		n, err = wsSettle(t, app)
		if err != nil || n != 0 {
			t.Fatalf("second settle = (%d, %v), want (0, nil)", n, err)
		}
	})

	t.Run("player cannot buy a listing the workshop already settled", func(t *testing.T) {
		app := newTestApp(t)
		sellerID, sellerToken := app.registerAndLogin("wseller", "password123")
		discovererID, _ := app.registerAndLogin("wdisc", "password123")
		_, buyerToken := app.registerAndLogin("wbuyer", "password123")

		material := app.insertMaterial("chalk", 60, &discovererID, nil, nil, ptrInt(10))
		app.insertInventory(sellerID, material.ID, 1)
		row := wsList(t, app, sellerID, sellerToken, material.ID, 1)
		wsSetDue(t, app, row.ID, time.Now().Add(-time.Second))

		n, err := wsSettle(t, app)
		if err != nil || n != 1 {
			t.Fatalf("settle = (%d, %v), want (1, nil)", n, err)
		}
		resp, raw := app.post("/api/market/buy", map[string]any{"market_id": row.ID, "amount": 1}, buyerToken)
		requireError(t, resp, raw, http.StatusNotFound, "market not found", "market listing not found")

		// A raw extra settle does not resurrect or re-pay anything.
		if n, err := wsSettle(t, app); err != nil || n != 0 {
			t.Fatalf("settle after player miss = (%d, %v), want (0, nil)", n, err)
		}
		wsRequireUser(t, app, sellerID, 500+60, 1*(10+60), 1)
		if got := gmxCountTable(t, app, "robot_events", ""); got != 1 {
			t.Fatalf("robot_events = %d, want 1", got)
		}
	})
}
