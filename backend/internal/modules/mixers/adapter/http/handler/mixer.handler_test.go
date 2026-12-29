package handler_test

import (
	"context"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"chem-factory/internal/modules/mixers/adapter/http/handler"
	"chem-factory/internal/modules/mixers/core/dto"
	"chem-factory/internal/modules/mixers/core/port"
	"chem-factory/pkg/apperr"
	"chem-factory/pkg/lang"
)

func ptr[T any](v T) *T { return &v }

type ctxKey struct{}

type fakeService struct {
	calls       int
	gotUserID   uint
	gotMixerID  uint
	gotCtxVal   any
	err         error
	listResp    dto.MixersResponse
	buyResp     dto.BuyMixerResponse
	upgradeResp dto.UpgradeMixerResponse
}

var _ port.MixerService = (*fakeService)(nil)

func (s *fakeService) record(ctx context.Context, userID uint) {
	s.calls++
	s.gotUserID = userID
	s.gotCtxVal = ctx.Value(ctxKey{})
}

func (s *fakeService) List(ctx context.Context, userID uint) (dto.MixersResponse, error) {
	s.record(ctx, userID)
	return s.listResp, s.err
}

func (s *fakeService) BuySlot(ctx context.Context, userID uint) (dto.BuyMixerResponse, error) {
	s.record(ctx, userID)
	return s.buyResp, s.err
}

func (s *fakeService) Upgrade(ctx context.Context, userID, mixerID uint) (dto.UpgradeMixerResponse, error) {
	s.record(ctx, userID)
	s.gotMixerID = mixerID
	return s.upgradeResp, s.err
}

func newRouter(userID uint, svc port.MixerService) *gin.Engine {
	gin.SetMode(gin.TestMode)
	h := handler.NewMixerHandler(svc)
	r := gin.New()
	r.Use(func(c *gin.Context) { c.Set("user_id", userID); c.Next() })
	r.GET("/api/mixers", h.GetMixers)
	r.POST("/api/mixers/slots", h.BuySlot)
	r.POST("/api/mixers/:id/upgrade", h.Upgrade)
	return r
}

func perform(r *gin.Engine, method, path, body string, ctx context.Context) *httptest.ResponseRecorder {
	var reader io.Reader
	if body != "" {
		reader = strings.NewReader(body)
	}
	req := httptest.NewRequest(method, path, reader)
	if body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	if ctx != nil {
		req = req.WithContext(ctx)
	}
	w := httptest.NewRecorder()
	r.ServeHTTP(w, req)
	return w
}

func TestGetMixersSuccessExactJSON(t *testing.T) {
	ms := 24
	svc := &fakeService{listResp: dto.MixersResponse{Mixers: []dto.MixerState{
		{
			Slot: 1, Owned: true, MixerID: ptr(uint(1)), Tier: ptr(1), TierKey: ptr("rocky"), TierName: ptr("Rocky"),
			SpeedFactor: ptr(1.25), NextTier: &dto.NextTier{Key: "iron", Name: "Iron"}, UpgradeCost: ptr(800),
			ActiveMix: &dto.ActiveMix{
				MixID: 12, Status: "mixing",
				ReadyAt:          time.Date(2026, 12, 25, 10, 0, 0, 0, time.UTC).Add(time.Duration(ms) * time.Second),
				RemainingSeconds: 18,
			},
		},
		{
			Slot: 2, Owned: true, MixerID: ptr(uint(4)), Tier: ptr(7), TierKey: ptr("rainbow_magician"), TierName: ptr("Rainbow Magician"),
			SpeedFactor: ptr(5.0),
		},
		{Slot: 3, Owned: false, PurchaseCost: ptr(1600)},
		{Slot: 4, Owned: false, PurchaseCost: ptr(3200)},
	}}}
	r := newRouter(7, svc)
	ctx := context.WithValue(context.Background(), ctxKey{}, "trace-42")

	w := perform(r, http.MethodGet, "/api/mixers", "", ctx)

	if w.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 (body = %s)", w.Code, w.Body.String())
	}
	const want = `{"mixers":[` +
		`{"slot":1,"owned":true,"mixer_id":1,"tier":1,"tier_key":"rocky","tier_name":"Rocky","speed_factor":1.25,"next_tier":{"key":"iron","name":"Iron"},"upgrade_cost":800,"purchase_cost":null,"active_mix":{"mix_id":12,"status":"mixing","ready_at":"2026-12-25T10:00:24Z","remaining_seconds":18}},` +
		`{"slot":2,"owned":true,"mixer_id":4,"tier":7,"tier_key":"rainbow_magician","tier_name":"Rainbow Magician","speed_factor":5,"next_tier":null,"upgrade_cost":null,"purchase_cost":null,"active_mix":null},` +
		`{"slot":3,"owned":false,"mixer_id":null,"tier":null,"tier_key":null,"tier_name":null,"speed_factor":null,"next_tier":null,"upgrade_cost":null,"purchase_cost":1600,"active_mix":null},` +
		`{"slot":4,"owned":false,"mixer_id":null,"tier":null,"tier_key":null,"tier_name":null,"speed_factor":null,"next_tier":null,"upgrade_cost":null,"purchase_cost":3200,"active_mix":null}]}`
	if got := w.Body.String(); got != want {
		t.Fatalf("body =\n%s\nwant\n%s", got, want)
	}
	if svc.calls != 1 || svc.gotUserID != 7 || svc.gotCtxVal != "trace-42" {
		t.Fatalf("calls/userID/ctx = %d/%d/%v, want 1/7/trace-42 (request context must be forwarded)", svc.calls, svc.gotUserID, svc.gotCtxVal)
	}
}

