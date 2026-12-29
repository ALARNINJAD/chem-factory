package middleware

import (
	"encoding/base64"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"chem-factory/pkg/jwt"
)

const (
	wantMissingTokenBody = `{"error":"missing token","message":"authorization token is required"}`
	wantInvalidTokenBody = `{"error":"invalid token","message":"invalid or expired token"}`
)

func TestMain(m *testing.M) {
	gin.SetMode(gin.TestMode)
	os.Exit(m.Run())
}

func TestParseBearer(t *testing.T) {
	tests := []struct {
		name      string
		header    string
		wantToken string
		wantOK    bool
	}{
		// Accepted forms.
		{name: "canonical bearer", header: "Bearer tok", wantToken: "tok", wantOK: true},
		{name: "lowercase scheme", header: "bearer tok", wantToken: "tok", wantOK: true},
		{name: "uppercase scheme", header: "BEARER tok", wantToken: "tok", wantOK: true},
		{name: "mixed case scheme", header: "bEaReR tok", wantToken: "tok", wantOK: true},
		{name: "jwt shaped token", header: "Bearer eyJhbGciOiJIUzI1NiJ9.eyJ1c2VyX2lkIjoxfQ.sig", wantToken: "eyJhbGciOiJIUzI1NiJ9.eyJ1c2VyX2lkIjoxfQ.sig", wantOK: true},
		{name: "token with url safe characters", header: "Bearer abc_DEF-123.xyz~", wantToken: "abc_DEF-123.xyz~", wantOK: true},
		{name: "single character token", header: "Bearer x", wantToken: "x", wantOK: true},

		// Rejected forms.
		{name: "empty header", header: "", wantOK: false},
		{name: "single space", header: " ", wantOK: false},
		{name: "scheme only", header: "Bearer", wantOK: false},
		{name: "scheme and one space", header: "Bearer ", wantOK: false},
		{name: "scheme and two spaces", header: "Bearer  ", wantOK: false},
		{name: "scheme and spaces before token", header: "Bearer  tok", wantOK: false},
		{name: "token with trailing space", header: "Bearer tok ", wantOK: false},
		{name: "token with extra segment", header: "Bearer tok extra", wantOK: false},
		{name: "repeated scheme in token", header: "Bearer Bearer tok", wantOK: false},
		{name: "leading space", header: " Bearer tok", wantOK: false},
		{name: "trailing space only", header: "Bearer tok  ", wantOK: false},
		{name: "basic scheme", header: "Basic dXNlcjpwYXNz", wantOK: false},
		{name: "raw jwt without scheme", header: "eyJhbGciOiJIUzI1NiJ9.eyJ1c2VyX2lkIjoxfQ.sig", wantOK: false},
		{name: "token only", header: "tok", wantOK: false},
		{name: "tab separator", header: "Bearer\ttok", wantOK: false},
		{name: "space then tab", header: "Bearer \ttok", wantOK: false},
		{name: "token with tab", header: "Bearer to\tk", wantOK: false},
		{name: "token with trailing tab", header: "Bearer tok\t", wantOK: false},
		{name: "token with trailing cr", header: "Bearer tok\r", wantOK: false},
		{name: "token with trailing lf", header: "Bearer tok\n", wantOK: false},
		{name: "token with embedded newline", header: "Bearer to\nk", wantOK: false},
		{name: "token with crlf injection", header: "Bearer tok\r\nX-Injected: 1", wantOK: false},
		{name: "scheme with trailing tab before space", header: "Bearer \t tok", wantOK: false},
		{name: "scheme and non breaking space", header: "Bearer\u00a0tok", wantOK: false},
		{name: "scheme followed by newline", header: "Bearer\ntok", wantOK: false},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			token, ok := parseBearer(tc.header)
			if ok != tc.wantOK {
				t.Fatalf("parseBearer(%q) ok = %v, want %v", tc.header, ok, tc.wantOK)
			}
			if token != tc.wantToken {
				t.Errorf("parseBearer(%q) token = %q, want %q", tc.header, token, tc.wantToken)
			}
		})
	}
}

// stubVerifier is a controllable jwt.Verifier that records how it was called.
type stubVerifier struct {
	calls    int
	lastTok  string
	username string
	userID   uint
	err      error
}

func (s *stubVerifier) Verify(token string) (string, uint, error) {
	s.calls++
	s.lastTok = token
	return s.username, s.userID, s.err
}

