package httpserver_test

import (
	"net/http"
	"strings"
	"testing"
)

// padJSONToSize builds prefix + "a"*n + suffix so the total length is exactly size.
func padJSONToSize(t *testing.T, prefix, suffix string, size int) string {
	t.Helper()
	padLen := size - len(prefix) - len(suffix)
	if padLen < 0 {
		t.Fatalf("prefix+suffix length %d exceeds target size %d", len(prefix)+len(suffix), size)
	}
	return prefix + strings.Repeat("a", padLen) + suffix
}

func TestSecurityExtraBodyLimitBoundaries(t *testing.T) {
	app, f := newSeededApp(t)
	jsonHeaders := map[string]string{"Content-Type": "application/json"}

	t.Run("exactly 1 MiB body reaches the login handler and yields 401", func(t *testing.T) {
		body := padJSONToSize(t, `{"username":"nobody","password":"wrong-password","pad":"`, `"}`, 1<<20)
		if len(body) != 1<<20 {
			t.Fatalf("test body length = %d, want %d", len(body), 1<<20)
		}
		resp, raw := app.do(http.MethodPost, "/api/auth/login", strings.NewReader(body), jsonHeaders)
		requireError(t, resp, raw, http.StatusUnauthorized, errInvalidCredential, errInvalidCredential)
	})

	t.Run("1 MiB plus one byte is rejected by binding", func(t *testing.T) {
		body := padJSONToSize(t, `{"username":"nobody","password":"wrong-password","pad":"`, `"}`, (1<<20)+1)
		if len(body) != (1<<20)+1 {
			t.Fatalf("test body length = %d, want %d", len(body), (1<<20)+1)
		}
		resp, raw := app.do(http.MethodPost, "/api/auth/login", strings.NewReader(body), jsonHeaders)
		requireError(t, resp, raw, http.StatusBadRequest, errInvalidBody, msgInvalidBody)
	})

	t.Run("exactly 1 MiB on a protected route reaches usecase validation", func(t *testing.T) {
		// Binding succeeds at the exact limit; the missing market_id is then
		// rejected by the usecase, not by the binder.
		body := padJSONToSize(t, `{"pad":"`, `"}`, 1<<20)
		resp, raw := app.do(http.MethodPost, "/api/market/buy", strings.NewReader(body), map[string]string{
			"Content-Type":  "application/json",
			"Authorization": "Bearer " + f.aliceToken,
		})
		requireError(t, resp, raw, http.StatusBadRequest, "invalid market id", "market id must be a positive number")

		// One byte over the limit on the same route is a bind error.
		over := padJSONToSize(t, `{"pad":"`, `"}`, (1<<20)+1)
		resp, raw = app.do(http.MethodPost, "/api/market/buy", strings.NewReader(over), map[string]string{
			"Content-Type":  "application/json",
			"Authorization": "Bearer " + f.aliceToken,
		})
		requireError(t, resp, raw, http.StatusBadRequest, errInvalidBody, msgInvalidBody)
	})

	// None of the bound/oversize bodies changed any state.
	if _, ok := app.marketRow(f.aliceMudID); !ok {
		t.Fatalf("aliceMud listing disappeared after body-limit tests")
	}
	if got := app.userRow(f.aliceID); got.Balance != 500 || got.XP != 0 {
		t.Fatalf("alice changed by body-limit tests: %+v", got)
	}
}

func TestSecurityExtraDeeplyNestedJSON(t *testing.T) {
	app := newTestApp(t)
	headers := map[string]string{"Content-Type": "application/json"}
	deepArrays := strings.Repeat("[", 20000) + strings.Repeat("]", 20000)
	deepObjects := strings.Repeat(`{"a":`, 20000) + "1" + strings.Repeat("}", 20000)
	cases := []struct {
		name string
		body string
	}{
		{"20k nested arrays", deepArrays},
		{"20k nested objects", deepObjects},
		{"20k nested arrays as username", `{"username":` + deepArrays + `,"password":"x"}`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			resp, raw := app.do(http.MethodPost, "/api/auth/login", strings.NewReader(tc.body), headers)
			requireError(t, resp, raw, http.StatusBadRequest, errInvalidBody, msgInvalidBody)
			requireSingleJSONObject(t, raw)
		})
	}

	// The server is still healthy after the pathological payloads.
	resp, raw := app.post("/api/auth/register", map[string]string{"username": "healthy", "password": "password123"}, "")
	requireStatus(t, resp, raw, http.StatusCreated)
}

