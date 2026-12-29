package respond

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"chem-factory/pkg/apperr"
	"chem-factory/pkg/lang"
)

const (
	wantContentType = "application/json; charset=utf-8"
	want500Body     = `{"error":"unexpected error","message":"an unexpected error occurred"}`
	wantBindBody    = `{"error":"invalid request body","message":"request body is missing or malformed"}`
)

func TestMain(m *testing.M) {
	gin.SetMode(gin.TestMode)
	os.Exit(m.Run())
}

// wrapErr is a minimal non-fmt error wrapper used to check errors.As traversal.
type wrapErr struct {
	msg string
	err error
}

func (w wrapErr) Error() string { return w.msg + ": " + w.err.Error() }
func (w wrapErr) Unwrap() error { return w.err }

// captureLog redirects the standard logger to a buffer for the duration of the
// test and returns that buffer. Tests using it must not run in parallel.
func captureLog(t *testing.T) *bytes.Buffer {
	t.Helper()
	var buf bytes.Buffer
	prevOut := log.Writer()
	prevFlags := log.Flags()
	log.SetOutput(&buf)
	log.SetFlags(0)
	t.Cleanup(func() {
		log.SetOutput(prevOut)
		log.SetFlags(prevFlags)
	})
	return &buf
}

// serve runs a Gin test router with a single handler at POST-independent
// "/test", passing body and headers, and reports whether the context was
// aborted after the handler returned.
func serve(t *testing.T, method, target, body string, headers map[string]string, handler gin.HandlerFunc) (*httptest.ResponseRecorder, bool) {
	t.Helper()
	router := gin.New()
	var aborted bool
	router.Handle(method, "/test", func(c *gin.Context) {
		handler(c)
		aborted = c.IsAborted()
	})

	req := httptest.NewRequest(method, target, strings.NewReader(body))
	for k, v := range headers {
		req.Header.Set(k, v)
	}

	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	return rec, aborted
}

func assertJSONContentType(t *testing.T, rec *httptest.ResponseRecorder) {
	t.Helper()
	if ct := rec.Header().Get("Content-Type"); ct != wantContentType {
		t.Errorf("Content-Type = %q, want %q", ct, wantContentType)
	}
}

func TestStatusFor(t *testing.T) {
	tests := []struct {
		name string
		kind apperr.Kind
		want int
	}{
		{name: "internal", kind: apperr.KindInternal, want: http.StatusInternalServerError},
		{name: "bad request", kind: apperr.KindBadRequest, want: http.StatusBadRequest},
		{name: "unauthorized", kind: apperr.KindUnauthorized, want: http.StatusUnauthorized},
		{name: "forbidden", kind: apperr.KindForbidden, want: http.StatusForbidden},
		{name: "not found", kind: apperr.KindNotFound, want: http.StatusNotFound},
		{name: "conflict", kind: apperr.KindConflict, want: http.StatusConflict},
		{name: "unknown positive kind", kind: apperr.Kind(6), want: http.StatusInternalServerError},
		{name: "unknown large kind", kind: apperr.Kind(99), want: http.StatusInternalServerError},
		{name: "unknown negative kind", kind: apperr.Kind(-1), want: http.StatusInternalServerError},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			if got := StatusFor(tc.kind); got != tc.want {
				t.Errorf("StatusFor(%v) = %d, want %d", tc.kind, got, tc.want)
			}
		})
	}
}

