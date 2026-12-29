package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gin-gonic/gin"

	"chem-factory/internal/modules/mixer/core/dto"
	"chem-factory/internal/modules/mixer/core/port"
	"chem-factory/pkg/apperr"
	pkgdto "chem-factory/pkg/dto"
	"chem-factory/pkg/lang"
)

type fakeService struct {
	called        bool
	mixesFn       func(context.Context, uint) (dto.MixesResponse, error)
	mixFn         func(context.Context, dto.MixRequest, uint) (dto.MixResponse, error)
	checkFn       func(context.Context, dto.CheckRequest, uint) (dto.MixResponse, error)
	pickFn        func(context.Context, dto.PickRequest, uint) (dto.PickResponse, error)
	newMaterialFn func(context.Context, dto.NewMaterialRequest, uint) (dto.MixResponse, error)
}

var _ port.MixerService = (*fakeService)(nil)

func (f *fakeService) Mixes(ctx context.Context, userID uint) (dto.MixesResponse, error) {
	f.called = true
	if f.mixesFn == nil {
		return dto.MixesResponse{}, nil
	}
	return f.mixesFn(ctx, userID)
}

func (f *fakeService) Mix(ctx context.Context, req dto.MixRequest, userID uint) (dto.MixResponse, error) {
	f.called = true
	if f.mixFn == nil {
		return dto.MixResponse{}, nil
	}
	return f.mixFn(ctx, req, userID)
}

func (f *fakeService) Check(ctx context.Context, req dto.CheckRequest, userID uint) (dto.MixResponse, error) {
	f.called = true
	if f.checkFn == nil {
		return dto.MixResponse{}, nil
	}
	return f.checkFn(ctx, req, userID)
}

func (f *fakeService) Pick(ctx context.Context, req dto.PickRequest, userID uint) (dto.PickResponse, error) {
	f.called = true
	if f.pickFn == nil {
		return dto.PickResponse{}, nil
	}
	return f.pickFn(ctx, req, userID)
}

func (f *fakeService) NewMaterial(ctx context.Context, req dto.NewMaterialRequest, userID uint) (dto.MixResponse, error) {
	f.called = true
	if f.newMaterialFn == nil {
		return dto.MixResponse{}, nil
	}
	return f.newMaterialFn(ctx, req, userID)
}

func newTestRouter(svc port.MixerService) *gin.Engine {
	gin.SetMode(gin.TestMode)
	h := NewMixerHandler(svc)
	r := gin.New()
	r.Use(func(c *gin.Context) { c.Set("user_id", uint(7)); c.Next() })
	r.GET("/api/mixer", h.Mixes)
	r.POST("/api/mixer", h.Mix)
	r.POST("/api/mixer/check", h.Check)
	r.PATCH("/api/mixer", h.Pick)
	r.PATCH("/api/mixer/new", h.NewMaterial)
	return r
}

type ctxKey struct{}

func doRequest(router *gin.Engine, method, path, body string, ctx context.Context) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	if ctx != nil {
		req = req.WithContext(ctx)
	}
	w := httptest.NewRecorder()
	router.ServeHTTP(w, req)
	return w
}

func TestMixerHandlerBindErrors(t *testing.T) {
	routes := []struct{ name, method, path string }{
		{"mix", http.MethodPost, "/api/mixer"},
		{"check", http.MethodPost, "/api/mixer/check"},
		{"pick", http.MethodPatch, "/api/mixer"},
		{"new material", http.MethodPatch, "/api/mixer/new"},
	}
	want := `{"error":"invalid request body","message":"request body is missing or malformed"}`
	for _, route := range routes {
		t.Run(route.name, func(t *testing.T) {
			svc := &fakeService{}
			w := doRequest(newTestRouter(svc), route.method, route.path, "{invalid", nil)
			if w.Code != http.StatusBadRequest || strings.TrimSpace(w.Body.String()) != want {
				t.Fatalf("got %d %s, want 400 %s", w.Code, w.Body.String(), want)
			}
			if svc.called {
				t.Fatal("service must not be called when binding fails")
			}
		})
	}
}

