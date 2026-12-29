package httpserver_test

import (
	"fmt"
	"net/http"
	"strings"
	"testing"
)

func TestMatrixCORS(t *testing.T) {
	t.Run("allowed and disallowed origins", func(t *testing.T) {
		app, f := newSeededApp(t)

		// Allowed preflight: 204, empty body, exact headers, no credentials/max-age/expose headers.
		resp, raw := app.do(http.MethodOptions, "/api/mixer", nil, map[string]string{
			"Origin":                        testAllowedOrigin,
			"Access-Control-Request-Method": http.MethodPost,
		})
		requireStatus(t, resp, raw, http.StatusNoContent)
		if len(raw) != 0 {
			t.Fatalf("allowed preflight body = %q, want empty", raw)
		}
		for header, want := range map[string]string{
			"Access-Control-Allow-Origin":  testAllowedOrigin,
			"Access-Control-Allow-Methods": "GET, POST, PATCH, PUT, DELETE, OPTIONS",
			"Access-Control-Allow-Headers": "Authorization, Content-Type",
			"Vary":                         "Origin",
		} {
			if got := resp.Header.Get(header); got != want {
				t.Fatalf("allowed preflight %s = %q, want %q", header, got, want)
			}
		}
		for _, header := range []string{"Access-Control-Allow-Credentials", "Access-Control-Max-Age", "Access-Control-Expose-Headers"} {
			if got := resp.Header.Values(header); len(got) != 0 {
				t.Fatalf("allowed preflight %s = %v, want absent", header, got)
			}
		}

		// Disallowed preflight: 204, empty body, only Vary: Origin.
		resp, raw = app.do(http.MethodOptions, "/api/mixer", nil, map[string]string{
			"Origin":                        testDisallowedOrigin,
			"Access-Control-Request-Method": http.MethodPost,
		})
		requireStatus(t, resp, raw, http.StatusNoContent)
		if len(raw) != 0 {
			t.Fatalf("disallowed preflight body = %q, want empty", raw)
		}
		for _, header := range []string{
			"Access-Control-Allow-Origin", "Access-Control-Allow-Methods",
			"Access-Control-Allow-Headers", "Access-Control-Allow-Credentials",
		} {
			if got := resp.Header.Get(header); got != "" {
				t.Fatalf("disallowed preflight %s = %q, want absent", header, got)
			}
		}
		if got := resp.Header.Get("Vary"); got != "Origin" {
			t.Fatalf("disallowed preflight Vary = %q, want Origin", got)
		}

		// Actual request with allowed origin: ACAO mirrors the raw origin; status and body pass through.
		resp, raw = app.do(http.MethodGet, "/api/mixer", nil, map[string]string{
			"Authorization": "Bearer " + f.aliceToken,
			"Origin":        testAllowedOrigin,
		})
		requireStatus(t, resp, raw, http.StatusOK)
		if got := resp.Header.Get("Access-Control-Allow-Origin"); got != testAllowedOrigin {
			t.Fatalf("actual allowed ACAO = %q, want %q", got, testAllowedOrigin)
		}
		if got := resp.Header.Get("Vary"); got != "Origin" {
			t.Fatalf("actual allowed Vary = %q, want Origin", got)
		}
		if got := resp.Header.Get("Access-Control-Allow-Credentials"); got != "" {
			t.Fatalf("actual allowed ACA-Credentials = %q, want absent", got)
		}
		if got := len(decodeBody[matrixMixesResponse](t, raw).Mixes); got != 3 {
			t.Fatalf("actual allowed body mixes = %d, want 3 (body untouched)", got)
		}

		// Actual request with disallowed origin: no ACAO, Vary only.
		resp, raw = app.do(http.MethodGet, "/api/mixer", nil, map[string]string{
			"Authorization": "Bearer " + f.aliceToken,
			"Origin":        testDisallowedOrigin,
		})
		requireStatus(t, resp, raw, http.StatusOK)
		if got := resp.Header.Get("Access-Control-Allow-Origin"); got != "" {
			t.Fatalf("actual disallowed ACAO = %q, want absent", got)
		}
		if got := resp.Header.Get("Vary"); got != "Origin" {
			t.Fatalf("actual disallowed Vary = %q, want Origin", got)
		}

		// Actual request without Origin: CORS headers untouched (no Vary: Origin injected).
		resp, raw = app.get("/api/mixer", f.aliceToken)
		requireStatus(t, resp, raw, http.StatusOK)
		if got := resp.Header.Get("Access-Control-Allow-Origin"); got != "" {
			t.Fatalf("no-Origin ACAO = %q, want absent", got)
		}
		if got := resp.Header.Get("Vary"); strings.Contains(got, "Origin") {
			t.Fatalf("no-Origin Vary = %q, want no Origin token", got)
		}

		// Allowlist lookup is case-insensitive; the raw request Origin is echoed.
		upper := "HTTP://ALLOWED.TEST"
		resp, raw = app.do(http.MethodGet, "/api/mixer", nil, map[string]string{
			"Authorization": "Bearer " + f.aliceToken,
			"Origin":        upper,
		})
		requireStatus(t, resp, raw, http.StatusOK)
		if got := resp.Header.Get("Access-Control-Allow-Origin"); got != upper {
			t.Fatalf("case-variant ACAO = %q, want raw origin %q", got, upper)
		}
	})

	t.Run("empty allowlist denies every origin", func(t *testing.T) {
		app := newTestAppWithOrigins(t, nil)
		_, token := app.registerAndLogin("alice", "password123")

		resp, raw := app.do(http.MethodOptions, "/api/mixer", nil, map[string]string{
			"Origin":                        testAllowedOrigin,
			"Access-Control-Request-Method": http.MethodPost,
		})
		requireStatus(t, resp, raw, http.StatusNoContent)
		if len(raw) != 0 {
			t.Fatalf("empty-allowlist preflight body = %q, want empty", raw)
		}
		for _, header := range []string{"Access-Control-Allow-Origin", "Access-Control-Allow-Methods", "Access-Control-Allow-Headers"} {
			if got := resp.Header.Get(header); got != "" {
				t.Fatalf("empty-allowlist preflight %s = %q, want absent", header, got)
			}
		}
		if got := resp.Header.Get("Vary"); got != "Origin" {
			t.Fatalf("empty-allowlist preflight Vary = %q, want Origin", got)
		}

		resp, raw = app.do(http.MethodGet, "/api/mixer", nil, map[string]string{
			"Authorization": "Bearer " + token,
			"Origin":        testAllowedOrigin,
		})
		requireStatus(t, resp, raw, http.StatusOK)
		if got := resp.Header.Get("Access-Control-Allow-Origin"); got != "" {
			t.Fatalf("empty-allowlist actual ACAO = %q, want absent", got)
		}
		if got := resp.Header.Get("Vary"); got != "Origin" {
			t.Fatalf("empty-allowlist actual Vary = %q, want Origin", got)
		}
		requireExactBody(t, raw, `{"mixes":null}`)
	})
}