func TestSecurityExtraCORSLookalikeOrigins(t *testing.T) {
	app, f := newSeededApp(t)
	lookalikes := []string{
		"http://allowed.test.evil",
		"http://allowed.test:8080",
		"https://allowed.test",
		"allowed.test",
		"null",
		"*",
		"http://allowed.test/",
		"http://user@allowed.test",
	}
	for _, origin := range lookalikes {
		t.Run(origin, func(t *testing.T) {
			preflight, preRaw := app.do(http.MethodOptions, "/api/mixer", nil, map[string]string{
				"Origin":                        origin,
				"Access-Control-Request-Method": http.MethodPost,
			})
			requireStatus(t, preflight, preRaw, http.StatusNoContent)
			if len(preRaw) != 0 {
				t.Fatalf("lookalike origin %q preflight body = %q, want empty", origin, preRaw)
			}
			for _, header := range []string{"Access-Control-Allow-Origin", "Access-Control-Allow-Methods", "Access-Control-Allow-Headers"} {
				if got := preflight.Header.Get(header); got != "" {
					t.Fatalf("lookalike origin %q preflight %s = %q, want absent", origin, header, got)
				}
			}
			if got := preflight.Header.Get("Vary"); got != "Origin" {
				t.Fatalf("lookalike origin %q preflight Vary = %q, want Origin", origin, got)
			}

			resp, raw := app.do(http.MethodGet, "/api/mixer", nil, map[string]string{
				"Origin":        origin,
				"Authorization": "Bearer " + f.aliceToken,
			})
			requireStatus(t, resp, raw, http.StatusOK)
			if got := resp.Header.Get("Access-Control-Allow-Origin"); got != "" {
				t.Fatalf("lookalike origin %q actual ACAO = %q, want absent", origin, got)
			}
			if got := resp.Header.Get("Vary"); got != "Origin" {
				t.Fatalf("lookalike origin %q actual Vary = %q, want Origin", origin, got)
			}
		})
	}

	// Control: the exact allowlisted origin is still reflected.
	resp, raw := app.do(http.MethodGet, "/api/mixer", nil, map[string]string{
		"Origin":        testAllowedOrigin,
		"Authorization": "Bearer " + f.aliceToken,
	})
	requireStatus(t, resp, raw, http.StatusOK)
	if got := resp.Header.Get("Access-Control-Allow-Origin"); got != testAllowedOrigin {
		t.Fatalf("control ACAO = %q, want %q", got, testAllowedOrigin)
	}
}

func TestSecurityExtraUnknownJSONFieldsIgnored(t *testing.T) {
	app, f := newSeededApp(t)

	// Unknown identity/privilege-looking registration fields are ignored.
	resp, raw := app.post("/api/auth/register", map[string]any{
		"username": "extras", "password": "password123",
		"user_id": f.aliceID, "id": f.aliceID,
		"balance": 999999, "xp": 999999, "level": 99, "is_admin": true,
	}, "")
	requireStatus(t, resp, raw, http.StatusCreated)

	resp, raw = app.post("/api/auth/login", map[string]string{"username": "extras", "password": "password123"}, "")
	requireStatus(t, resp, raw, http.StatusOK)
	login := decodeBody[struct {
		UserID uint   `json:"user_id"`
		Token  string `json:"token"`
	}](t, raw)
	if login.UserID == 0 || login.UserID == f.aliceID {
		t.Fatalf("extras user_id = %d, want a fresh id (not alice %d)", login.UserID, f.aliceID)
	}
	resp, raw = app.get("/api/user/profile", login.Token)
	requireStatus(t, resp, raw, http.StatusOK)
	want := matrixProfile{ID: login.UserID, Username: "extras", Balance: 500, XP: 0, Level: 1}
	if got := decodeBody[matrixProfile](t, raw); got != want {
		t.Fatalf("profile of extras = %+v, want %+v (unknown fields ignored)", got, want)
	}

	// Extra user_id/username fields never override the token identity for mixer checks.
	resp, raw = app.post("/api/mixer/check", map[string]any{
		"id": f.mixReadyID, "user_id": f.aliceID, "username": "alice",
	}, f.bobToken)
	requireError(t, resp, raw, http.StatusForbidden, "forbidden", "you do not have access to this resource")

	resp, raw = app.post("/api/mixer/check", map[string]any{
		"id": f.mixBobID, "user_id": f.aliceID, "username": "alice",
	}, f.bobToken)
	requireStatus(t, resp, raw, http.StatusOK)
	checked := decodeBody[matrixMix](t, raw)
	if checked.ID != f.mixBobID || checked.UserID != f.bobID || checked.Username != "bob" {
		t.Fatalf("check with extra user_id returned %+v, want bob's own mix (identity from token)", checked)
	}
}

