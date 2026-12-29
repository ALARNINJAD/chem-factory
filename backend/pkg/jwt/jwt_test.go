package jwt_test

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"strconv"
	"strings"
	"testing"
	"time"

	"chem-factory/pkg/apperr"
	"chem-factory/pkg/jwt"
	"chem-factory/pkg/lang"

	jwtlib "github.com/golang-jwt/jwt/v4"
)

const (
	testSecret  = "0123456789abcdef0123456789abcdef" // exactly 32 bytes
	otherSecret = "fedcba9876543210fedcba9876543210" // exactly 32 bytes
)

func newManager(t *testing.T, secret string) *jwt.Manager {
	t.Helper()
	m, err := jwt.NewManager(secret)
	if err != nil {
		t.Fatalf("NewManager() error = %v", err)
	}
	return m
}

func signWith(t *testing.T, method jwtlib.SigningMethod, key interface{}, claims jwtlib.MapClaims) string {
	t.Helper()
	signed, err := jwtlib.NewWithClaims(method, claims).SignedString(key)
	if err != nil {
		t.Fatalf("signing test token: %v", err)
	}
	return signed
}

func signHS256(t *testing.T, claims jwtlib.MapClaims) string {
	t.Helper()
	return signWith(t, jwtlib.SigningMethodHS256, []byte(testSecret), claims)
}

func validClaims() jwtlib.MapClaims {
	return jwtlib.MapClaims{
		"username": "alice",
		"user_id":  uint(42),
		"exp":      time.Now().Add(time.Hour).Unix(),
	}
}

func assertUnauthorized(t *testing.T, err error) {
	t.Helper()
	if err == nil {
		t.Fatal("error = nil, want unauthorized apperr")
	}
	if !apperr.Is(err, apperr.KindUnauthorized) {
		t.Errorf("apperr.Is(err, KindUnauthorized) = false; err = %v", err)
	}
	if got := apperr.KindOf(err); got != apperr.KindUnauthorized {
		t.Errorf("apperr.KindOf(err) = %v, want %v", got, apperr.KindUnauthorized)
	}
	var ae *apperr.Error
	if !errors.As(err, &ae) {
		t.Fatalf("error type = %T, want *apperr.Error", err)
	}
	if ae.Kind != apperr.KindUnauthorized {
		t.Errorf("ae.Kind = %v, want %v", ae.Kind, apperr.KindUnauthorized)
	}
	if ae.Name != lang.ErrorInvalidToken {
		t.Errorf("ae.Name = %q, want %q", ae.Name, lang.ErrorInvalidToken)
	}
	if ae.Message != lang.MessageInvalidToken {
		t.Errorf("ae.Message = %q, want %q", ae.Message, lang.MessageInvalidToken)
	}
	if ae.Cause == nil {
		t.Error("ae.Cause = nil, want a non-nil cause")
	}
}

func assertVerifyUnauthorized(t *testing.T, m *jwt.Manager, token string) {
	t.Helper()
	username, userID, err := m.Verify(token)
	if username != "" {
		t.Errorf("Verify() username = %q, want empty", username)
	}
	if userID != 0 {
		t.Errorf("Verify() userID = %d, want 0", userID)
	}
	assertUnauthorized(t, err)
}

func TestNewManager(t *testing.T) {
	tests := []struct {
		name    string
		secret  string
		wantErr bool
	}{
		{name: "empty secret", secret: "", wantErr: true},
		{name: "short secret", secret: "too-short", wantErr: true},
		{name: "31 bytes", secret: strings.Repeat("a", 31), wantErr: true},
		{name: "exactly 32 bytes", secret: strings.Repeat("a", 32), wantErr: false},
		{name: "longer than 32 bytes", secret: strings.Repeat("a", 64), wantErr: false},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			m, err := jwt.NewManager(tt.secret)
			if tt.wantErr {
				if err == nil {
					t.Fatal("NewManager() error = nil, want error")
				}
				if m != nil {
					t.Errorf("NewManager() manager = %v, want nil", m)
				}
				return
			}
			if err != nil {
				t.Fatalf("NewManager() error = %v, want nil", err)
			}
			if m == nil {
				t.Fatal("NewManager() manager = nil, want non-nil")
			}
		})
	}
}

