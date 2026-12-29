package handler_test

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"reflect"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"chem-factory/internal/gateway/http/respond"
	"chem-factory/internal/modules/inventory/adapter/http/handler"
	"chem-factory/internal/modules/inventory/core/dto"
	"chem-factory/internal/modules/inventory/core/port"
	"chem-factory/pkg/apperr"
	pkgdto "chem-factory/pkg/dto"
	"chem-factory/pkg/lang"
)

type ctxKey struct{}

type fakeInventoryService struct {
	calls        []string
	gotUserID    uint
	gotSlotIndex int
	sawCtxValue  bool

	exportResp  dto.ExportResponse
	exportErr   error
	buyResp     dto.BuyShelfResponse
	buyErr      error
	upgradeResp dto.UpgradeSlotResponse
	upgradeErr  error
}

func (s *fakeInventoryService) note(ctx context.Context, call string) {
	s.calls = append(s.calls, call)
	if got := ctx.Value(ctxKey{}); got == "marker" {
		s.sawCtxValue = true
	}
}

func (s *fakeInventoryService) Export(ctx context.Context, userID uint) (dto.ExportResponse, error) {
	s.note(ctx, "Export")
	s.gotUserID = userID
	return s.exportResp, s.exportErr
}

func (s *fakeInventoryService) BuyShelf(ctx context.Context, userID uint) (dto.BuyShelfResponse, error) {
	s.note(ctx, "BuyShelf")
	s.gotUserID = userID
	return s.buyResp, s.buyErr
}

func (s *fakeInventoryService) UpgradeSlot(ctx context.Context, userID uint, slotIndex int) (dto.UpgradeSlotResponse, error) {
	s.note(ctx, "UpgradeSlot")
	s.gotUserID = userID
	s.gotSlotIndex = slotIndex
	return s.upgradeResp, s.upgradeErr
}

var _ port.InventoryService = (*fakeInventoryService)(nil)

func newRouter(svc port.InventoryService, userID uint) *gin.Engine {
	gin.SetMode(gin.TestMode)
	h := handler.NewInventoryHandler(svc)
	router := gin.New()
	router.Use(func(c *gin.Context) {
		c.Set("user_id", userID)
		c.Next()
	})
	router.GET("/api/inventory/export", h.Export)
	router.POST("/api/inventory/shelves", h.BuyShelf)
	router.POST("/api/inventory/slots/:slot_index/upgrade", h.UpgradeSlot)
	return router
}

func doRequest(t *testing.T, router *gin.Engine, method, target, body string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(method, target, strings.NewReader(body))
	req = req.WithContext(context.WithValue(req.Context(), ctxKey{}, "marker"))
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	return rec
}

func assertBody(t *testing.T, rec *httptest.ResponseRecorder, wantStatus int, wantBody string) {
	t.Helper()
	if rec.Code != wantStatus {
		t.Fatalf("status = %d, want %d (body = %s)", rec.Code, wantStatus, rec.Body.String())
	}
	if got := rec.Body.String(); got != wantBody {
		t.Fatalf("body = %s, want %s", got, wantBody)
	}
}

func assertJSONKeys(t *testing.T, raw []byte, label string, want ...string) {
	t.Helper()
	var obj map[string]json.RawMessage
	if err := json.Unmarshal(raw, &obj); err != nil {
		t.Fatalf("%s: decode JSON: %v (raw=%s)", label, err, raw)
	}
	got := make([]string, 0, len(obj))
	for k := range obj {
		got = append(got, k)
	}
	sort.Strings(got)
	wantSorted := append([]string(nil), want...)
	sort.Strings(wantSorted)
	if !reflect.DeepEqual(got, wantSorted) {
		t.Errorf("%s keys = %v, want %v", label, got, wantSorted)
	}
}

func ptrUint(v uint) *uint { return &v }
func ptrInt(v int) *int    { return &v }

func sampleLogo() pkgdto.LogoGrid {
	var g pkgdto.LogoGrid
	for r := 0; r < 10; r++ {
		for c := 0; c < 10; c++ {
			g[r][c] = "#7c5cff"
		}
	}
	return g
}

