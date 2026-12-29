package middleware

import (
	"net/http"
	"net/http/httptest"
	"sort"
	"strings"
	"testing"
)

const testAllowedOrigin = "http://localhost:3000"

type corsTestCase struct {
	name           string
	allowed        []string
	method         string
	origin         string
	acrm           string
	setEmptyACRM   bool
	nextStatus     int
	nextBody       string
	wantNext       bool
	wantStatus     int
	wantBody       string
	wantACAO       string
	wantACMethods  string
	wantACHeaders  string
	wantACNames    string
	wantVaryOrigin bool
	wantVaryHeader string
}

func accessControlHeaderNames(h http.Header) string {
	names := make([]string, 0, 3)
	for name := range h {
		if strings.HasPrefix(name, "Access-Control-") {
			names = append(names, name)
		}
	}
	sort.Strings(names)
	return strings.Join(names, ",")
}

func countVaryOrigin(h http.Header) int {
	count := 0
	for _, value := range h.Values("Vary") {
		for _, part := range strings.Split(value, ",") {
			if strings.EqualFold(strings.TrimSpace(part), "Origin") {
				count++
			}
		}
	}
	return count
}

func assertNoUnsafeCORSHeaders(t *testing.T, h http.Header) {
	t.Helper()
	for _, value := range h.Values("Access-Control-Allow-Origin") {
		if strings.Contains(value, "*") {
			t.Errorf("Access-Control-Allow-Origin must never contain wildcard, got %q", value)
		}
	}
	for _, name := range []string{
		"Access-Control-Allow-Credentials",
		"Access-Control-Max-Age",
		"Access-Control-Expose-Headers",
	} {
		if values := h.Values(name); len(values) > 0 {
			t.Errorf("%s must not be set, got %q", name, values)
		}
	}
}

func runCORSCase(t *testing.T, tc corsTestCase) {
	t.Helper()

	nextCalled := false
	next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		nextCalled = true
		w.Header().Set("X-Next", "called")
		w.WriteHeader(tc.nextStatus)
		_, _ = w.Write([]byte(tc.nextBody))
	})

	req := httptest.NewRequest(tc.method, "http://api.example.test/api/mixer", nil)
	if tc.origin != "" {
		req.Header.Set("Origin", tc.origin)
	}
	if tc.acrm != "" {
		req.Header.Set("Access-Control-Request-Method", tc.acrm)
	}
	if tc.setEmptyACRM {
		req.Header.Set("Access-Control-Request-Method", "")
	}

	rec := httptest.NewRecorder()
	CORS(tc.allowed)(next).ServeHTTP(rec, req)

	res := rec.Result()
	h := res.Header

	if nextCalled != tc.wantNext {
		t.Errorf("next called = %v, want %v", nextCalled, tc.wantNext)
	}
	if rec.Code != tc.wantStatus {
		t.Errorf("status = %d, want %d", rec.Code, tc.wantStatus)
	}
	if rec.Body.String() != tc.wantBody {
		t.Errorf("body = %q, want %q", rec.Body.String(), tc.wantBody)
	}
	if tc.wantNext && h.Get("X-Next") != "called" {
		t.Errorf("response from next handler was not preserved")
	}
	if got := h.Get("Access-Control-Allow-Origin"); got != tc.wantACAO {
		t.Errorf("Access-Control-Allow-Origin = %q, want %q", got, tc.wantACAO)
	}
	if got := h.Get("Access-Control-Allow-Methods"); got != tc.wantACMethods {
		t.Errorf("Access-Control-Allow-Methods = %q, want %q", got, tc.wantACMethods)
	}
	if got := h.Get("Access-Control-Allow-Headers"); got != tc.wantACHeaders {
		t.Errorf("Access-Control-Allow-Headers = %q, want %q", got, tc.wantACHeaders)
	}
	if got := accessControlHeaderNames(h); got != tc.wantACNames {
		t.Errorf("Access-Control-* headers = %q, want %q", got, tc.wantACNames)
	}
	if tc.wantVaryOrigin {
		if got := countVaryOrigin(h); got != 1 {
			t.Errorf("Vary Origin count = %d, want 1 (Vary=%q)", got, h.Values("Vary"))
		}
		if tc.wantVaryHeader != "" {
			if got := strings.Join(h.Values("Vary"), ", "); got != tc.wantVaryHeader {
				t.Errorf("Vary = %q, want %q", got, tc.wantVaryHeader)
			}
		}
	} else if values := h.Values("Vary"); len(values) != 0 {
		t.Errorf("Vary = %q, want absent", values)
	}
	assertNoUnsafeCORSHeaders(t, h)
}