func TestGenerateAndVerifyRoundTrip(t *testing.T) {
	if jwt.TokenTTL != time.Hour {
		t.Fatalf("TokenTTL = %v, want %v", jwt.TokenTTL, time.Hour)
	}
	m := newManager(t, testSecret)

	before := time.Now().Unix()
	token, err := m.Generate("alice", 42)
	after := time.Now().Unix()
	if err != nil {
		t.Fatalf("Generate() error = %v", err)
	}
	if token == "" {
		t.Fatal("Generate() token is empty")
	}
	if got := strings.Count(token, "."); got != 2 {
		t.Fatalf("Generate() token has %d dots, want 2", got)
	}

	username, userID, err := m.Verify(token)
	if err != nil {
		t.Fatalf("Verify() error = %v", err)
	}
	if username != "alice" {
		t.Errorf("Verify() username = %q, want %q", username, "alice")
	}
	if userID != 42 {
		t.Errorf("Verify() userID = %d, want 42", userID)
	}

	parsed, err := jwtlib.ParseWithClaims(
		token,
		jwtlib.MapClaims{},
		func(tok *jwtlib.Token) (interface{}, error) { return []byte(testSecret), nil },
		jwtlib.WithValidMethods([]string{jwtlib.SigningMethodHS256.Alg()}),
		jwtlib.WithJSONNumber(),
	)
	if err != nil {
		t.Fatalf("parsing generated token: %v", err)
	}
	if !parsed.Valid {
		t.Fatal("parsed token is not valid")
	}
	if got := parsed.Method.Alg(); got != "HS256" {
		t.Errorf("token alg = %q, want HS256", got)
	}
	if got := parsed.Header["alg"]; got != "HS256" {
		t.Errorf("token header alg = %v, want HS256", got)
	}

	claims, ok := parsed.Claims.(jwtlib.MapClaims)
	if !ok {
		t.Fatalf("parsed claims type = %T, want jwt.MapClaims", parsed.Claims)
	}
	if got := claims["username"]; got != "alice" {
		t.Errorf("username claim = %v, want %q", got, "alice")
	}
	userIDNumber, ok := claims["user_id"].(json.Number)
	if !ok {
		t.Fatalf("user_id claim type = %T, want json.Number", claims["user_id"])
	}
	if userIDNumber.String() != strconv.FormatUint(42, 10) {
		t.Errorf("user_id claim = %q, want %q", userIDNumber.String(), strconv.FormatUint(42, 10))
	}
	expNumber, ok := claims["exp"].(json.Number)
	if !ok {
		t.Fatalf("exp claim type = %T, want json.Number", claims["exp"])
	}
	exp, err := strconv.ParseInt(expNumber.String(), 10, 64)
	if err != nil {
		t.Fatalf("exp claim %q is not an integer: %v", expNumber.String(), err)
	}
	ttlSeconds := int64(jwt.TokenTTL / time.Second)
	if exp < before+ttlSeconds || exp > after+ttlSeconds {
		t.Errorf("exp claim = %d, want between %d and %d", exp, before+ttlSeconds, after+ttlSeconds)
	}
}

func TestGenerateFailureWithoutSecret(t *testing.T) {
	m := &jwt.Manager{}

	token, err := m.Generate("alice", 42)
	if token != "" {
		t.Errorf("Generate() token = %q, want empty", token)
	}
	if err == nil {
		t.Fatal("Generate() error = nil, want internal apperr")
	}
	if !apperr.Is(err, apperr.KindInternal) {
		t.Errorf("apperr.Is(err, KindInternal) = false; err = %v", err)
	}
	if got := apperr.KindOf(err); got != apperr.KindInternal {
		t.Errorf("apperr.KindOf(err) = %v, want %v", got, apperr.KindInternal)
	}
	var ae *apperr.Error
	if !errors.As(err, &ae) {
		t.Fatalf("error type = %T, want *apperr.Error", err)
	}
	if ae.Name != lang.ErrorUnexpected {
		t.Errorf("ae.Name = %q, want %q", ae.Name, lang.ErrorUnexpected)
	}
	if ae.Message != lang.MessageUnexpected {
		t.Errorf("ae.Message = %q, want %q", ae.Message, lang.MessageUnexpected)
	}
	if ae.Cause == nil {
		t.Error("ae.Cause = nil, want a non-nil cause")
	}
}

