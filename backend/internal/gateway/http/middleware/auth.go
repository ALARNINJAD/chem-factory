package middleware

import (
	"errors"
	"strings"

	"github.com/gin-gonic/gin"

	"chem-factory/internal/gateway/http/respond"
	"chem-factory/pkg/apperr"
	"chem-factory/pkg/jwt"
	"chem-factory/pkg/lang"
)

const authorizationHeader = "Authorization"

// Sentinel causes attached to gateway-level 401 errors. They are only ever
// attached to the server-side apperr cause and never written to the client.
var (
	errMultipleAuthorization = errors.New("multiple Authorization headers")
	errMalformedBearer       = errors.New("malformed Authorization header")
	errEmptyIdentity         = errors.New("token verifier returned an empty identity")
)

// parseBearer parses the value of an Authorization header.
//
// The accepted wire grammar is exactly "Bearer <token>" (design doc 01,
// section 6): the scheme is matched case-insensitively and followed by a single
// ASCII space (0x20); the token must be non-empty and must not contain a
// space, tab, CR or LF. Leading or trailing whitespace and any other scheme
// are rejected.
func parseBearer(header string) (token string, ok bool) {
	scheme, rest, found := strings.Cut(header, " ")
	if !found || !strings.EqualFold(scheme, "Bearer") {
		return "", false
	}
	if rest == "" || strings.ContainsAny(rest, " \t\r\n") {
		return "", false
	}
	return rest, true
}

// Auth returns a middleware that authenticates requests carrying a valid
// "Authorization: Bearer <token>" header.
//
// Missing credentials yield 401 "missing token"; a duplicated header,
// malformed header value, or a token rejected by verifier (or carrying an
// empty username / zero user id) yields the same uniform 401 "invalid token".
// On success it stores "user_id" (uint) and "username" (string) in the Gin
// context and continues the chain.
func Auth(verifier jwt.Verifier) gin.HandlerFunc {
	return func(c *gin.Context) {
		// Duplicate Authorization headers are always invalid, even when the
		// first value is empty (design doc 01, section 6), so inspect all
		// values before deciding the header is missing.
		values := c.Request.Header.Values(authorizationHeader)
		if len(values) > 1 {
			respond.Error(c, apperr.Unauthorized(lang.ErrorInvalidToken, lang.MessageInvalidToken, errMultipleAuthorization))
			return
		}

		header := ""
		if len(values) == 1 {
			header = values[0]
		}
		if header == "" {
			respond.Error(c, apperr.Unauthorized(lang.ErrorMissingToken, lang.MessageMissingToken))
			return
		}

		token, ok := parseBearer(header)
		if !ok {
			respond.Error(c, apperr.Unauthorized(lang.ErrorInvalidToken, lang.MessageInvalidToken, errMalformedBearer))
			return
		}

		username, userID, err := verifier.Verify(token)
		if err != nil || userID == 0 || username == "" {
			cause := err
			if cause == nil {
				cause = errEmptyIdentity
			}
			respond.Error(c, apperr.Unauthorized(lang.ErrorInvalidToken, lang.MessageInvalidToken, cause))
			return
		}

		c.Set("user_id", userID)
		c.Set("username", username)
		c.Next()
	}
}
