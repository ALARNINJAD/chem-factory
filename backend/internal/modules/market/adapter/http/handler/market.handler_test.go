package handler

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"chem-factory/internal/modules/market/core/dto"
	"chem-factory/internal/modules/market/core/port"
	"chem-factory/pkg/apperr"
	o "chem-factory/pkg/dto"
	"chem-factory/pkg/lang"
)

type requestMarker struct{}

type fakeMarketService struct {
	calls      []string
	lastCtx    context.Context
	lastUserID uint
	lastBuy    dto.BuyRequest
	lastSell   dto.SetForSellRequest

	exportResp dto.MarketListResponse
	buyResp    dto.BuyResponse
	sellResp   dto.SetForSellResponse
	expandResp dto.ExpandResponse

	exportErr error
	buyErr    error
	sellErr   error
	expandErr error
}

func (f *fakeMarketService) Export(ctx context.Context, userID uint) (dto.MarketListResponse, error) {
	f.calls = append(f.calls, "Export")
	f.lastCtx = ctx
	f.lastUserID = userID
	return f.exportResp, f.exportErr
}

func (f *fakeMarketService) Buy(ctx context.Context, request dto.BuyRequest, userID uint) (dto.BuyResponse, error) {
	f.calls = append(f.calls, "Buy")
	f.lastCtx = ctx
	f.lastUserID = userID
	f.lastBuy = request
	return f.buyResp, f.buyErr
}

func (f *fakeMarketService) SetForSell(ctx context.Context, request dto.SetForSellRequest, userID uint) (dto.SetForSellResponse, error) {
	f.calls = append(f.calls, "SetForSell")
	f.lastCtx = ctx
	f.lastUserID = userID
	f.lastSell = request
	return f.sellResp, f.sellErr
}

func (f *fakeMarketService) Expand(ctx context.Context, userID uint) (dto.ExpandResponse, error) {
	f.calls = append(f.calls, "Expand")
	f.lastCtx = ctx
	f.lastUserID = userID
	return f.expandResp, f.expandErr
}

var _ port.MarketService = (*fakeMarketService)(nil)

func newTestRouter(service port.MarketService) *gin.Engine {
	gin.SetMode(gin.TestMode)
	router := gin.New()
	h := NewMarketHandler(service)
	market := router.Group("/api/market", func(c *gin.Context) {
		c.Request = c.Request.WithContext(context.WithValue(c.Request.Context(), requestMarker{}, "request-context"))
		c.Set("user_id", uint(42))
		c.Next()
	})
	market.GET("/export", h.Export)
	market.POST("/buy", h.Buy)
	market.POST("/set-for-sell", h.SetForSell)
	market.POST("/expand", h.Expand)
	return router
}

func performRequest(router http.Handler, method, path, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	return rec
}

func assertRequestContext(t *testing.T, service *fakeMarketService) {
	t.Helper()
	if got := service.lastCtx.Value(requestMarker{}); got != "request-context" {
		t.Fatalf("service context marker = %v, want request-context", got)
	}
	if service.lastUserID != 42 {
		t.Fatalf("userID = %d, want 42", service.lastUserID)
	}
}

func TestMarketHandlerBindErrors(t *testing.T) {
	cases := []struct {
		name string
		path string
		body string
	}{
		{"malformed buy body", "/api/market/buy", `{`},
		{"wrong buy field type", "/api/market/buy", `{"market_id":"x"}`},
		{"malformed set-for-sell body", "/api/market/set-for-sell", `{`},
		{"wrong set-for-sell field type", "/api/market/set-for-sell", `{"material_id":"x"}`},
	}
	const wantBody = `{"error":"invalid request body","message":"request body is missing or malformed"}`
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			service := &fakeMarketService{}
			rec := performRequest(newTestRouter(service), http.MethodPost, tc.path, tc.body)
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("status = %d, want %d", rec.Code, http.StatusBadRequest)
			}
			if got := strings.TrimSpace(rec.Body.String()); got != wantBody {
				t.Fatalf("body = %s, want %s", got, wantBody)
			}
			if len(service.calls) != 0 {
				t.Fatalf("service calls = %v, want none", service.calls)
			}
		})
	}
}