var (
	_ jwt.Verifier = (*stubVerifier)(nil)
	_ jwt.Verifier = (*jwt.Manager)(nil)
)

// authResult captures what the protected handler observed.
type authResult struct {
	nextCalled bool
	userID     uint
	userIDRaw  any
	userIDSet  bool
	username   string
}

// serveAuth builds a Gin engine with Auth(verifier) guarding GET /protected
// and executes req against it. The Authorization header values are added
// individually so duplicate-header behavior can be exercised.
func serveAuth(t *testing.T, verifier jwt.Verifier, req *http.Request) (*httptest.ResponseRecorder, authResult) {
	t.Helper()

	var got authResult
	router := gin.New()
	router.Use(Auth(verifier))
	router.GET("/protected", func(c *gin.Context) {
		got.nextCalled = true
		got.userID = c.GetUint("user_id")
		got.userIDRaw, got.userIDSet = c.Get("user_id")
		got.username = c.GetString("username")
		c.JSON(http.StatusOK, gin.H{"ok": true})
	})

	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	return rec, got
}

func newAuthRequest(headers map[string][]string, target string) *http.Request {
	req := httptest.NewRequest(http.MethodGet, target, nil)
	for key, values := range headers {
		for _, value := range values {
			req.Header.Add(key, value)
		}
	}
	return req
}

func assertAuthFailure(t *testing.T, rec *httptest.ResponseRecorder, got authResult, wantBody string) {
	t.Helper()

	if rec.Code != http.StatusUnauthorized {
		t.Errorf("status = %d, want %d (body=%s)", rec.Code, http.StatusUnauthorized, rec.Body.String())
	}
	if body := rec.Body.String(); body != wantBody {
		t.Errorf("body = %s, want %s", body, wantBody)
	}
	if ct := rec.Header().Get("Content-Type"); ct != "application/json; charset=utf-8" {
		t.Errorf("Content-Type = %q, want %q", ct, "application/json; charset=utf-8")
	}
	if got.nextCalled {
		t.Errorf("next handler was called on a rejected request")
	}
}

func TestAuthSuccess(t *testing.T) {
	verifier := &stubVerifier{username: "alice", userID: 42}
	req := newAuthRequest(map[string][]string{
		"Authorization": {"Bearer valid.token.value"},
	}, "/protected")

	rec, got := serveAuth(t, verifier, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d (body=%s)", rec.Code, http.StatusOK, rec.Body.String())
	}
	if body := rec.Body.String(); body != `{"ok":true}` {
		t.Errorf("body = %s, want %s", body, `{"ok":true}`)
	}
	if !got.nextCalled {
		t.Fatalf("next handler was not called")
	}
	if verifier.calls != 1 {
		t.Errorf("verifier calls = %d, want 1", verifier.calls)
	}
	if verifier.lastTok != "valid.token.value" {
		t.Errorf("verifier token = %q, want %q", verifier.lastTok, "valid.token.value")
	}
	if !got.userIDSet {
		t.Fatalf("user_id context key not set")
	}
	gotUserID, ok := got.userIDRaw.(uint)
	if !ok {
		t.Fatalf("user_id context value type = %T, want uint", got.userIDRaw)
	}
	if gotUserID != 42 {
		t.Errorf("user_id = %d, want 42", gotUserID)
	}
	if got.userID != 42 {
		t.Errorf("GetUint(user_id) = %d, want 42", got.userID)
	}
	if got.username != "alice" {
		t.Errorf("username = %q, want %q", got.username, "alice")
	}
}

func TestAuthSchemeIsCaseInsensitive(t *testing.T) {
	for _, scheme := range []string{"bearer", "BEARER", "bEaReR"} {
		t.Run(scheme, func(t *testing.T) {
			verifier := &stubVerifier{username: "alice", userID: 1}
			req := newAuthRequest(map[string][]string{
				"Authorization": {scheme + " tok"},
			}, "/protected")

			rec, got := serveAuth(t, verifier, req)
			if rec.Code != http.StatusOK {
				t.Fatalf("status = %d, want %d (body=%s)", rec.Code, http.StatusOK, rec.Body.String())
			}
			if !got.nextCalled {
				t.Errorf("next handler was not called")
			}
			if verifier.lastTok != "tok" {
				t.Errorf("verifier token = %q, want %q", verifier.lastTok, "tok")
			}
		})
	}
}

