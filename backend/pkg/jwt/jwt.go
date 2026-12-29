// Package jwt issues and verifies the application's HS256 bearer tokens.
// It is HTTP-free: it only deals with raw token strings and application errors.
package jwt

import (
	"encoding/json"
	"errors"
	"strconv"
	"time"

	"chem-factory/pkg/apperr"
	"chem-factory/pkg/lang"

	"github.com/golang-jwt/jwt/v4"
)

// TokenTTL is the lifetime of a generated token.
const TokenTTL = time.Hour

// minSecretLen is the minimum accepted HMAC secret length in bytes.
const minSecretLen = 32

// Generator issues signed tokens for an authenticated user.
type Generator interface {
	Generate(username string, userID uint) (string, error)
}

// Verifier validates a raw token and returns the identity it carries.
type Verifier interface {
	Verify(token string) (string, uint, error)
}

// Manager generates and verifies HS256 tokens with a shared secret.
type Manager struct {
	secret []byte
}

var (
	_ Generator = (*Manager)(nil)
	_ Verifier  = (*Manager)(nil)
)

// NewManager returns a Manager that uses secret as the HS256 signing key.
// It returns an error when secret is shorter than 32 bytes.
func NewManager(secret string) (*Manager, error) {
	if len(secret) < minSecretLen {
		return nil, errors.New("jwt: secret must be at least 32 bytes")
	}
	return &Manager{secret: []byte(secret)}, nil
}

func (m *Manager) hasSecret() bool {
	return m != nil && len(m.secret) >= minSecretLen
}

func invalidToken(cause error) error {
	return apperr.Unauthorized(lang.ErrorInvalidToken, lang.MessageInvalidToken, cause)
}

// Generate signs a new HS256 token carrying username and userID, valid for TokenTTL.
func (m *Manager) Generate(username string, userID uint) (string, error) {
	if !m.hasSecret() {
		return "", apperr.Internal(errors.New("jwt: manager is not initialized"))
	}

	token := jwt.NewWithClaims(jwt.SigningMethodHS256, jwt.MapClaims{
		"username": username,
		"user_id":  userID,
		"exp":      time.Now().Add(TokenTTL).Unix(),
	})
	signed, err := token.SignedString(m.secret)
	if err != nil {
		return "", apperr.Internal(err)
	}
	return signed, nil
}

// Verify validates token and returns the username and user id it carries.
// Every failure is an Unauthorized application error.
func (m *Manager) Verify(token string) (string, uint, error) {
	if !m.hasSecret() {
		return "", 0, invalidToken(errors.New("jwt: manager is not initialized"))
	}

	parsed, err := jwt.ParseWithClaims(
		token,
		jwt.MapClaims{},
		func(token *jwt.Token) (interface{}, error) {
			if token.Method.Alg() != jwt.SigningMethodHS256.Alg() {
				return nil, errors.New("jwt: unexpected signing method")
			}
			return m.secret, nil
		},
		jwt.WithValidMethods([]string{jwt.SigningMethodHS256.Alg()}),
		jwt.WithJSONNumber(),
	)
	if err != nil {
		return "", 0, invalidToken(err)
	}
	if parsed == nil || !parsed.Valid {
		return "", 0, invalidToken(errors.New("jwt: parsed token is not valid"))
	}

	claims, ok := parsed.Claims.(jwt.MapClaims)
	if !ok {
		return "", 0, invalidToken(errors.New("jwt: parsed token claims are not jwt.MapClaims"))
	}

	// golang-jwt v4.5.2 has no WithExpirationRequired and MapClaims.Valid treats
	// exp as optional, so require and validate it explicitly here.
	rawExp, ok := claims["exp"]
	if !ok {
		return "", 0, invalidToken(errors.New("jwt: exp claim is required"))
	}
	expNumber, ok := rawExp.(json.Number)
	if !ok {
		return "", 0, invalidToken(errors.New("jwt: exp claim must be a number"))
	}
	if _, err := strconv.ParseInt(expNumber.String(), 10, 64); err != nil {
		return "", 0, invalidToken(errors.New("jwt: exp claim must be an integer"))
	}
	if !claims.VerifyExpiresAt(time.Now().Unix(), true) {
		return "", 0, invalidToken(errors.New("jwt: token is expired"))
	}

	rawUserID, ok := claims["user_id"]
	if !ok {
		return "", 0, invalidToken(errors.New("jwt: user_id claim is required"))
	}
	userIDNumber, ok := rawUserID.(json.Number)
	if !ok {
		return "", 0, invalidToken(errors.New("jwt: user_id claim must be a number"))
	}
	userID, err := strconv.ParseUint(userIDNumber.String(), 10, strconv.IntSize)
	if err != nil || userID == 0 {
		return "", 0, invalidToken(errors.New("jwt: user_id claim must be a positive integer"))
	}

	username, ok := claims["username"].(string)
	if !ok || username == "" {
		return "", 0, invalidToken(errors.New("jwt: username claim must be a non-empty string"))
	}

	return username, uint(userID), nil
}