func TestMarketHandlerSuccessResponses(t *testing.T) {
	t.Run("export returns owner fields, rows and meta", func(t *testing.T) {
		cost := 500
		service := &fakeMarketService{
			exportResp: dto.MarketListResponse{
				MarketSlotsUsed:     2,
				MarketSlotsTotal:    10,
				MarketExpansionCost: &cost,
				MarketList: []dto.MarketResponse{
					{
						ID: 3, UserID: 2, MaterialID: 7, Username: "alarninjad", MaterialName: "weed",
						Amount: 3, Price: 155, DateTime: time.Date(2026, 12, 21, 14, 16, 51, 0, time.UTC),
						MaterialMeta: o.MaterialMeta{MaterialType: "solid", Favorite: true, SoldCount: 12, MaterialPrice: 155},
					},
				},
			},
		}
		rec := performRequest(newTestRouter(service), http.MethodGet, "/api/market/export", "")
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusOK)
		}
		want := `{"market_slots_used":2,"market_slots_total":10,"market_expansion_cost":500,"market_list":[{"id":3,"user_id":2,"material_id":7,"username":"alarninjad","material_name":"weed","amount":3,"price":155,"date_time":"2026-12-21T14:16:51Z","material_type":"solid","material_logo":null,"favorite":true,"sold_count":12,"material_price":155}]}`
		if got := strings.TrimSpace(rec.Body.String()); got != want {
			t.Fatalf("body = %s, want %s", got, want)
		}
		assertRequestContext(t, service)
		if len(service.calls) != 1 || service.calls[0] != "Export" {
			t.Fatalf("calls = %v, want [Export]", service.calls)
		}
	})

	t.Run("export keeps nil list and null expansion cost", func(t *testing.T) {
		service := &fakeMarketService{}
		rec := performRequest(newTestRouter(service), http.MethodGet, "/api/market/export", "")
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusOK)
		}
		want := `{"market_slots_used":0,"market_slots_total":0,"market_expansion_cost":null,"market_list":null}`
		if got := strings.TrimSpace(rec.Body.String()); got != want {
			t.Fatalf("body = %s, want %s", got, want)
		}
		assertRequestContext(t, service)
	})

	t.Run("buy returns purchase fields", func(t *testing.T) {
		service := &fakeMarketService{
			buyResp: dto.BuyResponse{
				MessageResponse: o.MessageResponse{Message: lang.MessageBuySuccessfully},
				MaterialID:      7,
				Amount:          2,
				SoldCount:       14,
				Favorite:        true,
			},
		}
		rec := performRequest(newTestRouter(service), http.MethodPost, "/api/market/buy", `{"market_id":7,"amount":2}`)
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusOK)
		}
		want := `{"message":"purchase completed successfully","material_id":7,"amount":2,"sold_count":14,"favorite":true}`
		if got := strings.TrimSpace(rec.Body.String()); got != want {
			t.Fatalf("body = %s, want %s", got, want)
		}
		assertRequestContext(t, service)
		if service.lastBuy.MarketID != 7 || service.lastBuy.Amount != 2 {
			t.Fatalf("request = %+v, want market_id=7 amount=2", service.lastBuy)
		}
	})

	t.Run("set for sell keeps message-only body", func(t *testing.T) {
		service := &fakeMarketService{
			sellResp: dto.SetForSellResponse{MessageResponse: o.MessageResponse{Message: lang.MessageSetForSellSuccessfully}},
		}
		rec := performRequest(newTestRouter(service), http.MethodPost, "/api/market/set-for-sell", `{"material_id":4,"amount":3}`)
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want %d", rec.Code, http.StatusOK)
		}
		want := `{"message":"item listed for sale successfully"}`
		if got := strings.TrimSpace(rec.Body.String()); got != want {
			t.Fatalf("body = %s, want %s", got, want)
		}
		assertRequestContext(t, service)
		if service.lastSell.MaterialID != 4 || service.lastSell.Amount != 3 {
			t.Fatalf("request = %+v, want material_id=4 amount=3", service.lastSell)
		}
	})

	t.Run("expand takes no body and returns exact fields", func(t *testing.T) {
		service := &fakeMarketService{
			expandResp: dto.ExpandResponse{
				MessageResponse:  o.MessageResponse{Message: lang.MessageMarketExpandedSuccessfully},
				MarketSlotsUsed:  2,
				MarketSlotsTotal: 20,
				Cost:             500,
				Balance:          120,
			},
		}
		want := `{"message":"market expanded successfully","market_slots_used":2,"market_slots_total":20,"cost":500,"balance":120}`
		for _, body := range []string{"", "not-json"} {
			service.calls = nil
			rec := performRequest(newTestRouter(service), http.MethodPost, "/api/market/expand", body)
			if rec.Code != http.StatusOK {
				t.Fatalf("body %q: status = %d, want %d", body, rec.Code, http.StatusOK)
			}
			if got := strings.TrimSpace(rec.Body.String()); got != want {
				t.Fatalf("body %q: response = %s, want %s", body, got, want)
			}
			assertRequestContext(t, service)
			if len(service.calls) != 1 || service.calls[0] != "Expand" {
				t.Fatalf("body %q: calls = %v, want [Expand]", body, service.calls)
			}
		}
	})
}

