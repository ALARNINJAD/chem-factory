package httpserver_test

import (
	"bytes"
	"net/http"
	"strings"
	"testing"
	"time"

	jwtlib "github.com/golang-jwt/jwt/v4"

	usersqlite "chem-factory/internal/modules/user/adapter/sqlite"
)

type matrixProfile struct {
	ID       uint   `json:"id"`
	Username string `json:"username"`
	Balance  int    `json:"balance"`
	XP       int    `json:"xp"`
	Level    int    `json:"level"`
}

func TestMatrixRegister(t *testing.T) {
	app := newTestApp(t)

	// Valid registration -> 201 with only the message; defaults come from the domain.
	resp, raw := app.post("/api/auth/register", map[string]string{"username": "alice", "password": "password123"}, "")
	requireStatus(t, resp, raw, http.StatusCreated)
	requireExactBody(t, raw, `{"message":"registration successful"}`)
	requireJSONKeys(t, raw, "message")

	resp, raw = app.post("/api/auth/login", map[string]string{"username": "alice", "password": "password123"}, "")
	requireStatus(t, resp, raw, http.StatusOK)
	login := decodeBody[struct {
		UserID  uint   `json:"user_id"`
		Token   string `json:"token"`
		Message string `json:"message"`
	}](t, raw)
	resp, raw = app.get("/api/user/profile", login.Token)
	requireStatus(t, resp, raw, http.StatusOK)
	if got := decodeBody[matrixProfile](t, raw); got != (matrixProfile{ID: login.UserID, Username: "alice", Balance: 500, XP: 0, Level: 1}) {
		t.Fatalf("profile after register = %+v, want balance 500 xp 0 level 1", got)
	}

	// Duplicate username -> 403 from the single race-safe insert.
	resp, raw = app.post("/api/auth/register", map[string]string{"username": "alice", "password": "password123"}, "")
	requireError(t, resp, raw, http.StatusForbidden, "user already exists", "this username is already taken")

	// Validation errors (status 400, binding never reached, no user created).
	cases := []struct {
		name    string
		body    any
		wantErr string
		wantMsg string
	}{
		{"blank username", map[string]any{"username": "", "password": "secret"}, "username is empty", "username cannot be empty"},
		{"whitespace-only username", map[string]any{"username": " \t\n ", "password": "secret"}, "username is empty", "username cannot be empty"},
		{"blank username beats empty password", map[string]any{"username": "   ", "password": ""}, "username is empty", "username cannot be empty"},
		{"51 rune username", map[string]any{"username": strings.Repeat("é", 51), "password": "secret"}, "username is too long", "username must be at most 50 characters"},
		{"51 rune username beats 73 byte password", map[string]any{"username": strings.Repeat("é", 51), "password": strings.Repeat("p", 73)}, "username is too long", "username must be at most 50 characters"},
		{"empty password", map[string]any{"username": "fresh", "password": ""}, "password is empty", "password cannot be empty"},
		{"73 byte password", map[string]any{"username": "fresh", "password": strings.Repeat("p", 73)}, "password is too long", "password must be at most 72 bytes"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			resp, raw := app.post("/api/auth/register", tc.body, "")
			requireError(t, resp, raw, http.StatusBadRequest, tc.wantErr, tc.wantMsg)
		})
	}
	resp, raw = app.post("/api/auth/login", map[string]string{"username": "fresh", "password": "secret"}, "")
	requireError(t, resp, raw, http.StatusUnauthorized, errInvalidCredential, errInvalidCredential)

	// Boundaries that are accepted: 50 runes (multi-byte: 100 bytes) and 72-byte password.
	name50 := strings.Repeat("é", 50)
	resp, raw = app.post("/api/auth/register", map[string]string{"username": name50, "password": "pw"}, "")
	requireStatus(t, resp, raw, http.StatusCreated)
	resp, raw = app.post("/api/auth/login", map[string]string{"username": name50, "password": "pw"}, "")
	requireStatus(t, resp, raw, http.StatusOK)

	password72 := strings.Repeat("p", 72)
	resp, raw = app.post("/api/auth/register", map[string]string{"username": "longpass", "password": password72}, "")
	requireStatus(t, resp, raw, http.StatusCreated)
	resp, raw = app.post("/api/auth/login", map[string]string{"username": "longpass", "password": password72}, "")
	requireStatus(t, resp, raw, http.StatusOK)
}