func TestMatrixBindErrorsAndBodyLimit(t *testing.T) {
	app, f := newSeededApp(t)
	jsonHeaders := func(token string) map[string]string {
		h := map[string]string{"Content-Type": "application/json"}
		if token != "" {
			h["Authorization"] = "Bearer " + token
		}
		return h
	}

	t.Run("malformed JSON gives the bind envelope on every route", func(t *testing.T) {
		routes := []struct {
			method string
			path   string
			token  string
		}{
			{http.MethodPost, "/api/auth/register", ""},
			{http.MethodPost, "/api/auth/login", ""},
			{http.MethodPost, "/api/market/buy", f.bobToken},
			{http.MethodPost, "/api/market/set-for-sell", f.aliceToken},
			{http.MethodPost, "/api/mixer", f.aliceToken},
			{http.MethodPost, "/api/mixer/check", f.aliceToken},
			{http.MethodPatch, "/api/mixer", f.aliceToken},
			{http.MethodPatch, "/api/mixer/new", f.aliceToken},
		}
		for _, rt := range routes {
			t.Run(rt.method+" "+rt.path, func(t *testing.T) {
				resp, raw := app.do(rt.method, rt.path, strings.NewReader(`{"amount":`), jsonHeaders(rt.token))
				requireError(t, resp, raw, http.StatusBadRequest, errInvalidBody, msgInvalidBody)
			})
		}
	})

	t.Run("empty body, type mismatch and fractional integers are bind errors", func(t *testing.T) {
		cases := []struct {
			name   string
			method string
			path   string
			body   string
			token  string
		}{
			{"empty body", http.MethodPost, "/api/auth/login", "", ""},
			{"string market id", http.MethodPost, "/api/market/buy", `{"market_id":"abc","amount":1}`, f.bobToken},
			{"fractional buy amount", http.MethodPost, "/api/market/buy", fmt.Sprintf(`{"market_id":%d,"amount":1.5}`, f.aliceMudID), f.bobToken},
			{"fractional mix amount", http.MethodPost, "/api/mixer", fmt.Sprintf(`{"first_ingredient_id":%d,"second_ingredient_id":%d,"amount":1.5}`, f.waterID, f.dirtID), f.aliceToken},
			{"string mix time", http.MethodPatch, "/api/mixer/new", fmt.Sprintf(`{"id":%d,"name":"x","price":10,"mix_time":"10"}`, f.mixUndiscoveredID), f.aliceToken},
		}
		for _, tc := range cases {
			t.Run(tc.name, func(t *testing.T) {
				resp, raw := app.do(tc.method, tc.path, strings.NewReader(tc.body), jsonHeaders(tc.token))
				requireError(t, resp, raw, http.StatusBadRequest, errInvalidBody, msgInvalidBody)
			})
		}
	})

	t.Run("body over 1 MiB is rejected by binding before any business logic", func(t *testing.T) {
		body := fmt.Sprintf(`{"market_id":%d,"amount":1,"pad":"%s"}`, f.aliceMudID, strings.Repeat("a", 1<<20))
		if len(body) <= 1<<20 {
			t.Fatalf("test body length = %d, want > %d", len(body), 1<<20)
		}
		resp, raw := app.do(http.MethodPost, "/api/market/buy", strings.NewReader(body), jsonHeaders(f.bobToken))
		requireError(t, resp, raw, http.StatusBadRequest, errInvalidBody, msgInvalidBody)

		if got := app.userRow(f.bobID); got.Balance != 100 {
			t.Fatalf("oversize buy changed bob balance to %d, want 100", got.Balance)
		}
		if row, ok := app.marketRow(f.aliceMudID); !ok || row.Amount != 3 {
			t.Fatalf("oversize buy changed listing: %+v (present=%v), want amount 3", row, ok)
		}
		// None of the rejected payloads above mutated any state.
		if got := app.marketRowCount(); got != 4 {
			t.Fatalf("market row count = %d, want 4", got)
		}
		if got := app.inventoryAmounts(f.aliceID); len(got) != 3 || got[f.waterID] != 10 || got[f.dirtID] != 4 || got[f.mudID] != 2 {
			t.Fatalf("alice inventory changed by rejected payloads: %v", got)
		}
	})
}

func TestMatrixInternalErrorEnvelope(t *testing.T) {
	app := newTestApp(t)
	// A corrupt stored hash makes bcrypt fail with a non-mismatch error -> generic 500 envelope.
	app.insertUser("corrupt", "not-a-bcrypt-hash", 500, 0, 1)
	resp, raw := app.post("/api/auth/login", map[string]string{"username": "corrupt", "password": "password"}, "")
	requireError(t, resp, raw, http.StatusInternalServerError, "unexpected error", "an unexpected error occurred")
	requireJSONKeys(t, raw, "error", "message")

	lower := strings.ToLower(string(raw))
	for _, leak := range []string{"bcrypt", "hash", "crypto", "invalid", "corrupt"} {
		if strings.Contains(lower, leak) {
			t.Fatalf("500 body leaks internal cause %q: %s", leak, raw)
		}
	}
}
