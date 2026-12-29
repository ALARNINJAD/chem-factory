package handler

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"chem-factory/internal/gateway/http/respond"
	"chem-factory/internal/modules/material/core/dto"
	"chem-factory/internal/modules/material/core/port"
	"chem-factory/pkg/apperr"
	"chem-factory/pkg/lang"
)

type requestMarker struct{}

type fakeMaterialService struct {
	calls          []string
	lastCtx        context.Context
	lastUserID     uint
	lastMaterialID uint

	addResp    dto.FavoriteResponse
	removeResp dto.FavoriteResponse
	addErr     error
	removeErr  error
}

func (f *fakeMaterialService) AddFavorite(ctx context.Context, userID, materialID uint) (dto.FavoriteResponse, error) {
	f.calls = append(f.calls, "AddFavorite")
	f.lastCtx = ctx
	f.lastUserID = userID
	f.lastMaterialID = materialID
	return f.addResp, f.addErr
}

func (f *fakeMaterialService) RemoveFavorite(ctx context.Context, userID, materialID uint) (dto.FavoriteResponse, error) {
	f.calls = append(f.calls, "RemoveFavorite")
	f.lastCtx = ctx
	f.lastUserID = userID
	f.lastMaterialID = materialID
	return f.removeResp, f.removeErr
}

var _ port.MaterialService = (*fakeMaterialService)(nil)

func newTestRouter(service port.MaterialService, userID uint) *gin.Engine {
	gin.SetMode(gin.TestMode)
	router := gin.New()
	h := NewFavoriteHandler(service)
	materials := router.Group("/api/materials", func(c *gin.Context) {
		c.Request = c.Request.WithContext(context.WithValue(c.Request.Context(), requestMarker{}, "request-context"))
		c.Set("user_id", userID)
		c.Next()
	})
	materials.PUT("/:id/favorite", h.AddFavorite)
	materials.DELETE("/:id/favorite", h.RemoveFavorite)
	return router
}

func performRequest(router http.Handler, method, path, body string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	return rec
}