func TestError4xx(t *testing.T) {
	tests := []struct {
		name       string
		err        error
		wantStatus int
		wantBody   string
	}{
		{
			name:       "bad request",
			err:        apperr.BadRequest(lang.ErrorInvalidUsername, lang.MessageInvalidUsername),
			wantStatus: http.StatusBadRequest,
			wantBody:   `{"error":"username is empty","message":"username cannot be empty"}`,
		},
		{
			name:       "unauthorized",
			err:        apperr.Unauthorized(lang.ErrorInvalidToken, lang.MessageInvalidToken),
			wantStatus: http.StatusUnauthorized,
			wantBody:   `{"error":"invalid token","message":"invalid or expired token"}`,
		},
		{
			name:       "forbidden",
			err:        apperr.Forbidden(lang.ErrorForbidden, lang.MessageForbidden),
			wantStatus: http.StatusForbidden,
			wantBody:   `{"error":"forbidden","message":"you do not have access to this resource"}`,
		},
		{
			name:       "not found",
			err:        apperr.NotFound(lang.ErrorMixNotFound, lang.MessageMixNotFound),
			wantStatus: http.StatusNotFound,
			wantBody:   `{"error":"mix not found","message":"mix not found"}`,
		},
		{
			name:       "conflict",
			err:        apperr.Conflict(lang.ErrorCannotBuyOwnItem, lang.MessageCannotBuyOwnItem),
			wantStatus: http.StatusConflict,
			wantBody:   `{"error":"cannot buy own item","message":"you cannot buy your own item"}`,
		},
		{
			name:       "empty message is omitted",
			err:        apperr.Conflict(lang.ErrorInsufficientItems, ""),
			wantStatus: http.StatusConflict,
			wantBody:   `{"error":"insufficient items"}`,
		},
		{
			name:       "cause is neither logged nor exposed",
			err:        apperr.NotFound(lang.ErrorMixNotFound, lang.MessageMixNotFound, errors.New("sql: no rows in result set")),
			wantStatus: http.StatusNotFound,
			wantBody:   `{"error":"mix not found","message":"mix not found"}`,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			logs := captureLog(t)

			rec, aborted := serve(t, http.MethodPost, "/test", "", nil, func(c *gin.Context) {
				Error(c, tc.err)
			})

			if rec.Code != tc.wantStatus {
				t.Errorf("status = %d, want %d (body=%s)", rec.Code, tc.wantStatus, rec.Body.String())
			}
			if !aborted {
				t.Errorf("context was not aborted")
			}
			assertJSONContentType(t, rec)
			if got := rec.Body.String(); got != tc.wantBody {
				t.Errorf("body = %s, want %s", got, tc.wantBody)
			}
			if logs.Len() != 0 {
				t.Errorf("4xx error was logged: %q", logs.String())
			}
		})
	}
}