var (
	exportTopKeys = []string{
		"slots", "slots_total", "slots_used", "shelves_owned",
		"next_shelf_cost", "slot_upgrade_cost", "balance", "inventory_list",
	}
	slotItemKeys = []string{
		"slot_index", "capacity", "material_id", "material_name", "amount",
		"material_type", "material_logo", "favorite", "sold_count", "material_price",
		"date_time", "is_legacy_overfull",
	}
	inventoryItemKeys = []string{
		"id", "user_id", "material_id", "material_name", "amount",
		"material_type", "material_logo", "favorite", "sold_count", "material_price", "date_time",
	}
)

// ---------------------------------------------------------------------------
// GET /api/inventory/export
// ---------------------------------------------------------------------------

func TestExportHandlerSuccess(t *testing.T) {
	ts := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	logo := sampleLogo()
	svc := &fakeInventoryService{exportResp: dto.ExportResponse{
		Slots: []dto.SlotItem{
			{
				SlotIndex: 1, Capacity: 10, MaterialID: ptrUint(5), MaterialName: "paper", Amount: 1,
				MaterialMeta: pkgdto.MaterialMeta{
					MaterialType: "solid", MaterialLogo: &logo, Favorite: false, SoldCount: 3, MaterialPrice: 10,
				},
				DateTime: ts,
			},
			{SlotIndex: 2, Capacity: 10, DateTime: ts},
		},
		SlotsTotal:      10,
		SlotsUsed:       1,
		ShelvesOwned:    0,
		NextShelfCost:   ptrInt(300),
		SlotUpgradeCost: 150,
		Balance:         370,
		InventoryList: []dto.InventoryResponse{{
			ID: 41, UserID: 42, MaterialID: 5, MaterialName: "paper", Amount: 1,
			MaterialMeta: pkgdto.MaterialMeta{
				MaterialType: "solid", MaterialLogo: &logo, Favorite: false, SoldCount: 3, MaterialPrice: 10,
			},
			DateTime: ts,
		}},
	}}
	rec := doRequest(t, newRouter(svc, 42), http.MethodGet, "/api/inventory/export", "")

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 (body = %s)", rec.Code, rec.Body.String())
	}
	if len(svc.calls) != 1 || svc.calls[0] != "Export" || svc.gotUserID != 42 || !svc.sawCtxValue {
		t.Errorf("service calls/userID/ctx = %v/%d/%v, want [Export]/42/true", svc.calls, svc.gotUserID, svc.sawCtxValue)
	}

	var got dto.ExportResponse
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode response: %v (body = %s)", err, rec.Body.String())
	}
	if len(got.Slots) != 2 || got.SlotsTotal != 10 || got.SlotsUsed != 1 || got.Balance != 370 {
		t.Fatalf("decoded export = %+v", got)
	}
	if got.Slots[0].MaterialLogo == nil || *got.Slots[0].MaterialLogo != logo || got.Slots[0].MaterialType != "solid" ||
		got.Slots[0].SoldCount != 3 || got.Slots[0].MaterialPrice != 10 {
		t.Errorf("decoded slot 1 meta = %+v", got.Slots[0])
	}
	if got.Slots[1].MaterialID != nil || got.Slots[1].MaterialLogo != nil || got.Slots[1].MaterialType != "" || got.Slots[1].MaterialPrice != 0 {
		t.Errorf("decoded empty slot = %+v", got.Slots[1])
	}
	if len(got.InventoryList) != 1 || got.InventoryList[0].ID != 41 || got.InventoryList[0].Amount != 1 || got.InventoryList[0].MaterialPrice != 10 {
		t.Errorf("decoded inventory_list = %+v", got.InventoryList)
	}

	var raw map[string]json.RawMessage
	if err := json.Unmarshal(rec.Body.Bytes(), &raw); err != nil {
		t.Fatalf("decode raw: %v", err)
	}
	assertJSONKeys(t, rec.Body.Bytes(), "export", exportTopKeys...)
	var rawSlots []map[string]json.RawMessage
	if err := json.Unmarshal(raw["slots"], &rawSlots); err != nil {
		t.Fatalf("decode raw slots: %v", err)
	}
	if len(rawSlots) != 2 {
		t.Fatalf("raw slots len = %d, want 2", len(rawSlots))
	}
	for i, slot := range rawSlots {
		b, _ := json.Marshal(slot)
		assertJSONKeys(t, b, "slot item", slotItemKeys...)
		if i == 1 {
			if string(slot["material_id"]) != "null" || string(slot["material_logo"]) != "null" {
				t.Errorf("empty slot raw = %s", b)
			}
		}
	}
	var rawInv []map[string]json.RawMessage
	if err := json.Unmarshal(raw["inventory_list"], &rawInv); err != nil {
		t.Fatalf("decode raw inventory_list: %v", err)
	}
	invRaw, _ := json.Marshal(rawInv[0])
	assertJSONKeys(t, invRaw, "inventory_list item", inventoryItemKeys...)
}