func TestCORSActualRequests(t *testing.T) {
	const acAllowOrigin = "Access-Control-Allow-Origin"

	tests := []corsTestCase{
		{
			name:           "allowed origin sets ACAO and calls next",
			allowed:        []string{testAllowedOrigin},
			method:         http.MethodGet,
			origin:         testAllowedOrigin,
			nextStatus:     http.StatusOK,
			nextBody:       "ok",
			wantNext:       true,
			wantStatus:     http.StatusOK,
			wantBody:       "ok",
			wantACAO:       testAllowedOrigin,
			wantACNames:    acAllowOrigin,
			wantVaryOrigin: true,
			wantVaryHeader: "Origin",
		},
		{
			name:           "disallowed origin sets only Vary and calls next",
			allowed:        []string{testAllowedOrigin},
			method:         http.MethodPost,
			origin:         "http://evil.example",
			nextStatus:     http.StatusOK,
			nextBody:       "ok",
			wantNext:       true,
			wantStatus:     http.StatusOK,
			wantBody:       "ok",
			wantVaryOrigin: true,
			wantVaryHeader: "Origin",
		},
		{
			name:       "no Origin passes through untouched",
			allowed:    []string{testAllowedOrigin},
			method:     http.MethodGet,
			origin:     "",
			nextStatus: http.StatusOK,
			nextBody:   "ok",
			wantNext:   true,
			wantStatus: http.StatusOK,
			wantBody:   "ok",
		},
		{
			name:           "empty nil allowlist denies cross-origin",
			allowed:        nil,
			method:         http.MethodGet,
			origin:         testAllowedOrigin,
			nextStatus:     http.StatusOK,
			nextBody:       "ok",
			wantNext:       true,
			wantStatus:     http.StatusOK,
			wantBody:       "ok",
			wantVaryOrigin: true,
			wantVaryHeader: "Origin",
		},
		{
			name:           "empty non-nil allowlist denies cross-origin",
			allowed:        []string{},
			method:         http.MethodGet,
			origin:         testAllowedOrigin,
			nextStatus:     http.StatusOK,
			nextBody:       "ok",
			wantNext:       true,
			wantStatus:     http.StatusOK,
			wantBody:       "ok",
			wantVaryOrigin: true,
			wantVaryHeader: "Origin",
		},
		{
			name:           "request origin matched case-insensitively and raw origin echoed",
			allowed:        []string{testAllowedOrigin, "https://app.example.com"},
			method:         http.MethodGet,
			origin:         "HTTP://LOCALHOST:3000",
			nextStatus:     http.StatusOK,
			nextBody:       "ok",
			wantNext:       true,
			wantStatus:     http.StatusOK,
			wantBody:       "ok",
			wantACAO:       "HTTP://LOCALHOST:3000",
			wantACNames:    acAllowOrigin,
			wantVaryOrigin: true,
			wantVaryHeader: "Origin",
		},
		{
			name:           "mixed case origin matched and raw origin echoed",
			allowed:        []string{"https://app.example.com"},
			method:         http.MethodPatch,
			origin:         "HtTpS://APP.Example.COM",
			nextStatus:     http.StatusOK,
			nextBody:       "ok",
			wantNext:       true,
			wantStatus:     http.StatusOK,
			wantBody:       "ok",
			wantACAO:       "HtTpS://APP.Example.COM",
			wantACNames:    acAllowOrigin,
			wantVaryOrigin: true,
			wantVaryHeader: "Origin",
		},
		{
			name:           "lookalike prefix origin is denied",
			allowed:        []string{testAllowedOrigin},
			method:         http.MethodGet,
			origin:         "http://localhost:3000.evil.example",
			nextStatus:     http.StatusOK,
			nextBody:       "ok",
			wantNext:       true,
			wantStatus:     http.StatusOK,
			wantBody:       "ok",
			wantVaryOrigin: true,
			wantVaryHeader: "Origin",
		},
		{
			name:           "different port origin is denied",
			allowed:        []string{testAllowedOrigin},
			method:         http.MethodGet,
			origin:         "http://localhost:3001",
			nextStatus:     http.StatusOK,
			nextBody:       "ok",
			wantNext:       true,
			wantStatus:     http.StatusOK,
			wantBody:       "ok",
			wantVaryOrigin: true,
			wantVaryHeader: "Origin",
		},
		{
			name:           "trailing slash origin is denied",
			allowed:        []string{testAllowedOrigin},
			method:         http.MethodGet,
			origin:         "http://localhost:3000/",
			nextStatus:     http.StatusOK,
			nextBody:       "ok",
			wantNext:       true,
			wantStatus:     http.StatusOK,
			wantBody:       "ok",
			wantVaryOrigin: true,
			wantVaryHeader: "Origin",
		},
		{
			name:           "non-preflight OPTIONS passes through with CORS headers",
			allowed:        []string{testAllowedOrigin},
			method:         http.MethodOptions,
			origin:         testAllowedOrigin,
			nextStatus:     http.StatusOK,
			nextBody:       "options-result",
			wantNext:       true,
			wantStatus:     http.StatusOK,
			wantBody:       "options-result",
			wantACAO:       testAllowedOrigin,
			wantACNames:    acAllowOrigin,
			wantVaryOrigin: true,
			wantVaryHeader: "Origin",
		},
		{
			name:           "OPTIONS with empty Access-Control-Request-Method passes through",
			allowed:        []string{testAllowedOrigin},
			method:         http.MethodOptions,
			origin:         testAllowedOrigin,
			setEmptyACRM:   true,
			nextStatus:     http.StatusOK,
			nextBody:       "options-result",
			wantNext:       true,
			wantStatus:     http.StatusOK,
			wantBody:       "options-result",
			wantACAO:       testAllowedOrigin,
			wantACNames:    acAllowOrigin,
			wantVaryOrigin: true,
			wantVaryHeader: "Origin",
		},
		{
			name:           "actual request preserves error status and body",
			allowed:        []string{testAllowedOrigin},
			method:         http.MethodPost,
			origin:         testAllowedOrigin,
			nextStatus:     http.StatusInternalServerError,
			nextBody:       `{"error":"unexpected"}`,
			wantNext:       true,
			wantStatus:     http.StatusInternalServerError,
			wantBody:       `{"error":"unexpected"}`,
			wantACAO:       testAllowedOrigin,
			wantACNames:    acAllowOrigin,
			wantVaryOrigin: true,
			wantVaryHeader: "Origin",
		},
		{
			name:           "disallowed actual request preserves status and body",
			allowed:        []string{testAllowedOrigin},
			method:         http.MethodPost,
			origin:         "http://evil.example",
			nextStatus:     http.StatusTeapot,
			nextBody:       "teapot",
			wantNext:       true,
			wantStatus:     http.StatusTeapot,
			wantBody:       "teapot",
			wantVaryOrigin: true,
			wantVaryHeader: "Origin",
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			runCORSCase(t, tc)
		})
	}
}

