package httpserver_test

import (
	"bytes"
	"fmt"
	"net/http"
	"reflect"
	"strings"
	"testing"
	"time"

	robotsqlite "chem-factory/internal/modules/robotevents/adapter/sqlite"
)

// Response/state shapes used by the gameplay concurrency tests. Only the
// fields needed for assertions are declared; encoding/json ignores the rest.
type cgShelfResponse struct {
	Message       string `json:"message"`
	SlotsAdded    int    `json:"slots_added"`
	SlotsTotal    int    `json:"slots_total"`
	ShelvesOwned  int    `json:"shelves_owned"`
	Cost          int    `json:"cost"`
	Balance       int    `json:"balance"`
	NextShelfCost *int   `json:"next_shelf_cost"`
}

type cgSlotItem struct {
	SlotIndex  int   `json:"slot_index"`
	Capacity   int   `json:"capacity"`
	MaterialID *uint `json:"material_id"`
	Amount     int   `json:"amount"`
}

type cgUpgradeSlotResponse struct {
	Message string     `json:"message"`
	Slot    cgSlotItem `json:"slot"`
	Cost    int        `json:"cost"`
	Balance int        `json:"balance"`
}

type cgActiveMix struct {
	MixID            uint   `json:"mix_id"`
	Status           string `json:"status"`
	RemainingSeconds int    `json:"remaining_seconds"`
}

type cgMixerState struct {
	Slot      int          `json:"slot"`
	Owned     bool         `json:"owned"`
	MixerID   *uint        `json:"mixer_id"`
	Tier      *int         `json:"tier"`
	TierKey   *string      `json:"tier_key"`
	ActiveMix *cgActiveMix `json:"active_mix"`
}

type cgMixersResponse struct {
	Mixers []cgMixerState `json:"mixers"`
}

type cgBuyMixerResponse struct {
	Message string       `json:"message"`
	Mixer   cgMixerState `json:"mixer"`
	Balance int          `json:"balance"`
}

type cgUpgradeMixerResponse struct {
	Message string       `json:"message"`
	Mixer   cgMixerState `json:"mixer"`
	Cost    int          `json:"cost"`
	Balance int          `json:"balance"`
}

type cgAckResponse struct {
	Message        string    `json:"message"`
	ID             uint      `json:"id"`
	AcknowledgedAt time.Time `json:"acknowledged_at"`
}

type cgEventItem struct {
	ID             uint       `json:"id"`
	MaterialID     uint       `json:"material_id"`
	MaterialName   string     `json:"material_name"`
	Amount         int        `json:"amount"`
	Price          int        `json:"price"`
	MarketID       uint       `json:"market_id"`
	AcknowledgedAt *time.Time `json:"acknowledged_at"`
}

type cgEventsResponse struct {
	Events []cgEventItem `json:"events"`
}

// --- Helpers ----------------------------------------------------------------

// cgCount counts rows of table matching the optional where clause.
func cgCount(t *testing.T, a *testApp, table, where string, args ...any) int64 {
	t.Helper()
	var n int64
	q := a.db.DB().Table(table)
	if where != "" {
		q = q.Where(where, args...)
	}
	if err := q.Count(&n).Error; err != nil {
		t.Fatalf("count %s where %q: %v", table, where, err)
	}
	return n
}

// cgMarketSlotsTotal reads the market space total provisioned for userID.
func cgMarketSlotsTotal(t *testing.T, a *testApp, userID uint) int {
	t.Helper()
	var row struct{ Total int }
	if err := a.db.DB().Table("market_slots").Select("total").Where("user_id = ?", userID).Take(&row).Error; err != nil {
		t.Fatalf("load market_slots total for user %d: %v", userID, err)
	}
	return row.Total
}

// cgRobotEvents loads the user's robot_events rows ordered by id ascending.
func cgRobotEvents(t *testing.T, a *testApp, userID uint) []robotsqlite.RobotEvent {
	t.Helper()
	var rows []robotsqlite.RobotEvent
	if err := a.db.DB().Where("user_id = ?", userID).Order("id ASC").Find(&rows).Error; err != nil {
		t.Fatalf("load robot events for user %d: %v", userID, err)
	}
	return rows
}

// cgDecodeBuy validates the exact Buy success payload and returns it.
func cgDecodeBuy(t *testing.T, raw []byte, materialID uint, amount int) buyResponseBody {
	t.Helper()
	got := decodeBody[buyResponseBody](t, raw)
	requireBuyResponse(t, raw, materialID, amount, got.SoldCount, false)
	return got
}

// cgRequireFavorite validates the exact favorite success payload.
func cgRequireFavorite(t *testing.T, raw []byte, materialID uint, want bool, wantMsg string) {
	t.Helper()
	requireJSONKeys(t, raw, "material_id", "favorite", "message")
	got := decodeBody[struct {
		MaterialID uint   `json:"material_id"`
		Favorite   bool   `json:"favorite"`
		Message    string `json:"message"`
	}](t, raw)
	if got.MaterialID != materialID || got.Favorite != want || got.Message != wantMsg {
		t.Fatalf("favorite response = %+v, want material_id %d favorite %v message %q", got, materialID, want, wantMsg)
	}
}

// cgRequireError asserts one race result has the exact status and error envelope.
func cgRequireError(t *testing.T, res raceResult, wantStatus int, wantErr, wantMsg string) {
	t.Helper()
	if res.status != wantStatus {
		t.Fatalf("race result status = %d body=%s, want %d (%s)", res.status, res.raw, wantStatus, wantErr)
	}
	raceRequireErrorBody(t, res.raw, wantErr, wantMsg)
}

// cgMixerSlot returns the requested mixer slot from GET /api/mixers.
func cgMixerSlot(t *testing.T, a *testApp, token string, slot int) cgMixerState {
	t.Helper()
	resp, raw := a.get("/api/mixers", token)
	requireStatus(t, resp, raw, http.StatusOK)
	mixers := decodeBody[cgMixersResponse](t, raw).Mixers
	if len(mixers) != 4 {
		t.Fatalf("GET /api/mixers returned %d slots, want 4", len(mixers))
	}
	for _, m := range mixers {
		if m.Slot == slot {
			return m
		}
	}
	t.Fatalf("GET /api/mixers has no slot %d: %+v", slot, mixers)
	return cgMixerState{}
}

// cgMixRaceSetup builds a fresh app with one provisioned user (mixer slot 1)
// and the water/dirt raw materials plus the named mud recipe (mix_time 30).
func cgMixRaceSetup(t *testing.T, username string) (app *testApp, userID uint, token string, mixerID, waterID, dirtID, mudID uint) {
	t.Helper()
	app = newTestApp(t)
	user := app.insertCheapUser(username, 500)
	token = app.tokenFor(user)
	rows := app.mixerRows(user.ID)
	if len(rows) != 1 {
		t.Fatalf("%s provisioned mixers = %d, want 1", username, len(rows))
	}
	mixerID = rows[0].ID
	water := app.insertMaterial("water", 5, nil, nil, nil, nil)
	dirt := app.insertMaterial("dirt", 15, nil, nil, nil, nil)
	mud := app.insertMaterial("mud", 100, &user.ID, &water.ID, &dirt.ID, ptrInt(30))
	return app, user.ID, token, mixerID, water.ID, dirt.ID, mud.ID
}

// --- 1. Buy last units of a player listing -> one robot event + sold_count ----

