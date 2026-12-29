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
	"chem-factory/internal/modules/auth/adapter/http/handler"
	"chem-factory/internal/modules/auth/core/dto"
	"chem-factory/internal/modules/auth/core/port"
	"chem-factory/pkg/apperr"
	o "chem-factory/pkg/dto"
	"chem-factory/pkg/jwt"
	"chem-factory/pkg/lang"
)

type fakeAuthService struct {
	registerReq   dto.RegisterRequest
	loginReq      dto.LoginRequest
	registerResp  dto.RegisterResponse
	loginResp     dto.LoginResponse
	registerErr   error
	loginErr      error
	registerCalls int
	loginCalls    int
}

func (s *fakeAuthService) Register(_ context.Context, req dto.RegisterRequest) (dto.RegisterResponse, error) {
	s.registerCalls++
	s.registerReq = req
	return s.registerResp, s.registerErr
}

func (s *fakeAuthService) Login(_ context.Context, req dto.LoginRequest) (dto.LoginResponse, error) {
	s.loginCalls++
	s.loginReq = req
	return s.loginResp, s.loginErr
}

type fakeTokenGenerator struct {
	token    string
	err      error
	calls    int
	username string
	userID   uint
}

func (g *fakeTokenGenerator) Generate(username string, userID uint) (string, error) {
	g.calls++
	g.username = username
	g.userID = userID
	return g.token, g.err
}

var (
	_ port.AuthService = (*fakeAuthService)(nil)
	_ jwt.Generator    = (*fakeTokenGenerator)(nil)
)

func perform(t *testing.T, body string, serve gin.HandlerFunc) *httptest.ResponseRecorder {
	t.Helper()
	gin.SetMode(gin.TestMode)
	rec := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(rec)
	ctx.Request = httptest.NewRequest(http.MethodPost, "/api/auth/test", strings.NewReader(body))
	ctx.Request.Header.Set("Content-Type", "application/json")
	serve(ctx)
	return rec
}

func requireErrorBody(t *testing.T, rec *httptest.ResponseRecorder, wantStatus int, wantErr, wantMsg string) {
	t.Helper()
	if rec.Code != wantStatus {
		t.Fatalf("status = %d, want %d (body = %s)", rec.Code, wantStatus, rec.Body.String())
	}
	var got respond.ErrorBody
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatalf("decode error body %q: %v", rec.Body.String(), err)
	}
	if got.Error != wantErr || got.Message != wantMsg {
		t.Fatalf("error body = %+v, want error=%q message=%q", got, wantErr, wantMsg)
	}
}

func TestRegisterHandler(t *testing.T) {
	const validBody = `{"username":"alice","password":"s3cret!"}`

	t.Run("success returns 201 with message", func(t *testing.T) {
		svc := &fakeAuthService{registerResp: dto.RegisterResponse{
			MessageResponse: o.MessageResponse{Message: lang.MessageRegisterSuccessfully},
		}}
		tokens := &fakeTokenGenerator{}
		h := handler.NewAuthHandler(svc, tokens)

		rec := perform(t, validBody, h.Register)

		if rec.Code != http.StatusCreated {
			t.Fatalf("status = %d, want 201 (body = %s)", rec.Code, rec.Body.String())
		}
		if got, want := rec.Body.String(), `{"message":"registration successful"}`; got != want {
			t.Fatalf("body = %s, want %s", got, want)
		}
		if svc.registerCalls != 1 {
			t.Fatalf("Register calls = %d, want 1", svc.registerCalls)
		}
		if want := (dto.RegisterRequest{Username: "alice", Password: "s3cret!"}); svc.registerReq != want {
			t.Errorf("request = %+v, want %+v", svc.registerReq, want)
		}
		if tokens.calls != 0 {
			t.Errorf("token Generate calls = %d, want 0", tokens.calls)
		}
	})

	t.Run("bind errors return 400 envelope without calling service", func(t *testing.T) {
		for _, body := range []string{"", `{"username":`, `{"username":123}`} {
			svc := &fakeAuthService{}
			h := handler.NewAuthHandler(svc, &fakeTokenGenerator{})

			rec := perform(t, body, h.Register)

			requireErrorBody(t, rec, http.StatusBadRequest, lang.ErrorInvalidBody, lang.MessageInvalidBody)
			if svc.registerCalls != 0 {
				t.Errorf("body %q: Register calls = %d, want 0", body, svc.registerCalls)
			}
		}
	})

	t.Run("service validation error returns its envelope and returns", func(t *testing.T) {
		svc := &fakeAuthService{registerErr: apperr.BadRequest(lang.ErrorInvalidUsername, lang.MessageInvalidUsername)}
		h := handler.NewAuthHandler(svc, &fakeTokenGenerator{})

		rec := perform(t, validBody, h.Register)

		requireErrorBody(t, rec, http.StatusBadRequest, lang.ErrorInvalidUsername, lang.MessageInvalidUsername)
	})

	t.Run("internal error returns generic 500 envelope without leaking cause", func(t *testing.T) {
		svc := &fakeAuthService{registerErr: apperr.Internal(errors.New("secret db detail"))}
		h := handler.NewAuthHandler(svc, &fakeTokenGenerator{})

		rec := perform(t, validBody, h.Register)

		requireErrorBody(t, rec, http.StatusInternalServerError, lang.ErrorUnexpected, lang.MessageUnexpected)
		if strings.Contains(rec.Body.String(), "secret db detail") {
			t.Fatalf("500 body leaked cause: %s", rec.Body.String())
		}
	})
}