func TestMixerHandlerServiceErrorEnvelopes(t *testing.T) {
	routes := []struct {
		name       string
		method     string
		path       string
		body       string
		setup      func(svc *fakeService)
		wantStatus int
		wantBody   string
	}{
		{
			"mixes generic 500", http.MethodGet, "/api/mixer", "",
			func(svc *fakeService) {
				svc.mixesFn = func(context.Context, uint) (dto.MixesResponse, error) {
					return dto.MixesResponse{}, apperr.Internal(context.DeadlineExceeded)
				}
			},
			http.StatusInternalServerError, `{"error":"unexpected error","message":"an unexpected error occurred"}`,
		},
		{
			"mix conflict", http.MethodPost, "/api/mixer", `{"first_ingredient_id":1,"second_ingredient_id":2,"amount":1}`,
			func(svc *fakeService) {
				svc.mixFn = func(context.Context, dto.MixRequest, uint) (dto.MixResponse, error) {
					return dto.MixResponse{}, apperr.Conflict(lang.ErrorInsufficientItems, lang.MessageInsufficientItems)
				}
			},
			http.StatusConflict, `{"error":"insufficient items","message":"not enough items"}`,
		},
		{
			"check forbidden", http.MethodPost, "/api/mixer/check", `{"id":1}`,
			func(svc *fakeService) {
				svc.checkFn = func(context.Context, dto.CheckRequest, uint) (dto.MixResponse, error) {
					return dto.MixResponse{}, apperr.Forbidden(lang.ErrorForbidden, lang.MessageForbidden)
				}
			},
			http.StatusForbidden, `{"error":"forbidden","message":"you do not have access to this resource"}`,
		},
		{
			"pick mix not found", http.MethodPatch, "/api/mixer", `{"id":1}`,
			func(svc *fakeService) {
				svc.pickFn = func(context.Context, dto.PickRequest, uint) (dto.PickResponse, error) {
					return dto.PickResponse{}, apperr.NotFound(lang.ErrorMixNotFound, lang.MessageMixNotFound)
				}
			},
			http.StatusNotFound, `{"error":"mix not found","message":"mix not found"}`,
		},
		{
			"new material bad request", http.MethodPatch, "/api/mixer/new", `{"id":1,"name":"mud","price":0,"mix_time":10}`,
			func(svc *fakeService) {
				svc.newMaterialFn = func(context.Context, dto.NewMaterialRequest, uint) (dto.MixResponse, error) {
					return dto.MixResponse{}, apperr.BadRequest(lang.ErrorInvalidMaterialName, lang.MessageInvalidMaterialName)
				}
			},
			http.StatusBadRequest, `{"error":"invalid material name","message":"material name is not valid"}`,
		},
	}
	for _, route := range routes {
		t.Run(route.name, func(t *testing.T) {
			svc := &fakeService{}
			route.setup(svc)
			w := doRequest(newTestRouter(svc), route.method, route.path, route.body, nil)
			if w.Code != route.wantStatus || strings.TrimSpace(w.Body.String()) != route.wantBody {
				t.Fatalf("got %d %s, want %d %s", w.Code, w.Body.String(), route.wantStatus, route.wantBody)
			}
		})
	}
}

func TestMixerHandlerPassesRequestContextUserIDAndBody(t *testing.T) {
	var (
		gotMarker string
		gotUserID uint
		gotReq    dto.MixRequest
	)
	svc := &fakeService{}
	svc.mixFn = func(ctx context.Context, req dto.MixRequest, userID uint) (dto.MixResponse, error) {
		gotMarker, _ = ctx.Value(ctxKey{}).(string)
		gotUserID, gotReq = userID, req
		return dto.MixResponse{ID: 5, UserID: userID, MessageResponse: pkgdto.MessageResponse{Message: lang.MessageMixSuccessfully}}, nil
	}
	ctx := context.WithValue(context.Background(), ctxKey{}, "marker")
	w := doRequest(newTestRouter(svc), http.MethodPost, "/api/mixer", `{"first_ingredient_id":2,"second_ingredient_id":1,"amount":3}`, ctx)

	if w.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", w.Code, w.Body.String())
	}
	if gotMarker != "marker" || gotUserID != 7 || gotReq.FirstIngredientID != 2 || gotReq.SecondIngredientID != 1 || gotReq.Amount != 3 {
		t.Fatalf("service got marker=%q userID=%d req=%+v, want request context, user 7 and decoded body", gotMarker, gotUserID, gotReq)
	}
	var body dto.MixResponse
	if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil || body.ID != 5 || body.Message != lang.MessageMixSuccessfully {
		t.Fatalf("response body = %+v (err %v)", body, err)
	}
}

func TestMixerHandlerEmptyMixesStaysNull(t *testing.T) {
	w := doRequest(newTestRouter(&fakeService{}), http.MethodGet, "/api/mixer", "", nil)
	if w.Code != http.StatusOK || strings.TrimSpace(w.Body.String()) != `{"mixes":null}` {
		t.Fatalf("got %d %s, want 200 {\"mixes\":null}", w.Code, w.Body.String())
	}
}