func TestBuySlotSuccessIgnoresBody(t *testing.T) {
	svc := &fakeService{buyResp: dto.BuyMixerResponse{
		Message: lang.MessageMixerSlotPurchasedSuccessfully,
		Mixer: dto.MixerState{
			Slot: 2, Owned: true, MixerID: ptr(uint(2)), Tier: ptr(0), TierKey: ptr("woody"), TierName: ptr("Woody"),
			SpeedFactor: ptr(1.0), NextTier: &dto.NextTier{Key: "rocky", Name: "Rocky"}, UpgradeCost: ptr(200),
		},
		Balance: 120,
	}}
	const want = `{"message":"mixer purchased successfully","mixer":{"slot":2,"owned":true,"mixer_id":2,"tier":0,"tier_key":"woody","tier_name":"Woody","speed_factor":1,"next_tier":{"key":"rocky","name":"Rocky"},"upgrade_cost":200,"purchase_cost":null,"active_mix":null},"balance":120}`

	for _, tc := range []struct{ name, body string }{
		{"no body", ""},
		{"malformed json body is ignored", "{not json"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			svc.calls, svc.gotUserID, svc.gotMixerID = 0, 0, 0
			w := perform(newRouter(7, svc), http.MethodPost, "/api/mixers/slots", tc.body, nil)
			if w.Code != http.StatusOK {
				t.Fatalf("status = %d, want 200 (body = %s)", w.Code, w.Body.String())
			}
			if got := w.Body.String(); got != want {
				t.Fatalf("body =\n%s\nwant\n%s", got, want)
			}
			if svc.calls != 1 || svc.gotUserID != 7 || svc.gotMixerID != 0 {
				t.Fatalf("calls/userID/mixerID = %d/%d/%d, want 1/7/0", svc.calls, svc.gotUserID, svc.gotMixerID)
			}
		})
	}
}

func TestUpgradeSuccessExactJSON(t *testing.T) {
	svc := &fakeService{upgradeResp: dto.UpgradeMixerResponse{
		Message: lang.MessageMixerUpgradedSuccessfully,
		Mixer: dto.MixerState{
			Slot: 1, Owned: true, MixerID: ptr(uint(42)), Tier: ptr(7), TierKey: ptr("rainbow_magician"), TierName: ptr("Rainbow Magician"),
			SpeedFactor: ptr(5.0),
		},
		Cost:    6000,
		Balance: 120,
	}}
	const want = `{"message":"mixer upgraded successfully","mixer":{"slot":1,"owned":true,"mixer_id":42,"tier":7,"tier_key":"rainbow_magician","tier_name":"Rainbow Magician","speed_factor":5,"next_tier":null,"upgrade_cost":null,"purchase_cost":null,"active_mix":null},"cost":6000,"balance":120}`

	for _, tc := range []struct{ name, body string }{
		{"no body", ""},
		{"malformed json body is ignored", "{not json"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			svc.calls, svc.gotUserID, svc.gotMixerID = 0, 0, 0
			w := perform(newRouter(7, svc), http.MethodPost, "/api/mixers/42/upgrade", tc.body, nil)
			if w.Code != http.StatusOK {
				t.Fatalf("status = %d, want 200 (body = %s)", w.Code, w.Body.String())
			}
			if got := w.Body.String(); got != want {
				t.Fatalf("body =\n%s\nwant\n%s", got, want)
			}
			if svc.calls != 1 || svc.gotUserID != 7 || svc.gotMixerID != 42 {
				t.Fatalf("calls/userID/mixerID = %d/%d/%d, want 1/7/42", svc.calls, svc.gotUserID, svc.gotMixerID)
			}
		})
	}
}