func TestError500(t *testing.T) {
	tests := []struct {
		name      string
		err       error
		wantLog   string // exact line, without the trailing newline
		notInBody []string
	}{
		{
			name:      "internal error",
			err:       apperr.Internal(errors.New("db connection refused")),
			wantLog:   "http 500 POST /test: unexpected error: db connection refused",
			notInBody: []string{"db connection refused"},
		},
		{
			name:    "bare zero-value apperr.Error",
			err:     &apperr.Error{},
			wantLog: "http 500 POST /test: internal error",
		},
		{
			name:      "kind internal with custom name and message",
			err:       apperr.New(apperr.KindInternal, "secret-name", "secret message", errors.New("kaboom")),
			wantLog:   "http 500 POST /test: secret-name: kaboom",
			notInBody: []string{"secret-name", "secret message", "kaboom"},
		},
		{
			name:      "unknown kind",
			err:       apperr.New(apperr.Kind(99), "mystery", "mystery message", errors.New("weird cause")),
			wantLog:   "http 500 POST /test: mystery: weird cause",
			notInBody: []string{"mystery", "mystery message", "weird cause"},
		},
		{
			name:      "negative unknown kind",
			err:       apperr.New(apperr.Kind(-1), "negative kind", "negative message", errors.New("neg cause")),
			wantLog:   "http 500 POST /test: negative kind: neg cause",
			notInBody: []string{"negative kind", "negative message", "neg cause"},
		},
		{
			name:      "bad request with empty name",
			err:       apperr.BadRequest("", "leaky bad request message", errors.New("bad input cause")),
			wantLog:   "http 500 POST /test: bad input cause",
			notInBody: []string{"leaky bad request message", "bad input cause"},
		},
		{
			name:      "unauthorized with empty name",
			err:       apperr.Unauthorized("", "leaky unauthorized message", errors.New("unauth cause")),
			wantLog:   "http 500 POST /test: unauth cause",
			notInBody: []string{"leaky unauthorized message", "unauth cause"},
		},
		{
			name:      "forbidden with empty name and no cause",
			err:       apperr.Forbidden("", "leaky forbidden message"),
			wantLog:   "http 500 POST /test: internal error",
			notInBody: []string{"leaky forbidden message"},
		},
		{
			name:      "not found with empty name",
			err:       apperr.NotFound("", "", errors.New("nf cause")),
			wantLog:   "http 500 POST /test: nf cause",
			notInBody: []string{"nf cause"},
		},
		{
			name:      "conflict with empty name",
			err:       apperr.Conflict("", "leaky conflict message", errors.New("conflict cause")),
			wantLog:   "http 500 POST /test: conflict cause",
			notInBody: []string{"leaky conflict message", "conflict cause"},
		},
		{
			name:      "plain non-apperr error",
			err:       errors.New("plain failure"),
			wantLog:   "http 500 POST /test: plain failure",
			notInBody: []string{"plain failure"},
		},
		{
			name:      "wrapped plain error",
			err:       fmt.Errorf("repo: %w", errors.New("connection reset")),
			wantLog:   "http 500 POST /test: repo: connection reset",
			notInBody: []string{"repo", "connection reset"},
		},
		{
			name:      "wrapped internal error",
			err:       fmt.Errorf("outer context: %w", apperr.Internal(errors.New("disk full"))),
			wantLog:   "http 500 POST /test: outer context: unexpected error: disk full",
			notInBody: []string{"outer context", "disk full"},
		},
		{
			name:      "wrapped 4xx with empty name",
			err:       fmt.Errorf("handler context: %w", apperr.NotFound("", "hidden not found message")),
			wantLog:   "http 500 POST /test: handler context: internal error",
			notInBody: []string{"handler context", "hidden not found message"},
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			logs := captureLog(t)

			rec, aborted := serve(t, http.MethodPost, "/test", "", nil, func(c *gin.Context) {
				Error(c, tc.err)
			})

			if rec.Code != http.StatusInternalServerError {
				t.Errorf("status = %d, want %d", rec.Code, http.StatusInternalServerError)
			}
			if !aborted {
				t.Errorf("context was not aborted")
			}
			assertJSONContentType(t, rec)

			body := rec.Body.String()
			if body != want500Body {
				t.Errorf("body = %s, want %s", body, want500Body)
			}
			for _, s := range tc.notInBody {
				if strings.Contains(body, s) {
					t.Errorf("500 body leaked %q: %s", s, body)
				}
			}

			if got, want := logs.String(), tc.wantLog+"\n"; got != want {
				t.Errorf("log = %q, want %q", got, want)
			}
			if n := strings.Count(logs.String(), "\n"); n != 1 {
				t.Errorf("log line count = %d, want exactly 1 (log=%q)", n, logs.String())
			}
		})
	}
}