func TestMatrixLogin(t *testing.T) {
	app := newTestApp(t)
	resp, raw := app.post("/api/auth/register", map[string]string{"username": "alice", "password": "password123"}, "")
	requireStatus(t, resp, raw, http.StatusCreated)

	// Login success: 200 with exactly user_id, token and message; token authenticates.
	resp, raw = app.post("/api/auth/login", map[string]string{"username": "alice", "password": "password123"}, "")
	requireStatus(t, resp, raw, http.StatusOK)
	requireJSONKeys(t, raw, "user_id", "token", "message")
	login := decodeBody[struct {
		UserID  uint   `json:"user_id"`
		Token   string `json:"token"`
		Message string `json:"message"`
	}](t, raw)
	if login.UserID == 0 || login.Token == "" || login.Message != "login successful" {
		t.Fatalf("login body = %+v, want non-zero user_id, token and login message", login)
	}
	resp, raw = app.get("/api/user/profile", login.Token)
	requireStatus(t, resp, raw, http.StatusOK)
	if got := decodeBody[matrixProfile](t, raw); got.ID != login.UserID || got.Username != "alice" {
		t.Fatalf("profile with login token = %+v, want id %d username alice", got, login.UserID)
	}

	// Unknown user and wrong password are byte-for-byte indistinguishable.
	respUnknown, rawUnknown := app.post("/api/auth/login", map[string]string{"username": "nobody", "password": "password123"}, "")
	respWrong, rawWrong := app.post("/api/auth/login", map[string]string{"username": "alice", "password": "wrong-password"}, "")
	want401 := `{"error":"invalid credentials","message":"invalid credentials"}`
	requireError(t, respUnknown, rawUnknown, http.StatusUnauthorized, errInvalidCredential, errInvalidCredential)
	requireError(t, respWrong, rawWrong, http.StatusUnauthorized, errInvalidCredential, errInvalidCredential)
	requireExactBody(t, rawUnknown, want401)
	if !bytes.Equal(rawUnknown, rawWrong) {
		t.Fatalf("unknown-user body %q != wrong-password body %q", rawUnknown, rawWrong)
	}

	// Same input validation rules as register, checked before the credentials lookup.
	cases := []struct {
		name    string
		body    any
		wantErr string
		wantMsg string
	}{
		{"blank username", map[string]any{"username": "  ", "password": "password123"}, "username is empty", "username cannot be empty"},
		{"51 rune username", map[string]any{"username": strings.Repeat("é", 51), "password": "password123"}, "username is too long", "username must be at most 50 characters"},
		{"empty password", map[string]any{"username": "alice", "password": ""}, "password is empty", "password cannot be empty"},
		{"73 byte password", map[string]any{"username": "alice", "password": strings.Repeat("p", 73)}, "password is too long", "password must be at most 72 bytes"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			resp, raw := app.post("/api/auth/login", tc.body, "")
			requireError(t, resp, raw, http.StatusBadRequest, tc.wantErr, tc.wantMsg)
		})
	}
}