func TestUpgradeRejectsInvalidPathParam(t *testing.T) {
	paths := []string{
		"/api/mixers/abc/upgrade",
		"/api/mixers/0/upgrade",
		"/api/mixers/-3/upgrade",
		"/api/mixers/1.5/upgrade",
		"/api/mixers/99999999999999999999/upgrade",
	}
	const wantBody = `{"error":"invalid mixer id","message":"mixer id must be a positive number"}`
	for _, path := range paths {
		t.Run(path, func(t *testing.T) {
			svc := &fakeService{}
			w := perform(newRouter(7, svc), http.MethodPost, path, "", nil)
			if w.Code != http.StatusBadRequest {
				t.Fatalf("status = %d, want 400 (body = %s)", w.Code, w.Body.String())
			}
			if got := w.Body.String(); got != wantBody {
				t.Fatalf("body = %s, want %s", got, wantBody)
			}
			if svc.calls != 0 {
				t.Fatalf("service calls = %d, want 0", svc.calls)
			}
		})
	}
}

func TestHandlerServiceErrorEnvelopes(t *testing.T) {
	const unexpected = `{"error":"unexpected error","message":"an unexpected error occurred"}`
	cases := []struct {
		name, method, path string
		err                error
		wantStatus         int
		wantBody           string
		secret             string
	}{
		{"list internal", http.MethodGet, "/api/mixers", apperr.Internal(errors.New("secret db detail")),
			http.StatusInternalServerError, unexpected, "secret db detail"},
		{"buy insufficient balance", http.MethodPost, "/api/mixers/slots",
			apperr.Conflict(lang.ErrorInsufficientBalance, lang.MessageInsufficientBalance),
			http.StatusConflict, `{"error":"insufficient balance","message":"insufficient balance"}`, ""},
		{"buy max mixers", http.MethodPost, "/api/mixers/slots",
			apperr.Conflict(lang.ErrorMaxMixerSlots, lang.MessageMaxMixerSlots),
			http.StatusConflict, `{"error":"max mixers reached","message":"all mixer slots are already owned"}`, ""},
		{"upgrade mixer not found", http.MethodPost, "/api/mixers/5/upgrade",
			apperr.NotFound(lang.ErrorMixerNotFound, lang.MessageMixerNotFound),
			http.StatusNotFound, `{"error":"mixer not found","message":"mixer not found"}`, ""},
		{"upgrade already at max tier", http.MethodPost, "/api/mixers/5/upgrade",
			apperr.Conflict(lang.ErrorMixerAlreadyAtMaxTier, lang.MessageMixerAlreadyAtMaxTier),
			http.StatusConflict, `{"error":"mixer already at max tier","message":"this mixer is already at the maximum tier"}`, ""},
		{"upgrade mixer busy", http.MethodPost, "/api/mixers/5/upgrade",
			apperr.Conflict(lang.ErrorMixerBusy, lang.MessageMixerBusy),
			http.StatusConflict, `{"error":"mixer busy","message":"this mixer is already mixing"}`, ""},
		{"upgrade internal", http.MethodPost, "/api/mixers/5/upgrade", apperr.Internal(errors.New("secret db detail")),
			http.StatusInternalServerError, unexpected, "secret db detail"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			svc := &fakeService{err: tc.err}
			w := perform(newRouter(7, svc), tc.method, tc.path, "", nil)
			if w.Code != tc.wantStatus {
				t.Fatalf("status = %d, want %d (body = %s)", w.Code, tc.wantStatus, w.Body.String())
			}
			if got := w.Body.String(); got != tc.wantBody {
				t.Fatalf("body = %s, want %s", got, tc.wantBody)
			}
			if tc.secret != "" && strings.Contains(w.Body.String(), tc.secret) {
				t.Fatalf("500 body leaked cause: %s", w.Body.String())
			}
			if svc.calls != 1 || svc.gotUserID != 7 {
				t.Fatalf("calls/userID = %d/%d, want 1/7", svc.calls, svc.gotUserID)
			}
			if tc.path == "/api/mixers/5/upgrade" && svc.gotMixerID != 5 {
				t.Fatalf("service mixerID = %d, want 5", svc.gotMixerID)
			}
		})
	}
}
