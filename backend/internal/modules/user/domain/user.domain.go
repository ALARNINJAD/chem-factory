package domain

import (
	"errors"
	"strings"
	"unicode/utf8"

	"chem-factory/pkg/apperr"
	"chem-factory/pkg/lang"
)

const (
	maxUsernameRunes = 50
	maxPasswordBytes = 72
	initialBalance   = 500
	initialLevel     = 1
)

type User struct {
	ID       uint   `json:"id,omitempty"`
	Username string `json:"username"`
	Password string `json:"password"`
	Balance  int    `json:"balance"`
	XP       int    `json:"xp"`
	Level    int    `json:"level"`
}

// ValidateUsername rejects usernames that are blank after trimming whitespace
// or longer than 50 runes. Stored usernames are never trimmed or normalized.
func ValidateUsername(username string) error {
	if strings.TrimSpace(username) == "" {
		return apperr.BadRequest(lang.ErrorInvalidUsername, lang.MessageInvalidUsername)
	}
	if utf8.RuneCountInString(username) > maxUsernameRunes {
		return apperr.BadRequest(lang.ErrorUsernameTooLong, lang.MessageUsernameTooLong)
	}
	return nil
}

// ValidatePassword rejects empty passwords and passwords longer than bcrypt's
// 72-byte limit.
func ValidatePassword(password string) error {
	if password == "" {
		return apperr.BadRequest(lang.ErrorInvalidPassword, lang.MessageInvalidPassword)
	}
	if len(password) > maxPasswordBytes {
		return apperr.BadRequest(lang.ErrorPasswordTooLong, lang.MessagePasswordTooLong)
	}
	return nil
}

// New initializes a user with a validated username, a non-empty password hash
// and the starting balance, XP and level. It leaves the receiver untouched on
// error.
func (user *User) New(username, passwordHash string) error {
	if err := ValidateUsername(username); err != nil {
		return err
	}
	if passwordHash == "" {
		return apperr.Internal(errors.New("user: password hash must not be empty"))
	}
	user.Username = username
	user.Password = passwordHash
	user.Balance = initialBalance
	user.XP = 0
	user.Level = initialLevel
	return nil
}

// GetXP adds xp to the user and levels up while the XP total reaches the next
// level threshold. Negative xp is an internal error (callers validate input)
// and leaves the user untouched.
func (user *User) GetXP(xp int) error {
	if xp < 0 {
		return apperr.Internal(errors.New("xp is negative"))
	}
	user.XP += xp
	for user.XP >= user.Level*1000 {
		user.XP -= user.Level * 1000
		user.Level++
	}
	return nil
}