func TestConcurrencyGameplayBuyLastUnitsRobotEvent(t *testing.T) {
	t.Run("each buyer takes 1 of 3: one robot event with the final purchase quantity", func(t *testing.T) {
		app, f := newSeededApp(t)
		const n = 15
		const k = 3
		mud, ok := app.materialRowByName("mud")
		if !ok || mud.MixTime == nil {
			t.Fatalf("fixture mud not loaded with mix_time: %+v (present=%v)", mud, ok)
		}
		price := mud.Price
		// A fresh seller owns the listing: the fixture already has a bob-owned
		// mud listing and (user_id, material_id) is unique for player listings.
		seller := app.insertCheapUser("last_unit_seller", 100)
		sellerToken := app.tokenFor(seller)
		listing := app.insertMarket(&seller.ID, f.mudID, k)
		buyerIDs, buyerTokens := newRaceBuyers(app, "last_unit_buyer_", n, price)

		results := runRace(t, n, func(i int) (int, []byte, error) {
			return raceRequest(app.client, http.MethodPost, app.srv.URL+"/api/market/buy",
				map[string]any{"market_id": listing.ID, "amount": 1}, buyerTokens[i])
		})
		winners, losers := raceWinnersAndLosers(t, results, k, "insufficient items", "market not found")
		if len(losers) != n-k {
			t.Fatalf("buy losers = %d, want %d", len(losers), n-k)
		}
		soldCounts := make(map[int]int, k)
		for _, idx := range winners {
			body := cgDecodeBuy(t, results[idx].raw, f.mudID, 1)
			soldCounts[body.SoldCount]++
		}
		for c := 1; c <= k; c++ {
			if soldCounts[c] != 1 {
				t.Fatalf("winning buy sold_count values = %v, want 1..%d each exactly once", soldCounts, k)
			}
		}
		for _, idx := range losers {
			if s := results[idx].status; s != http.StatusConflict && s != http.StatusNotFound {
				t.Fatalf("losing buy %d status = %d body=%s, want 409 or 404", idx, s, results[idx].raw)
			}
		}

		if _, ok := app.marketRow(listing.ID); ok {
			t.Fatalf("listing %d still exists after all %d units sold", listing.ID, k)
		}
		if got := app.marketRowCount(); got != 4 {
			t.Fatalf("market row count = %d, want 4 (fixtures only)", got)
		}
		afterMud, _ := app.materialRowByName("mud")
		if afterMud.SoldCount != k {
			t.Fatalf("mud sold_count = %d, want %d", afterMud.SoldCount, k)
		}

		events := cgRobotEvents(t, app, seller.ID)
		if len(events) != 1 {
			t.Fatalf("seller robot events = %d, want exactly 1: %+v", len(events), events)
		}
		ev := events[0]
		if ev.UserID != seller.ID || ev.MaterialID != f.mudID || ev.MarketID != listing.ID ||
			ev.Amount != 1 || ev.Price != price || ev.CreatedAt.IsZero() || ev.AcknowledgedAt != nil {
			t.Fatalf("robot event = %+v, want seller %d, mud, market %d, amount 1 (final purchase qty), price %d, unacked", ev, seller.ID, listing.ID, price)
		}
		if got := cgRobotEvents(t, app, f.aliceID); len(got) != 0 {
			t.Fatalf("alice (discoverer, not seller) got robot events: %+v", got)
		}
		if got := cgRobotEvents(t, app, f.bobID); len(got) != 0 {
			t.Fatalf("bob (not the seller) got robot events: %+v", got)
		}

		// Seller is credited k*price; player buys grant no seller or discoverer XP.
		sellerRow := app.userRow(seller.ID)
		if sellerRow.Balance != 100+k*price || sellerRow.XP != 0 || sellerRow.Level != 1 {
			t.Fatalf("seller = %+v, want balance %d xp 0 level 1", sellerRow, 100+k*price)
		}
		if bob := app.userRow(f.bobID); bob.Balance != 100 || bob.XP != 0 {
			t.Fatalf("bob changed by unrelated listing sale: %+v", bob)
		}
		alice := app.userRow(f.aliceID)
		if alice.Balance != 500 || alice.XP != 0 || alice.Level != 1 {
			t.Fatalf("alice (discoverer) = %+v, want balance 500 xp 0 level 1 (no discoverer XP on player buys)", alice)
		}
		for _, idx := range winners {
			u := app.userRow(buyerIDs[idx])
			if u.Balance != 0 || u.XP != 0 || u.Level != 1 {
				t.Fatalf("winning buyer %d = %+v, want balance 0 xp 0 level 1", idx, u)
			}
			if inv := app.inventoryAmounts(buyerIDs[idx]); len(inv) != 1 || inv[f.mudID] != 1 {
				t.Fatalf("winning buyer %d inventory = %v, want {mud:1}", idx, inv)
			}
		}
		for _, idx := range losers {
			u := app.userRow(buyerIDs[idx])
			if u.Balance != price || u.XP != 0 {
				t.Fatalf("losing buyer %d = %+v, want balance %d xp 0", idx, u, price)
			}
			if inv := app.inventoryAmounts(buyerIDs[idx]); len(inv) != 0 {
				t.Fatalf("losing buyer %d inventory = %v, want empty", idx, inv)
			}
		}

		// The event is served by GET /api/robot-events for the seller.
		resp, raw := app.get("/api/robot-events", sellerToken)
		requireStatus(t, resp, raw, http.StatusOK)
		listed := decodeBody[cgEventsResponse](t, raw).Events
		if len(listed) != 1 || listed[0].ID != ev.ID || listed[0].MaterialID != f.mudID || listed[0].Amount != 1 ||
			listed[0].Price != price || listed[0].MarketID != listing.ID || listed[0].AcknowledgedAt != nil {
			t.Fatalf("GET /api/robot-events = %+v, want single unacked event id %d", listed, ev.ID)
		}
	})

	t.Run("each buyer takes the full 3 units: one winner and one event with amount 3", func(t *testing.T) {
		app, f := newSeededApp(t)
		const n = 15
		const k = 3
		mud, ok := app.materialRowByName("mud")
		if !ok || mud.MixTime == nil {
			t.Fatalf("fixture mud not loaded with mix_time: %+v (present=%v)", mud, ok)
		}
		price := mud.Price
		fullCost := k * price
		seller := app.insertCheapUser("full_listing_seller", 100)
		listing := app.insertMarket(&seller.ID, f.mudID, k)
		buyerIDs, buyerTokens := newRaceBuyers(app, "full_listing_buyer_", n, fullCost)

		results := runRace(t, n, func(i int) (int, []byte, error) {
			return raceRequest(app.client, http.MethodPost, app.srv.URL+"/api/market/buy",
				map[string]any{"market_id": listing.ID, "amount": k}, buyerTokens[i])
		})
		winners, losers := raceWinnersAndLosers(t, results, 1, "insufficient items", "market not found")
		win := winners[0]
		if body := cgDecodeBuy(t, results[win].raw, f.mudID, k); body.SoldCount != k {
			t.Fatalf("winning buy sold_count = %d, want %d", body.SoldCount, k)
		}
		if len(losers) != n-1 {
			t.Fatalf("full-listing buy losers = %d, want %d", len(losers), n-1)
		}

		if _, ok := app.marketRow(listing.ID); ok {
			t.Fatalf("listing %d still exists after full-listing buy", listing.ID)
		}
		afterMud, _ := app.materialRowByName("mud")
		if afterMud.SoldCount != k {
			t.Fatalf("mud sold_count = %d, want %d", afterMud.SoldCount, k)
		}
		events := cgRobotEvents(t, app, seller.ID)
		if len(events) != 1 {
			t.Fatalf("seller robot events = %d, want exactly 1: %+v", len(events), events)
		}
		ev := events[0]
		if ev.UserID != seller.ID || ev.MaterialID != f.mudID || ev.MarketID != listing.ID ||
			ev.Amount != k || ev.Price != price || ev.CreatedAt.IsZero() || ev.AcknowledgedAt != nil {
			t.Fatalf("robot event = %+v, want seller %d, amount %d (full purchase qty), price %d, market %d", ev, seller.ID, k, price, listing.ID)
		}

		// Seller is credited k*price; player buys grant no seller or discoverer XP.
		sellerRow := app.userRow(seller.ID)
		if sellerRow.Balance != 100+k*price || sellerRow.XP != 0 || sellerRow.Level != 1 {
			t.Fatalf("seller = %+v, want balance %d xp 0 level 1", sellerRow, 100+k*price)
		}
		alice := app.userRow(f.aliceID)
		if alice.Balance != 500 || alice.XP != 0 || alice.Level != 1 {
			t.Fatalf("alice (discoverer) = %+v, want balance 500 xp 0 level 1 (no discoverer XP on player buys)", alice)
		}
		if u := app.userRow(buyerIDs[win]); u.Balance != 0 || u.XP != 0 || u.Level != 1 {
			t.Fatalf("winning buyer = %+v, want balance 0 xp 0 level 1", u)
		}
		if inv := app.inventoryAmounts(buyerIDs[win]); len(inv) != 1 || inv[f.mudID] != k {
			t.Fatalf("winning buyer inventory = %v, want {mud:%d}", inv, k)
		}
		for _, idx := range losers {
			if u := app.userRow(buyerIDs[idx]); u.Balance != fullCost || u.XP != 0 {
				t.Fatalf("losing buyer %d = %+v, want balance %d xp 0", idx, u, fullCost)
			}
			if inv := app.inventoryAmounts(buyerIDs[idx]); len(inv) != 0 {
				t.Fatalf("losing buyer %d inventory = %v, want empty", idx, inv)
			}
		}
	})
}