func TestFavoriteHandlerInvalidIDs(t *testing.T) {
	const wantBody = `{"error":"invalid material id","message":"material id must be a positive number"}`
	badIDs := []string{"abc", "0", "-1", "7.5", "1e3", "999999999999999999999999999999"}
	methods := []struct {
		name   string
		method string
	}{
		{"add", http.MethodPut},
		{"remove", http.MethodDelete},
	}
	for _, m := range methods {
		for _, id := range badIDs {
			t.Run(m.name+"/"+id, func(t *testing.T) {
				service := &fakeMaterialService{}
				rec := performRequest(newTestRouter(service, 42), m.method, "/api/materials/"+id+"/favorite", "")
				if rec.Code != http.StatusBadRequest {
					t.Fatalf("status = %d, want %d (body = %s)", rec.Code, http.StatusBadRequest, rec.Body.String())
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
}

func TestFavoriteHandlerAddSuccess(t *testing.T) {
	service := &fakeMaterialService{
		addResp: dto.FavoriteResponse{
			MaterialID: 7,
			Favorite:   true,
			Message:    lang.MessageFavoriteAddedSuccessfully,
		},
	}
	rec := performRequest(newTestRouter(service, 42), http.MethodPut, "/api/materials/7/favorite", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d (body = %s)", rec.Code, http.StatusOK, rec.Body.String())
	}
	const wantBody = `{"material_id":7,"favorite":true,"message":"favorite added successfully"}`
	if got := strings.TrimSpace(rec.Body.String()); got != wantBody {
		t.Fatalf("body = %s, want %s", got, wantBody)
	}
	if len(service.calls) != 1 || service.calls[0] != "AddFavorite" {
		t.Fatalf("service calls = %v, want [AddFavorite]", service.calls)
	}
	if service.lastUserID != 42 {
		t.Fatalf("userID = %d, want 42", service.lastUserID)
	}
	if service.lastMaterialID != 7 {
		t.Fatalf("materialID = %d, want 7", service.lastMaterialID)
	}
	if got := service.lastCtx.Value(requestMarker{}); got != "request-context" {
		t.Fatalf("service context marker = %v, want request-context", got)
	}
}

func TestFavoriteHandlerRemoveSuccess(t *testing.T) {
	service := &fakeMaterialService{
		removeResp: dto.FavoriteResponse{
			MaterialID: 12,
			Favorite:   false,
			Message:    lang.MessageFavoriteRemovedSuccessfully,
		},
	}
	rec := performRequest(newTestRouter(service, 99), http.MethodDelete, "/api/materials/12/favorite", "")
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d (body = %s)", rec.Code, http.StatusOK, rec.Body.String())
	}
	const wantBody = `{"material_id":12,"favorite":false,"message":"favorite removed successfully"}`
	if got := strings.TrimSpace(rec.Body.String()); got != wantBody {
		t.Fatalf("body = %s, want %s", got, wantBody)
	}
	if len(service.calls) != 1 || service.calls[0] != "RemoveFavorite" {
		t.Fatalf("service calls = %v, want [RemoveFavorite]", service.calls)
	}
	if service.lastUserID != 99 {
		t.Fatalf("userID = %d, want 99", service.lastUserID)
	}
	if service.lastMaterialID != 12 {
		t.Fatalf("materialID = %d, want 12", service.lastMaterialID)
	}
	if got := service.lastCtx.Value(requestMarker{}); got != "request-context" {
		t.Fatalf("service context marker = %v, want request-context", got)
	}
}

func TestFavoriteHandlerIgnoresRequestBody(t *testing.T) {
	cases := []struct {
		name   string
		method string
		body   string
		call   string
		resp   dto.FavoriteResponse
		setup  func(*fakeMaterialService)
	}{
		{
			name:   "put with malformed body still adds",
			method: http.MethodPut,
			body:   `{`,
			call:   "AddFavorite",
			setup: func(s *fakeMaterialService) {
				s.addResp = dto.FavoriteResponse{MaterialID: 7, Favorite: true, Message: lang.MessageFavoriteAddedSuccessfully}
			},
		},
		{
			name:   "delete with body still removes",
			method: http.MethodDelete,
			body:   `{"favorite":false}`,
			call:   "RemoveFavorite",
			setup: func(s *fakeMaterialService) {
				s.removeResp = dto.FavoriteResponse{MaterialID: 7, Favorite: false, Message: lang.MessageFavoriteRemovedSuccessfully}
			},
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			service := &fakeMaterialService{}
			tc.setup(service)
			rec := performRequest(newTestRouter(service, 42), tc.method, "/api/materials/7/favorite", tc.body)
			if rec.Code != http.StatusOK {
				t.Fatalf("status = %d, want %d (body = %s)", rec.Code, http.StatusOK, rec.Body.String())
			}
			if len(service.calls) != 1 || service.calls[0] != tc.call {
				t.Fatalf("service calls = %v, want [%s]", service.calls, tc.call)
			}
			if service.lastUserID != 42 || service.lastMaterialID != 7 {
				t.Fatalf("service args = user %d material %d, want user 42 material 7", service.lastUserID, service.lastMaterialID)
			}
		})
	}
}

func TestFavoriteHandlerServiceErrorsUseEnvelope(t *testing.T) {
	cases := []struct {
		name       string
		method     string
		setup      func(*fakeMaterialService)
		wantStatus int
		wantBody   string
	}{
		{
			name:   "put material not found",
			method: http.MethodPut,
			setup: func(s *fakeMaterialService) {
				s.addErr = apperr.NotFound(lang.ErrorMaterialNotFound, lang.MessageMaterialNotFound)
			},
			wantStatus: http.StatusNotFound,
			wantBody:   `{"error":"material not found","message":"material not found"}`,
		},
		{
			name:   "delete material not found",
			method: http.MethodDelete,
			setup: func(s *fakeMaterialService) {
				s.removeErr = apperr.NotFound(lang.ErrorMaterialNotFound, lang.MessageMaterialNotFound)
			},
			wantStatus: http.StatusNotFound,
			wantBody:   `{"error":"material not found","message":"material not found"}`,
		},
		{
			name:   "put bad request",
			method: http.MethodPut,
			setup: func(s *fakeMaterialService) {
				s.addErr = apperr.BadRequest(lang.ErrorInvalidMaterialID, lang.MessageInvalidMaterialID)
			},
			wantStatus: http.StatusBadRequest,
			wantBody:   `{"error":"invalid material id","message":"material id must be a positive number"}`,
		},
		{
			name:   "put conflict",
			method: http.MethodPut,
			setup: func(s *fakeMaterialService) {
				s.addErr = apperr.Conflict(lang.ErrorMaterialNameTaken, lang.MessageMaterialNameTaken)
			},
			wantStatus: http.StatusConflict,
			wantBody:   `{"error":"material name already taken","message":"a material with this name already exists"}`,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			service := &fakeMaterialService{}
			tc.setup(service)
			rec := performRequest(newTestRouter(service, 42), tc.method, "/api/materials/7/favorite", "")
			if rec.Code != tc.wantStatus {
				t.Fatalf("status = %d, want %d (body = %s)", rec.Code, tc.wantStatus, rec.Body.String())
			}
			if got := strings.TrimSpace(rec.Body.String()); got != tc.wantBody {
				t.Fatalf("body = %s, want %s (single envelope, no fallthrough)", got, tc.wantBody)
			}
		})
	}
}

func TestFavoriteHandlerInternalErrorIsGeneric(t *testing.T) {
	for _, method := range []string{http.MethodPut, http.MethodDelete} {
		t.Run(method, func(t *testing.T) {
			service := &fakeMaterialService{
				addErr:    apperr.Internal(errors.New("secret db detail")),
				removeErr: apperr.Internal(errors.New("secret db detail")),
			}
			rec := performRequest(newTestRouter(service, 42), method, "/api/materials/7/favorite", "")
			if rec.Code != http.StatusInternalServerError {
				t.Fatalf("status = %d, want 500 (body = %s)", rec.Code, rec.Body.String())
			}
			var got respond.ErrorBody
			if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
				t.Fatalf("decode error body %q: %v", rec.Body.String(), err)
			}
			if got.Error != lang.ErrorUnexpected || got.Message != lang.MessageUnexpected {
				t.Fatalf("error body = %+v, want unexpected error envelope", got)
			}
			if strings.Contains(rec.Body.String(), "secret db detail") {
				t.Fatalf("500 body leaked cause: %s", rec.Body.String())
			}
		})
	}
}