func TestCORSPreflightRequests(t *testing.T) {
	const (
		acAllowOrigin  = "Access-Control-Allow-Origin"
		acAllowMethods = "Access-Control-Allow-Methods"
		acAllowHeaders = "Access-Control-Allow-Headers"
		allACNames     = acAllowHeaders + "," + acAllowMethods + "," + acAllowOrigin
	)

	tests := []corsTestCase{
		{
			name:           "allowed preflight POST returns 204 with headers and never calls next",
			allowed:        []string{testAllowedOrigin},
			method:         http.MethodOptions,
			origin:         testAllowedOrigin,
			acrm:           http.MethodPost,
			nextStatus:     http.StatusOK,
			nextBody:       "should-not-run",
			wantNext:       false,
			wantStatus:     http.StatusNoContent,
			wantBody:       "",
			wantACAO:       testAllowedOrigin,
			wantACMethods:  "GET, POST, PATCH, PUT, DELETE, OPTIONS",
			wantACHeaders:  "Authorization, Content-Type",
			wantACNames:    allACNames,
			wantVaryOrigin: true,
			wantVaryHeader: "Origin",
		},
		{
			name:           "allowed preflight PATCH returns fixed allow lists",
			allowed:        []string{testAllowedOrigin},
			method:         http.MethodOptions,
			origin:         testAllowedOrigin,
			acrm:           http.MethodPatch,
			nextStatus:     http.StatusOK,
			nextBody:       "should-not-run",
			wantNext:       false,
			wantStatus:     http.StatusNoContent,
			wantBody:       "",
			wantACAO:       testAllowedOrigin,
			wantACMethods:  "GET, POST, PATCH, PUT, DELETE, OPTIONS",
			wantACHeaders:  "Authorization, Content-Type",
			wantACNames:    allACNames,
			wantVaryOrigin: true,
			wantVaryHeader: "Origin",
		},
		{
			name:           "allowed preflight echoes raw mixed case origin",
			allowed:        []string{testAllowedOrigin},
			method:         http.MethodOptions,
			origin:         "HTTP://LocalHost:3000",
			acrm:           http.MethodPost,
			nextStatus:     http.StatusOK,
			nextBody:       "should-not-run",
			wantNext:       false,
			wantStatus:     http.StatusNoContent,
			wantBody:       "",
			wantACAO:       "HTTP://LocalHost:3000",
			wantACMethods:  "GET, POST, PATCH, PUT, DELETE, OPTIONS",
			wantACHeaders:  "Authorization, Content-Type",
			wantACNames:    allACNames,
			wantVaryOrigin: true,
			wantVaryHeader: "Origin",
		},
		{
			name:           "disallowed preflight returns 204 with only Vary and never calls next",
			allowed:        []string{testAllowedOrigin},
			method:         http.MethodOptions,
			origin:         "http://evil.example",
			acrm:           http.MethodPost,
			nextStatus:     http.StatusOK,
			nextBody:       "should-not-run",
			wantNext:       false,
			wantStatus:     http.StatusNoContent,
			wantBody:       "",
			wantVaryOrigin: true,
			wantVaryHeader: "Origin",
		},
		{
			name:           "disallowed preflight different port returns 204 with no CORS grant",
			allowed:        []string{testAllowedOrigin},
			method:         http.MethodOptions,
			origin:         "http://localhost:3001",
			acrm:           http.MethodPost,
			nextStatus:     http.StatusOK,
			nextBody:       "should-not-run",
			wantNext:       false,
			wantStatus:     http.StatusNoContent,
			wantBody:       "",
			wantVaryOrigin: true,
			wantVaryHeader: "Origin",
		},
		{
			name:           "empty allowlist preflight returns 204 with only Vary",
			allowed:        nil,
			method:         http.MethodOptions,
			origin:         testAllowedOrigin,
			acrm:           http.MethodPost,
			nextStatus:     http.StatusOK,
			nextBody:       "should-not-run",
			wantNext:       false,
			wantStatus:     http.StatusNoContent,
			wantBody:       "",
			wantVaryOrigin: true,
			wantVaryHeader: "Origin",
		},
		{
			name:       "preflight-shaped OPTIONS without Origin passes through untouched",
			allowed:    []string{testAllowedOrigin},
			method:     http.MethodOptions,
			origin:     "",
			acrm:       http.MethodPost,
			nextStatus: http.StatusOK,
			nextBody:   "options-result",
			wantNext:   true,
			wantStatus: http.StatusOK,
			wantBody:   "options-result",
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			runCORSCase(t, tc)
		})
	}
}