// --- 2. Buy inventory-full rollback race ------------------------------------

func TestConcurrencyGameplayBuyInventoryFullRollback(t *testing.T) {
	t.Run("one free capacity for the material and buys of 2 all roll back", func(t *testing.T) {
		app, f := newSeededApp(t)
		buyer := app.insertCheapUser("almost_full_buyer", 1000)
		token := app.tokenFor(buyer)
		for slot := 1; slot <= 9; slot++ {
			app.setSlot(buyer.ID, slot, f.waterID, 10)
		}
		app.setSlot(buyer.ID, 10, f.mudID, 9) // capacity 10 -> only 1 free unit for mud
		beforeSlots := app.inventorySlots(buyer.ID)
		seller := app.insertCheapUser("full_inv_seller", 100)
		listing := app.insertMarket(&seller.ID, f.mudID, 10)
		rowsBefore := app.marketRowCount()

		const n = 5
		results := runRace(t, n, func(int) (int, []byte, error) {
			return raceRequest(app.client, http.MethodPost, app.srv.URL+"/api/market/buy",
				map[string]any{"market_id": listing.ID, "amount": 2}, token)
		})
		raceAssertNo5xx(t, results)
		for _, res := range results {
			cgRequireError(t, res, http.StatusConflict, "inventory full", "not enough space in inventory slots")
		}

		if after := app.inventorySlots(buyer.ID); !reflect.DeepEqual(beforeSlots, after) {
			t.Fatalf("buyer slots changed after rolled-back buys:\nbefore=%+v\nafter=%+v", beforeSlots, after)
		}
		if row, ok := app.marketRow(listing.ID); !ok || row.Amount != 10 {
			t.Fatalf("listing after rolled-back buys = %+v (present=%v), want amount 10 unchanged", row, ok)
		}
		if got := app.marketRowCount(); got != rowsBefore {
			t.Fatalf("market row count = %d, want %d unchanged", got, rowsBefore)
		}
		if got := app.userRow(buyer.ID); got.Balance != 1000 || got.XP != 0 || got.Level != 1 {
			t.Fatalf("buyer after rolled-back buys = %+v, want balance 1000 xp 0 level 1", got)
		}
		if got := app.userRow(seller.ID); got.Balance != 100 || got.XP != 0 {
			t.Fatalf("seller changed by rolled-back buys: %+v", got)
		}
		if got := app.userRow(f.aliceID); got.Balance != 500 || got.XP != 0 {
			t.Fatalf("discoverer alice changed by rolled-back buys: %+v", got)
		}
		if mud, _ := app.materialRowByName("mud"); mud.SoldCount != 0 {
			t.Fatalf("mud sold_count after rolled-back buys = %d, want 0", mud.SoldCount)
		}
		if events := cgRobotEvents(t, app, seller.ID); len(events) != 0 {
			t.Fatalf("rolled-back buys created robot events: %+v", events)
		}
		if inv := app.inventoryAmounts(buyer.ID); len(inv) != 2 || inv[f.waterID] != 90 || inv[f.mudID] != 9 {
			t.Fatalf("buyer inventory after rolled-back buys = %v, want water 90 mud 9", inv)
		}
	})

	t.Run("completely full inventory and buys of 1 all roll back", func(t *testing.T) {
		app, f := newSeededApp(t)
		buyer := app.insertCheapUser("full_buyer", 500)
		token := app.tokenFor(buyer)
		for slot := 1; slot <= 10; slot++ {
			app.setSlot(buyer.ID, slot, f.waterID, 10)
		}
		beforeSlots := app.inventorySlots(buyer.ID)
		seller := app.insertCheapUser("full_inv_seller2", 100)
		listing := app.insertMarket(&seller.ID, f.mudID, 5)

		const n = 3
		results := runRace(t, n, func(int) (int, []byte, error) {
			return raceRequest(app.client, http.MethodPost, app.srv.URL+"/api/market/buy",
				map[string]any{"market_id": listing.ID, "amount": 1}, token)
		})
		raceAssertNo5xx(t, results)
		for _, res := range results {
			cgRequireError(t, res, http.StatusConflict, "inventory full", "not enough space in inventory slots")
		}

		if after := app.inventorySlots(buyer.ID); !reflect.DeepEqual(beforeSlots, after) {
			t.Fatalf("buyer slots changed after rolled-back buys:\nbefore=%+v\nafter=%+v", beforeSlots, after)
		}
		if row, ok := app.marketRow(listing.ID); !ok || row.Amount != 5 {
			t.Fatalf("listing after rolled-back buys = %+v (present=%v), want amount 5 unchanged", row, ok)
		}
		if got := app.userRow(buyer.ID); got.Balance != 500 || got.XP != 0 || got.Level != 1 {
			t.Fatalf("buyer after rolled-back buys = %+v, want balance 500 xp 0 level 1", got)
		}
		if got := app.userRow(seller.ID); got.Balance != 100 || got.XP != 0 {
			t.Fatalf("seller changed by rolled-back buys: %+v", got)
		}
		if got := app.userRow(f.aliceID); got.Balance != 500 || got.XP != 0 {
			t.Fatalf("discoverer alice changed by rolled-back buys: %+v", got)
		}
		if mud, _ := app.materialRowByName("mud"); mud.SoldCount != 0 {
			t.Fatalf("mud sold_count after rolled-back buys = %d, want 0", mud.SoldCount)
		}
		if events := cgRobotEvents(t, app, seller.ID); len(events) != 0 {
			t.Fatalf("rolled-back buys created robot events: %+v", events)
		}
		if inv := app.inventoryAmounts(buyer.ID); len(inv) != 1 || inv[f.waterID] != 100 {
			t.Fatalf("buyer inventory after rolled-back buys = %v, want water 100", inv)
		}
	})
}

// --- 3. SetForSell listing cap race -----------------------------------------

