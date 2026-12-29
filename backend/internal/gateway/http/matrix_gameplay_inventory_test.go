package httpserver_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"testing"
	"time"
)

// --- Shared gameplay-matrix helpers (gmx prefix avoids collisions) ----------

func gmxAuth(token string) map[string]string {
	if token == "" {
		return nil
	}
	return map[string]string{"Authorization": "Bearer " + token}
}

func gmxNoBody(app *testApp, method, path, token string) (*http.Response, []byte) {
	app.t.Helper()
	return app.do(method, path, nil, gmxAuth(token))
}

func gmxFieldRaw(t *testing.T, raw []byte, field string) json.RawMessage {
	t.Helper()
	var wrapper map[string]json.RawMessage
	if err := json.Unmarshal(raw, &wrapper); err != nil {
		t.Fatalf("decode %q field of %s: %v", field, raw, err)
	}
	val, ok := wrapper[field]
	if !ok {
		t.Fatalf("field %q missing in %s", field, raw)
	}
	return val
}

func gmxCountTable(t *testing.T, app *testApp, table, where string, args ...any) int64 {
	t.Helper()
	q := app.db.DB().Table(table)
	if where != "" {
		q = q.Where(where, args...)
	}
	var n int64
	if err := q.Count(&n).Error; err != nil {
		t.Fatalf("count %s: %v", table, err)
	}
	return n
}

func gmxExec(t *testing.T, app *testApp, sql string, args ...any) {
	t.Helper()
	if err := app.db.DB().Exec(sql, args...).Error; err != nil {
		t.Fatalf("exec %q: %v", sql, err)
	}
}

// --- Inventory types ---------------------------------------------------------

type gmxInvExport struct {
	Slots           []gmxInvSlot `json:"slots"`
	SlotsTotal      int          `json:"slots_total"`
	SlotsUsed       int          `json:"slots_used"`
	ShelvesOwned    int          `json:"shelves_owned"`
	NextShelfCost   *int         `json:"next_shelf_cost"`
	SlotUpgradeCost int          `json:"slot_upgrade_cost"`
	Balance         int          `json:"balance"`
	InventoryList   []gmxInvItem `json:"inventory_list"`
}

type gmxInvSlot struct {
	SlotIndex        int             `json:"slot_index"`
	Capacity         int             `json:"capacity"`
	MaterialID       *uint           `json:"material_id"`
	MaterialName     string          `json:"material_name"`
	Amount           int             `json:"amount"`
	MaterialType     string          `json:"material_type"`
	MaterialLogo     json.RawMessage `json:"material_logo"`
	Favorite         bool            `json:"favorite"`
	SoldCount        int             `json:"sold_count"`
	MaterialPrice    int             `json:"material_price"`
	DateTime         time.Time       `json:"date_time"`
	IsLegacyOverfull bool            `json:"is_legacy_overfull"`
}

type gmxInvItem struct {
	ID            uint            `json:"id"`
	UserID        uint            `json:"user_id"`
	MaterialID    uint            `json:"material_id"`
	MaterialName  string          `json:"material_name"`
	Amount        int             `json:"amount"`
	MaterialType  string          `json:"material_type"`
	MaterialLogo  json.RawMessage `json:"material_logo"`
	Favorite      bool            `json:"favorite"`
	SoldCount     int             `json:"sold_count"`
	MaterialPrice int             `json:"material_price"`
	DateTime      time.Time       `json:"date_time"`
}

type gmxShelfResp struct {
	Message       string `json:"message"`
	SlotsAdded    int    `json:"slots_added"`
	SlotsTotal    int    `json:"slots_total"`
	ShelvesOwned  int    `json:"shelves_owned"`
	Cost          int    `json:"cost"`
	Balance       int    `json:"balance"`
	NextShelfCost *int   `json:"next_shelf_cost"`
}