func TestMarketHandlerServiceErrorsUseEnvelope(t *testing.T) {
	cases := []struct {
		name       string
		method     string
		path       string
		body       string
		setup      func(*fakeMarketService)
		wantStatus int
		wantBody   string
	}{
		{
			name:   "buy insufficient balance",
			method: http.MethodPost,
			path:   "/api/market/buy",
			body:   `{"market_id":7,"amount":2}`,
			setup: func(s *fakeMarketService) {
				s.buyErr = apperr.Conflict(lang.ErrorInsufficientBalance, lang.MessageInsufficientBalance)
			},
			wantStatus: http.StatusConflict,
			wantBody:   `{"error":"insufficient balance","message":"insufficient balance"}`,
		},
		{
			name:   "buy inventory full",
			method: http.MethodPost,
			path:   "/api/market/buy",
			body:   `{"market_id":7,"amount":2}`,
			setup: func(s *fakeMarketService) {
				s.buyErr = apperr.Conflict(lang.ErrorInventoryFull, lang.MessageInventoryFull)
			},
			wantStatus: http.StatusConflict,
			wantBody:   `{"error":"inventory full","message":"not enough space in inventory slots"}`,
		},
		{
			name:   "set for sell insufficient items",
			method: http.MethodPost,
			path:   "/api/market/set-for-sell",
			body:   `{"material_id":4,"amount":3}`,
			setup: func(s *fakeMarketService) {
				s.sellErr = apperr.Conflict(lang.ErrorInsufficientItems, lang.MessageInsufficientItems)
			},
			wantStatus: http.StatusConflict,
			wantBody:   `{"error":"insufficient items","message":"not enough items"}`,
		},
		{
			name:   "export not found",
			method: http.MethodGet,
			path:   "/api/market/export",
			setup: func(s *fakeMarketService) {
				s.exportErr = apperr.NotFound(lang.ErrorMaterialNotFound, lang.MessageMaterialNotFound)
			},
			wantStatus: http.StatusNotFound,
			wantBody:   `{"error":"material not found","message":"material not found"}`,
		},
		{
			name:   "expand already expanded",
			method: http.MethodPost,
			path:   "/api/market/expand",
			setup: func(s *fakeMarketService) {
				s.expandErr = apperr.Conflict(lang.ErrorMarketAlreadyExpanded, lang.MessageMarketAlreadyExpanded)
			},
			wantStatus: http.StatusConflict,
			wantBody:   `{"error":"market already expanded","message":"market is already fully expanded"}`,
		},
		{
			name:   "expand insufficient balance",
			method: http.MethodPost,
			path:   "/api/market/expand",
			setup: func(s *fakeMarketService) {
				s.expandErr = apperr.Conflict(lang.ErrorInsufficientBalance, lang.MessageInsufficientBalance)
			},
			wantStatus: http.StatusConflict,
			wantBody:   `{"error":"insufficient balance","message":"insufficient balance"}`,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			service := &fakeMarketService{}
			tc.setup(service)
			rec := performRequest(newTestRouter(service), tc.method, tc.path, tc.body)
			if rec.Code != tc.wantStatus {
				t.Fatalf("status = %d, want %d", rec.Code, tc.wantStatus)
			}
			if got := strings.TrimSpace(rec.Body.String()); got != tc.wantBody {
				t.Fatalf("body = %s, want %s", got, tc.wantBody)
			}
			assertRequestContext(t, service)
		})
	}
}
