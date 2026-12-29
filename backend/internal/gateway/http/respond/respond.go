// Package respond is the HTTP boundary error responder: the only place that
// maps apperr.Kind to HTTP status codes and writes error envelopes.
package respond

import (
	"log"
	"net/http"

	"github.com/gin-gonic/gin"

	"chem-factory/pkg/apperr"
	"chem-factory/pkg/lang"
)

// ErrorBody is the single JSON error envelope written by respond.
type ErrorBody struct {
	Error   string `json:"error"`
	Message string `json:"message,omitempty"`
}

// StatusFor returns the HTTP status code for an application error kind.
// KindInternal and unknown kinds map to 500.
func StatusFor(kind apperr.Kind) int {
	switch kind {
	case apperr.KindBadRequest:
		return http.StatusBadRequest
	case apperr.KindUnauthorized:
		return http.StatusUnauthorized
	case apperr.KindForbidden:
		return http.StatusForbidden
	case apperr.KindNotFound:
		return http.StatusNotFound
	case apperr.KindConflict:
		return http.StatusConflict
	default:
		return http.StatusInternalServerError
	}
}

// Error writes the error response for err and aborts the request chain.
// A nil err is a no-op. Unexpected failures (KindInternal, unknown kinds, or
// 4xx errors with an empty Name) respond 500 with a generic envelope and log
// exactly one server-side line; 4xx errors are written from Name/Message and
// are not logged.
func Error(c *gin.Context, err error) {
	if err == nil {
		return
	}

	ae := apperr.From(err)
	status := http.StatusInternalServerError
	if ae != nil {
		status = StatusFor(ae.Kind)
	}

	if ae == nil || ae.Kind == apperr.KindInternal || status == http.StatusInternalServerError || ae.Name == "" {
		log.Printf("http 500 %s %s: %v", c.Request.Method, c.Request.URL.Path, err)
		c.AbortWithStatusJSON(http.StatusInternalServerError, ErrorBody{
			Error:   lang.ErrorUnexpected,
			Message: lang.MessageUnexpected,
		})
		return
	}

	c.AbortWithStatusJSON(status, ErrorBody{
		Error:   ae.Name,
		Message: ae.Message,
	})
}

// BindError writes a generic 400 response for request binding failures and
// aborts the request chain. The raw binding error is never logged or echoed.
func BindError(c *gin.Context, err error) {
	c.AbortWithStatusJSON(http.StatusBadRequest, ErrorBody{
		Error:   lang.ErrorInvalidBody,
		Message: lang.MessageInvalidBody,
	})
}