func TestAuthMissingHeader(t *testing.T) {
	tests := []struct {
		name    string
		headers map[string][]string
		target  string
	}{
		{name: "absent header", headers: nil, target: "/protected"},
		{name: "empty header value", headers: map[string][]string{"Authorization": {""}}, target: "/protected"},
		{name: "token in query only", headers: nil, target: "/protected?token=Bearer%20tok"},
		{name: "bearer in query only", headers: nil, target: "/protected?authorization=Bearer%20tok"},
		{name: "token in cookie only", headers: map[string][]string{"Cookie": {"token=Bearer tok; authorization=Bearer tok"}}, target: "/protected"},
		{name: "token in unrelated header", headers: map[string][]string{"X-Access-Token": {"Bearer tok"}}, target: "/protected"},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			verifier := &stubVerifier{username: "alice", userID: 1}
			req := newAuthRequest(tc.headers, tc.target)

			rec, got := serveAuth(t, verifier, req)
			assertAuthFailure(t, rec, got, wantMissingTokenBody)
			if verifier.calls != 0 {
				t.Errorf("verifier calls = %d, want 0", verifier.calls)
			}
		})
	}
}

func TestAuthDuplicateAuthorizationHeader(t *testing.T) {
	tests := []struct {
		name    string
		values  []string
		wantKey string
	}{
		{name: "two valid looking values", values: []string{"Bearer tok1", "Bearer tok2"}},
		{name: "duplicate identical values", values: []string{"Bearer tok", "Bearer tok"}},
		{name: "second value malformed", values: []string{"Bearer tok", "Basic abc"}},
		{name: "second value empty", values: []string{"Bearer tok", ""}},
		{name: "first value empty second valid looking", values: []string{"", "Bearer tok"}},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			verifier := &stubVerifier{username: "alice", userID: 1}
			req := newAuthRequest(map[string][]string{"Authorization": tc.values}, "/protected")
			if len(req.Header.Values("Authorization")) != len(tc.values) {
				t.Fatalf("test setup: header values = %d, want %d", len(req.Header.Values("Authorization")), len(tc.values))
			}

			rec, got := serveAuth(t, verifier, req)
			assertAuthFailure(t, rec, got, wantInvalidTokenBody)
			if verifier.calls != 0 {
				t.Errorf("verifier calls = %d, want 0", verifier.calls)
			}
		})
	}
}

func TestAuthMalformedHeader(t *testing.T) {
	headers := []string{
		"Basic dXNlcjpwYXNz",
		"Bearer",
		"Bearer ",
		"Bearer  tok",
		"Bearer tok ",
		"Bearer tok extra",
		"Bearer\ttok",
		"Bearer \ttok",
		" Bearer tok",
		"eyJhbGciOiJIUzI1NiJ9.eyJ1c2VyX2lkIjoxfQ.sig",
		"tok",
		"Bearer tok\r",
		"Bearer tok\n",
	}

	for _, header := range headers {
		t.Run(header, func(t *testing.T) {
			verifier := &stubVerifier{username: "alice", userID: 1}
			req := newAuthRequest(map[string][]string{"Authorization": {header}}, "/protected")

			rec, got := serveAuth(t, verifier, req)
			assertAuthFailure(t, rec, got, wantInvalidTokenBody)
			if verifier.calls != 0 {
				t.Errorf("verifier calls = %d, want 0", verifier.calls)
			}
		})
	}
}

func TestAuthVerifierRejects(t *testing.T) {
	tests := []struct {
		name     string
		username string
		userID   uint
		err      error
	}{
		{name: "verifier error", username: "alice", userID: 7, err: errors.New("sensitive underlying detail: signature mismatch")},
		{name: "verifier error with empty identity", err: errors.New("sensitive underlying detail: token expired")},
		{name: "zero user id", username: "alice", userID: 0},
		{name: "empty username", username: "", userID: 7},
		{name: "empty username and zero user id", username: "", userID: 0},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			verifier := &stubVerifier{username: tc.username, userID: tc.userID, err: tc.err}
			req := newAuthRequest(map[string][]string{"Authorization": {"Bearer tok"}}, "/protected")

			rec, got := serveAuth(t, verifier, req)
			assertAuthFailure(t, rec, got, wantInvalidTokenBody)
			if verifier.calls != 1 {
				t.Errorf("verifier calls = %d, want 1", verifier.calls)
			}
			if verifier.lastTok != "tok" {
				t.Errorf("verifier token = %q, want %q", verifier.lastTok, "tok")
			}
			if strings.Contains(rec.Body.String(), "sensitive") {
				t.Errorf("response leaked verifier error detail: %s", rec.Body.String())
			}
		})
	}
}