func TestCORSNoOriginPassesThroughUnmodified(t *testing.T) {
	req := httptest.NewRequest(http.MethodGet, "http://api.example.test/api/mixer", nil)
	var gotMethod, gotPath, gotOrigin string
	var gotRequest *http.Request
	next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotRequest = r
		gotMethod = r.Method
		gotPath = r.URL.Path
		gotOrigin = r.Header.Get("Origin")
		w.WriteHeader(http.StatusAccepted)
		_, _ = w.Write([]byte("next"))
	})

	rec := httptest.NewRecorder()
	CORS([]string{testAllowedOrigin})(next).ServeHTTP(rec, req)

	if gotRequest != req {
		t.Errorf("request passed to next is not the original request")
	}
	if gotMethod != http.MethodGet || gotPath != "/api/mixer" || gotOrigin != "" {
		t.Errorf("next saw method=%q path=%q origin=%q", gotMethod, gotPath, gotOrigin)
	}
	if rec.Code != http.StatusAccepted || rec.Body.String() != "next" {
		t.Errorf("status/body = %d %q, want 202 %q", rec.Code, rec.Body.String(), "next")
	}
	if got := accessControlHeaderNames(rec.Result().Header); got != "" {
		t.Errorf("Access-Control-* headers = %q, want none", got)
	}
	if values := rec.Result().Header.Values("Vary"); len(values) != 0 {
		t.Errorf("Vary = %q, want absent", values)
	}
}

