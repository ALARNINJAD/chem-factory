package hash_test

import (
	"errors"
	"strings"
	"testing"

	"chem-factory/pkg/apperr"
	"chem-factory/pkg/hash"
	"chem-factory/pkg/lang"

	"golang.org/x/crypto/bcrypt"
)

const testPassword = "correct horse battery staple"

func TestHashPasswordRoundtrip(t *testing.T) {
	t.Parallel()

	h := hash.New(bcrypt.MinCost)
	hashed, err := h.HashPassword(testPassword)
	if err != nil {
		t.Fatalf("HashPassword() error = %v, want nil", err)
	}
	if hashed == "" {
		t.Fatal("HashPassword() returned empty hash")
	}
	if hashed == testPassword {
		t.Fatal("HashPassword() returned the plaintext password")
	}

	cost, err := bcrypt.Cost([]byte(hashed))
	if err != nil {
		t.Fatalf("bcrypt.Cost(hashed) error = %v", err)
	}
	if cost != bcrypt.MinCost {
		t.Fatalf("bcrypt cost = %d, want %d", cost, bcrypt.MinCost)
	}

	if err := h.CheckPassword(testPassword, hashed); err != nil {
		t.Fatalf("CheckPassword(correct) error = %v, want nil", err)
	}
}

func TestNewRespectsCost(t *testing.T) {
	t.Parallel()

	const cost = 10
	h := hash.New(cost)
	hashed, err := h.HashPassword("another-password")
	if err != nil {
		t.Fatalf("HashPassword() error = %v, want nil", err)
	}

	got, err := bcrypt.Cost([]byte(hashed))
	if err != nil {
		t.Fatalf("bcrypt.Cost() error = %v", err)
	}
	if got != cost {
		t.Fatalf("bcrypt cost = %d, want %d", got, cost)
	}
}

func TestHashPasswordProducesUniqueSalts(t *testing.T) {
	t.Parallel()

	h := hash.New(bcrypt.MinCost)
	first, err := h.HashPassword(testPassword)
	if err != nil {
		t.Fatalf("first HashPassword() error = %v", err)
	}
	second, err := h.HashPassword(testPassword)
	if err != nil {
		t.Fatalf("second HashPassword() error = %v", err)
	}

	if first == second {
		t.Fatal("two hashes of the same password are identical; expected distinct salts")
	}
	if err := h.CheckPassword(testPassword, first); err != nil {
		t.Fatalf("CheckPassword(first) error = %v, want nil", err)
	}
	if err := h.CheckPassword(testPassword, second); err != nil {
		t.Fatalf("CheckPassword(second) error = %v, want nil", err)
	}
}

func TestCheckPasswordMismatchReturnsSentinel(t *testing.T) {
	t.Parallel()

	h := hash.New(bcrypt.MinCost)
	hashed, err := h.HashPassword(testPassword)
	if err != nil {
		t.Fatalf("HashPassword() error = %v, want nil", err)
	}

	err = h.CheckPassword("wrong password", hashed)
	if err == nil {
		t.Fatal("CheckPassword(wrong) error = nil, want ErrPasswordMismatch")
	}
	if err != hash.ErrPasswordMismatch {
		t.Fatalf("CheckPassword(wrong) error = %v (%T), want sentinel %v", err, err, hash.ErrPasswordMismatch)
	}
	if !errors.Is(err, hash.ErrPasswordMismatch) {
		t.Fatal("errors.Is(err, ErrPasswordMismatch) = false, want true")
	}

	// The mismatch sentinel is not an *apperr.Error; callers map it to their
	// own domain error.
	var ae *apperr.Error
	if errors.As(err, &ae) {
		t.Fatalf("mismatch error must not be *apperr.Error, got %+v", ae)
	}
}