type gmxUpgradeSlotResp struct {
	Message string     `json:"message"`
	Slot    gmxInvSlot `json:"slot"`
	Cost    int        `json:"cost"`
	Balance int        `json:"balance"`
}

var (
	gmxInvTopKeys  = []string{"slots", "slots_total", "slots_used", "shelves_owned", "next_shelf_cost", "slot_upgrade_cost", "balance", "inventory_list"}
	gmxInvSlotKeys = []string{"slot_index", "capacity", "material_id", "material_name", "amount", "material_type", "material_logo", "favorite", "sold_count", "material_price", "date_time", "is_legacy_overfull"}
	gmxInvItemKeys = []string{"id", "user_id", "material_id", "material_name", "amount", "material_type", "material_logo", "favorite", "sold_count", "material_price", "date_time"}
)

func gmxDecodeInventory(t *testing.T, raw []byte) gmxInvExport {
	t.Helper()
	requireJSONKeys(t, raw, gmxInvTopKeys...)
	return decodeBody[gmxInvExport](t, raw)
}

func TestGameplayMatrixInventoryExport(t *testing.T) {
	t.Run("empty provisioned inventory exact shape", func(t *testing.T) {
		app := newTestApp(t)
		_, token := app.registerAndLogin("emptyinv", "password123")
		resp, raw := app.get("/api/inventory/export", token)
		requireStatus(t, resp, raw, http.StatusOK)
		if got := strings.TrimSpace(string(gmxFieldRaw(t, raw, "inventory_list"))); got != "null" {
			t.Fatalf("empty inventory_list = %s, want null", got)
		}
		export := gmxDecodeInventory(t, raw)
		requireJSONKeys(t, firstListElement(t, raw, "slots"), gmxInvSlotKeys...)
		if export.SlotsTotal != 10 || export.SlotsUsed != 0 || export.ShelvesOwned != 0 ||
			export.NextShelfCost == nil || *export.NextShelfCost != 300 || export.SlotUpgradeCost != 150 || export.Balance != 500 {
			t.Fatalf("empty export metadata = %+v, want total 10 used 0 shelves 0 next 300 upgrade 150 balance 500", export)
		}
		if len(export.Slots) != 10 {
			t.Fatalf("empty slots = %d, want 10", len(export.Slots))
		}
		for i, slot := range export.Slots {
			if slot.SlotIndex != i+1 || slot.Capacity != 10 || slot.MaterialID != nil || slot.MaterialName != "" ||
				slot.Amount != 0 || slot.MaterialType != "" || string(slot.MaterialLogo) != "null" ||
				slot.Favorite || slot.SoldCount != 0 || slot.MaterialPrice != 0 || slot.DateTime.IsZero() || slot.IsLegacyOverfull {
				t.Fatalf("empty slot %d = %+v, want empty capacity-10 slot with zero meta", i+1, slot)
			}
		}
	})

	t.Run("populated meta duplicate aggregate and overfull legacy slot", func(t *testing.T) {
		app := newTestApp(t)
		uid, token := app.registerAndLogin("invuser", "password123")
		water := app.insertMaterial("water", 5, nil, nil, nil, nil)
		resin := app.insertMaterial("resin", 40, nil, nil, nil, nil)
		app.insertInventory(uid, water.ID, 10) // slot 1: water 10
		app.insertInventory(uid, water.ID, 5)  // slot 2: water 5
		app.insertInventory(uid, resin.ID, 3)  // slot 3: resin 3
		app.setSlot(uid, 4, resin.ID, 15)      // slot 4: legacy overfull resin 15 (capacity 10)
		gmxExec(t, app, "UPDATE materials SET sold_count = ? WHERE id = ?", 7, water.ID)

		resp, raw := gmxNoBody(app, http.MethodPut, fmt.Sprintf("/api/materials/%d/favorite", water.ID), token)
		requireStatus(t, resp, raw, http.StatusOK)

		resp, raw = app.get("/api/inventory/export", token)
		requireStatus(t, resp, raw, http.StatusOK)
		export := gmxDecodeInventory(t, raw)
		requireJSONKeys(t, firstListElement(t, raw, "slots"), gmxInvSlotKeys...)
		requireJSONKeys(t, firstListElement(t, raw, "inventory_list"), gmxInvItemKeys...)
		if export.SlotsTotal != 10 || export.SlotsUsed != 4 || export.ShelvesOwned != 0 ||
			export.NextShelfCost == nil || *export.NextShelfCost != 300 || export.SlotUpgradeCost != 150 || export.Balance != 500 {
			t.Fatalf("export metadata = %+v, want total 10 used 4 shelves 0 next 300 upgrade 150 balance 500", export)
		}
		rows := app.inventorySlots(uid)
		if len(export.Slots) != 10 || len(rows) != 10 {
			t.Fatalf("slots/rows = %d/%d, want 10/10", len(export.Slots), len(rows))
		}

		wantSlots := []struct {
			index      int
			cap        int
			materialID uint
			name       string
			amount     int
			typ        string
			favorite   bool
			soldCount  int
			price      int
			overfull   bool
		}{
			{1, 10, water.ID, "water", 10, "liquid", true, 7, 5, false},
			{2, 10, water.ID, "water", 5, "liquid", true, 7, 5, false},
			{3, 10, resin.ID, "resin", 3, "solid", false, 0, 40, false},
			{4, 10, resin.ID, "resin", 15, "solid", false, 0, 40, true},
		}
		for i, want := range wantSlots {
			slot := export.Slots[i]
			if slot.SlotIndex != want.index || slot.Capacity != want.cap || slot.MaterialID == nil || *slot.MaterialID != want.materialID ||
				slot.MaterialName != want.name || slot.Amount != want.amount || slot.MaterialType != want.typ ||
				string(slot.MaterialLogo) != materialLogoJSON(t, want.name) || slot.Favorite != want.favorite ||
				slot.SoldCount != want.soldCount || slot.MaterialPrice != want.price ||
				slot.IsLegacyOverfull != want.overfull || slot.DateTime.IsZero() {
				t.Fatalf("slot %d = %+v, want %+v", i+1, slot, want)
			}
		}
		for _, slot := range export.Slots[4:] {
			if slot.MaterialID != nil || slot.MaterialName != "" || slot.Amount != 0 || slot.MaterialType != "" ||
				string(slot.MaterialLogo) != "null" || slot.Favorite || slot.SoldCount != 0 || slot.MaterialPrice != 0 || slot.IsLegacyOverfull {
				t.Fatalf("trailing slot = %+v, want empty zero-meta slot", slot)
			}
		}

		// inventory_list aggregates duplicates across slots: water 10+5, resin 3+15.
		list := export.InventoryList
		if len(list) != 2 {
			t.Fatalf("inventory_list = %+v, want 2 aggregated entries", list)
		}
		wantItems := []struct {
			rowIdx     int
			materialID uint
			name       string
			amount     int
			typ        string
			favorite   bool
			soldCount  int
			price      int
		}{
			{0, water.ID, "water", 15, "liquid", true, 7, 5},
			{2, resin.ID, "resin", 18, "solid", false, 0, 40},
		}
		for i, want := range wantItems {
			item := list[i]
			if item.ID != rows[want.rowIdx].ID || item.UserID != uid || item.MaterialID != want.materialID ||
				item.MaterialName != want.name || item.Amount != want.amount || item.MaterialType != want.typ ||
				string(item.MaterialLogo) != materialLogoJSON(t, want.name) || item.Favorite != want.favorite ||
				item.SoldCount != want.soldCount || item.MaterialPrice != want.price ||
				!item.DateTime.Equal(rows[want.rowIdx].DateTime) {
				t.Fatalf("inventory_list[%d] = %+v, want material %d amount %d from slot row %+v", i, item, want.materialID, want.amount, rows[want.rowIdx])
			}
		}
	})

	t.Run("user without slot rows gets defensive empty export", func(t *testing.T) {
		app := newTestApp(t)
		uid, token := app.registerAndLogin("noslots", "password123")
		gmxExec(t, app, "DELETE FROM inventory_slots WHERE user_id = ?", uid)
		resp, raw := app.get("/api/inventory/export", token)
		requireStatus(t, resp, raw, http.StatusOK)
		requireJSONKeys(t, raw, gmxInvTopKeys...)
		if got := strings.TrimSpace(string(gmxFieldRaw(t, raw, "slots"))); got != "[]" {
			t.Fatalf("slots = %s, want [] (never null)", got)
		}
		if got := strings.TrimSpace(string(gmxFieldRaw(t, raw, "inventory_list"))); got != "null" {
			t.Fatalf("inventory_list = %s, want null", got)
		}
		export := decodeBody[gmxInvExport](t, raw)
		if export.SlotsTotal != 0 || export.SlotsUsed != 0 || export.ShelvesOwned != 0 ||
			export.NextShelfCost == nil || *export.NextShelfCost != 300 || export.SlotUpgradeCost != 150 || export.Balance != 500 {
			t.Fatalf("defensive export = %+v, want total 0 used 0 shelves 0 next 300 upgrade 150 balance 500", export)
		}
	})
}