func TestErrorWrappedApperrPreserved(t *testing.T) {
	tests := []struct {
		name       string
		err        error
		wantStatus int
		wantBody   string
	}{
		{
			name:       "fmt-wrapped forbidden",
			err:        fmt.Errorf("mixer usecase: %w", apperr.Forbidden(lang.ErrorForbidden, lang.MessageForbidden)),
			wantStatus: http.StatusForbidden,
			wantBody:   `{"error":"forbidden","message":"you do not have access to this resource"}`,
		},
		{
			name:       "custom-wrapped not found with cause",
			err:        wrapErr{msg: "repo layer", err: apperr.NotFound(lang.ErrorMixNotFound, lang.MessageMixNotFound, errors.New("sql: no rows"))},
			wantStatus: http.StatusNotFound,
			wantBody:   `{"error":"mix not found","message":"mix not found"}`,
		},
		{
			name:       "double-wrapped unauthorized",
			err:        fmt.Errorf("outer: %w", fmt.Errorf("inner: %w", apperr.Unauthorized(lang.ErrorInvalidToken, lang.MessageInvalidToken))),
			wantStatus: http.StatusUnauthorized,
			wantBody:   `{"error":"invalid token","message":"invalid or expired token"}`,
		},
		{
			name:       "joined conflict",
			err:        errors.Join(errors.New("side error"), apperr.Conflict(lang.ErrorInsufficientItems, lang.MessageInsufficientItems)),
			wantStatus: http.StatusConflict,
			wantBody:   `{"error":"insufficient items","message":"not enough items"}`,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			logs := captureLog(t)

			rec, aborted := serve(t, http.MethodPost, "/test", "", nil, func(c *gin.Context) {
				Error(c, tc.err)
			})

			if rec.Code != tc.wantStatus {
				t.Errorf("status = %d, want %d (body=%s)", rec.Code, tc.wantStatus, rec.Body.String())
			}
			if !aborted {
				t.Errorf("context was not aborted")
			}
			assertJSONContentType(t, rec)
			if got := rec.Body.String(); got != tc.wantBody {
				t.Errorf("body = %s, want %s", got, tc.wantBody)
			}
			if logs.Len() != 0 {
				t.Errorf("4xx error was logged: %q", logs.String())
			}
		})
	}
}

func TestErrorNilIsNoOp(t *testing.T) {
	t.Run("writes nothing", func(t *testing.T) {
		logs := captureLog(t)

		rec, aborted := serve(t, http.MethodPost, "/test", "", nil, func(c *gin.Context) {
			Error(c, nil)
		})

		if rec.Body.Len() != 0 {
			t.Errorf("body = %q, want empty", rec.Body.String())
		}
		if ct := rec.Header().Get("Content-Type"); ct != "" {
			t.Errorf("Content-Type = %q, want empty", ct)
		}
		if rec.Code != http.StatusOK {
			t.Errorf("recorder status = %d, want untouched default 200", rec.Code)
		}
		if aborted {
			t.Errorf("context was aborted")
		}
		if logs.Len() != 0 {
			t.Errorf("nil error was logged: %q", logs.String())
		}
	})

	t.Run("handler can still write", func(t *testing.T) {
		logs := captureLog(t)
		var abortedAfterCall bool

		rec, _ := serve(t, http.MethodPost, "/test", "", nil, func(c *gin.Context) {
			Error(c, nil)
			abortedAfterCall = c.IsAborted()
			c.String(http.StatusOK, "still-here")
		})

		if abortedAfterCall {
			t.Errorf("context was aborted after Error(nil)")
		}
		if rec.Code != http.StatusOK {
			t.Errorf("status = %d, want %d", rec.Code, http.StatusOK)
		}
		if got := rec.Body.String(); got != "still-here" {
			t.Errorf("body = %q, want %q", got, "still-here")
		}
		if logs.Len() != 0 {
			t.Errorf("nil error was logged: %q", logs.String())
		}
	})
}