func TestConcurrencyGameplaySetForSellCapRace(t *testing.T) {
	app, f := newSeededApp(t)
	seller := app.insertCheapUser("cap_seller", 500)
	token := app.tokenFor(seller)
	app.insertInventory(seller.ID, f.waterID, 20) // slots 1 and 2: 10 water each
	listing := app.insertMarket(&seller.ID, f.waterID, 6)
	rowsBefore := app.marketRowCount() // 4 fixtures + this listing

	const n = 5
	results := runRace(t, n, func(int) (int, []byte, error) {
		return raceRequest(app.client, http.MethodPost, app.srv.URL+"/api/market/set-for-sell",
			map[string]any{"material_id": f.waterID, "amount": 2}, token)
	})
	winners, losers := raceWinnersAndLosers(t, results, 2, "listing limit reached")
	if len(losers) != n-2 {
		t.Fatalf("cap race losers = %d, want %d", len(losers), n-2)
	}
	for _, idx := range winners {
		requireExactBody(t, results[idx].raw, `{"message":"item listed for sale successfully"}`)
	}
	for _, idx := range losers {
		cgRequireError(t, results[idx], http.StatusConflict, "listing limit reached", "listing amount cannot exceed 10 units")
	}

	if row, ok := app.marketRow(listing.ID); !ok || row.Amount != 10 || row.UserID == nil || *row.UserID != seller.ID {
		t.Fatalf("seller listing after cap race = %+v (present=%v), want amount 10 (cap) owned by seller", row, ok)
	}
	if got := cgCount(t, app, "market", "user_id = ?", seller.ID); got != 1 {
		t.Fatalf("seller market rows = %d, want exactly 1", got)
	}
	if got := app.marketRowCount(); got != rowsBefore {
		t.Fatalf("market row count = %d, want %d unchanged", got, rowsBefore)
	}
	if got := app.userRow(seller.ID); got.Balance != 500 || got.XP != 0 {
		t.Fatalf("seller after SetForSell race = %+v, want balance 500 xp 0 (no balance/XP change)", got)
	}
	if inv := app.inventoryAmounts(seller.ID); len(inv) != 1 || inv[f.waterID] != 16 {
		t.Fatalf("seller inventory after cap race = %v, want water 16 (20 - 2*2 successes)", inv)
	}
	slots := app.inventorySlots(seller.ID)
	if len(slots) != 10 || slots[0].Amount != 10 || slots[1].Amount != 6 {
		t.Fatalf("seller slots 1/2 after cap race = [%d %d] (total rows %d), want [10 6] (losers rolled back)", slots[0].Amount, slots[1].Amount, len(slots))
	}
	// Fixture admin row for water is untouched by the user listing.
	if admin, ok := app.marketRow(f.adminWaterID); !ok || admin.Amount != 5 || admin.UserID != nil {
		t.Fatalf("adminWater changed by cap race: %+v (present=%v)", admin, ok)
	}
}

// --- 4. SetForSell market spaces race ---------------------------------------

func TestConcurrencyGameplaySetForSellSpacesRace(t *testing.T) {
	app := newTestApp(t)
	seller := app.insertCheapUser("space_seller", 500)
	token := app.tokenFor(seller)

	// 14 distinct materials: 9 already listed (1 unit each -> 9 of 10 spaces),
	// 5 new materials held in inventory (4 units each) for the race.
	ids := make([]uint, 0, 14)
	for i := 1; i <= 14; i++ {
		m := app.insertMaterial(fmt.Sprintf("cg_space_mat_%02d", i), 10, nil, nil, nil, nil)
		ids = append(ids, m.ID)
	}
	for i := 0; i < 9; i++ {
		app.insertMarket(&seller.ID, ids[i], 1)
	}
	for i := 9; i < 14; i++ {
		app.insertInventory(seller.ID, ids[i], 4)
	}

	const n = 5
	results := runRace(t, n, func(i int) (int, []byte, error) {
		return raceRequest(app.client, http.MethodPost, app.srv.URL+"/api/market/set-for-sell",
			map[string]any{"material_id": ids[9+i], "amount": 2}, token)
	})
	winners, losers := raceWinnersAndLosers(t, results, 1, "no free market spaces")
	if len(winners) != 1 || len(losers) != n-1 {
		t.Fatalf("spaces race = %d winners / %d losers, want 1 / %d; statuses %s", len(winners), len(losers), n-1, raceStatusSummary(results))
	}
	winIdx := winners[0]
	requireExactBody(t, results[winIdx].raw, `{"message":"item listed for sale successfully"}`)
	for _, idx := range losers {
		cgRequireError(t, results[idx], http.StatusConflict, "no free market spaces", "all market spaces are in use")
	}

	winMaterial := ids[9+winIdx]
	if listing, ok := app.marketRowFor(seller.ID, winMaterial); !ok || listing.Amount != 2 {
		t.Fatalf("winning material %d listing = %+v (present=%v), want amount 2", winMaterial, listing, ok)
	}
	inv := app.inventoryAmounts(seller.ID)
	if got := inv[winMaterial]; got != 2 {
		t.Fatalf("winner material %d inventory = %d, want 2 (4 - 2 sold)", winMaterial, got)
	}
	for _, idx := range losers {
		materialID := ids[9+idx]
		if _, ok := app.marketRowFor(seller.ID, materialID); ok {
			t.Fatalf("loser material %d got a listing despite 409 no free market spaces", materialID)
		}
		if got := inv[materialID]; got != 4 {
			t.Fatalf("loser material %d inventory = %d, want 4 unchanged (rollback)", materialID, got)
		}
	}
	if used := cgCount(t, app, "market", "user_id = ?", seller.ID); used != 10 {
		t.Fatalf("seller market listings used = %d, want 10", used)
	}
	if total := cgMarketSlotsTotal(t, app, seller.ID); total != 10 {
		t.Fatalf("seller market_slots total = %d, want 10", total)
	}
	if got := app.marketRowCount(); got != 10 {
		t.Fatalf("total market rows = %d, want 10 (9 existing + 1 winner)", got)
	}
	if got := app.userRow(seller.ID); got.Balance != 500 || got.XP != 0 {
		t.Fatalf("seller changed by spaces race: %+v", got)
	}
}

// --- 5. Inventory shelf purchase race ---------------------------------------

func TestConcurrencyGameplayShelfPurchaseRace(t *testing.T) {
	app := newTestApp(t)
	user := app.insertCheapUser("shelf_buyer", 350)
	token := app.tokenFor(user)

	const n = 5
	results := runRace(t, n, func(int) (int, []byte, error) {
		return raceRequest(app.client, http.MethodPost, app.srv.URL+"/api/inventory/shelves", nil, token)
	})
	winners, losers := raceWinnersAndLosers(t, results, 1, "insufficient balance", "max inventory shelves reached")
	if len(losers) != n-1 {
		t.Fatalf("shelf race losers = %d, want %d", len(losers), n-1)
	}
	for _, idx := range losers {
		if results[idx].status != http.StatusConflict {
			t.Fatalf("shelf loser %d status = %d body=%s, want 409", idx, results[idx].status, results[idx].raw)
		}
	}

	winRaw := results[winners[0]].raw
	requireJSONKeys(t, winRaw, "message", "slots_added", "slots_total", "shelves_owned", "cost", "balance", "next_shelf_cost")
	win := decodeBody[cgShelfResponse](t, winRaw)
	if win.Message != "shelf purchased successfully" || win.SlotsAdded != 10 || win.SlotsTotal != 20 || win.ShelvesOwned != 1 ||
		win.Cost != 300 || win.Balance != 50 || win.NextShelfCost == nil || *win.NextShelfCost != 600 {
		t.Fatalf("winning shelf response = %+v, want slots 20, shelves 1, cost 300, balance 50, next cost 600", win)
	}

	slots := app.inventorySlots(user.ID)
	if len(slots) != 20 {
		t.Fatalf("inventory slot rows = %d, want 20 (no double insert)", len(slots))
	}
	for i, slot := range slots {
		if slot.SlotIndex != i+1 || slot.Capacity != 10 || slot.MaterialID != nil || slot.Amount != 0 {
			t.Fatalf("slot %d = %+v, want empty capacity 10 at index %d", i, slot, i+1)
		}
	}
	if got := app.userRow(user.ID); got.Balance != 50 || got.XP != 0 || got.Level != 1 {
		t.Fatalf("user after shelf race = %+v, want balance 50 xp 0 level 1 (debited once)", got)
	}
	// Registration state is untouched.
	if got := cgCount(t, app, "market_slots", "user_id = ? AND total = ?", user.ID, 10); got != 1 {
		t.Fatalf("market_slots rows for shelf buyer = %d, want 1", got)
	}
	if got := len(app.mixerRows(user.ID)); got != 1 {
		t.Fatalf("mixers owned by shelf buyer = %d, want 1", got)
	}
}

