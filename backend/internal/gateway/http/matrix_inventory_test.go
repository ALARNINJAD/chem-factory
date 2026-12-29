package httpserver_test

import (
	"encoding/json"
	"net/http"
	"testing"
	"time"
)

type matrixInventoryResponse struct {
	Slots           []matrixInventorySlot `json:"slots"`
	SlotsTotal      int                   `json:"slots_total"`
	SlotsUsed       int                   `json:"slots_used"`
	ShelvesOwned    int                   `json:"shelves_owned"`
	NextShelfCost   *int                  `json:"next_shelf_cost"`
	SlotUpgradeCost int                   `json:"slot_upgrade_cost"`
	Balance         int                   `json:"balance"`
	InventoryList   []matrixInventoryItem `json:"inventory_list"`
}

type matrixInventorySlot struct {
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

type matrixInventoryItem struct {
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

func TestMatrixInventoryExport(t *testing.T) {
	topKeys := []string{
		"slots", "slots_total", "slots_used", "shelves_owned", "next_shelf_cost",
		"slot_upgrade_cost", "balance", "inventory_list",
	}
	slotKeys := []string{
		"slot_index", "capacity", "material_id", "material_name", "amount",
		"material_type", "material_logo", "favorite", "sold_count", "material_price", "date_time", "is_legacy_overfull",
	}
	itemKeys := []string{
		"id", "user_id", "material_id", "material_name", "amount",
		"material_type", "material_logo", "favorite", "sold_count", "material_price", "date_time",
	}

	requireEmptyProvisionedInventory := func(t *testing.T, raw []byte, balance int) {
		t.Helper()
		requireJSONKeys(t, raw, topKeys...)
		requireJSONKeys(t, firstListElement(t, raw, "slots"), slotKeys...)
		got := decodeBody[matrixInventoryResponse](t, raw)
		if got.InventoryList != nil {
			t.Fatalf("empty inventory_list = %+v, want null (never [])", got.InventoryList)
		}
		if got.SlotsTotal != 10 || got.SlotsUsed != 0 || got.ShelvesOwned != 0 ||
			got.NextShelfCost == nil || *got.NextShelfCost != 300 || got.SlotUpgradeCost != 150 || got.Balance != balance {
			t.Fatalf("empty inventory metadata = %+v, want total 10 used 0 shelves 0 next shelf 300 upgrade 150 balance %d", got, balance)
		}
		if len(got.Slots) != 10 {
			t.Fatalf("empty inventory slots = %d, want 10", len(got.Slots))
		}
		for i, slot := range got.Slots {
			if slot.SlotIndex != i+1 || slot.Capacity != 10 || slot.MaterialID != nil || slot.MaterialName != "" ||
				slot.Amount != 0 || slot.MaterialType != "" || string(slot.MaterialLogo) != "null" ||
				slot.Favorite || slot.SoldCount != 0 || slot.MaterialPrice != 0 || slot.DateTime.IsZero() || slot.IsLegacyOverfull {
				t.Fatalf("empty slot %d = %+v, want empty capacity-10 slot with zero meta", i+1, slot)
			}
		}
	}

	t.Run("empty inventory serializes as null with 10 empty slots", func(t *testing.T) {
		app := newTestApp(t)
		_, token := app.registerAndLogin("empty", "password123")
		resp, raw := app.get("/api/inventory/export", token)
		requireStatus(t, resp, raw, http.StatusOK)
		requireEmptyProvisionedInventory(t, raw, 500)
	})

	t.Run("populated items names amounts and user isolation", func(t *testing.T) {
		app, f := newSeededApp(t)

		resp, raw := app.get("/api/inventory/export", f.aliceToken)
		requireStatus(t, resp, raw, http.StatusOK)
		requireJSONKeys(t, raw, topKeys...)
		requireJSONKeys(t, firstListElement(t, raw, "slots"), slotKeys...)
		requireJSONKeys(t, firstListElement(t, raw, "inventory_list"), itemKeys...)

		export := decodeBody[matrixInventoryResponse](t, raw)
		alice := export.InventoryList
		if len(alice) != 3 {
			t.Fatalf("alice inventory has %d items, want 3: %+v", len(alice), alice)
		}
		byMaterial := make(map[uint]matrixInventoryItem, len(alice))
		for _, item := range alice {
			if item.ID == 0 || item.UserID != f.aliceID || item.DateTime.IsZero() {
				t.Fatalf("alice inventory item has bad identity fields: %+v", item)
			}
			byMaterial[item.MaterialID] = item
		}
		for _, want := range []struct {
			id     uint
			name   string
			amount int
			typ    string
			price  int
		}{
			{f.waterID, "water", 10, "liquid", 5},
			{f.dirtID, "dirt", 4, "solid", 15},
			{f.mudID, "mud", 2, "solid", 100},
		} {
			got, ok := byMaterial[want.id]
			if !ok || got.MaterialName != want.name || got.Amount != want.amount {
				t.Fatalf("alice inventory material %d = %+v (present=%v), want name=%q amount=%d",
					want.id, got, ok, want.name, want.amount)
			}
			if got.MaterialType != want.typ || string(got.MaterialLogo) != materialLogoJSON(t, want.name) ||
				got.Favorite || got.SoldCount != 0 || got.MaterialPrice != want.price {
				t.Fatalf("alice inventory material %d meta = %+v, want type=%q default logo favorite=false sold_count=0 material_price=%d",
					want.id, got, want.typ, want.price)
			}
		}

		// Top-level slot metadata: 10 provisioned slots, 3 holding materials.
		if export.SlotsTotal != 10 || export.SlotsUsed != 3 || export.ShelvesOwned != 0 ||
			export.NextShelfCost == nil || *export.NextShelfCost != 300 || export.SlotUpgradeCost != 150 || export.Balance != 500 {
			t.Fatalf("alice export metadata = %+v, want total 10 used 3 shelves 0 next shelf 300 upgrade 150 balance 500", export)
		}
		if len(export.Slots) != 10 {
			t.Fatalf("alice slots = %d, want 10", len(export.Slots))
		}
		type wantSlot struct {
			index      int
			materialID uint
			name       string
			amount     int
			typ        string
			price      int
		}
		filled := []wantSlot{
			{1, f.waterID, "water", 10, "liquid", 5},
			{2, f.dirtID, "dirt", 4, "solid", 15},
			{3, f.mudID, "mud", 2, "solid", 100},
		}
		for i, want := range filled {
			slot := export.Slots[i]
			if slot.SlotIndex != want.index || slot.Capacity != 10 || slot.MaterialID == nil || *slot.MaterialID != want.materialID ||
				slot.MaterialName != want.name || slot.Amount != want.amount || slot.MaterialType != want.typ ||
				string(slot.MaterialLogo) != materialLogoJSON(t, want.name) || slot.Favorite || slot.SoldCount != 0 ||
				slot.MaterialPrice != want.price || slot.DateTime.IsZero() || slot.IsLegacyOverfull {
				t.Fatalf("alice slot %d = %+v, want material %d (%s) amount %d", want.index, slot, want.materialID, want.name, want.amount)
			}
		}
		for _, slot := range export.Slots[3:] {
			if slot.SlotIndex < 4 || slot.MaterialID != nil || slot.MaterialName != "" || slot.Amount != 0 ||
				slot.MaterialType != "" || string(slot.MaterialLogo) != "null" || slot.Favorite || slot.SoldCount != 0 ||
				slot.MaterialPrice != 0 || slot.IsLegacyOverfull {
				t.Fatalf("alice trailing slot = %+v, want empty slot", slot)
			}
		}

		// Bob only sees his own two rows.
		resp, raw = app.get("/api/inventory/export", f.bobToken)
		requireStatus(t, resp, raw, http.StatusOK)
		bobExport := decodeBody[matrixInventoryResponse](t, raw)
		bob := bobExport.InventoryList
		if len(bob) != 2 {
			t.Fatalf("bob inventory has %d items, want 2: %+v", len(bob), bob)
		}
		if bobExport.SlotsTotal != 10 || bobExport.SlotsUsed != 2 || bobExport.Balance != 100 {
			t.Fatalf("bob export metadata = %+v, want total 10 used 2 balance 100", bobExport)
		}
		for _, item := range bob {
			if item.UserID != f.bobID || item.ID == 0 || item.DateTime.IsZero() {
				t.Fatalf("bob inventory item has bad fields: %+v", item)
			}
			switch item.MaterialID {
			case f.waterID:
				if item.MaterialName != "water" || item.Amount != 1 || item.MaterialType != "liquid" ||
					string(item.MaterialLogo) != materialLogoJSON(t, "water") || item.Favorite || item.SoldCount != 0 ||
					item.MaterialPrice != 5 {
					t.Fatalf("bob water item = %+v, want amount 1 liquid with default meta", item)
				}
			case f.mudID:
				if item.MaterialName != "mud" || item.Amount != 2 || item.MaterialType != "solid" ||
					string(item.MaterialLogo) != materialLogoJSON(t, "mud") || item.Favorite || item.SoldCount != 0 ||
					item.MaterialPrice != 100 {
					t.Fatalf("bob mud item = %+v, want amount 2 solid with default meta", item)
				}
			default:
				t.Fatalf("bob inventory contains unexpected material: %+v", item)
			}
		}

		// Carol has no materials, so alice's and bob's rows never leak into her export.
		resp, raw = app.get("/api/inventory/export", f.carolToken)
		requireStatus(t, resp, raw, http.StatusOK)
		requireEmptyProvisionedInventory(t, raw, 50)
	})

	t.Run("missing material returns 404 material not found", func(t *testing.T) {
		app := newTestApp(t)
		userID, token := app.registerAndLogin("ghost", "password123")
		// Fill provisioned slot 1 directly with a material id that does not exist.
		app.setSlot(userID, 1, 999999, 1)
		resp, raw := app.get("/api/inventory/export", token)
		requireError(t, resp, raw, http.StatusNotFound, "material not found", "material not found")
	})
}
