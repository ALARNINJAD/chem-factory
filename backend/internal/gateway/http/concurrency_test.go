package httpserver_test

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"sync"
	"testing"
	"time"

	"chem-factory/pkg/gameconfig"
)

// --- Race helpers -----------------------------------------------------------

type raceResult struct {
	status int
	raw    []byte
	err    error
}

// raceRequest performs one HTTP request without touching testing.T so it is
// safe to call from goroutines; all assertions run after the barrier joins.
func raceRequest(client *http.Client, method, url string, payload any, token string) (int, []byte, error) {
	var body io.Reader
	if payload != nil {
		raw, err := json.Marshal(payload)
		if err != nil {
			return 0, nil, err
		}
		body = bytes.NewReader(raw)
	}
	req, err := http.NewRequest(method, url, body)
	if err != nil {
		return 0, nil, err
	}
	if payload != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := client.Do(req)
	if err != nil {
		return 0, nil, err
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(resp.Body)
	if err != nil {
		return 0, nil, err
	}
	return resp.StatusCode, raw, nil
}

// runRace releases n goroutines through a start barrier and collects each
// indexed result after all of them finish.
func runRace(t *testing.T, n int, fn func(i int) (int, []byte, error)) []raceResult {
	t.Helper()
	start := make(chan struct{})
	results := make([]raceResult, n)
	var wg sync.WaitGroup
	wg.Add(n)
	for i := 0; i < n; i++ {
		go func(i int) {
			defer wg.Done()
			<-start
			results[i].status, results[i].raw, results[i].err = fn(i)
		}(i)
	}
	close(start)
	wg.Wait()
	for i, res := range results {
		if res.err != nil {
			t.Fatalf("race request %d transport error: %v", i, res.err)
		}
	}
	return results
}

func raceStatusSummary(results []raceResult) string {
	counts := make(map[int]int, len(results))
	for _, res := range results {
		counts[res.status]++
	}
	return fmt.Sprintf("%v", counts)
}

func raceAssertNo5xx(t *testing.T, results []raceResult) {
	t.Helper()
	for i, res := range results {
		if res.status >= 500 {
			t.Fatalf("race request %d returned 5xx status %d: %s", i, res.status, res.raw)
		}
	}
}

// raceRequireErrorBody asserts the exact two-key error envelope of a raw body.
func raceRequireErrorBody(t *testing.T, raw []byte, wantErr, wantMsg string) {
	t.Helper()
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(raw, &fields); err != nil {
		t.Fatalf("error body is not a JSON object: %q: %v", raw, err)
	}
	if keys := sortedKeys(fields); len(keys) != 2 || keys[0] != "error" || keys[1] != "message" {
		t.Fatalf("error envelope keys = %v, want [error message]; body = %s", keys, raw)
	}
	got := decodeBody[errorEnvelope](t, raw)
	if got.Error != wantErr || got.Message != wantMsg {
		t.Fatalf("error envelope = %+v, want {Error:%q Message:%q}", got, wantErr, wantMsg)
	}
}

func raceErrorName(t *testing.T, res raceResult) string {
	t.Helper()
	var env errorEnvelope
	if err := json.Unmarshal(res.raw, &env); err != nil {
		t.Fatalf("race error body (status %d) is not a JSON envelope: %q: %v", res.status, res.raw, err)
	}
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(res.raw, &fields); err != nil {
		t.Fatalf("race error body is not a JSON object: %q", res.raw)
	}
	requireJSONKeys(t, res.raw, "error", "message")
	if env.Error == "" || env.Message == "" {
		t.Fatalf("race error envelope is incomplete: %+v (body %s)", env, res.raw)
	}
	return env.Error
}

// raceWinnersAndLosers classifies results: 200 is a win, every other result
// must be a 4xx whose error name is in allowedLoserErrors (never a 5xx, never a
// 2xx/3xx surprise).
func raceWinnersAndLosers(t *testing.T, results []raceResult, wantWins int, allowedLoserErrors ...string) (winners, losers []int) {
	t.Helper()
	raceAssertNo5xx(t, results)
	allowed := make(map[string]struct{}, len(allowedLoserErrors))
	for _, name := range allowedLoserErrors {
		allowed[name] = struct{}{}
	}
	for i, res := range results {
		if res.status == http.StatusOK {
			winners = append(winners, i)
			continue
		}
		if res.status < 400 || res.status >= 500 {
			t.Fatalf("race request %d: unexpected status %d body=%s", i, res.status, res.raw)
		}
		name := raceErrorName(t, res)
		if _, ok := allowed[name]; !ok {
			t.Fatalf("race request %d: loser error %q (status %d) is not in allowed set %v; body=%s",
				i, name, res.status, allowedLoserErrors, res.raw)
		}
		losers = append(losers, i)
	}
	if len(winners) != wantWins {
		t.Fatalf("race produced %d winners, want %d; statuses %s", len(winners), wantWins, raceStatusSummary(results))
	}
	return winners, losers
}

// newRaceBuyers inserts n distinct users with the given starting balance.
func newRaceBuyers(a *testApp, prefix string, n, balance int) (ids []uint, tokens []string) {
	for i := 0; i < n; i++ {
		u := a.insertCheapUser(fmt.Sprintf("%s%02d", prefix, i), balance)
		ids = append(ids, u.ID)
		tokens = append(tokens, a.tokenFor(u))
	}
	return ids, tokens
}

func raceMixCount(a *testApp, userID uint) int64 {
	a.t.Helper()
	var n int64
	if err := a.db.DB().Table("mixes").Where("user_id = ?", userID).Count(&n).Error; err != nil {
		a.t.Fatalf("count mixes for user %d: %v", userID, err)
	}
	return n
}

// --- 1. Pick race -----------------------------------------------------------

func TestConcurrencyPickRace(t *testing.T) {
	app, f := newSeededApp(t)
	const n = 20

	results := runRace(t, n, func(int) (int, []byte, error) {
		return raceRequest(app.client, http.MethodPatch, app.srv.URL+"/api/mixer",
			map[string]any{"id": f.mixReadyID}, f.aliceToken)
	})
	winners, losers := raceWinnersAndLosers(t, results, 1, "mix not found", "insufficient items")
	if len(losers) != n-1 {
		t.Fatalf("pick race losers = %d, want %d", len(losers), n-1)
	}
	for _, idx := range losers {
		if results[idx].status != http.StatusNotFound && results[idx].status != http.StatusConflict {
			t.Fatalf("losing pick %d status = %d body=%s, want 404 or 409", idx, results[idx].status, results[idx].raw)
		}
	}

	winRaw := results[winners[0]].raw
	requireJSONKeys(t, winRaw, "is_picked", "is_new", "remaining_seconds", "message")
	if got := decodeBody[matrixPick](t, winRaw); got != (matrixPick{
		IsPicked: true, IsNew: false, RemainingSeconds: 0, Message: "material picked successfully",
	}) {
		t.Fatalf("winning pick = %+v, want is_picked true", got)
	}

	if _, ok := app.mixRow(f.mixReadyID); ok {
		t.Fatalf("mixReady still exists after the pick race")
	}
	if got := app.inventoryAmounts(f.aliceID); len(got) != 3 || got[f.waterID] != 10 || got[f.dirtID] != 4 || got[f.mudID] != 4 {
		t.Fatalf("alice inventory after pick race = %v, want water 10 dirt 4 mud 4 (+2 exactly once)", got)
	}
	alice := app.userRow(f.aliceID)
	if alice.XP != 30 || alice.Level != 1 || alice.Balance != 500 {
		t.Fatalf("alice after pick race = %+v, want xp 30 level 1 balance 500 (+30 exactly once)", alice)
	}
	if bob := app.userRow(f.bobID); bob.XP != 0 || bob.Balance != 100 {
		t.Fatalf("bob changed by alice's pick race: %+v", bob)
	}
	for name, id := range map[string]uint{"mixPending": f.mixPendingID, "mixUndiscovered": f.mixUndiscoveredID} {
		if _, ok := app.mixRow(id); !ok {
			t.Fatalf("%s was affected by the mixReady pick race", name)
		}
	}
}

// --- 2. Scarce admin Buy race -----------------------------------------------

func TestConcurrencyScarceAdminBuyRace(t *testing.T) {
	app, f := newSeededApp(t)
	const n = 20
	water, ok := app.materialRowByName("water")
	if !ok {
		t.Fatalf("fixture material water not found")
	}
	price := water.Price

	// The fixture adminWater listing starts with 5 units; scarce race uses 3.
	if err := app.db.DB().Table("market").Where("id = ?", f.adminWaterID).Update("amount", 3).Error; err != nil {
		t.Fatalf("set adminWater amount to 3: %v", err)
	}
	buyerIDs, buyerTokens := newRaceBuyers(app, "scarce_buyer_", n, 100)

	results := runRace(t, n, func(i int) (int, []byte, error) {
		return raceRequest(app.client, http.MethodPost, app.srv.URL+"/api/market/buy",
			map[string]any{"market_id": f.adminWaterID, "amount": 1}, buyerTokens[i])
	})
	winners, losers := raceWinnersAndLosers(t, results, 3, "insufficient items", "market not found")
	if len(losers) != n-3 {
		t.Fatalf("scarce buy losers = %d, want %d", len(losers), n-3)
	}

	if _, ok := app.marketRow(f.adminWaterID); ok {
		t.Fatalf("adminWater listing still exists after 3 scarce sales")
	}
	// The three successful buys are serialized, so their responses carry the
	// post-increment sold_count values 1, 2 and 3 exactly once each.
	soldCounts := make(map[int]bool, len(winners))
	for _, idx := range winners {
		requireJSONKeys(t, results[idx].raw, "message", "material_id", "amount", "sold_count", "favorite")
		buy := decodeBody[buyResponseBody](t, results[idx].raw)
		if buy.Message != "purchase completed successfully" || buy.MaterialID != f.waterID ||
			buy.Amount != 1 || buy.Favorite {
			t.Fatalf("winning buyer %d buy response = %+v, want water amount 1 favorite=false", idx, buy)
		}
		if buy.SoldCount < 1 || buy.SoldCount > 3 || soldCounts[buy.SoldCount] {
			t.Fatalf("winning buyer %d sold_count = %d, want unique values 1..3; seen %v", idx, buy.SoldCount, soldCounts)
		}
		soldCounts[buy.SoldCount] = true
		u := app.userRow(buyerIDs[idx])
		if u.Balance != 100-price || u.XP != 0 || u.Level != 1 {
			t.Fatalf("winning buyer %d = %+v, want balance %d xp 0 level 1 (debited once)", idx, u, 100-price)
		}
		if inv := app.inventoryAmounts(buyerIDs[idx]); len(inv) != 1 || inv[f.waterID] != 1 {
			t.Fatalf("winning buyer %d inventory = %v, want {water:1}", idx, inv)
		}
	}
	if len(soldCounts) != 3 {
		t.Fatalf("sold_count set across winners = %v, want {1,2,3}", soldCounts)
	}
	if updatedWater, ok := app.materialRowByName("water"); !ok || updatedWater.SoldCount != 3 {
		t.Fatalf("water sold_count after scarce race = %+v (present=%v), want 3", updatedWater, ok)
	}
	for _, idx := range losers {
		u := app.userRow(buyerIDs[idx])
		if u.Balance != 100 || u.XP != 0 {
			t.Fatalf("losing buyer %d = %+v, want balance 100 xp 0", idx, u)
		}
		if inv := app.inventoryAmounts(buyerIDs[idx]); len(inv) != 0 {
			t.Fatalf("losing buyer %d inventory = %v, want empty", idx, inv)
		}
	}

	buyerTotal := 0
	for _, id := range buyerIDs {
		buyerTotal += app.userRow(id).Balance
	}
	if want := n*100 - 3*price; buyerTotal != want {
		t.Fatalf("buyer balance sum = %d, want %d (decreased by 3*price; admin credit none)", buyerTotal, want)
	}
	alice, bob, carol := app.userRow(f.aliceID), app.userRow(f.bobID), app.userRow(f.carolID)
	if alice.Balance != 500 || alice.XP != 0 || bob.Balance != 100 || bob.XP != 0 || carol.Balance != 50 || carol.XP != 0 {
		t.Fatalf("scarce admin buy changed seeded users: alice=%+v bob=%+v carol=%+v", alice, bob, carol)
	}
	// Global conservation: total balance decreases by exactly 3*price.
	gotTotal := buyerTotal + alice.Balance + bob.Balance + carol.Balance
	wantTotal := n*100 + 500 + 100 + 50 - 3*price
	if gotTotal != wantTotal {
		t.Fatalf("global balance sum = %d, want %d", gotTotal, wantTotal)
	}
}

// --- 3. User-listing Buy race -----------------------------------------------

func TestConcurrencyUserListingBuyRace(t *testing.T) {
	app, f := newSeededApp(t)
	const n = 10
	mud, ok := app.materialRowByName("mud")
	if !ok || mud.MixTime == nil {
		t.Fatalf("fixture material mud not loaded with mix_time: %+v (present=%v)", mud, ok)
	}
	price := mud.Price
	buyerIDs, buyerTokens := newRaceBuyers(app, "listing_buyer_", n, 100)

	results := runRace(t, n, func(i int) (int, []byte, error) {
		return raceRequest(app.client, http.MethodPost, app.srv.URL+"/api/market/buy",
			map[string]any{"market_id": f.bobMudID, "amount": 1}, buyerTokens[i])
	})
	winners, losers := raceWinnersAndLosers(t, results, 2, "insufficient items", "market not found")
	if len(losers) != n-2 {
		t.Fatalf("user-listing buy losers = %d, want %d", len(losers), n-2)
	}

	if _, ok := app.marketRow(f.bobMudID); ok {
		t.Fatalf("bobMud listing still exists after 2 sales")
	}
	// Player-to-player buys credit the seller's balance only; no seller,
	// discoverer or buyer XP is granted.
	bob := app.userRow(f.bobID)
	if bob.Balance != 100+2*price || bob.XP != 0 || bob.Level != 1 {
		t.Fatalf("bob (seller) = %+v, want balance %d xp 0 level 1", bob, 100+2*price)
	}
	alice := app.userRow(f.aliceID)
	if alice.Balance != 500 || alice.XP != 0 || alice.Level != 1 {
		t.Fatalf("alice (discoverer) = %+v, want balance 500 xp 0 level 1 (no discoverer XP on player buys)", alice)
	}
	carol := app.userRow(f.carolID)
	if carol.Balance != 50 || carol.XP != 0 {
		t.Fatalf("carol changed by user-listing race: %+v", carol)
	}

	buyerTotal := 0
	for i, id := range buyerIDs {
		u := app.userRow(id)
		buyerTotal += u.Balance
		if u.XP != 0 || u.Level != 1 {
			t.Fatalf("buyer %d XP/level changed: %+v", i, u)
		}
	}
	mudSoldCounts := make(map[int]bool, len(winners))
	for _, idx := range winners {
		requireJSONKeys(t, results[idx].raw, "message", "material_id", "amount", "sold_count", "favorite")
		buy := decodeBody[buyResponseBody](t, results[idx].raw)
		if buy.Message != "purchase completed successfully" || buy.MaterialID != f.mudID ||
			buy.Amount != 1 || buy.Favorite {
			t.Fatalf("winning buyer %d buy response = %+v, want mud amount 1 favorite=false", idx, buy)
		}
		if buy.SoldCount < 1 || buy.SoldCount > 2 || mudSoldCounts[buy.SoldCount] {
			t.Fatalf("winning buyer %d sold_count = %d, want unique values 1..2; seen %v", idx, buy.SoldCount, mudSoldCounts)
		}
		mudSoldCounts[buy.SoldCount] = true
		if got := app.userRow(buyerIDs[idx]).Balance; got != 0 {
			t.Fatalf("winning buyer %d balance = %d, want 0", idx, got)
		}
		if inv := app.inventoryAmounts(buyerIDs[idx]); len(inv) != 1 || inv[f.mudID] != 1 {
			t.Fatalf("winning buyer %d inventory = %v, want {mud:1}", idx, inv)
		}
	}
	if len(mudSoldCounts) != 2 {
		t.Fatalf("mud sold_count set across winners = %v, want {1,2}", mudSoldCounts)
	}
	if updatedMud, ok := app.materialRowByName("mud"); !ok || updatedMud.SoldCount != 2 {
		t.Fatalf("mud sold_count after user-listing race = %+v (present=%v), want 2", updatedMud, ok)
	}
	for _, idx := range losers {
		if got := app.userRow(buyerIDs[idx]).Balance; got != 100 {
			t.Fatalf("losing buyer %d balance = %d, want 100", idx, got)
		}
		if inv := app.inventoryAmounts(buyerIDs[idx]); len(inv) != 0 {
			t.Fatalf("losing buyer %d inventory = %v, want empty", idx, inv)
		}
	}
	if want := n*100 - 2*price; buyerTotal != want {
		t.Fatalf("buyer balance sum = %d, want %d", buyerTotal, want)
	}
	// Conservation: buyers pay 2*price and bob receives exactly 2*price.
	gotTotal := buyerTotal + bob.Balance + alice.Balance + carol.Balance
	wantTotal := n*100 + 100 + 500 + 50
	if gotTotal != wantTotal {
		t.Fatalf("global balance sum = %d, want %d", gotTotal, wantTotal)
	}
}

// --- 4. Balance race --------------------------------------------------------

func TestConcurrencyBalanceRace(t *testing.T) {
	app, f := newSeededApp(t)
	const n = 10
	// Mud costs 100; bob starts with exactly 100 and buys the same 5-unit admin
	// listing concurrently with his own token.
	adminMud := app.insertMarket(nil, f.mudID, 5)

	results := runRace(t, n, func(int) (int, []byte, error) {
		return raceRequest(app.client, http.MethodPost, app.srv.URL+"/api/market/buy",
			map[string]any{"market_id": adminMud.ID, "amount": 1}, f.bobToken)
	})
	raceAssertNo5xx(t, results)
	wins, insufficient := 0, 0
	for i, res := range results {
		switch res.status {
		case http.StatusOK:
			wins++
			requireBuyResponse(t, res.raw, f.mudID, 1, 1, false)
		case http.StatusConflict:
			insufficient++
			raceRequireErrorBody(t, res.raw, "insufficient balance", "insufficient balance")
		default:
			t.Fatalf("balance race request %d: status = %d body=%s, want 200 or 409 insufficient balance", i, res.status, res.raw)
		}
	}
	if wins != 1 || insufficient != n-1 {
		t.Fatalf("balance race = %d wins / %d insufficient-balance, want 1 / %d; statuses %s",
			wins, insufficient, n-1, raceStatusSummary(results))
	}

	if row, ok := app.marketRow(adminMud.ID); !ok || row.Amount != 4 || row.UserID != nil {
		t.Fatalf("adminMud after balance race = %+v (present=%v), want amount 4 and NULL user_id", row, ok)
	}
	bob := app.userRow(f.bobID)
	if bob.Balance != 0 || bob.XP != 0 || bob.Level != 1 {
		t.Fatalf("bob after balance race = %+v, want balance 0 xp 0 level 1", bob)
	}
	if inv := app.inventoryAmounts(f.bobID); len(inv) != 2 || inv[f.waterID] != 1 || inv[f.mudID] != 3 {
		t.Fatalf("bob inventory after balance race = %v, want water 1 mud 3 (+1 mud exactly once)", inv)
	}
	// The single successful buy was an admin listing: no discoverer XP is paid on player buys.
	alice := app.userRow(f.aliceID)
	if alice.Balance != 500 || alice.XP != 0 || alice.Level != 1 {
		t.Fatalf("alice after balance race = %+v, want balance 500 xp 0 level 1", alice)
	}
	if got := app.marketRowCount(); got != 5 {
		t.Fatalf("market row count = %d, want 5", got)
	}
	if mud, ok := app.materialRowByName("mud"); !ok || mud.SoldCount != 1 {
		t.Fatalf("mud sold_count after balance race = %+v (present=%v), want 1", mud, ok)
	}
}

// --- 5. SetForSell race -----------------------------------------------------

func TestConcurrencySetForSellRace(t *testing.T) {
	app, f := newSeededApp(t)
	// Alice starts with 5 water (slot-backed) so the 2x4 sell race leaves exactly 1.
	app.setMaterialAmount(f.aliceID, f.waterID, 5)
	if got := app.inventoryAmounts(f.aliceID); got[f.waterID] != 5 {
		t.Fatalf("alice water fixture = %d, want 5", got[f.waterID])
	}

	results := runRace(t, 2, func(int) (int, []byte, error) {
		return raceRequest(app.client, http.MethodPost, app.srv.URL+"/api/market/set-for-sell",
			map[string]any{"material_id": f.waterID, "amount": 4}, f.aliceToken)
	})
	winners, losers := raceWinnersAndLosers(t, results, 1, "insufficient items")
	if len(losers) != 1 || results[losers[0]].status != http.StatusConflict {
		t.Fatalf("set-for-sell loser = %+v, want exactly one 409 insufficient items", results[losers[0]])
	}
	requireExactBody(t, results[winners[0]].raw, `{"message":"item listed for sale successfully"}`)

	if got := app.inventoryAmounts(f.aliceID); len(got) != 3 || got[f.waterID] != 1 || got[f.dirtID] != 4 || got[f.mudID] != 2 {
		t.Fatalf("alice inventory after set-for-sell race = %v, want water 1 dirt 4 mud 2", got)
	}
	if listing, ok := app.marketRowFor(f.aliceID, f.waterID); !ok || listing.Amount != 4 {
		t.Fatalf("alice water listing = %+v (present=%v), want amount 4", listing, ok)
	}
	var rows int64
	if err := app.db.DB().Table("market").
		Where("user_id = ? AND material_id = ?", f.aliceID, f.waterID).
		Count(&rows).Error; err != nil {
		t.Fatalf("count alice water market rows: %v", err)
	}
	if rows != 1 {
		t.Fatalf("alice water market rows = %d, want exactly 1", rows)
	}
	if admin, ok := app.marketRow(f.adminWaterID); !ok || admin.Amount != 5 || admin.UserID != nil {
		t.Fatalf("adminWater after race = %+v (present=%v), want untouched amount 5 and NULL user_id", admin, ok)
	}
	if got := app.marketRowCount(); got != 5 {
		t.Fatalf("market row count = %d, want 5", got)
	}
}

// --- 6. Same-ingredient Mix race --------------------------------------------

func TestConcurrencySameIngredientMixRace(t *testing.T) {
	t.Run("water 5 amount 2: one winner consumes the doubled amount", func(t *testing.T) {
		app := newTestApp(t)
		water := app.insertMaterial("water", 5, nil, nil, nil, nil)
		app.insertMaterial("dirt", 15, nil, nil, nil, nil) // exists, intentionally not in inventory
		mixer := app.insertCheapUser("mixer", 500)
		mixerToken := app.tokenFor(mixer)
		app.insertInventory(mixer.ID, water.ID, 5)

		results := runRace(t, 2, func(int) (int, []byte, error) {
			return raceRequest(app.client, http.MethodPost, app.srv.URL+"/api/mixer", map[string]any{
				"first_ingredient_id":  water.ID,
				"second_ingredient_id": water.ID,
				"amount":               2,
			}, mixerToken)
		})
		// No mixer_id: both goroutines auto-pick the single idle mixer (slot 1).
		// The winner claims it and consumes 4; the loser sees no idle mixer.
		winners, losers := raceWinnersAndLosers(t, results, 1, "no idle mixer")
		if len(losers) != 1 || results[losers[0]].status != http.StatusConflict {
			t.Fatalf("same-ingredient mix loser = %+v, want exactly one 409 no idle mixer", results[losers[0]])
		}
		raceRequireErrorBody(t, results[losers[0]].raw, "no idle mixer", "no idle mixer available")

		winRaw := results[winners[0]].raw
		requireJSONKeys(t, winRaw, mixUnnamedMessageKeys...)
		win := decodeBody[matrixMix](t, winRaw)
		if win.ID == 0 || win.UserID != mixer.ID || win.FirstIngredientID != water.ID || win.SecondIngredientID != water.ID ||
			win.Amount != 2 || win.Username != "mixer" || !win.IsNew || win.MaterialName != "" ||
			win.Message != "materials are mixing" || win.RemainingSeconds <= 0 || win.RemainingSeconds > 30 {
			t.Fatalf("winning same-ingredient mix = %+v, want unnamed water+water mix amount 2", win)
		}
		mixers := app.mixerRows(mixer.ID)
		if len(mixers) != 1 {
			t.Fatalf("mixer user owns %d mixers, want 1 provisioned slot", len(mixers))
		}
		if win.MixerID == nil || *win.MixerID != mixers[0].ID || win.DurationSeconds != 30 ||
			!win.ReadyAt.Equal(win.DateTime.Add(30*time.Second)) {
			t.Fatalf("winning same-ingredient mix timing = %+v, want mixer %d duration 30 ready_at date_time+30s", win, mixers[0].ID)
		}
		requireMixMeta(t, win, 0, "", "", false, 0, 0)
		// Unnamed water+water mix at discovery 30s: suggested (5+5)*2+60=80, max (5+5)*3+60=90.
		if win.SuggestedPrice != 80 || win.MaxPrice != 90 {
			t.Fatalf("winning same-ingredient price bounds = (%d, %d), want (80, 90)", win.SuggestedPrice, win.MaxPrice)
		}
		// Same-ingredient consumes 2*amount = 4: 5 - 4 = 1 left, exactly one mix row.
		if got := app.inventoryAmounts(mixer.ID); len(got) != 1 || got[water.ID] != 1 {
			t.Fatalf("mixer inventory after same-ingredient race = %v, want water 1", got)
		}
		if got := raceMixCount(app, mixer.ID); got != 1 {
			t.Fatalf("mixer mix rows = %d, want exactly 1", got)
		}
	})

	t.Run("water 3 amount 2: both fail and rollback keeps inventory whole", func(t *testing.T) {
		// Design §3.3 requires 2*amount for a same-ingredient mix, so with only 3
		// units neither concurrent request can commit and nothing may change.
		app := newTestApp(t)
		water := app.insertMaterial("water", 5, nil, nil, nil, nil)
		mixer := app.insertCheapUser("mixer", 500)
		mixerToken := app.tokenFor(mixer)
		app.insertInventory(mixer.ID, water.ID, 3)

		results := runRace(t, 2, func(int) (int, []byte, error) {
			return raceRequest(app.client, http.MethodPost, app.srv.URL+"/api/mixer", map[string]any{
				"first_ingredient_id":  water.ID,
				"second_ingredient_id": water.ID,
				"amount":               2,
			}, mixerToken)
		})
		raceAssertNo5xx(t, results)
		for i, res := range results {
			if res.status != http.StatusConflict {
				t.Fatalf("short same-ingredient request %d: status = %d body=%s, want 409", i, res.status, res.raw)
			}
			raceRequireErrorBody(t, res.raw, "insufficient items", "not enough items")
		}
		if got := app.inventoryAmounts(mixer.ID); len(got) != 1 || got[water.ID] != 3 {
			t.Fatalf("mixer inventory after failed same-ingredient race = %v, want water 3 (rolled back)", got)
		}
		if got := raceMixCount(app, mixer.ID); got != 0 {
			t.Fatalf("mixer mix rows = %d, want 0", got)
		}
	})
}

// --- 7. NewMaterial races ---------------------------------------------------

func TestConcurrencyNewMaterialRace(t *testing.T) {
	const (
		racePrice   = 10
		raceMixTime = 5
	)
	// Naming XP depends on ingredient prices and mix_time, never on the chosen price.
	waterWaterXP := gameconfig.NamingXP(5, 5, raceMixTime) // 5*5 + 10/2 = 30

	t.Run("same unnamed recipe: one winner, one mix already named", func(t *testing.T) {
		app, f := newSeededApp(t)
		// Both alice and bob own an undiscovered mix of the same unnamed recipe (water+water).
		bobMix := app.insertMix(f.bobID, f.waterID, f.waterID, 1, time.Now().Add(-2*time.Minute))

		tokens := [2]string{f.aliceToken, f.bobToken}
		mixIDs := [2]uint{f.mixUndiscoveredID, bobMix.ID}
		names := [2]string{"alice_foam", "bob_foam"}
		results := runRace(t, 2, func(i int) (int, []byte, error) {
			return raceRequest(app.client, http.MethodPatch, app.srv.URL+"/api/mixer/new", map[string]any{
				"id": mixIDs[i], "name": names[i], "price": racePrice, "mix_time": raceMixTime,
			}, tokens[i])
		})
		winners, losers := raceWinnersAndLosers(t, results, 1, "mix already named")
		if len(losers) != 1 || results[losers[0]].status != http.StatusConflict {
			t.Fatalf("new-material race loser = %+v, want exactly one 409 mix already named", results[losers[0]])
		}

		win := winners[0]
		t.Logf("NewMaterial race winner: %s (request %d, loser status %d)", names[win], win, results[losers[0]].status)
		requireJSONKeys(t, results[win].raw, mixMessageKeys...)
		resp := decodeBody[matrixMix](t, results[win].raw)
		if resp.ID != mixIDs[win] || resp.MaterialName != names[win] || resp.IsNew || resp.Message != "material named successfully" {
			t.Fatalf("winning NewMaterial response = %+v, want material_name %q for mix %d", resp, names[win], mixIDs[win])
		}
		// Both race mixes are legacy fixtures: naming does not claim a mixer.
		if resp.MixerID != nil || resp.DurationSeconds != 0 {
			t.Fatalf("winning NewMaterial mixer fields = mixer_id %v duration %d, want legacy null/0", resp.MixerID, resp.DurationSeconds)
		}

		userIDs := [2]uint{f.aliceID, f.bobID}
		winUser, loseUser := userIDs[win], userIDs[1-win]
		startBalance := [2]int{500, 100} // alice, bob fixture balances
		if waterWaterXP != 30 {
			t.Fatalf("test expectation drift: water+water naming xp = %d, want 30", waterWaterXP)
		}
		if got := app.userRow(winUser); got.XP != waterWaterXP || got.Level != 1 || got.Balance != startBalance[win] {
			t.Fatalf("winner after NewMaterial race = %+v, want xp %d level 1 balance %d (unchanged)", got, waterWaterXP, startBalance[win])
		}
		if got := app.userRow(loseUser); got.XP != 0 || got.Level != 1 {
			t.Fatalf("loser after NewMaterial race = %+v, want xp 0 level 1", got)
		}

		var recipeRows int64
		if err := app.db.DB().Table("materials").
			Where("first_ingredient_id = ? AND second_ingredient_id = ?", f.waterID, f.waterID).
			Count(&recipeRows).Error; err != nil {
			t.Fatalf("count recipe materials: %v", err)
		}
		if recipeRows != 1 {
			t.Fatalf("materials for recipe (water,water) = %d, want exactly 1", recipeRows)
		}
		if got := app.materialCount(); got != 4 {
			t.Fatalf("material count = %d, want 4 (fixtures 3 + winner)", got)
		}
		mat, ok := app.materialRowByName(names[win])
		if !ok || mat.UserID == nil || *mat.UserID != winUser || mat.Price != racePrice ||
			mat.MixTime == nil || *mat.MixTime != raceMixTime ||
			mat.FirstIngredientID == nil || *mat.FirstIngredientID != f.waterID ||
			mat.SecondIngredientID == nil || *mat.SecondIngredientID != f.waterID {
			t.Fatalf("winning material %q = %+v (present=%v), want owner %d recipe (water,water)", names[win], mat, ok, winUser)
		}
		if mat.Type != "solid" || mat.Logo != materialLogoJSON(t, names[win]) || mat.SoldCount != 0 {
			t.Fatalf("winning material %q defaults = type %q logo %s sold_count %d, want solid/default logo/0", names[win], mat.Type, mat.Logo, mat.SoldCount)
		}
		if resp.MaterialID != mat.ID || resp.MaterialType != "solid" || string(resp.MaterialLogo) != materialLogoJSON(t, names[win]) ||
			resp.Favorite || resp.SoldCount != 0 || resp.MaterialPrice != racePrice || resp.SuggestedPrice != 0 || resp.MaxPrice != 0 {
			t.Fatalf("winning NewMaterial meta = %+v, want material_id %d solid/default logo/favorite false/sold_count 0/material_price %d/no bounds", resp, mat.ID, racePrice)
		}
		if _, ok := app.materialRowByName(names[1-win]); ok {
			t.Fatalf("loser's material %q was created despite the 409", names[1-win])
		}
		if _, ok := app.mixRow(f.mixUndiscoveredID); !ok {
			t.Fatalf("alice's mix was deleted by the naming race")
		}
		if _, ok := app.mixRow(bobMix.ID); !ok {
			t.Fatalf("bob's mix was deleted by the naming race")
		}
	})

	t.Run("same name on different unnamed recipes: one winner, one material name already taken", func(t *testing.T) {
		app, f := newSeededApp(t)
		sand := app.insertMaterial("sand", 10, nil, nil, nil, nil) // raw material, id > water/dirt
		// Bob owns an unnamed mix of water+sand, a different recipe from alice's water+water.
		bobMix := app.insertMix(f.bobID, f.waterID, sand.ID, 1, time.Now().Add(-2*time.Minute))

		const sharedName = "shared_foam"
		tokens := [2]string{f.aliceToken, f.bobToken}
		mixIDs := [2]uint{f.mixUndiscoveredID, bobMix.ID}
		results := runRace(t, 2, func(i int) (int, []byte, error) {
			return raceRequest(app.client, http.MethodPatch, app.srv.URL+"/api/mixer/new", map[string]any{
				"id": mixIDs[i], "name": sharedName, "price": racePrice, "mix_time": raceMixTime,
			}, tokens[i])
		})
		winners, losers := raceWinnersAndLosers(t, results, 1, "material name already taken")
		if len(losers) != 1 || results[losers[0]].status != http.StatusConflict {
			t.Fatalf("duplicate-name race loser = %+v, want exactly one 409 material name already taken", results[losers[0]])
		}

		win := winners[0]
		t.Logf("duplicate-name race winner: request %d (loser status %d)", win, results[losers[0]].status)
		dupResp := decodeBody[matrixMix](t, results[win].raw)
		if dupResp.MaterialName != sharedName || dupResp.Message != "material named successfully" {
			t.Fatalf("winning duplicate-name response = %+v, want material_name %q", dupResp, sharedName)
		}
		if dupResp.MixerID != nil || dupResp.DurationSeconds != 0 {
			t.Fatalf("winning duplicate-name mixer fields = mixer_id %v duration %d, want legacy null/0", dupResp.MixerID, dupResp.DurationSeconds)
		}
		userIDs := [2]uint{f.aliceID, f.bobID}
		waterSandXP := gameconfig.NamingXP(5, sand.Price, raceMixTime) // 5*5 + (5+10)/2 = 32
		if waterSandXP != 32 {
			t.Fatalf("test expectation drift: water+sand naming xp = %d, want 32", waterSandXP)
		}
		if got := app.userRow(userIDs[win]); got.XP != waterSandXP || got.Level != 1 {
			t.Fatalf("winner after duplicate-name race = %+v, want xp %d level 1", got, waterSandXP)
		}
		if got := app.userRow(userIDs[1-win]); got.XP != 0 || got.Level != 1 {
			t.Fatalf("loser after duplicate-name race = %+v, want xp 0 level 1", got)
		}
		if got := app.materialCount(); got != 5 {
			t.Fatalf("material count = %d, want 5 (fixtures 3 + sand + winner)", got)
		}
		mat, ok := app.materialRowByName(sharedName)
		if !ok || mat.UserID == nil || *mat.UserID != userIDs[win] {
			t.Fatalf("material %q = %+v (present=%v), want owner %d", sharedName, mat, ok, userIDs[win])
		}
		if mat.Type != "solid" || mat.Logo != materialLogoJSON(t, sharedName) || mat.SoldCount != 0 {
			t.Fatalf("material %q defaults = type %q logo %s sold_count %d, want solid/default logo/0", sharedName, mat.Type, mat.Logo, mat.SoldCount)
		}
		if dupResp.MaterialID != mat.ID || dupResp.MaterialType != "solid" || string(dupResp.MaterialLogo) != materialLogoJSON(t, sharedName) ||
			dupResp.Favorite || dupResp.SoldCount != 0 || dupResp.MaterialPrice != racePrice || dupResp.SuggestedPrice != 0 || dupResp.MaxPrice != 0 {
			t.Fatalf("winning duplicate-name meta = %+v, want material_id %d solid/default logo/favorite false/sold_count 0/material_price %d/no bounds", dupResp, mat.ID, racePrice)
		}
		if _, ok := app.mixRow(f.mixUndiscoveredID); !ok {
			t.Fatalf("alice's mix was deleted by the duplicate-name race")
		}
		if _, ok := app.mixRow(bobMix.ID); !ok {
			t.Fatalf("bob's mix was deleted by the duplicate-name race")
		}
	})
}

// --- 8. Register race -------------------------------------------------------

func TestConcurrencyRegisterRace(t *testing.T) {
	app := newTestApp(t)
	const n = 10

	results := runRace(t, n, func(int) (int, []byte, error) {
		return raceRequest(app.client, http.MethodPost, app.srv.URL+"/api/auth/register",
			map[string]string{"username": "racer", "password": "password123"}, "")
	})
	raceAssertNo5xx(t, results)
	created, duplicates := 0, 0
	for i, res := range results {
		switch res.status {
		case http.StatusCreated:
			created++
			requireExactBody(t, res.raw, `{"message":"registration successful"}`)
		case http.StatusForbidden:
			duplicates++
			raceRequireErrorBody(t, res.raw, "user already exists", "this username is already taken")
		default:
			t.Fatalf("register race request %d: status = %d body=%s, want 201 or 403", i, res.status, res.raw)
		}
	}
	if created != 1 || duplicates != n-1 {
		t.Fatalf("register race = %d created / %d duplicates, want 1 / %d; statuses %s",
			created, duplicates, n-1, raceStatusSummary(results))
	}

	var rows int64
	if err := app.db.DB().Table("users").Where("username = ?", "racer").Count(&rows).Error; err != nil {
		t.Fatalf("count racer user rows: %v", err)
	}
	if rows != 1 {
		t.Fatalf("users named racer = %d, want exactly 1", rows)
	}

	// The single created user is usable and has the domain defaults.
	resp, raw := app.post("/api/auth/login", map[string]string{"username": "racer", "password": "password123"}, "")
	requireStatus(t, resp, raw, http.StatusOK)
	login := decodeBody[struct {
		UserID uint `json:"user_id"`
	}](t, raw)
	if got := app.userRow(login.UserID); got.Username != "racer" || got.Balance != 500 || got.XP != 0 || got.Level != 1 {
		t.Fatalf("race-created user = %+v, want racer with balance 500 xp 0 level 1", got)
	}

	// The single winner was provisioned atomically: 10 empty inventory slots,
	// one market_slots row (total 10) and mixer slot 1 at tier 0.
	slots := app.inventorySlots(login.UserID)
	if len(slots) != 10 {
		t.Fatalf("race-created user inventory slots = %d, want 10", len(slots))
	}
	for i, slot := range slots {
		if slot.SlotIndex != i+1 || slot.Capacity != 10 || slot.MaterialID != nil || slot.Amount != 0 {
			t.Fatalf("race-created user slot %d = %+v, want empty capacity-10 slot", i+1, slot)
		}
	}
	var marketSlots []struct {
		UserID uint
		Total  int
	}
	if err := app.db.DB().Table("market_slots").Where("user_id = ?", login.UserID).Find(&marketSlots).Error; err != nil {
		t.Fatalf("load race-created user market_slots: %v", err)
	}
	if len(marketSlots) != 1 || marketSlots[0].Total != 10 {
		t.Fatalf("race-created user market_slots = %+v, want single row total 10", marketSlots)
	}
	mixers := app.mixerRows(login.UserID)
	if len(mixers) != 1 || mixers[0].SlotIndex != 1 || mixers[0].Tier != 0 {
		t.Fatalf("race-created user mixers = %+v, want single slot 1 tier 0", mixers)
	}
}