func TestCheckPasswordCorruptHashReturnsInternal(t *testing.T) {
	t.Parallel()

	h := hash.New(bcrypt.MinCost)
	corruptHashes := []struct {
		name string
		hash string
	}{
		{"empty", ""},
		{"not bcrypt", "not-a-bcrypt-hash"},
		{"truncated bcrypt", "$2a$10$short"},
		{"wrong length", "$2a$10$" + strings.Repeat("a", 10)},
	}

	for _, tc := range corruptHashes {
		tc := tc
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			err := h.CheckPassword(testPassword, tc.hash)
			if err == nil {
				t.Fatal("CheckPassword(corrupt hash) error = nil, want internal error")
			}
			if errors.Is(err, hash.ErrPasswordMismatch) {
				t.Fatal("CheckPassword(corrupt hash) returned ErrPasswordMismatch, want internal error")
			}

			var ae *apperr.Error
			if !errors.As(err, &ae) {
				t.Fatalf("CheckPassword(corrupt hash) error = %v (%T), want *apperr.Error", err, err)
			}
			if ae.Kind != apperr.KindInternal {
				t.Errorf("Kind = %v, want %v", ae.Kind, apperr.KindInternal)
			}
			if ae.Name != lang.ErrorUnexpected {
				t.Errorf("Name = %q, want %q", ae.Name, lang.ErrorUnexpected)
			}
			if ae.Message != lang.MessageUnexpected {
				t.Errorf("Message = %q, want %q", ae.Message, lang.MessageUnexpected)
			}
			if ae.Cause == nil {
				t.Error("Cause = nil, want underlying bcrypt error")
			}
			if got := apperr.KindOf(err); got != apperr.KindInternal {
				t.Errorf("apperr.KindOf(err) = %v, want %v", got, apperr.KindInternal)
			}
		})
	}
}

func TestHashPasswordTooLongReturnsInternal(t *testing.T) {
	t.Parallel()

	h := hash.New(bcrypt.MinCost)

	// 72 bytes is bcrypt's maximum accepted password length.
	maxLen := strings.Repeat("a", 72)
	hashed, err := h.HashPassword(maxLen)
	if err != nil {
		t.Fatalf("HashPassword(72 bytes) error = %v, want nil", err)
	}
	if err := h.CheckPassword(maxLen, hashed); err != nil {
		t.Fatalf("CheckPassword(72 bytes) error = %v, want nil", err)
	}

	// >72 bytes: usecases reject this earlier with a 400 validation error; if
	// it reaches HashPassword anyway, bcrypt fails and we surface Internal.
	tooLong := strings.Repeat("a", 73)
	hashed, err = h.HashPassword(tooLong)
	if err == nil {
		t.Fatal("HashPassword(73 bytes) error = nil, want internal error")
	}
	if hashed != "" {
		t.Errorf("HashPassword(73 bytes) hash = %q, want empty string", hashed)
	}
	if !errors.Is(err, bcrypt.ErrPasswordTooLong) {
		t.Errorf("errors.Is(err, bcrypt.ErrPasswordTooLong) = false; err = %v", err)
	}

	var ae *apperr.Error
	if !errors.As(err, &ae) {
		t.Fatalf("HashPassword(73 bytes) error = %v (%T), want *apperr.Error", err, err)
	}
	if ae.Kind != apperr.KindInternal {
		t.Errorf("Kind = %v, want %v", ae.Kind, apperr.KindInternal)
	}
	if ae.Name != lang.ErrorUnexpected {
		t.Errorf("Name = %q, want %q", ae.Name, lang.ErrorUnexpected)
	}
	if ae.Message != lang.MessageUnexpected {
		t.Errorf("Message = %q, want %q", ae.Message, lang.MessageUnexpected)
	}
	if ae.Cause == nil {
		t.Error("Cause = nil, want underlying bcrypt error")
	}
}

func TestHashPasswordInvalidCostReturnsInternal(t *testing.T) {
	t.Parallel()

	h := hash.New(bcrypt.MaxCost + 1)
	hashed, err := h.HashPassword(testPassword)
	if err == nil {
		t.Fatal("HashPassword(invalid cost) error = nil, want internal error")
	}
	if hashed != "" {
		t.Errorf("HashPassword(invalid cost) hash = %q, want empty string", hashed)
	}

	var ae *apperr.Error
	if !errors.As(err, &ae) {
		t.Fatalf("HashPassword(invalid cost) error = %v (%T), want *apperr.Error", err, err)
	}
	if ae.Kind != apperr.KindInternal {
		t.Errorf("Kind = %v, want %v", ae.Kind, apperr.KindInternal)
	}
	if ae.Name != lang.ErrorUnexpected {
		t.Errorf("Name = %q, want %q", ae.Name, lang.ErrorUnexpected)
	}
	if ae.Cause == nil {
		t.Error("Cause = nil, want underlying bcrypt cost error")
	}
}
