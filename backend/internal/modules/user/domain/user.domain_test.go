package domain_test

import (
	"strings"
	"testing"

	"chem-factory/internal/modules/user/domain"
	"chem-factory/pkg/apperr"
	"chem-factory/pkg/lang"
)

func requireAppErr(t *testing.T, err error, wantKind apperr.Kind, wantName, wantMessage string) *apperr.Error {
	t.Helper()
	if err == nil {
		t.Fatalf("error = nil, want kind=%s name=%q", wantKind, wantName)
	}
	ae := apperr.From(err)
	if ae.Kind != wantKind || ae.Name != wantName || ae.Message != wantMessage {
		t.Fatalf("got (kind=%s name=%q message=%q), want (kind=%s name=%q message=%q)",
			ae.Kind, ae.Name, ae.Message, wantKind, wantName, wantMessage)
	}
	return ae
}

func TestValidateUsername(t *testing.T) {
	t.Parallel()

	valid := []struct {
		name     string
		username string
	}{
		{"single character", "a"},
		{"internal space allowed", "alice smith"},
		{"surrounding whitespace is not trimmed or rejected", "  alice  "},
		{"50 ASCII runes", strings.Repeat("a", 50)},
		{"50 multibyte runes", strings.Repeat("é", 50)},
		{"50 runes ending with whitespace", strings.Repeat("a", 49) + " "},
	}
	for _, tt := range valid {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			if err := domain.ValidateUsername(tt.username); err != nil {
				t.Fatalf("ValidateUsername(%q) error = %v, want nil", tt.username, err)
			}
		})
	}

	invalid := []struct {
		name     string
		username string
		wantName string
		wantMsg  string
	}{
		{"empty", "", lang.ErrorInvalidUsername, lang.MessageInvalidUsername},
		{"spaces only", "   ", lang.ErrorInvalidUsername, lang.MessageInvalidUsername},
		{"tabs and newlines only", "\t\n\r ", lang.ErrorInvalidUsername, lang.MessageInvalidUsername},
		{"unicode whitespace only", "\u00a0\u2003", lang.ErrorInvalidUsername, lang.MessageInvalidUsername},
		{"51 ASCII runes", strings.Repeat("a", 51), lang.ErrorUsernameTooLong, lang.MessageUsernameTooLong},
		{"51 multibyte runes", strings.Repeat("é", 51), lang.ErrorUsernameTooLong, lang.MessageUsernameTooLong},
		{"51 runes with leading whitespace", " " + strings.Repeat("a", 50), lang.ErrorUsernameTooLong, lang.MessageUsernameTooLong},
	}
	for _, tt := range invalid {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			err := domain.ValidateUsername(tt.username)
			requireAppErr(t, err, apperr.KindBadRequest, tt.wantName, tt.wantMsg)
		})
	}
}

func TestValidatePassword(t *testing.T) {
	t.Parallel()

	valid := []struct {
		name     string
		password string
	}{
		{"single character", "a"},
		{"whitespace only is not empty", "   "},
		{"72 ASCII bytes", strings.Repeat("a", 72)},
		{"72 multibyte bytes", strings.Repeat("é", 36)},
	}
	for _, tt := range valid {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			if err := domain.ValidatePassword(tt.password); err != nil {
				t.Fatalf("ValidatePassword(%q) error = %v, want nil", tt.password, err)
			}
		})
	}

	invalid := []struct {
		name     string
		password string
		wantName string
		wantMsg  string
	}{
		{"empty", "", lang.ErrorInvalidPassword, lang.MessageInvalidPassword},
		{"73 ASCII bytes", strings.Repeat("a", 73), lang.ErrorPasswordTooLong, lang.MessagePasswordTooLong},
		{"73 multibyte bytes", strings.Repeat("é", 36) + "a", lang.ErrorPasswordTooLong, lang.MessagePasswordTooLong},
		{"74 multibyte bytes", strings.Repeat("é", 37), lang.ErrorPasswordTooLong, lang.MessagePasswordTooLong},
	}
	for _, tt := range invalid {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			err := domain.ValidatePassword(tt.password)
			requireAppErr(t, err, apperr.KindBadRequest, tt.wantName, tt.wantMsg)
		})
	}
}