func TestGameplayMatrixInventoryShelves(t *testing.T) {
	shelfKeys := []string{"message", "slots_added", "slots_total", "shelves_owned", "cost", "balance", "next_shelf_cost"}

	t.Run("success 10 to 20 to 30 to 40 then max error", func(t *testing.T) {
		app := newTestApp(t)
		user := app.insertCheapUser("shelfer", 3000)
		token := app.tokenFor(user)

		// Shelf #2 (S1→S2): 300 → slots 11..20, next shelf costs 600.
		resp, raw := gmxNoBody(app, http.MethodPost, "/api/inventory/shelves", token)
		requireStatus(t, resp, raw, http.StatusOK)
		requireJSONKeys(t, raw, shelfKeys...)
		if got := strings.TrimSpace(string(gmxFieldRaw(t, raw, "next_shelf_cost"))); got != "600" {
			t.Fatalf("next_shelf_cost at 20 = %s, want 600", got)
		}
		got := decodeBody[gmxShelfResp](t, raw)
		if got.Message != "shelf purchased successfully" || got.SlotsAdded != 10 || got.SlotsTotal != 20 ||
			got.ShelvesOwned != 1 || got.Cost != 300 || got.Balance != 2700 || got.NextShelfCost == nil || *got.NextShelfCost != 600 {
			t.Fatalf("first shelf = %+v, want added 10 total 20 shelves 1 cost 300 balance 2700 next 600", got)
		}
		rows := app.inventorySlots(user.ID)
		if len(rows) != 20 || rows[19].SlotIndex != 20 || rows[19].Capacity != 10 || rows[19].MaterialID != nil || rows[19].Amount != 0 {
			t.Fatalf("slot rows after first shelf = %d (last %+v), want 20 with empty capacity-10 slot 20", len(rows), rows[len(rows)-1])
		}
		resp, raw = app.get("/api/inventory/export", token)
		requireStatus(t, resp, raw, http.StatusOK)
		exp := decodeBody[gmxInvExport](t, raw)
		if exp.SlotsTotal != 20 || exp.ShelvesOwned != 1 || exp.NextShelfCost == nil || *exp.NextShelfCost != 600 || len(exp.Slots) != 20 || exp.Balance != 2700 {
			t.Fatalf("export after first shelf = %+v, want total 20 shelves 1 next 600 balance 2700", exp)
		}

		// Shelf #3 (S2→S3): 600 → slots 21..30, next shelf costs 1200.
		resp, raw = gmxNoBody(app, http.MethodPost, "/api/inventory/shelves", token)
		requireStatus(t, resp, raw, http.StatusOK)
		requireJSONKeys(t, raw, shelfKeys...)
		if got := strings.TrimSpace(string(gmxFieldRaw(t, raw, "next_shelf_cost"))); got != "1200" {
			t.Fatalf("next_shelf_cost at 30 = %s, want 1200", got)
		}
		got = decodeBody[gmxShelfResp](t, raw)
		if got.Message != "shelf purchased successfully" || got.SlotsAdded != 10 || got.SlotsTotal != 30 ||
			got.ShelvesOwned != 2 || got.Cost != 600 || got.Balance != 2100 || got.NextShelfCost == nil || *got.NextShelfCost != 1200 {
			t.Fatalf("second shelf = %+v, want added 10 total 30 shelves 2 cost 600 balance 2100 next 1200", got)
		}
		rows = app.inventorySlots(user.ID)
		if len(rows) != 30 || rows[29].SlotIndex != 30 || rows[29].Capacity != 10 || rows[29].MaterialID != nil || rows[29].Amount != 0 {
			t.Fatalf("slot rows after second shelf = %d (last %+v), want 30 with empty capacity-10 slot 30", len(rows), rows[len(rows)-1])
		}
		resp, raw = app.get("/api/inventory/export", token)
		requireStatus(t, resp, raw, http.StatusOK)
		exp = decodeBody[gmxInvExport](t, raw)
		if exp.SlotsTotal != 30 || exp.ShelvesOwned != 2 || exp.NextShelfCost == nil || *exp.NextShelfCost != 1200 || len(exp.Slots) != 30 || exp.Slots[29].SlotIndex != 30 || exp.Balance != 2100 {
			t.Fatalf("export after second shelf = %+v, want total 30 shelves 2 next 1200 slot 30 balance 2100", exp)
		}

		// Shelf #4 (S3→S4): 1200 → slots 31..40, no further shelf.
		resp, raw = gmxNoBody(app, http.MethodPost, "/api/inventory/shelves", token)
		requireStatus(t, resp, raw, http.StatusOK)
		requireJSONKeys(t, raw, shelfKeys...)
		if got := strings.TrimSpace(string(gmxFieldRaw(t, raw, "next_shelf_cost"))); got != "null" {
			t.Fatalf("next_shelf_cost at 40 = %s, want null", got)
		}
		got = decodeBody[gmxShelfResp](t, raw)
		if got.Message != "shelf purchased successfully" || got.SlotsAdded != 10 || got.SlotsTotal != 40 ||
			got.ShelvesOwned != 3 || got.Cost != 1200 || got.Balance != 900 || got.NextShelfCost != nil {
			t.Fatalf("third shelf = %+v, want added 10 total 40 shelves 3 cost 1200 balance 900 next nil", got)
		}
		rows = app.inventorySlots(user.ID)
		if len(rows) != 40 || rows[30].SlotIndex != 31 || rows[39].SlotIndex != 40 || rows[39].Capacity != 10 || rows[39].MaterialID != nil || rows[39].Amount != 0 {
			t.Fatalf("slot rows after third shelf = %d (first new %+v, last %+v), want 40 with empty capacity-10 slots 31..40", len(rows), rows[30], rows[39])
		}
		resp, raw = app.get("/api/inventory/export", token)
		requireStatus(t, resp, raw, http.StatusOK)
		if got := strings.TrimSpace(string(gmxFieldRaw(t, raw, "next_shelf_cost"))); got != "null" {
			t.Fatalf("export next_shelf_cost at 40 = %s, want null", got)
		}
		exp = decodeBody[gmxInvExport](t, raw)
		if exp.SlotsTotal != 40 || exp.ShelvesOwned != 3 || exp.NextShelfCost != nil || len(exp.Slots) != 40 || exp.Slots[39].SlotIndex != 40 || exp.Balance != 900 {
			t.Fatalf("export after third shelf = %+v, want total 40 shelves 3 next null slot 40 balance 900", exp)
		}

		// Fifth purchase attempt at max slots → 409, nothing debited or appended.
		resp, raw = gmxNoBody(app, http.MethodPost, "/api/inventory/shelves", token)
		requireError(t, resp, raw, http.StatusConflict, "max inventory shelves reached", "inventory already has the maximum number of shelves")
		if got := app.userRow(user.ID).Balance; got != 900 {
			t.Fatalf("balance after max shelf error = %d, want 900", got)
		}
		if n := len(app.inventorySlots(user.ID)); n != 40 {
			t.Fatalf("slot rows after max shelf error = %d, want 40", n)
		}
	})

	t.Run("insufficient balance leaves slots and balance unchanged", func(t *testing.T) {
		app := newTestApp(t)
		user := app.insertCheapUser("poorShelf", 100)
		token := app.tokenFor(user)
		resp, raw := gmxNoBody(app, http.MethodPost, "/api/inventory/shelves", token)
		requireError(t, resp, raw, http.StatusConflict, "insufficient balance", "insufficient balance")
		if got := app.userRow(user.ID).Balance; got != 100 {
			t.Fatalf("balance after failed shelf = %d, want 100", got)
		}
		if n := len(app.inventorySlots(user.ID)); n != 10 {
			t.Fatalf("slot rows after failed shelf = %d, want 10", n)
		}
	})

	t.Run("insufficient balance for fourth shelf at 30 slots", func(t *testing.T) {
		app := newTestApp(t)
		user := app.insertCheapUser("poorShelf4", 1199)
		token := app.tokenFor(user)
		for i := 11; i <= 30; i++ {
			app.insertSlot(user.ID, i, 10, nil, 0)
		}
		resp, raw := gmxNoBody(app, http.MethodPost, "/api/inventory/shelves", token)
		requireError(t, resp, raw, http.StatusConflict, "insufficient balance", "insufficient balance")
		if got := app.userRow(user.ID).Balance; got != 1199 {
			t.Fatalf("balance after failed fourth shelf = %d, want 1199", got)
		}
		if n := len(app.inventorySlots(user.ID)); n != 30 {
			t.Fatalf("slot rows after failed fourth shelf = %d, want 30", n)
		}
	})

	t.Run("max check precedes balance check", func(t *testing.T) {
		app := newTestApp(t)
		user := app.insertCheapUser("maxedShelf", 0)
		token := app.tokenFor(user)
		for i := 11; i <= 40; i++ {
			app.insertSlot(user.ID, i, 10, nil, 0)
		}
		resp, raw := gmxNoBody(app, http.MethodPost, "/api/inventory/shelves", token)
		requireError(t, resp, raw, http.StatusConflict, "max inventory shelves reached", "inventory already has the maximum number of shelves")
		if n := len(app.inventorySlots(user.ID)); n != 40 {
			t.Fatalf("slot rows = %d, want 40", n)
		}
	})
}