func TestExportHandlerEmptyListsExactJSON(t *testing.T) {
	svc := &fakeInventoryService{exportResp: dto.ExportResponse{
		Slots:           []dto.SlotItem{},
		NextShelfCost:   ptrInt(300),
		SlotUpgradeCost: 150,
	}}
	rec := doRequest(t, newRouter(svc, 42), http.MethodGet, "/api/inventory/export", "")

	const want = `{"slots":[],"slots_total":0,"slots_used":0,"shelves_owned":0,"next_shelf_cost":300,"slot_upgrade_cost":150,"balance":0,"inventory_list":null}`
	assertBody(t, rec, http.StatusOK, want)
}

func TestExportHandlerErrors(t *testing.T) {
	t.Run("404 material not found", func(t *testing.T) {
		svc := &fakeInventoryService{exportErr: apperr.NotFound(lang.ErrorMaterialNotFound, lang.MessageMaterialNotFound)}
		rec := doRequest(t, newRouter(svc, 42), http.MethodGet, "/api/inventory/export", "")
		assertBody(t, rec, http.StatusNotFound, `{"error":"material not found","message":"material not found"}`)
	})

	t.Run("internal error is generic 500 without leak", func(t *testing.T) {
		svc := &fakeInventoryService{exportErr: apperr.Internal(errors.New("secret db detail"))}
		rec := doRequest(t, newRouter(svc, 42), http.MethodGet, "/api/inventory/export", "")
		assertBody(t, rec, http.StatusInternalServerError, `{"error":"unexpected error","message":"an unexpected error occurred"}`)
		if strings.Contains(rec.Body.String(), "secret db detail") {
			t.Fatalf("500 body leaked cause: %s", rec.Body.String())
		}
	})
}

// ---------------------------------------------------------------------------
// POST /api/inventory/shelves
// ---------------------------------------------------------------------------

func TestBuyShelfHandlerSuccessExactJSON(t *testing.T) {
	tests := []struct {
		name string
		resp dto.BuyShelfResponse
		want string
	}{
		{
			name: "next shelf available",
			resp: dto.BuyShelfResponse{
				Message: lang.MessageShelfPurchasedSuccessfully, SlotsAdded: 10, SlotsTotal: 20,
				ShelvesOwned: 1, Cost: 300, Balance: 200, NextShelfCost: ptrInt(600),
			},
			want: `{"message":"shelf purchased successfully","slots_added":10,"slots_total":20,"shelves_owned":1,"cost":300,"balance":200,"next_shelf_cost":600}`,
		},
		{
			name: "second shelf purchased next cost 1200",
			resp: dto.BuyShelfResponse{
				Message: lang.MessageShelfPurchasedSuccessfully, SlotsAdded: 10, SlotsTotal: 30,
				ShelvesOwned: 2, Cost: 600, Balance: 1100, NextShelfCost: ptrInt(1200),
			},
			want: `{"message":"shelf purchased successfully","slots_added":10,"slots_total":30,"shelves_owned":2,"cost":600,"balance":1100,"next_shelf_cost":1200}`,
		},
		{
			name: "max shelves reached next cost null",
			resp: dto.BuyShelfResponse{
				Message: lang.MessageShelfPurchasedSuccessfully, SlotsAdded: 10, SlotsTotal: 40,
				ShelvesOwned: 3, Cost: 1200, Balance: 900, NextShelfCost: nil,
			},
			want: `{"message":"shelf purchased successfully","slots_added":10,"slots_total":40,"shelves_owned":3,"cost":1200,"balance":900,"next_shelf_cost":null}`,
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			svc := &fakeInventoryService{buyResp: tc.resp}
			// Non-JSON body must be ignored: the handler does not bind a body.
			rec := doRequest(t, newRouter(svc, 7), http.MethodPost, "/api/inventory/shelves", "{{{ not json")
			assertBody(t, rec, http.StatusOK, tc.want)
			if len(svc.calls) != 1 || svc.calls[0] != "BuyShelf" || svc.gotUserID != 7 || !svc.sawCtxValue {
				t.Errorf("service calls/userID/ctx = %v/%d/%v, want [BuyShelf]/7/true", svc.calls, svc.gotUserID, svc.sawCtxValue)
			}
		})
	}
}