func TestConcurrencyGameplayFourthShelfPurchaseRace(t *testing.T) {
	app := newTestApp(t)
	user := app.insertCheapUser("shelf_buyer4", 1500)
	token := app.tokenFor(user)
	for i := 11; i <= 30; i++ {
		app.insertSlot(user.ID, i, 10, nil, 0)
	}

	const n = 5
	results := runRace(t, n, func(int) (int, []byte, error) {
		return raceRequest(app.client, http.MethodPost, app.srv.URL+"/api/inventory/shelves", nil, token)
	})
	winners, losers := raceWinnersAndLosers(t, results, 1, "insufficient balance", "max inventory shelves reached")
	if len(losers) != n-1 {
		t.Fatalf("fourth shelf race losers = %d, want %d", len(losers), n-1)
	}
	for _, idx := range losers {
		if results[idx].status != http.StatusConflict {
			t.Fatalf("fourth shelf loser %d status = %d body=%s, want 409", idx, results[idx].status, results[idx].raw)
		}
	}

	winRaw := results[winners[0]].raw
	requireJSONKeys(t, winRaw, "message", "slots_added", "slots_total", "shelves_owned", "cost", "balance", "next_shelf_cost")
	if got := strings.TrimSpace(string(gmxFieldRaw(t, winRaw, "next_shelf_cost"))); got != "null" {
		t.Fatalf("next_shelf_cost at 40 = %s, want null", got)
	}
	win := decodeBody[cgShelfResponse](t, winRaw)
	if win.Message != "shelf purchased successfully" || win.SlotsAdded != 10 || win.SlotsTotal != 40 || win.ShelvesOwned != 3 ||
		win.Cost != 1200 || win.Balance != 300 || win.NextShelfCost != nil {
		t.Fatalf("winning fourth shelf response = %+v, want slots 40, shelves 3, cost 1200, balance 300, next cost null", win)
	}

	slots := app.inventorySlots(user.ID)
	if len(slots) != 40 {
		t.Fatalf("inventory slot rows = %d, want 40 (no double insert)", len(slots))
	}
	for i, slot := range slots {
		if slot.SlotIndex != i+1 || slot.Capacity != 10 || slot.MaterialID != nil || slot.Amount != 0 {
			t.Fatalf("slot %d = %+v, want empty capacity 10 at index %d", i, slot, i+1)
		}
	}
	if got := app.userRow(user.ID); got.Balance != 300 || got.XP != 0 || got.Level != 1 {
		t.Fatalf("user after fourth shelf race = %+v, want balance 300 xp 0 level 1 (debited once)", got)
	}
}

// --- 6. Slot upgrade race ---------------------------------------------------

func TestConcurrencyGameplaySlotUpgradeRace(t *testing.T) {
	app := newTestApp(t)
	user := app.insertCheapUser("slot_upgrader", 500)
	token := app.tokenFor(user)

	const n = 5
	results := runRace(t, n, func(int) (int, []byte, error) {
		return raceRequest(app.client, http.MethodPost, app.srv.URL+"/api/inventory/slots/1/upgrade", nil, token)
	})
	winners, losers := raceWinnersAndLosers(t, results, 1, "slot already upgraded")
	if len(losers) != n-1 {
		t.Fatalf("slot upgrade race losers = %d, want %d", len(losers), n-1)
	}
	for _, idx := range losers {
		cgRequireError(t, results[idx], http.StatusConflict, "slot already upgraded", "this slot is already upgraded")
	}

	winRaw := results[winners[0]].raw
	requireJSONKeys(t, winRaw, "message", "slot", "cost", "balance")
	win := decodeBody[cgUpgradeSlotResponse](t, winRaw)
	if win.Message != "slot upgraded successfully" || win.Slot.SlotIndex != 1 || win.Slot.Capacity != 20 ||
		win.Slot.MaterialID != nil || win.Slot.Amount != 0 || win.Cost != 150 || win.Balance != 350 {
		t.Fatalf("winning slot upgrade = %+v, want slot 1 capacity 20, cost 150, balance 350", win)
	}

	slots := app.inventorySlots(user.ID)
	if len(slots) != 10 {
		t.Fatalf("inventory slot rows = %d, want 10 unchanged", len(slots))
	}
	for i, slot := range slots {
		wantCap := 10
		if i == 0 {
			wantCap = 20
		}
		if slot.Capacity != wantCap {
			t.Fatalf("slot %d capacity = %d, want %d", slot.SlotIndex, slot.Capacity, wantCap)
		}
	}
	if got := app.userRow(user.ID); got.Balance != 350 || got.XP != 0 || got.Level != 1 {
		t.Fatalf("user after slot upgrade race = %+v, want balance 350 xp 0 level 1 (debited 150 once)", got)
	}
}

// --- 7. Mixer slot purchase race --------------------------------------------

func TestConcurrencyGameplayMixerSlotPurchaseRace(t *testing.T) {
	app := newTestApp(t)
	user := app.insertCheapUser("mixer_slot_buyer", 4000)
	token := app.tokenFor(user)

	const n = 5
	results := runRace(t, n, func(int) (int, []byte, error) {
		return raceRequest(app.client, http.MethodPost, app.srv.URL+"/api/mixers/slots", nil, token)
	})
	winners, losers := raceWinnersAndLosers(t, results, 2, "insufficient balance", "max mixers reached")
	if len(losers) != n-2 {
		t.Fatalf("mixer slot race losers = %d, want %d", len(losers), n-2)
	}
	for _, idx := range losers {
		if results[idx].status != http.StatusConflict {
			t.Fatalf("mixer slot loser %d status = %d body=%s, want 409", idx, results[idx].status, results[idx].raw)
		}
	}

	// Sequential successes: slot 2 for 800 (balance 3200), then slot 3 for 1600 (balance 1600).
	seen := make(map[int]int, 2) // mixer slot -> balance reported to the winner
	for _, idx := range winners {
		raw := results[idx].raw
		requireJSONKeys(t, raw, "message", "mixer", "balance")
		got := decodeBody[cgBuyMixerResponse](t, raw)
		if got.Message != "mixer purchased successfully" || !got.Mixer.Owned || got.Mixer.MixerID == nil ||
			got.Mixer.Tier == nil || *got.Mixer.Tier != 0 || got.Mixer.TierKey == nil || *got.Mixer.TierKey != "woody" {
			t.Fatalf("winning mixer purchase = %+v, want owned tier 0 woody mixer", got)
		}
		seen[got.Mixer.Slot] = got.Balance
	}
	if len(seen) != 2 || seen[2] != 3200 || seen[3] != 1600 {
		t.Fatalf("winning mixer purchases = slot->balance %v, want {2:3200, 3:1600}", seen)
	}

	rows := app.mixerRows(user.ID)
	if len(rows) != 3 {
		t.Fatalf("owned mixers = %d, want 3 (slots 1, 2, 3): %+v", len(rows), rows)
	}
	for i, row := range rows {
		if row.SlotIndex != i+1 || row.Tier != 0 {
			t.Fatalf("mixer row %d = %+v, want slot %d tier 0", i, row, i+1)
		}
	}
	if got := cgCount(t, app, "mixers", "user_id = ?", user.ID); got != 3 {
		t.Fatalf("mixer rows in DB = %d, want 3 (no duplicate slots)", got)
	}
	if got := app.userRow(user.ID); got.Balance != 1600 || got.XP != 0 || got.Level != 1 {
		t.Fatalf("user after mixer slot race = %+v, want balance 1600 xp 0 level 1", got)
	}
}

// --- 8. Mixer upgrade race --------------------------------------------------

