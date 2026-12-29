// Package hash wraps bcrypt password hashing and verification.
package hash

import (
	"errors"

	"chem-factory/pkg/apperr"

	"golang.org/x/crypto/bcrypt"
)

// ErrPasswordMismatch is returned by CheckPassword when the supplied password
// does not match the stored bcrypt hash. It is the only non-nil, non-internal
// result of CheckPassword; callers map it to their domain-specific error.
var ErrPasswordMismatch = errors.New("hash: password mismatch")

type Hash struct{ costOfHash int }

// New returns a Hash that generates hashes using the given bcrypt cost.
func New(costOfHash int) Hash { return Hash{costOfHash: costOfHash} }

// CheckPassword compares a plaintext password against a stored bcrypt hash.
// It returns nil on a match, ErrPasswordMismatch when the password does not
// match, and apperr.Internal for any other bcrypt failure (for example a
// corrupt or non-bcrypt stored hash). It does not enforce bcrypt's 72-byte
// password limit; callers validate password length before calling.
func (hash Hash) CheckPassword(password, hashedPassword string) error {
	err := bcrypt.CompareHashAndPassword([]byte(hashedPassword), []byte(password))
	if err == nil {
		return nil
	}
	if errors.Is(err, bcrypt.ErrMismatchedHashAndPassword) {
		return ErrPasswordMismatch
	}
	return apperr.Internal(err)
}

// HashPassword hashes a plaintext password with the configured bcrypt cost.
// Any failure (including a password longer than bcrypt's 72-byte limit or an
// invalid cost) is returned as apperr.Internal; callers are expected to
// validate input length before calling.
func (hash Hash) HashPassword(password string) (string, error) {
	hashedPassword, err := bcrypt.GenerateFromPassword([]byte(password), hash.costOfHash)
	if err != nil {
		return "", apperr.Internal(err)
	}
	return string(hashedPassword), nil
}