func TestMixerHandlerBindsMixerIDAndSerializesResponseFields(t *testing.T) {
	var gotReq dto.MixRequest
	mixerID := uint(12)
	logo := pkgdto.LogoGrid{}
	svc := &fakeService{}
	svc.mixFn = func(_ context.Context, req dto.MixRequest, userID uint) (dto.MixResponse, error) {
		gotReq = req
		now := time.Date(2026, 12, 25, 10, 0, 0, 0, time.UTC)
		return dto.MixResponse{
			ID: 7, UserID: userID, MixerID: &mixerID, DurationSeconds: 24,
			DateTime: now, ReadyAt: now.Add(24 * time.Second), RemainingSeconds: 18,
			MaterialID: 9, MaterialName: "mud",
			MaterialMeta:   pkgdto.MaterialMeta{MaterialType: "liquid", MaterialLogo: &logo, Favorite: true, SoldCount: 14, MaterialPrice: 155},
			SuggestedPrice: 0, MaxPrice: 0,
			MessageResponse: pkgdto.MessageResponse{Message: lang.MessageMixSuccessfully},
		}, nil
	}
	w := doRequest(newTestRouter(svc), http.MethodPost, "/api/mixer",
		`{"first_ingredient_id":2,"second_ingredient_id":1,"amount":3,"mixer_id":12}`, nil)
	if w.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", w.Code, w.Body.String())
	}
	if gotReq.MixerID != 12 || gotReq.FirstIngredientID != 2 || gotReq.SecondIngredientID != 1 || gotReq.Amount != 3 {
		t.Fatalf("service got req=%+v, want mixer_id 12 decoded", gotReq)
	}
	var body map[string]json.RawMessage
	if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
		t.Fatalf("unmarshal response: %v", err)
	}
	for _, key := range []string{"mixer_id", "duration_seconds", "ready_at", "material_id", "material_type", "material_logo", "favorite", "sold_count", "material_price", "message"} {
		if _, ok := body[key]; !ok {
			t.Fatalf("response missing key %q: %s", key, w.Body.String())
		}
	}
	if string(body["mixer_id"]) != "12" || string(body["duration_seconds"]) != "24" ||
		string(body["ready_at"]) != `"2026-12-25T10:00:24Z"` || string(body["material_id"]) != "9" ||
		string(body["favorite"]) != "true" || string(body["sold_count"]) != "14" || string(body["material_price"]) != "155" {
		t.Fatalf("unexpected response fields: %s", w.Body.String())
	}
}

func TestMixerHandlerLegacyMixSerializesNullMixerID(t *testing.T) {
	svc := &fakeService{}
	svc.mixesFn = func(context.Context, uint) (dto.MixesResponse, error) {
		return dto.MixesResponse{Mixes: []dto.MixResponse{{ID: 1}}}, nil
	}
	w := doRequest(newTestRouter(svc), http.MethodGet, "/api/mixer", "", nil)
	if w.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", w.Code, w.Body.String())
	}
	var body struct {
		Mixes []map[string]json.RawMessage `json:"mixes"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil || len(body.Mixes) != 1 {
		t.Fatalf("unmarshal response: %v %s", err, w.Body.String())
	}
	if string(body.Mixes[0]["mixer_id"]) != "null" || string(body.Mixes[0]["material_logo"]) != "null" ||
		string(body.Mixes[0]["material_id"]) != "0" || string(body.Mixes[0]["favorite"]) != "false" {
		t.Fatalf("legacy mix JSON = %s, want null mixer_id/material_logo and zero meta", w.Body.String())
	}
}

func TestMixerHandlerBindsNewMaterialFields(t *testing.T) {
	cases := []struct {
		name     string
		body     string
		wantType string
		wantFav  bool
		wantLogo string
	}{
		{"new fields present", `{"id":1,"name":"mud","price":10,"mix_time":5,"type":"gas","logo":[["#ffffff"]],"favorite":true}`, "gas", true, `[["#ffffff"]]`},
		{"new fields omitted", `{"id":1,"name":"mud","price":10,"mix_time":5}`, "", false, ""},
		{"logo null accepted by binding", `{"id":1,"name":"mud","price":10,"mix_time":5,"logo":null}`, "", false, "null"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			var gotReq dto.NewMaterialRequest
			svc := &fakeService{}
			svc.newMaterialFn = func(_ context.Context, req dto.NewMaterialRequest, _ uint) (dto.MixResponse, error) {
				gotReq = req
				return dto.MixResponse{MessageResponse: pkgdto.MessageResponse{Message: lang.MessageMaterialNamedSuccessfully}}, nil
			}
			w := doRequest(newTestRouter(svc), http.MethodPatch, "/api/mixer/new", tc.body, nil)
			if w.Code != http.StatusOK {
				t.Fatalf("status = %d, body = %s", w.Code, w.Body.String())
			}
			if gotReq.Type != tc.wantType || gotReq.Favorite != tc.wantFav || string(gotReq.Logo) != tc.wantLogo ||
				gotReq.MixID != 1 || gotReq.Name != "mud" || gotReq.Price != 10 || gotReq.MixTime != 5 {
				t.Fatalf("service got req=%+v logo=%q, want type=%q favorite=%v logo=%q", gotReq, gotReq.Logo, tc.wantType, tc.wantFav, tc.wantLogo)
			}
		})
	}
}