func TestLoginHandler(t *testing.T) {
	const validBody = `{"username":"alice","password":"s3cret!"}`

	t.Run("success generates token and returns 200", func(t *testing.T) {
		svc := &fakeAuthService{loginResp: dto.LoginResponse{
			UserID:          7,
			MessageResponse: o.MessageResponse{Message: lang.MessageLoginSuccessfully},
		}}
		tokens := &fakeTokenGenerator{token: "signed-token"}
		h := handler.NewAuthHandler(svc, tokens)

		rec := perform(t, validBody, h.Login)

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200 (body = %s)", rec.Code, rec.Body.String())
		}
		if got, want := rec.Body.String(), `{"user_id":7,"token":"signed-token","message":"login successful"}`; got != want {
			t.Fatalf("body = %s, want %s", got, want)
		}
		if svc.loginCalls != 1 {
			t.Fatalf("Login calls = %d, want 1", svc.loginCalls)
		}
		if want := (dto.LoginRequest{Username: "alice", Password: "s3cret!"}); svc.loginReq != want {
			t.Errorf("request = %+v, want %+v", svc.loginReq, want)
		}
		if tokens.calls != 1 || tokens.username != "alice" || tokens.userID != 7 {
			t.Errorf("Generate calls/username/userID = %d/%q/%d, want 1/%q/7", tokens.calls, tokens.username, tokens.userID, "alice")
		}
	})

	t.Run("bind errors return 400 envelope without calling service or generator", func(t *testing.T) {
		for _, body := range []string{"", `{"username":`, `{"password":[]}`} {
			svc := &fakeAuthService{}
			tokens := &fakeTokenGenerator{token: "must-not-be-used"}
			h := handler.NewAuthHandler(svc, tokens)

			rec := perform(t, body, h.Login)

			requireErrorBody(t, rec, http.StatusBadRequest, lang.ErrorInvalidBody, lang.MessageInvalidBody)
			if svc.loginCalls != 0 || tokens.calls != 0 {
				t.Errorf("body %q: calls = login:%d generate:%d, want 0/0", body, svc.loginCalls, tokens.calls)
			}
		}
	})

	t.Run("service unauthorized returns uniform 401 without generating token", func(t *testing.T) {
		svc := &fakeAuthService{loginErr: apperr.Unauthorized(lang.ErrorInvalidCredentials, lang.MessageInvalidCredentials)}
		tokens := &fakeTokenGenerator{token: "must-not-be-used"}
		h := handler.NewAuthHandler(svc, tokens)

		rec := perform(t, validBody, h.Login)

		requireErrorBody(t, rec, http.StatusUnauthorized, lang.ErrorInvalidCredentials, lang.MessageInvalidCredentials)
		if tokens.calls != 0 {
			t.Errorf("token Generate calls = %d, want 0", tokens.calls)
		}
	})

	t.Run("token generation failure returns generic 500", func(t *testing.T) {
		svc := &fakeAuthService{loginResp: dto.LoginResponse{
			UserID:          7,
			MessageResponse: o.MessageResponse{Message: lang.MessageLoginSuccessfully},
		}}
		tokens := &fakeTokenGenerator{token: "must-not-leak", err: apperr.Internal(errors.New("sign failed"))}
		h := handler.NewAuthHandler(svc, tokens)

		rec := perform(t, validBody, h.Login)

		requireErrorBody(t, rec, http.StatusInternalServerError, lang.ErrorUnexpected, lang.MessageUnexpected)
		if strings.Contains(rec.Body.String(), "must-not-leak") {
			t.Fatalf("500 body leaked token: %s", rec.Body.String())
		}
		if tokens.calls != 1 {
			t.Errorf("token Generate calls = %d, want 1", tokens.calls)
		}
	})
}