func TestVerifyWithoutSecret(t *testing.T) {
	m := &jwt.Manager{}
	assertVerifyUnauthorized(t, m, signHS256(t, validClaims()))
}

func TestVerifyRejectsWrongSecret(t *testing.T) {
	issuer := newManager(t, testSecret)
	verifier := newManager(t, otherSecret)

	token, err := issuer.Generate("alice", 42)
	if err != nil {
		t.Fatalf("Generate() error = %v", err)
	}
	assertVerifyUnauthorized(t, verifier, token)
}

func TestVerifyRejectsTamperedToken(t *testing.T) {
	m := newManager(t, testSecret)

	t.Run("payload modified", func(t *testing.T) {
		token := signHS256(t, validClaims())
		parts := strings.Split(token, ".")
		payload, err := base64.RawURLEncoding.DecodeString(parts[1])
		if err != nil {
			t.Fatalf("decoding payload: %v", err)
		}
		var claims map[string]interface{}
		if err := json.Unmarshal(payload, &claims); err != nil {
			t.Fatalf("unmarshalling payload: %v", err)
		}
		claims["username"] = "mallory"
		payload, err = json.Marshal(claims)
		if err != nil {
			t.Fatalf("marshalling payload: %v", err)
		}
		tampered := parts[0] + "." + base64.RawURLEncoding.EncodeToString(payload) + "." + parts[2]
		if tampered == token {
			t.Fatal("tampered token equals original token")
		}
		assertVerifyUnauthorized(t, m, tampered)
	})

	t.Run("signature modified", func(t *testing.T) {
		token := signHS256(t, validClaims())
		parts := strings.Split(token, ".")
		signature, err := base64.RawURLEncoding.DecodeString(parts[2])
		if err != nil {
			t.Fatalf("decoding signature: %v", err)
		}
		signature[0] ^= 0xff
		tampered := parts[0] + "." + parts[1] + "." + base64.RawURLEncoding.EncodeToString(signature)
		assertVerifyUnauthorized(t, m, tampered)
	})
}

func TestVerifyRejectsInvalidExp(t *testing.T) {
	m := newManager(t, testSecret)
	tests := []struct {
		name   string
		mutate func(claims jwtlib.MapClaims)
	}{
		{name: "missing", mutate: func(c jwtlib.MapClaims) { delete(c, "exp") }},
		{name: "non-numeric string", mutate: func(c jwtlib.MapClaims) { c["exp"] = "not-a-number" }},
		{name: "null", mutate: func(c jwtlib.MapClaims) { c["exp"] = nil }},
		{name: "bool", mutate: func(c jwtlib.MapClaims) { c["exp"] = true }},
		{name: "numeric string", mutate: func(c jwtlib.MapClaims) {
			c["exp"] = strconv.FormatInt(time.Now().Add(time.Hour).Unix(), 10)
		}},
		{name: "fractional", mutate: func(c jwtlib.MapClaims) { c["exp"] = json.RawMessage("4102444800.0") }},
		{name: "exponent notation", mutate: func(c jwtlib.MapClaims) { c["exp"] = json.RawMessage("4102444800e0") }},
		{name: "expired one hour ago", mutate: func(c jwtlib.MapClaims) { c["exp"] = time.Now().Add(-time.Hour).Unix() }},
		{name: "zero", mutate: func(c jwtlib.MapClaims) { c["exp"] = 0 }},
		{name: "negative", mutate: func(c jwtlib.MapClaims) { c["exp"] = -1 }},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			claims := validClaims()
			tt.mutate(claims)
			assertVerifyUnauthorized(t, m, signHS256(t, claims))
		})
	}
}