func TestUserNew(t *testing.T) {
	t.Parallel()

	t.Run("sets starts and keeps stored values verbatim", func(t *testing.T) {
		t.Parallel()
		var u domain.User
		if err := u.New("  alice  ", "$2a$10$hash"); err != nil {
			t.Fatalf("New() error = %v, want nil", err)
		}
		if u.ID != 0 {
			t.Errorf("ID = %d, want 0", u.ID)
		}
		if u.Username != "  alice  " {
			t.Errorf("Username = %q, want %q", u.Username, "  alice  ")
		}
		if u.Password != "$2a$10$hash" {
			t.Errorf("Password = %q, want %q", u.Password, "$2a$10$hash")
		}
		if u.Balance != 500 || u.XP != 0 || u.Level != 1 {
			t.Errorf("Balance/XP/Level = %d/%d/%d, want 500/0/1", u.Balance, u.XP, u.Level)
		}
	})

	invalid := []struct {
		name         string
		username     string
		passwordHash string
		wantKind     apperr.Kind
		wantName     string
		wantMsg      string
	}{
		{"empty username", "", "$2a$10$hash", apperr.KindBadRequest, lang.ErrorInvalidUsername, lang.MessageInvalidUsername},
		{"whitespace username", "   ", "$2a$10$hash", apperr.KindBadRequest, lang.ErrorInvalidUsername, lang.MessageInvalidUsername},
		{"51 rune username", strings.Repeat("é", 51), "$2a$10$hash", apperr.KindBadRequest, lang.ErrorUsernameTooLong, lang.MessageUsernameTooLong},
		{"empty hash", "alice", "", apperr.KindInternal, lang.ErrorUnexpected, lang.MessageUnexpected},
		{"username error wins over empty hash", "", "", apperr.KindBadRequest, lang.ErrorInvalidUsername, lang.MessageInvalidUsername},
	}
	for _, tt := range invalid {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			var u domain.User
			err := u.New(tt.username, tt.passwordHash)
			requireAppErr(t, err, tt.wantKind, tt.wantName, tt.wantMsg)
			if u != (domain.User{}) {
				t.Fatalf("user was mutated on error: %+v", u)
			}
		})
	}
}

func TestUserGetXP(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name      string
		startXP   int
		startLvl  int
		gain      int
		wantXP    int
		wantLevel int
	}{
		{"zero gain", 0, 1, 0, 0, 1},
		{"below threshold", 0, 1, 999, 999, 1},
		{"exact level-up resets xp", 0, 1, 1000, 0, 2},
		{"carry remainder into next level", 900, 1, 1200, 1100, 2},
		{"multiple level-ups", 0, 1, 3500, 500, 3},
		{"exact multi level-up", 0, 1, 3000, 0, 3},
		{"prior xp plus gain crosses one level", 900, 1, 1100, 1000, 2},
		{"large gain climbs many levels", 0, 1, 100000, 9000, 14},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			u := domain.User{XP: tt.startXP, Level: tt.startLvl}
			if err := u.GetXP(tt.gain); err != nil {
				t.Fatalf("GetXP(%d) error = %v, want nil", tt.gain, err)
			}
			if u.XP != tt.wantXP || u.Level != tt.wantLevel {
				t.Fatalf("XP/Level = %d/%d, want %d/%d", u.XP, u.Level, tt.wantXP, tt.wantLevel)
			}
		})
	}

	t.Run("negative xp is internal and leaves user untouched", func(t *testing.T) {
		t.Parallel()
		for _, gain := range []int{-1, -1000} {
			u := domain.User{XP: 100, Level: 2}
			err := u.GetXP(gain)
			requireAppErr(t, err, apperr.KindInternal, lang.ErrorUnexpected, lang.MessageUnexpected)
			if u.XP != 100 || u.Level != 2 {
				t.Fatalf("GetXP(%d) mutated user to XP/Level %d/%d, want 100/2", gain, u.XP, u.Level)
			}
		}
	})
}