func TestConcurrencyGameplayMixerUpgradeRace(t *testing.T) {
	t.Run("balance covers one upgrade: one tier-up, rest insufficient balance", func(t *testing.T) {
		app := newTestApp(t)
		user := app.insertCheapUser("mixer_upgrader", 250)
		token := app.tokenFor(user)
		rows := app.mixerRows(user.ID)
		if len(rows) != 1 {
			t.Fatalf("provisioned mixers = %d, want 1", len(rows))
		}
		mixerID := rows[0].ID

		const n = 5
		results := runRace(t, n, func(int) (int, []byte, error) {
			return raceRequest(app.client, http.MethodPost, fmt.Sprintf("%s/api/mixers/%d/upgrade", app.srv.URL, mixerID), nil, token)
		})
		winners, losers := raceWinnersAndLosers(t, results, 1, "insufficient balance")
		if len(losers) != n-1 {
			t.Fatalf("mixer upgrade race losers = %d, want %d", len(losers), n-1)
		}
		for _, idx := range losers {
			cgRequireError(t, results[idx], http.StatusConflict, "insufficient balance", "insufficient balance")
		}

		winRaw := results[winners[0]].raw
		requireJSONKeys(t, winRaw, "message", "mixer", "cost", "balance")
		win := decodeBody[cgUpgradeMixerResponse](t, winRaw)
		if win.Message != "mixer upgraded successfully" || !win.Mixer.Owned || win.Mixer.Slot != 1 || win.Mixer.MixerID == nil || *win.Mixer.MixerID != mixerID ||
			win.Mixer.Tier == nil || *win.Mixer.Tier != 1 || win.Mixer.TierKey == nil || *win.Mixer.TierKey != "rocky" ||
			win.Cost != 200 || win.Balance != 50 {
			t.Fatalf("winning mixer upgrade = %+v, want slot 1 tier 1 rocky, cost 200, balance 50", win)
		}

		after := app.mixerRows(user.ID)
		if len(after) != 1 || after[0].ID != mixerID || after[0].Tier != 1 || after[0].UpgradedAt == nil {
			t.Fatalf("mixer row after upgrade race = %+v, want tier 1 with upgraded_at set", after)
		}
		if got := app.userRow(user.ID); got.Balance != 50 || got.XP != 0 || got.Level != 1 {
			t.Fatalf("user after mixer upgrade race = %+v, want balance 50 xp 0 level 1 (debited 200 once)", got)
		}
	})

	for _, tc := range []struct {
		name string
		when time.Time
	}{
		{"mixing active mix: all upgrades 409 mixer busy without debit", time.Now().Add(time.Hour)},
		{"ready active mix: all upgrades 409 mixer busy without debit", time.Now().Add(-2 * time.Minute)},
	} {
		t.Run(tc.name, func(t *testing.T) {
			app := newTestApp(t)
			user := app.insertCheapUser("busy_upgrader", 500)
			token := app.tokenFor(user)
			mixerID := app.mixerRows(user.ID)[0].ID
			water := app.insertMaterial("water", 5, nil, nil, nil, nil)
			dirt := app.insertMaterial("dirt", 15, nil, nil, nil, nil)
			active := app.insertActiveMix(user.ID, mixerID, water.ID, dirt.ID, 1, tc.when, 30)

			const n = 5
			results := runRace(t, n, func(int) (int, []byte, error) {
				return raceRequest(app.client, http.MethodPost, fmt.Sprintf("%s/api/mixers/%d/upgrade", app.srv.URL, mixerID), nil, token)
			})
			raceAssertNo5xx(t, results)
			for i, res := range results {
				if res.status != http.StatusConflict {
					t.Fatalf("busy mixer upgrade %d status = %d body=%s, want 409", i, res.status, res.raw)
				}
				raceRequireErrorBody(t, res.raw, "mixer busy", "this mixer is already mixing")
			}

			rows := app.mixerRows(user.ID)
			if len(rows) != 1 || rows[0].Tier != 0 || rows[0].UpgradedAt != nil {
				t.Fatalf("busy mixer row after race = %+v, want tier 0 and no upgraded_at", rows)
			}
			if got := app.userRow(user.ID); got.Balance != 500 {
				t.Fatalf("busy upgrade race changed balance to %d, want 500 (no debit)", got.Balance)
			}
			if _, ok := app.mixRow(active.ID); !ok {
				t.Fatalf("active mix %d disappeared during busy upgrade race", active.ID)
			}
		})
	}
}

// --- 9. Mix on the same mixer race ------------------------------------------

func TestConcurrencyGameplayMixSameMixerRace(t *testing.T) {
	t.Run("explicit mixer_id: one 200 and nine 409 mixer busy", func(t *testing.T) {
		app, userID, token, mixerID, waterID, dirtID, mudID := cgMixRaceSetup(t, "same_mixer_user")
		app.insertInventory(userID, waterID, 10)
		app.insertInventory(userID, dirtID, 10)

		const n = 10
		results := runRace(t, n, func(int) (int, []byte, error) {
			return raceRequest(app.client, http.MethodPost, app.srv.URL+"/api/mixer", map[string]any{
				"first_ingredient_id":  waterID,
				"second_ingredient_id": dirtID,
				"amount":               1,
				"mixer_id":             mixerID,
			}, token)
		})
		// Stock is ample for every request, so every loser must be 409 mixer busy.
		winners, losers := raceWinnersAndLosers(t, results, 1, "mixer busy")
		if len(losers) != n-1 {
			t.Fatalf("explicit mixer mix race losers = %d, want %d", len(losers), n-1)
		}
		for _, idx := range losers {
			cgRequireError(t, results[idx], http.StatusConflict, "mixer busy", "this mixer is already mixing")
		}

		winRaw := results[winners[0]].raw
		requireJSONKeys(t, winRaw, mixMessageKeys...)
		win := decodeBody[matrixMix](t, winRaw)
		if win.ID == 0 || win.UserID != userID || win.MixerID == nil || *win.MixerID != mixerID ||
			win.FirstIngredientID != waterID || win.SecondIngredientID != dirtID || win.Amount != 1 ||
			win.DurationSeconds != 30 || win.IsNew || win.MaterialName != "mud" || win.MaterialID != mudID ||
			win.MaterialPrice != 100 || win.SuggestedPrice != 0 || win.MaxPrice != 0 ||
			win.Message != "materials are mixing" {
			t.Fatalf("winning same-mixer mix = %+v, want mud mix on mixer %d with duration 30, material_price 100 and no price bounds", win, mixerID)
		}

		if got := raceMixCount(app, userID); got != 1 {
			t.Fatalf("mix rows for user = %d, want exactly 1", got)
		}
		if got := cgCount(t, app, "mixes", "mixer_id = ?", mixerID); got != 1 {
			t.Fatalf("active mixes on mixer %d = %d, want exactly 1", mixerID, got)
		}
		if row, ok := app.mixRow(win.ID); !ok || row.MixerID == nil || *row.MixerID != mixerID || row.DurationSeconds != 30 || row.Amount != 1 {
			t.Fatalf("stored mix = %+v (present=%v), want mixer %d duration 30 amount 1", row, ok, mixerID)
		}
		if inv := app.inventoryAmounts(userID); len(inv) != 2 || inv[waterID] != 9 || inv[dirtID] != 9 {
			t.Fatalf("inventory after same-mixer race = %v, want water 9 dirt 9 (consumed once)", inv)
		}
		if got := app.userRow(userID); got.Balance != 500 || got.XP != 0 {
			t.Fatalf("user after same-mixer race = %+v, want balance 500 xp 0 (Mix grants no XP)", got)
		}
		slot := cgMixerSlot(t, app, token, 1)
		if !slot.Owned || slot.ActiveMix == nil || slot.ActiveMix.MixID != win.ID || slot.ActiveMix.Status != "mixing" {
			t.Fatalf("GET /api/mixers slot 1 = %+v, want active mixing mix %d", slot, win.ID)
		}
	})

	t.Run("auto mixer selection: one 200 and nine 409 no idle mixer", func(t *testing.T) {
		app, userID, token, mixerID, waterID, dirtID, mudID := cgMixRaceSetup(t, "auto_mixer_user")
		app.insertInventory(userID, waterID, 10)
		app.insertInventory(userID, dirtID, 10)

		const n = 10
		results := runRace(t, n, func(int) (int, []byte, error) {
			return raceRequest(app.client, http.MethodPost, app.srv.URL+"/api/mixer", map[string]any{
				"first_ingredient_id":  waterID,
				"second_ingredient_id": dirtID,
				"amount":               1,
			}, token)
		})
		winners, losers := raceWinnersAndLosers(t, results, 1, "no idle mixer")
		if len(losers) != n-1 {
			t.Fatalf("auto mixer mix race losers = %d, want %d", len(losers), n-1)
		}
		for _, idx := range losers {
			cgRequireError(t, results[idx], http.StatusConflict, "no idle mixer", "no idle mixer available")
		}

		win := decodeBody[matrixMix](t, results[winners[0]].raw)
		if win.ID == 0 || win.UserID != userID || win.MixerID == nil || *win.MixerID != mixerID ||
			win.Amount != 1 || win.DurationSeconds != 30 || win.IsNew || win.MaterialName != "mud" || win.MaterialID != mudID ||
			win.Message != "materials are mixing" {
			t.Fatalf("winning auto-mixer mix = %+v, want mud mix on the only idle mixer %d", win, mixerID)
		}
		if got := raceMixCount(app, userID); got != 1 {
			t.Fatalf("mix rows for user = %d, want exactly 1", got)
		}
		if got := cgCount(t, app, "mixes", "mixer_id = ?", mixerID); got != 1 {
			t.Fatalf("active mixes on mixer %d = %d, want exactly 1", mixerID, got)
		}
		if inv := app.inventoryAmounts(userID); len(inv) != 2 || inv[waterID] != 9 || inv[dirtID] != 9 {
			t.Fatalf("inventory after auto-mixer race = %v, want water 9 dirt 9 (consumed once)", inv)
		}
		if got := app.userRow(userID); got.Balance != 500 || got.XP != 0 {
			t.Fatalf("user after auto-mixer race = %+v, want balance 500 xp 0", got)
		}
		slot := cgMixerSlot(t, app, token, 1)
		if !slot.Owned || slot.ActiveMix == nil || slot.ActiveMix.MixID != win.ID {
			t.Fatalf("GET /api/mixers slot 1 = %+v, want active mix %d", slot, win.ID)
		}
		if got := cgCount(t, app, "mixers", "user_id = ?", userID); got != 1 {
			t.Fatalf("mixers owned = %d, want 1 (auto selection never buys a mixer)", got)
		}
	})
}