func TestVerifyRejectsWrongAlgorithm(t *testing.T) {
	m := newManager(t, testSecret)
	tests := []struct {
		name  string
		token func(t *testing.T) string
	}{
		{
			name: "HS512",
			token: func(t *testing.T) string {
				return signWith(t, jwtlib.SigningMethodHS512, []byte(testSecret), validClaims())
			},
		},
		{
			name: "HS384",
			token: func(t *testing.T) string {
				return signWith(t, jwtlib.SigningMethodHS384, []byte(testSecret), validClaims())
			},
		},
		{
			name: "none unsigned",
			token: func(t *testing.T) string {
				return signWith(t, jwtlib.SigningMethodNone, jwtlib.UnsafeAllowNoneSignatureType, validClaims())
			},
		},
		{
			name: "none forged with empty signature",
			token: func(t *testing.T) string {
				header := base64.RawURLEncoding.EncodeToString([]byte(`{"alg":"none","typ":"JWT"}`))
				payloadBytes, err := json.Marshal(validClaims())
				if err != nil {
					t.Fatalf("marshalling claims: %v", err)
				}
				payload := base64.RawURLEncoding.EncodeToString(payloadBytes)
				return header + "." + payload + "."
			},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			assertVerifyUnauthorized(t, m, tt.token(t))
		})
	}
}

func TestVerifyRejectsMalformedToken(t *testing.T) {
	m := newManager(t, testSecret)
	valid := signHS256(t, validClaims())
	tests := []struct {
		name  string
		token string
	}{
		{name: "not a jwt", token: "not-a-token"},
		{name: "two segments", token: "aaa.bbb"},
		{name: "four segments", token: "aaa.bbb.ccc.ddd"},
		{name: "invalid base64", token: "!!!.!!!.!!!"},
		{name: "bearer prefix", token: "Bearer " + valid},
		{name: "trailing space", token: valid + " "},
		{name: "trailing data", token: valid + ".extra"},
		{name: "only dots", token: ".."},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			assertVerifyUnauthorized(t, m, tt.token)
		})
	}
}

func TestVerifyRejectsEmptyToken(t *testing.T) {
	m := newManager(t, testSecret)
	assertVerifyUnauthorized(t, m, "")
}

func TestVerifyRejectsInvalidUserID(t *testing.T) {
	m := newManager(t, testSecret)
	tests := []struct {
		name   string
		mutate func(claims jwtlib.MapClaims)
	}{
		{name: "missing", mutate: func(c jwtlib.MapClaims) { delete(c, "user_id") }},
		{name: "null", mutate: func(c jwtlib.MapClaims) { c["user_id"] = nil }},
		{name: "zero", mutate: func(c jwtlib.MapClaims) { c["user_id"] = 0 }},
		{name: "negative", mutate: func(c jwtlib.MapClaims) { c["user_id"] = -1 }},
		{name: "fractional float", mutate: func(c jwtlib.MapClaims) { c["user_id"] = 1.5 }},
		{name: "integral float literal", mutate: func(c jwtlib.MapClaims) { c["user_id"] = json.RawMessage("42.0") }},
		{name: "exponent literal", mutate: func(c jwtlib.MapClaims) { c["user_id"] = json.RawMessage("1e3") }},
		{name: "string", mutate: func(c jwtlib.MapClaims) { c["user_id"] = "42" }},
		{name: "bool", mutate: func(c jwtlib.MapClaims) { c["user_id"] = true }},
		{name: "overflow", mutate: func(c jwtlib.MapClaims) { c["user_id"] = json.RawMessage("99999999999999999999") }},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			claims := validClaims()
			tt.mutate(claims)
			assertVerifyUnauthorized(t, m, signHS256(t, claims))
		})
	}
}

func TestVerifyRejectsInvalidUsername(t *testing.T) {
	m := newManager(t, testSecret)
	tests := []struct {
		name   string
		mutate func(claims jwtlib.MapClaims)
	}{
		{name: "missing", mutate: func(c jwtlib.MapClaims) { delete(c, "username") }},
		{name: "empty", mutate: func(c jwtlib.MapClaims) { c["username"] = "" }},
		{name: "number", mutate: func(c jwtlib.MapClaims) { c["username"] = 123 }},
		{name: "null", mutate: func(c jwtlib.MapClaims) { c["username"] = nil }},
		{name: "bool", mutate: func(c jwtlib.MapClaims) { c["username"] = true }},
		{name: "array", mutate: func(c jwtlib.MapClaims) { c["username"] = []string{"alice"} }},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			claims := validClaims()
			tt.mutate(claims)
			assertVerifyUnauthorized(t, m, signHS256(t, claims))
		})
	}
}