func TestAuthAbortsContext(t *testing.T) {
	tests := []struct {
		name       string
		header     string
		wantStatus int
	}{
		{name: "missing", header: "", wantStatus: http.StatusUnauthorized},
		{name: "malformed", header: "Basic abc", wantStatus: http.StatusUnauthorized},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			w := httptest.NewRecorder()
			c, _ := gin.CreateTestContext(w)
			c.Request = httptest.NewRequest(http.MethodGet, "/protected", nil)
			if tc.header != "" {
				c.Request.Header.Set("Authorization", tc.header)
			}

			Auth(&stubVerifier{username: "alice", userID: 1})(c)

			if !c.IsAborted() {
				t.Errorf("context was not aborted")
			}
			if w.Code != tc.wantStatus {
				t.Errorf("status = %d, want %d", w.Code, tc.wantStatus)
			}
			if _, exists := c.Get("user_id"); exists {
				t.Errorf("user_id was set on a rejected request")
			}
			if _, exists := c.Get("username"); exists {
				t.Errorf("username was set on a rejected request")
			}
		})
	}
}

// tamperSignature flips one real byte of the token's signature segment and
// reassembles the token. Only changing the last base64url character is not
// reliable: its low bits are padding, so some replacements decode to the very
// same signature bytes and the token still verifies.
func tamperSignature(t *testing.T, token string) string {
	t.Helper()

	parts := strings.Split(token, ".")
	if len(parts) != 3 {
		t.Fatalf("token has %d segments, want 3", len(parts))
	}
	signature, err := base64.RawURLEncoding.DecodeString(parts[2])
	if err != nil {
		t.Fatalf("decoding signature: %v", err)
	}
	if len(signature) == 0 {
		t.Fatalf("decoded signature is empty")
	}
	signature[0] ^= 0xff
	return parts[0] + "." + parts[1] + "." + base64.RawURLEncoding.EncodeToString(signature)
}

func TestAuthWithJWTManager(t *testing.T) {
	const secret = "0123456789abcdef0123456789abcdef"
	manager, err := jwt.NewManager(secret)
	if err != nil {
		t.Fatalf("jwt.NewManager: %v", err)
	}
	token, err := manager.Generate("bob", 9)
	if err != nil {
		t.Fatalf("Generate: %v", err)
	}

	t.Run("valid token succeeds", func(t *testing.T) {
		req := newAuthRequest(map[string][]string{"Authorization": {"Bearer " + token}}, "/protected")
		rec, got := serveAuth(t, manager, req)

		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want %d (body=%s)", rec.Code, http.StatusOK, rec.Body.String())
		}
		if !got.nextCalled {
			t.Fatalf("next handler was not called")
		}
		if got.userID != 9 {
			t.Errorf("user_id = %d, want 9", got.userID)
		}
		if got.username != "bob" {
			t.Errorf("username = %q, want %q", got.username, "bob")
		}
	})

	t.Run("tampered token fails", func(t *testing.T) {
		tampered := tamperSignature(t, token)
		if tampered == token {
			t.Fatalf("tamper helper returned the original token")
		}
		if _, _, err := manager.Verify(tampered); err == nil {
			t.Fatalf("test setup: tampered token still verifies")
		}
		req := newAuthRequest(map[string][]string{"Authorization": {"Bearer " + tampered}}, "/protected")
		rec, got := serveAuth(t, manager, req)
		assertAuthFailure(t, rec, got, wantInvalidTokenBody)
	})

	t.Run("raw token without scheme fails", func(t *testing.T) {
		req := newAuthRequest(map[string][]string{"Authorization": {token}}, "/protected")
		rec, got := serveAuth(t, manager, req)
		assertAuthFailure(t, rec, got, wantInvalidTokenBody)
	})

	t.Run("token from another secret fails", func(t *testing.T) {
		other, err := jwt.NewManager("fedcba9876543210fedcba9876543210")
		if err != nil {
			t.Fatalf("jwt.NewManager(other): %v", err)
		}
		foreign, err := other.Generate("bob", 9)
		if err != nil {
			t.Fatalf("Generate(foreign): %v", err)
		}
		req := newAuthRequest(map[string][]string{"Authorization": {"Bearer " + foreign}}, "/protected")
		rec, got := serveAuth(t, manager, req)
		assertAuthFailure(t, rec, got, wantInvalidTokenBody)
	})
}
