package handler_test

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
	"chem-factory/internal/modules/user/adapter/http/handler"
	"chem-factory/internal/modules/user/core/dto"
	"chem-factory/internal/modules/user/core/port"
	"chem-factory/pkg/apperr"
	"chem-factory/pkg/lang"
)

type fakeUserService struct {
	gotUserID uint
	calls     int
	resp      dto.ProfileResponse
	err       error
}

func (s *fakeUserService) GetProfile(_ context.Context, userID uint) (dto.ProfileResponse, error) {
	s.calls++
	s.gotUserID = userID
	return s.resp, s.err
}

var _ port.UserService = (*fakeUserService)(nil)

func performGetProfile(t *testing.T, userID uint, serve gin.HandlerFunc) *httptest.ResponseRecorder {
	t.Helper()
	gin.SetMode(gin.TestMode)
	rec := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(rec)
	ctx.Request = httptest.NewRequest(http.MethodGet, "/api/user/profile", nil)
	ctx.Set("user_id", userID)
	serve(ctx)
	return rec
}

func TestGetProfileHandler(t *testing.T) {
	t.Run("success returns 200 with profile and passes context user id", func(t *testing.T) {
		svc := &fakeUserService{resp: dto.ProfileResponse{
			ID: 42, Username: "alice", Balance: 500, XP: 10, Level: 2,
		}}
		h := handler.NewUserHandler(svc)

		rec := performGetProfile(t, 42, h.GetProfile)

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200 (body = %s)", rec.Code, rec.Body.String())
		}
		want := `{"id":42,"username":"alice","balance":500,"xp":10,"level":2}`
		if got := rec.Body.String(); got != want {
			t.Fatalf("body = %s, want %s", got, want)
		}
		if svc.calls != 1 || svc.gotUserID != 42 {
			t.Errorf("GetProfile calls/userID = %d/%d, want 1/42", svc.calls, svc.gotUserID)
		}
	})

	t.Run("service error writes exactly one error envelope and does not fall through", func(t *testing.T) {
		svc := &fakeUserService{resp: dto.ProfileResponse{Username: "must-not-be-sent"}}
		svc.err = apperr.NotFound(lang.ErrorUserNotFound, lang.MessageUserNotFound)
		h := handler.NewUserHandler(svc)

		rec := performGetProfile(t, 99, h.GetProfile)

		if rec.Code != http.StatusNotFound {
			t.Fatalf("status = %d, want 404 (body = %s)", rec.Code, rec.Body.String())
		}
		const want = `{"error":"user not found","message":"user not found"}`
		if got := rec.Body.String(); got != want {
			t.Fatalf("body = %q, want single body %q", got, want)
		}
		var single map[string]string
		if err := json.Unmarshal(rec.Body.Bytes(), &single); err != nil {
			t.Fatalf("decode body %q: %v", rec.Body.String(), err)
		}
	})

	t.Run("internal error returns generic 500 envelope without leaking cause", func(t *testing.T) {
		svc := &fakeUserService{err: apperr.Internal(errors.New("secret db detail"))}
		h := handler.NewUserHandler(svc)

		rec := performGetProfile(t, 99, h.GetProfile)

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