func TestCORSVaryDeduplication(t *testing.T) {
	tests := []struct {
		name       string
		presetVary []string
		wantVary   string
	}{
		{name: "no preset vary", presetVary: nil, wantVary: "Origin"},
		{name: "preset exact origin", presetVary: []string{"Origin"}, wantVary: "Origin"},
		{name: "preset lowercase origin", presetVary: []string{"origin"}, wantVary: "Origin"},
		{name: "preset comma list including origin", presetVary: []string{"Accept-Encoding, Origin"}, wantVary: "Accept-Encoding, Origin"},
		{name: "preset duplicate origin in one value", presetVary: []string{"Origin, Origin"}, wantVary: "Origin"},
		{name: "preset duplicate origin header lines", presetVary: []string{"Origin", "Origin"}, wantVary: "Origin"},
		{name: "preset unrelated value", presetVary: []string{"Accept-Encoding"}, wantVary: "Accept-Encoding, Origin"},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			for _, preflight := range []bool{false, true} {
				nextCalled := false
				next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					nextCalled = true
					w.WriteHeader(http.StatusOK)
				})
				wrapped := CORS([]string{testAllowedOrigin})(next)
				outer := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					for _, v := range tc.presetVary {
						w.Header().Add("Vary", v)
					}
					wrapped.ServeHTTP(w, r)
				})

				req := httptest.NewRequest(http.MethodGet, "http://api.example.test/api/mixer", nil)
				req.Header.Set("Origin", testAllowedOrigin)
				if preflight {
					req.Method = http.MethodOptions
					req.Header.Set("Access-Control-Request-Method", http.MethodPost)
				}

				rec := httptest.NewRecorder()
				outer.ServeHTTP(rec, req)

				h := rec.Result().Header
				if preflight {
					if nextCalled {
						t.Errorf("preflight called next")
					}
					if rec.Code != http.StatusNoContent || rec.Body.Len() != 0 {
						t.Errorf("preflight status/body = %d %q, want 204 empty", rec.Code, rec.Body.String())
					}
				} else if !nextCalled {
					t.Errorf("actual request did not call next")
				}

				if values := h.Values("Vary"); len(values) != 1 {
					t.Errorf("Vary header lines = %q, want a single line", values)
				}
				if got := strings.Join(h.Values("Vary"), ", "); got != tc.wantVary {
					t.Errorf("Vary = %q, want %q", got, tc.wantVary)
				}
				if got := countVaryOrigin(h); got != 1 {
					t.Errorf("Vary Origin count = %d, want 1", got)
				}
			}
		})
	}
}

func TestCORSPreflightOverHTTP(t *testing.T) {
	next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Errorf("next handler must not be called for preflight")
		w.WriteHeader(http.StatusInternalServerError)
	})
	srv := httptest.NewServer(CORS([]string{testAllowedOrigin})(next))
	defer srv.Close()

	req, err := http.NewRequest(http.MethodOptions, srv.URL+"/api/mixer", nil)
	if err != nil {
		t.Fatalf("new request: %v", err)
	}
	req.Header.Set("Origin", testAllowedOrigin)
	req.Header.Set("Access-Control-Request-Method", http.MethodPost)

	res, err := srv.Client().Do(req)
	if err != nil {
		t.Fatalf("do request: %v", err)
	}
	defer res.Body.Close()

	if res.StatusCode != http.StatusNoContent {
		t.Errorf("status = %d, want 204", res.StatusCode)
	}
	if got := res.Header.Get("Access-Control-Allow-Origin"); got != testAllowedOrigin {
		t.Errorf("Access-Control-Allow-Origin = %q, want %q", got, testAllowedOrigin)
	}
	if got := res.Header.Get("Access-Control-Allow-Methods"); got != "GET, POST, PATCH, PUT, DELETE, OPTIONS" {
		t.Errorf("Access-Control-Allow-Methods = %q", got)
	}
	if got := res.Header.Get("Access-Control-Allow-Headers"); got != "Authorization, Content-Type" {
		t.Errorf("Access-Control-Allow-Headers = %q", got)
	}
	if got := countVaryOrigin(res.Header); got != 1 {
		t.Errorf("Vary Origin count = %d, want 1 (Vary=%q)", got, res.Header.Values("Vary"))
	}
	assertNoUnsafeCORSHeaders(t, res.Header)
}