func TestError500LogRedaction(t *testing.T) {
	logs := captureLog(t)

	const (
		queryToken    = "querysecret"
		queryPassword = "querypass"
		headerToken   = "header-secret-token"
		cookieSecret  = "cookie-secret"
		bodyPassword  = "bodysecret"
	)

	headers := map[string]string{
		"Authorization": "Bearer " + headerToken,
		"Cookie":        "session=" + cookieSecret,
		"Content-Type":  "application/json",
	}
	body := fmt.Sprintf(`{"password":%q}`, bodyPassword)

	rec, aborted := serve(
		t,
		http.MethodDelete,
		"/test?token="+queryToken+"&password="+queryPassword,
		body,
		headers,
		func(c *gin.Context) {
			Error(c, apperr.Internal(errors.New("db failed")))
		},
	)

	if rec.Code != http.StatusInternalServerError {
		t.Errorf("status = %d, want %d", rec.Code, http.StatusInternalServerError)
	}
	if !aborted {
		t.Errorf("context was not aborted")
	}
	if got := rec.Body.String(); got != want500Body {
		t.Errorf("body = %s, want %s", got, want500Body)
	}

	const wantLog = "http 500 DELETE /test: unexpected error: db failed\n"
	if got := logs.String(); got != wantLog {
		t.Errorf("log = %q, want %q", got, wantLog)
	}
	if n := strings.Count(logs.String(), "\n"); n != 1 {
		t.Errorf("log line count = %d, want exactly 1 (log=%q)", n, logs.String())
	}
	for _, secret := range []string{queryToken, queryPassword, headerToken, cookieSecret, bodyPassword, "Authorization", "Bearer", "Cookie", "?"} {
		if strings.Contains(logs.String(), secret) {
			t.Errorf("500 log leaked %q: %q", secret, logs.String())
		}
	}
}

func TestBindError(t *testing.T) {
	var target struct{ Name string }
	syntaxErr := json.Unmarshal([]byte("{not-json"), &target)
	if syntaxErr == nil {
		t.Fatal("expected json.Unmarshal to fail")
	}

	tests := []struct {
		name      string
		err       error
		forbidden []string
	}{
		{
			name:      "json syntax error",
			err:       syntaxErr,
			forbidden: []string{"invalid character", "not-json", "looking for beginning"},
		},
		{
			name: "raw detail-rich error",
			err: errors.New(`json: cannot unmarshal number into Go struct field LoginRequest.password of type string; ` +
				`validator: 'required' failed on field 'Password'`),
			forbidden: []string{"cannot unmarshal", "LoginRequest", "password", "Password", "validator", "required"},
		},
		{
			name: "nil error",
			err:  nil,
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			logs := captureLog(t)

			rec, aborted := serve(t, http.MethodPost, "/test", "", nil, func(c *gin.Context) {
				BindError(c, tc.err)
			})

			if rec.Code != http.StatusBadRequest {
				t.Errorf("status = %d, want %d", rec.Code, http.StatusBadRequest)
			}
			if !aborted {
				t.Errorf("context was not aborted")
			}
			assertJSONContentType(t, rec)

			body := rec.Body.String()
			if body != wantBindBody {
				t.Errorf("body = %s, want %s", body, wantBindBody)
			}
			for _, s := range tc.forbidden {
				if strings.Contains(body, s) {
					t.Errorf("bind response leaked raw error detail %q: %s", s, body)
				}
			}
			if logs.Len() != 0 {
				t.Errorf("bind error was logged: %q", logs.String())
			}
		})
	}
}

func TestBindErrorFromShouldBindJSON(t *testing.T) {
	logs := captureLog(t)

	rec, aborted := serve(
		t,
		http.MethodPost,
		"/test",
		`{"password": 12345}`,
		map[string]string{"Content-Type": "application/json"},
		func(c *gin.Context) {
			var req struct {
				Password string `json:"password"`
			}
			if err := c.ShouldBindJSON(&req); err != nil {
				BindError(c, err)
				return
			}
			c.JSON(http.StatusOK, gin.H{"bound": true})
		},
	)

	if rec.Code != http.StatusBadRequest {
		t.Errorf("status = %d, want %d (body=%s)", rec.Code, http.StatusBadRequest, rec.Body.String())
	}
	if !aborted {
		t.Errorf("context was not aborted")
	}
	assertJSONContentType(t, rec)

	body := rec.Body.String()
	if body != wantBindBody {
		t.Errorf("body = %s, want %s", body, wantBindBody)
	}
	for _, leak := range []string{"password", "cannot unmarshal", "Go struct", "unmarshal", "number"} {
		if strings.Contains(body, leak) {
			t.Errorf("bind response leaked raw error detail %q: %s", leak, body)
		}
	}
	if logs.Len() != 0 {
		t.Errorf("bind error was logged: %q", logs.String())
	}
}