func TestGameplayMatrixInventorySlotUpgrade(t *testing.T) {
	t.Run("success on empty filled and overfull slots", func(t *testing.T) {
		app := newTestApp(t)
		user := app.insertCheapUser("upgrader", 1000)
		token := app.tokenFor(user)
		water := app.insertMaterial("water", 5, nil, nil, nil, nil)
		resin := app.insertMaterial("resin", 40, nil, nil, nil, nil)
		app.setSlot(user.ID, 1, water.ID, 4)
		app.setSlot(user.ID, 2, resin.ID, 15) // overfull legacy slot (capacity 10)

		// Empty slot 3 with no body.
		resp, raw := gmxNoBody(app, http.MethodPost, "/api/inventory/slots/3/upgrade", token)
		requireStatus(t, resp, raw, http.StatusOK)
		requireJSONKeys(t, raw, "message", "slot", "cost", "balance")
		requireJSONKeys(t, gmxFieldRaw(t, raw, "slot"), gmxInvSlotKeys...)
		got := decodeBody[gmxUpgradeSlotResp](t, raw)
		if got.Message != "slot upgraded successfully" || got.Cost != 150 || got.Balance != 850 ||
			got.Slot.SlotIndex != 3 || got.Slot.Capacity != 20 || got.Slot.MaterialID != nil || got.Slot.MaterialName != "" ||
			got.Slot.Amount != 0 || got.Slot.MaterialType != "" || string(got.Slot.MaterialLogo) != "null" ||
			got.Slot.Favorite || got.Slot.SoldCount != 0 || got.Slot.MaterialPrice != 0 || got.Slot.IsLegacyOverfull || got.Slot.DateTime.IsZero() {
			t.Fatalf("empty slot upgrade = %+v, want capacity 20 empty slot cost 150 balance 850", got)
		}

		// Filled slot 1 with material.
		resp, raw = gmxNoBody(app, http.MethodPost, "/api/inventory/slots/1/upgrade", token)
		requireStatus(t, resp, raw, http.StatusOK)
		requireJSONKeys(t, raw, "message", "slot", "cost", "balance")
		got = decodeBody[gmxUpgradeSlotResp](t, raw)
		if got.Cost != 150 || got.Balance != 700 || got.Slot.SlotIndex != 1 || got.Slot.Capacity != 20 ||
			got.Slot.MaterialID == nil || *got.Slot.MaterialID != water.ID || got.Slot.MaterialName != "water" ||
			got.Slot.Amount != 4 || got.Slot.MaterialType != "liquid" || string(got.Slot.MaterialLogo) != materialLogoJSON(t, "water") ||
			got.Slot.Favorite || got.Slot.SoldCount != 0 || got.Slot.MaterialPrice != 5 || got.Slot.IsLegacyOverfull {
			t.Fatalf("filled slot upgrade = %+v, want water slot capacity 20 amount 4 balance 700", got)
		}

		// Overfull legacy slot 2: capacity 20, amount 15, flag clears (15 <= 20).
		resp, raw = gmxNoBody(app, http.MethodPost, "/api/inventory/slots/2/upgrade", token)
		requireStatus(t, resp, raw, http.StatusOK)
		got = decodeBody[gmxUpgradeSlotResp](t, raw)
		if got.Cost != 150 || got.Balance != 550 || got.Slot.SlotIndex != 2 || got.Slot.Capacity != 20 ||
			got.Slot.MaterialID == nil || *got.Slot.MaterialID != resin.ID || got.Slot.Amount != 15 || got.Slot.MaterialPrice != 40 ||
			got.Slot.IsLegacyOverfull {
			t.Fatalf("overfull slot upgrade = %+v, want resin capacity 20 amount 15 flag false balance 550", got)
		}

		// Repeat on slot 2 -> 409 no debit.
		resp, raw = gmxNoBody(app, http.MethodPost, "/api/inventory/slots/2/upgrade", token)
		requireError(t, resp, raw, http.StatusConflict, "slot already upgraded", "this slot is already upgraded")
		if got := app.userRow(user.ID).Balance; got != 550 {
			t.Fatalf("balance after already-upgraded error = %d, want 550", got)
		}
		rows := app.inventorySlots(user.ID)
		if rows[0].Capacity != 20 || rows[1].Capacity != 20 || rows[2].Capacity != 20 || rows[3].Capacity != 10 {
			t.Fatalf("slot capacities = %d,%d,%d,%d, want 20,20,20,10", rows[0].Capacity, rows[1].Capacity, rows[2].Capacity, rows[3].Capacity)
		}
	})

	t.Run("already upgraded beats insufficient balance and insufficient does not debit", func(t *testing.T) {
		app := newTestApp(t)
		user := app.insertCheapUser("poorUp", 100)
		token := app.tokenFor(user)
		water := app.insertMaterial("water", 5, nil, nil, nil, nil)
		app.setSlot(user.ID, 1, water.ID, 2)
		app.setSlotCapacity(user.ID, 1, 20)

		resp, raw := gmxNoBody(app, http.MethodPost, "/api/inventory/slots/1/upgrade", token)
		requireError(t, resp, raw, http.StatusConflict, "slot already upgraded", "this slot is already upgraded")
		resp, raw = gmxNoBody(app, http.MethodPost, "/api/inventory/slots/2/upgrade", token)
		requireError(t, resp, raw, http.StatusConflict, "insufficient balance", "insufficient balance")
		if got := app.userRow(user.ID).Balance; got != 100 {
			t.Fatalf("balance after failed upgrades = %d, want 100", got)
		}
		rows := app.inventorySlots(user.ID)
		if rows[0].Capacity != 20 || rows[1].Capacity != 10 {
			t.Fatalf("capacities = %d,%d, want 20,10", rows[0].Capacity, rows[1].Capacity)
		}
	})

	t.Run("missing slot and invalid path params", func(t *testing.T) {
		app := newTestApp(t)
		user := app.insertCheapUser("slotErr", 500)
		token := app.tokenFor(user)
		for _, id := range []string{"abc", "0", "-1", "1.5"} {
			resp, raw := gmxNoBody(app, http.MethodPost, "/api/inventory/slots/"+id+"/upgrade", token)
			requireError(t, resp, raw, http.StatusBadRequest, "invalid slot index", "slot index must be a positive number")
		}
		for _, id := range []string{"11", "999999"} {
			resp, raw := gmxNoBody(app, http.MethodPost, "/api/inventory/slots/"+id+"/upgrade", token)
			requireError(t, resp, raw, http.StatusNotFound, "slot not found", "inventory slot not found")
		}
		if got := app.userRow(user.ID).Balance; got != 500 {
			t.Fatalf("balance after failed upgrades = %d, want 500", got)
		}
	})

	t.Run("foreign user isolation", func(t *testing.T) {
		app := newTestApp(t)
		alice := app.insertCheapUser("slotAlice", 500)
		bob := app.insertCheapUser("slotBob", 500)
		aliceToken, bobToken := app.tokenFor(alice), app.tokenFor(bob)

		resp, raw := gmxNoBody(app, http.MethodPost, "/api/inventory/slots/1/upgrade", aliceToken)
		requireStatus(t, resp, raw, http.StatusOK)
		requireJSONKeys(t, gmxFieldRaw(t, raw, "slot"), gmxInvSlotKeys...)
		// Bob's slot 1 is untouched by alice's upgrade.
		if bobRows := app.inventorySlots(bob.ID); bobRows[0].Capacity != 10 {
			t.Fatalf("bob slot 1 capacity after alice upgrade = %d, want 10", bobRows[0].Capacity)
		}
		if aliceRows := app.inventorySlots(alice.ID); aliceRows[0].Capacity != 20 || aliceRows[1].Capacity != 10 {
			t.Fatalf("alice capacities after own upgrade = %d,%d, want 20,10", aliceRows[0].Capacity, aliceRows[1].Capacity)
		}
		resp, raw = gmxNoBody(app, http.MethodPost, "/api/inventory/slots/2/upgrade", bobToken)
		requireStatus(t, resp, raw, http.StatusOK)
		if aliceRows := app.inventorySlots(alice.ID); aliceRows[1].Capacity != 10 {
			t.Fatalf("alice slot 2 capacity after bob upgrade = %d, want 10", aliceRows[1].Capacity)
		}
		if alice, bob := app.userRow(alice.ID), app.userRow(bob.ID); alice.Balance != 350 || bob.Balance != 350 {
			t.Fatalf("balances = alice %d bob %d, want 350 each", alice.Balance, bob.Balance)
		}
	})
}
