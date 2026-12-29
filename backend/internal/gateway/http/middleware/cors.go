package middleware

import (
	"net/http"
	"strings"
)

const (
	corsAllowMethods = "GET, POST, PATCH, PUT, DELETE, OPTIONS"
	corsAllowHeaders = "Authorization, Content-Type"
)

// CORS returns an http.Handler wrapper enforcing an exact-origin allowlist per
// design doc 01-foundation section 5. The allowlist is expected to be already
// normalized (lowercase scheme + host, default port stripped). Request origins
// are compared lowercased; the raw request Origin is echoed when allowed.
func CORS(allowedOrigins []string) func(http.Handler) http.Handler {
	allowed := make(map[string]struct{}, len(allowedOrigins))
	for _, origin := range allowedOrigins {
		allowed[origin] = struct{}{}
	}

	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			origin := r.Header.Get("Origin")
			if origin == "" {
				next.ServeHTTP(w, r)
				return
			}

			addVaryOrigin(w.Header())

			_, ok := allowed[strings.ToLower(origin)]
			if r.Method == http.MethodOptions && r.Header.Get("Access-Control-Request-Method") != "" {
				if ok {
					h := w.Header()
					h.Set("Access-Control-Allow-Origin", origin)
					h.Set("Access-Control-Allow-Methods", corsAllowMethods)
					h.Set("Access-Control-Allow-Headers", corsAllowHeaders)
				}
				w.WriteHeader(http.StatusNoContent)
				return
			}

			if ok {
				w.Header().Set("Access-Control-Allow-Origin", origin)
			}
			next.ServeHTTP(w, r)
		})
	}
}

// addVaryOrigin ensures the Vary header contains exactly one Origin token,
// preserving any other Vary values and collapsing duplicates.
func addVaryOrigin(h http.Header) {
	values := h.Values("Vary")
	tokens := make([]string, 0, len(values)+1)
	hasOrigin := false
	for _, value := range values {
		for _, part := range strings.Split(value, ",") {
			token := strings.TrimSpace(part)
			if token == "" {
				continue
			}
			if strings.EqualFold(token, "Origin") {
				if hasOrigin {
					continue
				}
				hasOrigin = true
				tokens = append(tokens, "Origin")
				continue
			}
			tokens = append(tokens, token)
		}
	}
	if !hasOrigin {
		tokens = append(tokens, "Origin")
	}
	h.Set("Vary", strings.Join(tokens, ", "))
}