func TestBuyShelfHandlerErrors(t *testing.T) {
	tests := []struct {
		name       string
		err        error
		wantStatus int
		wantBody   string
	}{
		{
			name:       "insufficient balance",
			err:        apperr.Conflict(lang.ErrorInsufficientBalance, lang.MessageInsufficientBalance),
			wantStatus: http.StatusConflict,
			wantBody:   `{"error":"insufficient balance","message":"insufficient balance"}`,
		},
		{
			name:       "max shelves",
			err:        apperr.Conflict(lang.ErrorMaxInventoryShelves, lang.MessageMaxInventoryShelves),
			wantStatus: http.StatusConflict,
			wantBody:   `{"error":"max inventory shelves reached","message":"inventory already has the maximum number of shelves"}`,
		},
		{
			name:       "internal is generic 500",
			err:        apperr.Internal(errors.New("secret append failure")),
			wantStatus: http.StatusInternalServerError,
			wantBody:   `{"error":"unexpected error","message":"an unexpected error occurred"}`,
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			svc := &fakeInventoryService{buyErr: tc.err}
			rec := doRequest(t, newRouter(svc, 7), http.MethodPost, "/api/inventory/shelves", "")
			assertBody(t, rec, tc.wantStatus, tc.wantBody)
			if strings.Contains(rec.Body.String(), "secret append failure") {
				t.Errorf("body leaked cause: %s", rec.Body.String())
			}
			if len(svc.calls) != 1 {
				t.Errorf("service calls = %v, want exactly one", svc.calls)
			}
		})
	}
}

// ---------------------------------------------------------------------------
// POST /api/inventory/slots/:slot_index/upgrade
// ---------------------------------------------------------------------------

func TestUpgradeSlotHandlerSuccessExactJSON(t *testing.T) {
	ts := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	svc := &fakeInventoryService{upgradeResp: dto.UpgradeSlotResponse{
		Message: lang.MessageSlotUpgradedSuccessfully,
		Slot: dto.SlotItem{
			SlotIndex: 2, Capacity: 20, DateTime: ts,
		},
		Cost:    150,
		Balance: 350,
	}}
	// Non-JSON body must be ignored.
	rec := doRequest(t, newRouter(svc, 7), http.MethodPost, "/api/inventory/slots/2/upgrade", "not-json {")
	const want = `{"message":"slot upgraded successfully","slot":{"slot_index":2,"capacity":20,"material_id":null,"material_name":"","amount":0,"material_type":"","material_logo":null,"favorite":false,"sold_count":0,"material_price":0,"date_time":"2026-01-02T03:04:05Z","is_legacy_overfull":false},"cost":150,"balance":350}`
	assertBody(t, rec, http.StatusOK, want)
	if len(svc.calls) != 1 || svc.calls[0] != "UpgradeSlot" || svc.gotUserID != 7 || svc.gotSlotIndex != 2 || !svc.sawCtxValue {
		t.Errorf("service calls/userID/slotIndex/ctx = %v/%d/%d/%v, want [UpgradeSlot]/7/2/true",
			svc.calls, svc.gotUserID, svc.gotSlotIndex, svc.sawCtxValue)
	}
}

func TestUpgradeSlotHandlerParsesFilledSlotResponse(t *testing.T) {
	ts := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	logo := sampleLogo()
	svc := &fakeInventoryService{upgradeResp: dto.UpgradeSlotResponse{
		Message: lang.MessageSlotUpgradedSuccessfully,
		Slot: dto.SlotItem{
			SlotIndex: 12, Capacity: 20, MaterialID: ptrUint(5), MaterialName: "paper", Amount: 35,
			MaterialMeta: pkgdto.MaterialMeta{
				MaterialType: "solid", MaterialLogo: &logo, Favorite: true, SoldCount: 3, MaterialPrice: 10,
			},
			DateTime: ts, IsLegacyOverfull: true,
		},
		Cost: 150, Balance: 350,
	}}
	rec := doRequest(t, newRouter(svc, 7), http.MethodPost, "/api/inventory/slots/12/upgrade", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 (body = %s)", rec.Code, rec.Body.String())
	}
	if svc.gotSlotIndex != 12 {
		t.Errorf("slot index = %d, want 12", svc.gotSlotIndex)
	}
	var raw map[string]json.RawMessage
	if err := json.Unmarshal(rec.Body.Bytes(), &raw); err != nil {
		t.Fatalf("decode: %v", err)
	}
	assertJSONKeys(t, rec.Body.Bytes(), "upgrade", "message", "slot", "cost", "balance")
	var slotRaw map[string]json.RawMessage
	if err := json.Unmarshal(raw["slot"], &slotRaw); err != nil {
		t.Fatalf("decode slot: %v", err)
	}
	b, _ := json.Marshal(slotRaw)
	assertJSONKeys(t, b, "upgrade slot", slotItemKeys...)
	if string(slotRaw["is_legacy_overfull"]) != "true" {
		t.Errorf("is_legacy_overfull = %s, want true", slotRaw["is_legacy_overfull"])
	}
}