func TestSecurityExtraAuthorizationEmptyFirstValue(t *testing.T) {
	app, f := newSeededApp(t)

	// Two Authorization values, the first empty and the second valid -> 401 invalid token.
	req, err := http.NewRequest(http.MethodGet, app.srv.URL+"/api/user/profile", nil)
	if err != nil {
		t.Fatalf("new request: %v", err)
	}
	req.Header.Add("Authorization", "")
	req.Header.Add("Authorization", "Bearer "+f.aliceToken)
	resp, raw := app.doReq(req)
	requireError(t, resp, raw, http.StatusUnauthorized, errInvalidToken, msgInvalidToken)

	// Control: the same token as the only Authorization value still authenticates.
	resp, raw = app.get("/api/user/profile", f.aliceToken)
	requireStatus(t, resp, raw, http.StatusOK)
	if got := decodeBody[matrixProfile](t, raw); got.ID != f.aliceID || got.Username != "alice" {
		t.Fatalf("control profile = %+v, want alice id %d", got, f.aliceID)
	}
}

func TestSecurityExtraSQLInjectionShapedInputs(t *testing.T) {
	app, f := newSeededApp(t)

	// Literal SQL-shaped usernames are accepted and stored verbatim (parameterized INSERT).
	literalUsers := []struct {
		name     string
		password string
	}{
		{"' OR '1'='1", "literal-pass-1"},
		{"'; DROP TABLE users; --", "literal-pass-2"},
	}
	for _, lu := range literalUsers {
		resp, raw := app.post("/api/auth/register", map[string]string{"username": lu.name, "password": lu.password}, "")
		requireStatus(t, resp, raw, http.StatusCreated)
		resp, raw = app.post("/api/auth/login", map[string]string{"username": lu.name, "password": lu.password}, "")
		requireStatus(t, resp, raw, http.StatusOK)
		login := decodeBody[struct {
			UserID uint   `json:"user_id"`
			Token  string `json:"token"`
		}](t, raw)
		resp, raw = app.get("/api/user/profile", login.Token)
		requireStatus(t, resp, raw, http.StatusOK)
		if got := decodeBody[matrixProfile](t, raw); got.Username != lu.name || got.Balance != 500 || got.XP != 0 || got.Level != 1 {
			t.Fatalf("profile for literal username %q = %+v, want verbatim username with defaults", lu.name, got)
		}
	}

	// Injection-shaped credentials never authenticate and never cause a 5xx.
	loginAttempts := []struct {
		name     string
		username string
		password string
	}{
		{"literal user with wrong password", "' OR '1'='1", "wrong-password"},
		{"tautology after alice comment", "alice' --", "password123"},
		{"double-quoted tautology", `alice" OR "1"="1`, "password123"},
		{"drop table user with wrong password", "'; DROP TABLE users; --", "wrong-password"},
		{"nonexistent injection username", "' OR 1=1 --", "password123"},
		{"tautology password", "alice", "' OR '1'='1"},
		{"comment password", "alice", "password123' --"},
	}
	for _, tc := range loginAttempts {
		t.Run("login "+tc.name, func(t *testing.T) {
			resp, raw := app.post("/api/auth/login", map[string]string{"username": tc.username, "password": tc.password}, "")
			requireError(t, resp, raw, http.StatusUnauthorized, errInvalidCredential, errInvalidCredential)
		})
	}

	// alice and the users table are intact after every attempt.
	resp, raw := app.post("/api/auth/login", map[string]string{"username": "alice", "password": "password123"}, "")
	requireStatus(t, resp, raw, http.StatusOK)
	var userRows int64
	if err := app.db.DB().Table("users").Count(&userRows).Error; err != nil {
		t.Fatalf("count users: %v", err)
	}
	if want := int64(3 + len(literalUsers)); userRows != want {
		t.Fatalf("users table rows = %d, want %d (fixtures plus literal users, table intact)", userRows, want)
	}
	if got := app.userRow(f.aliceID); got.Username != "alice" || got.Balance != 500 {
		t.Fatalf("alice row changed by injection-shaped input: %+v", got)
	}
}
