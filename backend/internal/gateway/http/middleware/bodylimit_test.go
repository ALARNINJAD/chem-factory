package middleware

import (
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func init() {
	gin.SetMode(gin.TestMode)
}

func TestBodyLimitRead(t *testing.T) {
	const limit = 64

	tests := []struct {
		name       string
		payload    string
		wantStatus int
		wantErr    bool
		wantLen    int
	}{
		{name: "empty body passes", payload: "", wantStatus: http.StatusOK, wantLen: 0},
		{name: "under limit passes", payload: strings.Repeat("a", 10), wantStatus: http.StatusOK, wantLen: 10},
		{name: "exact limit passes", payload: strings.Repeat("b", limit), wantStatus: http.StatusOK, wantLen: limit},
		{name: "over limit fails on read", payload: strings.Repeat("c", limit+1), wantStatus: http.StatusRequestEntityTooLarge, wantErr: true, wantLen: limit},
		{name: "far over limit fails on read", payload: strings.Repeat("d", limit*4), wantStatus: http.StatusRequestEntityTooLarge, wantErr: true, wantLen: limit},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			var readErr error
			var readLen int

			router := gin.New()
			router.Use(BodyLimit(limit))
			router.POST("/upload", func(c *gin.Context) {
				b, err := io.ReadAll(c.Request.Body)
				readErr = err
				readLen = len(b)
				if err != nil {
					c.Status(http.StatusRequestEntityTooLarge)
					return
				}
				c.Status(http.StatusOK)
			})

			req := httptest.NewRequest(http.MethodPost, "/upload", strings.NewReader(tc.payload))
			rec := httptest.NewRecorder()
			router.ServeHTTP(rec, req)

			if rec.Code != tc.wantStatus {
				t.Errorf("status = %d, want %d", rec.Code, tc.wantStatus)
			}
			if got := readErr != nil; got != tc.wantErr {
				t.Errorf("read error present = %v (%v), want %v", got, readErr, tc.wantErr)
			}
			if tc.wantErr {
				var maxErr *http.MaxBytesError
				if !errors.As(readErr, &maxErr) {
					t.Errorf("read error = %T (%v), want *http.MaxBytesError", readErr, readErr)
				}
				if maxErr != nil && maxErr.Limit != limit {
					t.Errorf("MaxBytesError.Limit = %d, want %d", maxErr.Limit, limit)
				}
			}
			if readLen != tc.wantLen {
				t.Errorf("bytes read before failure = %d, want %d", readLen, tc.wantLen)
			}
		})
	}
}

func TestBodyLimitShouldBindJSON(t *testing.T) {
	const limit = 128

	type bindPayload struct {
		Data string `json:"data"`
	}
	makeJSON := func(dataLen int) string {
		return fmt.Sprintf(`{"data":"%s"}`, strings.Repeat("x", dataLen))
	}

	// `{"data":"` is 9 bytes and `"}` is 2 bytes.
	const jsonOverhead = len(`{"data":""}`)
	tests := []struct {
		name       string
		dataLen    int
		wantStatus int
		wantErr    bool
	}{
		{name: "under limit binds", dataLen: 50, wantStatus: http.StatusOK},
		{name: "exact limit binds", dataLen: limit - jsonOverhead, wantStatus: http.StatusOK},
		{name: "over limit fails binding", dataLen: limit - jsonOverhead + 1, wantStatus: http.StatusBadRequest, wantErr: true},
		{name: "far over limit fails binding", dataLen: limit * 2, wantStatus: http.StatusBadRequest, wantErr: true},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			body := makeJSON(tc.dataLen)
			var bindErr error
			var got bindPayload

			router := gin.New()
			router.Use(BodyLimit(limit))
			router.POST("/bind", func(c *gin.Context) {
				if err := c.ShouldBindJSON(&got); err != nil {
					bindErr = err
					c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request body"})
					return
				}
				c.JSON(http.StatusOK, gin.H{"data": got.Data})
			})

			req := httptest.NewRequest(http.MethodPost, "/bind", strings.NewReader(body))
			req.Header.Set("Content-Type", "application/json")
			rec := httptest.NewRecorder()
			router.ServeHTTP(rec, req)

			if rec.Code != tc.wantStatus {
				t.Errorf("status = %d, want %d (body=%s)", rec.Code, tc.wantStatus, rec.Body.String())
			}
			if gotErr := bindErr != nil; gotErr != tc.wantErr {
				t.Errorf("bind error present = %v (%v), want %v", gotErr, bindErr, tc.wantErr)
			}
			if tc.wantErr {
				var maxErr *http.MaxBytesError
				if !errors.As(bindErr, &maxErr) {
					t.Errorf("bind error = %T (%v), want *http.MaxBytesError", bindErr, bindErr)
				}
				if strings.Contains(rec.Body.String(), strings.Repeat("x", 16)) {
					t.Errorf("error response leaked request payload: %s", rec.Body.String())
				}
				return
			}
			if len(got.Data) != tc.dataLen {
				t.Errorf("bound data length = %d, want %d", len(got.Data), tc.dataLen)
			}
		})
	}
}

func TestBodyLimitNilBody(t *testing.T) {
	called := false
	bodyNil := false

	router := gin.New()
	router.Use(BodyLimit(16))
	router.GET("/nil", func(c *gin.Context) {
		called = true
		bodyNil = c.Request.Body == nil
		c.Status(http.StatusOK)
	})

	req := httptest.NewRequest(http.MethodGet, "/nil", nil)
	req.Body = nil
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)

	if !called {
		t.Fatalf("next handler was not called")
	}
	if !bodyNil {
		t.Errorf("nil request body was replaced")
	}
	if rec.Code != http.StatusOK {
		t.Errorf("status = %d, want 200", rec.Code)
	}
}

func TestBodyLimitWrapsNonNilBody(t *testing.T) {
	payload := "small"
	req := httptest.NewRequest(http.MethodPost, "/wrap", strings.NewReader(payload))
	originalBody := req.Body

	called := false
	bodyReplaced := false
	var got string

	router := gin.New()
	router.Use(BodyLimit(16))
	router.POST("/wrap", func(c *gin.Context) {
		called = true
		bodyReplaced = c.Request.Body != originalBody
		b, _ := io.ReadAll(c.Request.Body)
		got = string(b)
		c.Status(http.StatusOK)
	})

	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)

	if !called {
		t.Fatalf("next handler was not called")
	}
	if !bodyReplaced {
		t.Errorf("request body was not wrapped")
	}
	if got != payload {
		t.Errorf("body read through wrapper = %q, want %q", got, payload)
	}
	if rec.Code != http.StatusOK {
		t.Errorf("status = %d, want 200", rec.Code)
	}
}