// --- 10. Pick races ---------------------------------------------------------

func TestConcurrencyGameplayPickRace(t *testing.T) {
	t.Run("pick into almost-full inventory: all 409 inventory full, mix stays ready", func(t *testing.T) {
		app := newTestApp(t)
		user := app.insertCheapUser("almost_full_picker", 500)
		token := app.tokenFor(user)
		mixerID := app.mixerRows(user.ID)[0].ID
		water := app.insertMaterial("water", 5, nil, nil, nil, nil)
		dirt := app.insertMaterial("dirt", 15, nil, nil, nil, nil)
		mud := app.insertMaterial("mud", 100, &user.ID, &water.ID, &dirt.ID, ptrInt(30))
		// Ready active mix producing 2 mud (duration 30, started 2 minutes ago).
		mix := app.insertActiveMix(user.ID, mixerID, water.ID, dirt.ID, 2, time.Now().Add(-2*time.Minute), 30)
		// Slots 1..9 full of water; slot 10 holds 9 mud (capacity 10 -> 1 free < 2 needed).
		for slot := 1; slot <= 9; slot++ {
			app.setSlot(user.ID, slot, water.ID, 10)
		}
		app.setSlot(user.ID, 10, mud.ID, 9)
		beforeSlots := app.inventorySlots(user.ID)

		const n = 5
		results := runRace(t, n, func(int) (int, []byte, error) {
			return raceRequest(app.client, http.MethodPatch, app.srv.URL+"/api/mixer", map[string]any{"id": mix.ID}, token)
		})
		raceAssertNo5xx(t, results)
		for _, res := range results {
			cgRequireError(t, res, http.StatusConflict, "inventory full", "not enough space in inventory slots")
		}

		row, ok := app.mixRow(mix.ID)
		if !ok || row.UserID != user.ID || row.MixerID == nil || *row.MixerID != mixerID || row.Amount != 2 || row.DurationSeconds != 30 {
			t.Fatalf("mix after failed picks = %+v (present=%v), want intact ready mix on mixer %d", row, ok, mixerID)
		}
		if got := raceMixCount(app, user.ID); got != 1 {
			t.Fatalf("mix rows for user = %d, want 1", got)
		}
		if got := cgCount(t, app, "mixes", "mixer_id = ?", mixerID); got != 1 {
			t.Fatalf("active mixes on mixer %d = %d, want 1 (mixer stays occupied)", mixerID, got)
		}
		if after := app.inventorySlots(user.ID); !reflect.DeepEqual(beforeSlots, after) {
			t.Fatalf("inventory changed after failed picks:\nbefore=%+v\nafter=%+v", beforeSlots, after)
		}
		if inv := app.inventoryAmounts(user.ID); len(inv) != 2 || inv[water.ID] != 90 || inv[mud.ID] != 9 {
			t.Fatalf("inventory after failed picks = %v, want water 90 mud 9", inv)
		}
		if got := app.userRow(user.ID); got.XP != 0 || got.Level != 1 || got.Balance != 500 {
			t.Fatalf("user after failed picks = %+v, want xp 0 level 1 balance 500", got)
		}
		slot := cgMixerSlot(t, app, token, 1)
		if slot.ActiveMix == nil || slot.ActiveMix.MixID != mix.ID || slot.ActiveMix.Status != "ready" {
			t.Fatalf("GET /api/mixers slot 1 = %+v, want ready active mix %d", slot, mix.ID)
		}
	})

	t.Run("ready mix with room: one 200, rest 404, inventory and XP once, mixer freed", func(t *testing.T) {
		app := newTestApp(t)
		user := app.insertCheapUser("picker", 500)
		token := app.tokenFor(user)
		mixerID := app.mixerRows(user.ID)[0].ID
		water := app.insertMaterial("water", 5, nil, nil, nil, nil)
		dirt := app.insertMaterial("dirt", 15, nil, nil, nil, nil)
		mud := app.insertMaterial("mud", 100, &user.ID, &water.ID, &dirt.ID, ptrInt(30))
		mix := app.insertActiveMix(user.ID, mixerID, water.ID, dirt.ID, 2, time.Now().Add(-2*time.Minute), 30)

		const n = 10
		results := runRace(t, n, func(int) (int, []byte, error) {
			return raceRequest(app.client, http.MethodPatch, app.srv.URL+"/api/mixer", map[string]any{"id": mix.ID}, token)
		})
		winners, losers := raceWinnersAndLosers(t, results, 1, "mix not found")
		if len(losers) != n-1 {
			t.Fatalf("ready pick race losers = %d, want %d", len(losers), n-1)
		}
		for _, idx := range losers {
			cgRequireError(t, results[idx], http.StatusNotFound, "mix not found", "mix not found")
		}

		winRaw := results[winners[0]].raw
		requireJSONKeys(t, winRaw, "is_picked", "is_new", "remaining_seconds", "message")
		if got := decodeBody[matrixPick](t, winRaw); got != (matrixPick{
			IsPicked: true, IsNew: false, RemainingSeconds: 0, Message: "material picked successfully",
		}) {
			t.Fatalf("winning pick = %+v, want is_picked true", got)
		}

		if _, ok := app.mixRow(mix.ID); ok {
			t.Fatalf("picked mix %d still exists", mix.ID)
		}
		if got := raceMixCount(app, user.ID); got != 0 {
			t.Fatalf("mix rows for user = %d, want 0", got)
		}
		if got := cgCount(t, app, "mixes", "mixer_id = ?", mixerID); got != 0 {
			t.Fatalf("active mixes on mixer %d = %d, want 0 (mixer freed)", mixerID, got)
		}
		if inv := app.inventoryAmounts(user.ID); len(inv) != 1 || inv[mud.ID] != 2 {
			t.Fatalf("inventory after ready pick race = %v, want {mud:2} exactly once", inv)
		}
		if got := app.userRow(user.ID); got.XP != 30 || got.Level != 1 || got.Balance != 500 {
			t.Fatalf("user after ready pick race = %+v, want xp 30 level 1 balance 500 (XP once)", got)
		}
		slot := cgMixerSlot(t, app, token, 1)
		if !slot.Owned || slot.ActiveMix != nil {
			t.Fatalf("GET /api/mixers slot 1 = %+v, want owned idle mixer (active_mix null)", slot)
		}
	})
}