func TestMatrixProfileAndBearer(t *testing.T) {
	app, f := newSeededApp(t)

	// Valid token -> 200 profile with exact field names and values.
	resp, raw := app.get("/api/user/profile", f.aliceToken)
	requireStatus(t, resp, raw, http.StatusOK)
	requireJSONKeys(t, raw, "id", "username", "balance", "xp", "level")
	baseline := raw
	if got := decodeBody[matrixProfile](t, raw); got != (matrixProfile{ID: f.aliceID, Username: "alice", Balance: 500, XP: 0, Level: 1}) {
		t.Fatalf("alice profile = %+v, want id %d balance 500 xp 0 level 1", got, f.aliceID)
	}

	// The scheme is matched case-insensitively ("bearer" works).
	req, err := http.NewRequest(http.MethodGet, app.srv.URL+"/api/user/profile", nil)
	if err != nil {
		t.Fatalf("new request: %v", err)
	}
	req.Header.Set("Authorization", "bearer "+f.aliceToken)
	resp, raw = app.doReq(req)
	requireStatus(t, resp, raw, http.StatusOK)
	if !bytes.Equal(raw, baseline) {
		t.Fatalf("lowercase bearer body = %s, want identical profile %s", raw, baseline)
	}

	// Missing header -> 401 missing token.
	resp, raw = app.do(http.MethodGet, "/api/user/profile", nil, nil)
	requireError(t, resp, raw, http.StatusUnauthorized, errMissingToken, msgMissingToken)

	// Malformed headers and bad tokens -> uniform 401 invalid token.
	tampered := tamperSignature(f.aliceToken)
	cases := []struct {
		name   string
		header string
	}{
		{"raw token without scheme", f.aliceToken},
		{"Basic scheme", "Basic " + f.aliceToken},
		{"Bearer without token", "Bearer"},
		{"Bearer with empty token", "Bearer "},
		{"double space", "Bearer  " + f.aliceToken},
		{"extra segment", "Bearer " + f.aliceToken + " extra"},
		{"tab separator", "Bearer\t" + f.aliceToken},
		{"expired token", signTestToken(t, jwtlib.SigningMethodHS256, testSecretKey, jwtlib.MapClaims{
			"username": "alice", "user_id": f.aliceID, "exp": time.Now().Add(-time.Hour).Unix(),
		})},
		{"HS512 token", signTestToken(t, jwtlib.SigningMethodHS512, testSecretKey, testClaims(f.aliceID, "alice"))},
		{"wrong secret", signTestToken(t, jwtlib.SigningMethodHS256, "another-secret-key-that-is-long-enough-000", testClaims(f.aliceID, "alice"))},
		{"tampered signature", "Bearer " + tampered},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			resp, raw := app.do(http.MethodGet, "/api/user/profile", nil, map[string]string{"Authorization": tc.header})
			requireError(t, resp, raw, http.StatusUnauthorized, errInvalidToken, msgInvalidToken)
		})
	}

	// Duplicate Authorization headers are invalid even when each one is valid.
	req, err = http.NewRequest(http.MethodGet, app.srv.URL+"/api/user/profile", nil)
	if err != nil {
		t.Fatalf("new request: %v", err)
	}
	req.Header.Add("Authorization", "Bearer "+f.aliceToken)
	req.Header.Add("Authorization", "Bearer "+f.aliceToken)
	resp, raw = app.doReq(req)
	requireError(t, resp, raw, http.StatusUnauthorized, errInvalidToken, msgInvalidToken)

	// Deleting the user row directly yields a single-object 404 body (no double write).
	if err := app.db.DB().Delete(&usersqlite.User{}, f.bobID).Error; err != nil {
		t.Fatalf("delete bob row: %v", err)
	}
	resp, raw = app.get("/api/user/profile", f.bobToken)
	requireError(t, resp, raw, http.StatusNotFound, "user not found", "user not found")
	requireExactBody(t, raw, `{"error":"user not found","message":"user not found"}`)
	requireSingleJSONObject(t, raw)
}

// tamperSignature flips the first signature character so the token cannot verify.
func tamperSignature(token string) string {
	parts := strings.Split(token, ".")
	if len(parts) != 3 || parts[2] == "" {
		return token + "x"
	}
	replacement := "A"
	if parts[2][0] == 'A' {
		replacement = "B"
	}
	parts[2] = replacement + parts[2][1:]
	return strings.Join(parts, ".")
}