func TestUpgradeSlotHandlerInvalidPathParam(t *testing.T) {
	paths := []string{
		"/api/inventory/slots/0/upgrade",
		"/api/inventory/slots/-1/upgrade",
		"/api/inventory/slots/abc/upgrade",
		"/api/inventory/slots/1.5/upgrade",
		"/api/inventory/slots/1e2/upgrade",
		"/api/inventory/slots/%20/upgrade",
	}
	const want = `{"error":"invalid slot index","message":"slot index must be a positive number"}`
	for _, path := range paths {
		t.Run(path, func(t *testing.T) {
			svc := &fakeInventoryService{}
			rec := doRequest(t, newRouter(svc, 7), http.MethodPost, path, "")
			assertBody(t, rec, http.StatusBadRequest, want)
			if len(svc.calls) != 0 {
				t.Errorf("service called %v, want no calls on invalid slot index", svc.calls)
			}
		})
	}
}

func TestUpgradeSlotHandlerServiceErrors(t *testing.T) {
	tests := []struct {
		name       string
		err        error
		wantStatus int
		wantBody   string
	}{
		{
			name:       "slot not found",
			err:        apperr.NotFound(lang.ErrorSlotNotFound, lang.MessageSlotNotFound),
			wantStatus: http.StatusNotFound,
			wantBody:   `{"error":"slot not found","message":"inventory slot not found"}`,
		},
		{
			name:       "already upgraded",
			err:        apperr.Conflict(lang.ErrorSlotAlreadyUpgraded, lang.MessageSlotAlreadyUpgraded),
			wantStatus: http.StatusConflict,
			wantBody:   `{"error":"slot already upgraded","message":"this slot is already upgraded"}`,
		},
		{
			name:       "insufficient balance",
			err:        apperr.Conflict(lang.ErrorInsufficientBalance, lang.MessageInsufficientBalance),
			wantStatus: http.StatusConflict,
			wantBody:   `{"error":"insufficient balance","message":"insufficient balance"}`,
		},
		{
			name:       "internal is generic 500",
			err:        apperr.Internal(errors.New("secret upgrade detail")),
			wantStatus: http.StatusInternalServerError,
			wantBody:   `{"error":"unexpected error","message":"an unexpected error occurred"}`,
		},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			svc := &fakeInventoryService{upgradeErr: tc.err}
			rec := doRequest(t, newRouter(svc, 7), http.MethodPost, "/api/inventory/slots/3/upgrade", "")
			assertBody(t, rec, tc.wantStatus, tc.wantBody)
			if strings.Contains(rec.Body.String(), "secret upgrade detail") {
				t.Errorf("body leaked cause: %s", rec.Body.String())
			}
			var body respond.ErrorBody
			if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
				t.Fatalf("error body is not JSON: %v", err)
			}
			if svc.gotSlotIndex != 3 || len(svc.calls) != 1 {
				t.Errorf("service slotIndex/calls = %d/%v, want 3/[UpgradeSlot]", svc.gotSlotIndex, svc.calls)
			}
		})
	}
}

func TestUpgradeSlotHandlerServiceValidationErrorPassedThrough(t *testing.T) {
	svc := &fakeInventoryService{upgradeErr: apperr.BadRequest(lang.ErrorInvalidSlotIndex, lang.MessageInvalidSlotIndex)}
	rec := doRequest(t, newRouter(svc, 7), http.MethodPost, "/api/inventory/slots/1/upgrade", "")
	assertBody(t, rec, http.StatusBadRequest, `{"error":"invalid slot index","message":"slot index must be a positive number"}`)
	if svc.gotSlotIndex != 1 {
		t.Errorf("slot index = %d, want 1", svc.gotSlotIndex)
	}
}