// --- 11. Favorites race -----------------------------------------------------

func TestConcurrencyGameplayFavoritesRace(t *testing.T) {
	app, f := newSeededApp(t)
	const n = 10
	path := fmt.Sprintf("/api/materials/%d/favorite", f.mudID)

	// Bob favorites mud first so cross-user isolation is observable.
	resp, raw := app.do(http.MethodPut, path, nil, map[string]string{"Authorization": "Bearer " + f.bobToken})
	requireStatus(t, resp, raw, http.StatusOK)
	cgRequireFavorite(t, raw, f.mudID, true, "favorite added successfully")

	putResults := runRace(t, n, func(int) (int, []byte, error) {
		return raceRequest(app.client, http.MethodPut, app.srv.URL+path, nil, f.aliceToken)
	})
	raceAssertNo5xx(t, putResults)
	for i, res := range putResults {
		if res.status != http.StatusOK {
			t.Fatalf("concurrent PUT favorite %d status = %d body=%s, want 200", i, res.status, res.raw)
		}
		cgRequireFavorite(t, res.raw, f.mudID, true, "favorite added successfully")
	}
	if got := cgCount(t, app, "material_favorites", "user_id = ? AND material_id = ?", f.aliceID, f.mudID); got != 1 {
		t.Fatalf("alice favorite rows after PUT race = %d, want exactly 1", got)
	}
	if got := cgCount(t, app, "material_favorites", "user_id = ? AND material_id = ?", f.bobID, f.mudID); got != 1 {
		t.Fatalf("bob favorite rows after alice PUT race = %d, want 1 untouched", got)
	}
	if got := cgCount(t, app, "material_favorites", "material_id = ?", f.mudID); got != 2 {
		t.Fatalf("favorite rows for mud = %d, want 2 (one per user)", got)
	}

	delResults := runRace(t, n, func(int) (int, []byte, error) {
		return raceRequest(app.client, http.MethodDelete, app.srv.URL+path, nil, f.aliceToken)
	})
	raceAssertNo5xx(t, delResults)
	for i, res := range delResults {
		if res.status != http.StatusOK {
			t.Fatalf("concurrent DELETE favorite %d status = %d body=%s, want 200", i, res.status, res.raw)
		}
		cgRequireFavorite(t, res.raw, f.mudID, false, "favorite removed successfully")
	}
	if got := cgCount(t, app, "material_favorites", "user_id = ?", f.aliceID); got != 0 {
		t.Fatalf("alice favorite rows after DELETE race = %d, want 0", got)
	}
	if got := cgCount(t, app, "material_favorites", "user_id = ? AND material_id = ?", f.bobID, f.mudID); got != 1 {
		t.Fatalf("bob favorite rows after alice DELETE race = %d, want 1 untouched", got)
	}

	// Bob still sees mud as favorite in his market export.
	resp, raw = app.get("/api/market/export", f.bobToken)
	requireStatus(t, resp, raw, http.StatusOK)
	export := decodeBody[struct {
		MarketList []struct {
			ID         uint `json:"id"`
			UserID     uint `json:"user_id"`
			MaterialID uint `json:"material_id"`
			Favorite   bool `json:"favorite"`
		} `json:"market_list"`
	}](t, raw)
	foundBobMud := false
	for _, item := range export.MarketList {
		if item.ID == f.bobMudID {
			foundBobMud = true
			if item.MaterialID != f.mudID || item.UserID != f.bobID || !item.Favorite {
				t.Fatalf("bobMud export row for bob = %+v, want favorite true", item)
			}
		}
	}
	if !foundBobMud {
		t.Fatalf("bob market export missing bobMud listing %d", f.bobMudID)
	}
}

// --- 12. Robot event ack race -----------------------------------------------

func TestConcurrencyGameplayRobotEventAckRace(t *testing.T) {
	app, f := newSeededApp(t)
	event := robotsqlite.RobotEvent{
		UserID:     f.aliceID,
		MaterialID: f.mudID,
		MarketID:   4242,
		Amount:     1,
		Price:      100,
		CreatedAt:  time.Now(),
	}
	if err := app.db.DB().Create(&event).Error; err != nil {
		t.Fatalf("insert robot event: %v", err)
	}

	const n = 10
	path := fmt.Sprintf("/api/robot-events/%d/ack", event.ID)
	results := runRace(t, n, func(int) (int, []byte, error) {
		return raceRequest(app.client, http.MethodPatch, app.srv.URL+path, nil, f.aliceToken)
	})
	raceAssertNo5xx(t, results)
	for i, res := range results {
		if res.status != http.StatusOK {
			t.Fatalf("concurrent ack %d status = %d body=%s, want 200", i, res.status, res.raw)
		}
		requireJSONKeys(t, res.raw, "message", "id", "acknowledged_at")
		got := decodeBody[cgAckResponse](t, res.raw)
		if got.Message != "robot event acknowledged" || got.ID != event.ID || got.AcknowledgedAt.IsZero() {
			t.Fatalf("ack %d response = %+v, want acknowledged event %d", i, got, event.ID)
		}
		if i > 0 && !bytes.Equal(res.raw, results[0].raw) {
			t.Fatalf("ack %d body differs from first ack:\nfirst=%s\ngot  =%s", i, results[0].raw, res.raw)
		}
	}
	first := decodeBody[cgAckResponse](t, results[0].raw)

	events := cgRobotEvents(t, app, f.aliceID)
	if len(events) != 1 || events[0].ID != event.ID || events[0].AcknowledgedAt == nil {
		t.Fatalf("robot events after ack race = %+v, want single acked event %d", events, event.ID)
	}
	if !events[0].AcknowledgedAt.Equal(first.AcknowledgedAt) {
		t.Fatalf("stored acknowledged_at = %v, want response timestamp %v (acked once)", events[0].AcknowledgedAt, first.AcknowledgedAt)
	}
	if got := cgCount(t, app, "robot_events", "user_id = ?", f.aliceID); got != 1 {
		t.Fatalf("alice robot_events rows = %d, want 1 (acks never duplicate events)", got)
	}

	// A foreign user cannot ack (or observe) alice's event and must not change its timestamp.
	resp, raw := app.do(http.MethodPatch, path, nil, map[string]string{"Authorization": "Bearer " + f.bobToken})
	requireError(t, resp, raw, http.StatusNotFound, "robot event not found", "robot event not found")
	if again := cgRobotEvents(t, app, f.aliceID); len(again) != 1 || again[0].AcknowledgedAt == nil || !again[0].AcknowledgedAt.Equal(first.AcknowledgedAt) {
		t.Fatalf("foreign ack changed alice's event: %+v", again)
	}

	// Default list hides the acked event; include_acknowledged=true returns it with the same timestamp.
	resp, raw = app.get("/api/robot-events", f.aliceToken)
	requireStatus(t, resp, raw, http.StatusOK)
	requireExactBody(t, raw, `{"events":null}`)
	resp, raw = app.get("/api/robot-events?include_acknowledged=true", f.aliceToken)
	requireStatus(t, resp, raw, http.StatusOK)
	listed := decodeBody[cgEventsResponse](t, raw).Events
	if len(listed) != 1 || listed[0].ID != event.ID || listed[0].AcknowledgedAt == nil || !listed[0].AcknowledgedAt.Equal(first.AcknowledgedAt) {
		t.Fatalf("include_acknowledged list = %+v, want acked event %d with timestamp %v", listed, event.ID, first.AcknowledgedAt)
	}
}
