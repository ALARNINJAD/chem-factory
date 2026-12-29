package usecase_test

import (
	"context"
	"errors"
	"strings"
	"testing"

	"chem-factory/internal/modules/auth/core/dto"
	"chem-factory/internal/modules/auth/core/usecase"
	"chem-factory/internal/modules/user/domain"
	"chem-factory/pkg/apperr"
	"chem-factory/pkg/hash"
	"chem-factory/pkg/lang"

	"golang.org/x/crypto/bcrypt"
)

const (
	testUsername = "alice"
	testPassword = "correct horse battery staple"
)

// stubUserRepo is a configurable port.UserRepository fake that records calls.
type stubUserRepo struct {
	findID    uint
	findHash  string
	findErr   error
	addErr    error
	findCalls int
	addCalls  int
	findUser  string
	addedUser domain.User
}

func (s *stubUserRepo) FindCredentialsByUsername(_ context.Context, username string) (uint, string, error) {
	s.findCalls++
	s.findUser = username
	return s.findID, s.findHash, s.findErr
}

func (s *stubUserRepo) Add(_ context.Context, user domain.User) error {
	s.addCalls++
	s.addedUser = user
	return s.addErr
}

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

func mustBcryptHash(t *testing.T, password string) string {
	t.Helper()
	h, err := hash.New(10).HashPassword(password)
	if err != nil {
		t.Fatalf("HashPassword() error = %v", err)
	}
	return h
}

// validationCases covers every pure input validation rule, including the
// precedence between username and password checks.
func validationCases() []struct {
	name     string
	username string
	password string
	wantName string
	wantMsg  string
} {
	return []struct {
		name     string
		username string
		password string
		wantName string
		wantMsg  string
	}{
		{"empty username", "", testPassword, lang.ErrorInvalidUsername, lang.MessageInvalidUsername},
		{"whitespace username", " \t\n ", testPassword, lang.ErrorInvalidUsername, lang.MessageInvalidUsername},
		{"51 rune username", strings.Repeat("é", 51), testPassword, lang.ErrorUsernameTooLong, lang.MessageUsernameTooLong},
		{"empty password", testUsername, "", lang.ErrorInvalidPassword, lang.MessageInvalidPassword},
		{"73 byte password", testUsername, strings.Repeat("a", 73), lang.ErrorPasswordTooLong, lang.MessagePasswordTooLong},
		{"username checked before password", "", "", lang.ErrorInvalidUsername, lang.MessageInvalidUsername},
		{"long username checked before empty password", strings.Repeat("a", 51), "", lang.ErrorUsernameTooLong, lang.MessageUsernameTooLong},
	}
}

func TestRegisterSuccessHashesPasswordAndSkipsPreCheck(t *testing.T) {
	t.Parallel()

	repo := &stubUserRepo{}
	uc := usecase.NewAuthUsecase(repo)

	resp, err := uc.Register(context.Background(), dto.RegisterRequest{Username: testUsername, Password: testPassword})
	if err != nil {
		t.Fatalf("Register() error = %v, want nil", err)
	}
	if resp.Message != lang.MessageRegisterSuccessfully {
		t.Errorf("message = %q, want %q", resp.Message, lang.MessageRegisterSuccessfully)
	}
	if repo.findCalls != 0 {
		t.Errorf("FindCredentialsByUsername calls = %d, want 0 (no pre-check)", repo.findCalls)
	}
	if repo.addCalls != 1 {
		t.Fatalf("Add calls = %d, want 1", repo.addCalls)
	}

	added := repo.addedUser
	if added.Username != testUsername || added.ID != 0 {
		t.Errorf("stored ID/Username = %d/%q, want 0/%q", added.ID, added.Username, testUsername)
	}
	if added.Balance != 500 || added.XP != 0 || added.Level != 1 {
		t.Errorf("stored Balance/XP/Level = %d/%d/%d, want 500/0/1", added.Balance, added.XP, added.Level)
	}
	if added.Password == testPassword {
		t.Fatal("stored password is plaintext, want bcrypt hash")
	}
	cost, err := bcrypt.Cost([]byte(added.Password))
	if err != nil {
		t.Fatalf("stored password is not a bcrypt hash: %v", err)
	}
	if cost != 10 {
		t.Errorf("bcrypt cost = %d, want 10", cost)
	}
	if err := bcrypt.CompareHashAndPassword([]byte(added.Password), []byte(testPassword)); err != nil {
		t.Errorf("stored hash does not match password: %v", err)
	}
}

func TestRegisterAcceptsBoundaryInput(t *testing.T) {
	t.Parallel()

	repo := &stubUserRepo{}
	uc := usecase.NewAuthUsecase(repo)

	// 50 multibyte runes (100 bytes) and a 72-byte password are both allowed.
	username := strings.Repeat("é", 50)
	password := strings.Repeat("p", 72)
	if _, err := uc.Register(context.Background(), dto.RegisterRequest{Username: username, Password: password}); err != nil {
		t.Fatalf("Register() error = %v, want nil", err)
	}
	if repo.addCalls != 1 {
		t.Fatalf("Add calls = %d, want 1", repo.addCalls)
	}
	if repo.addedUser.Username != username {
		t.Errorf("stored username = %q, want %q", repo.addedUser.Username, username)
	}
	if err := bcrypt.CompareHashAndPassword([]byte(repo.addedUser.Password), []byte(password)); err != nil {
		t.Errorf("stored hash does not match 72-byte password: %v", err)
	}
}

func TestRegisterValidationRunsBeforeRepo(t *testing.T) {
	t.Parallel()

	for _, tt := range validationCases() {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			repo := &stubUserRepo{}
			uc := usecase.NewAuthUsecase(repo)

			_, err := uc.Register(context.Background(), dto.RegisterRequest{Username: tt.username, Password: tt.password})
			requireAppErr(t, err, apperr.KindBadRequest, tt.wantName, tt.wantMsg)
			if repo.findCalls != 0 || repo.addCalls != 0 {
				t.Fatalf("repo calls = find:%d add:%d, want 0/0", repo.findCalls, repo.addCalls)
			}
		})
	}
}

func TestRegisterPropagatesRepoErrorsUnchanged(t *testing.T) {
	t.Parallel()

	dupErr := apperr.Forbidden(lang.ErrorUserAlreadyExists, lang.MessageUserAlreadyExists, errors.New("UNIQUE constraint failed: users.username"))
	internalErr := apperr.Internal(errors.New("db down"))
	rawErr := errors.New("boom")

	tests := []struct {
		name     string
		repoErr  error
		wantKind apperr.Kind
		wantName string
		wantMsg  string
	}{
		{"duplicate username stays forbidden", dupErr, apperr.KindForbidden, lang.ErrorUserAlreadyExists, lang.MessageUserAlreadyExists},
		{"internal error propagates", internalErr, apperr.KindInternal, lang.ErrorUnexpected, lang.MessageUnexpected},
		{"raw error propagates unchanged", rawErr, apperr.KindInternal, lang.ErrorUnexpected, lang.MessageUnexpected},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			repo := &stubUserRepo{addErr: tt.repoErr}
			uc := usecase.NewAuthUsecase(repo)

			resp, err := uc.Register(context.Background(), dto.RegisterRequest{Username: testUsername, Password: testPassword})
			if err != tt.repoErr {
				t.Fatalf("Register() error = %v, want exact repo error %v", err, tt.repoErr)
			}
			requireAppErr(t, err, tt.wantKind, tt.wantName, tt.wantMsg)
			if resp != (dto.RegisterResponse{}) {
				t.Errorf("response = %+v, want zero value", resp)
			}
		})
	}
}

func TestLoginSuccess(t *testing.T) {
	t.Parallel()

	storedHash := mustBcryptHash(t, testPassword)
	repo := &stubUserRepo{findID: 42, findHash: storedHash}
	uc := usecase.NewAuthUsecase(repo)

	resp, err := uc.Login(context.Background(), dto.LoginRequest{Username: testUsername, Password: testPassword})
	if err != nil {
		t.Fatalf("Login() error = %v, want nil", err)
	}
	if resp.UserID != 42 {
		t.Errorf("UserID = %d, want 42", resp.UserID)
	}
	if resp.Message != lang.MessageLoginSuccessfully {
		t.Errorf("message = %q, want %q", resp.Message, lang.MessageLoginSuccessfully)
	}
	if resp.Token != "" {
		t.Errorf("Token = %q, want empty (token issuance belongs to the handler)", resp.Token)
	}
	if repo.findCalls != 1 || repo.addCalls != 0 {
		t.Errorf("repo calls = find:%d add:%d, want 1/0", repo.findCalls, repo.addCalls)
	}
	if repo.findUser != testUsername {
		t.Errorf("looked up username = %q, want %q", repo.findUser, testUsername)
	}
}

func TestLoginUnknownUserAndWrongPasswordAreUniform(t *testing.T) {
	t.Parallel()

	notFoundErr := apperr.NotFound(lang.ErrorUserNotFound, lang.MessageUserNotFound, errors.New("record not found"))
	unknownRepo := &stubUserRepo{findErr: notFoundErr}
	unknownResp, unknownErr := usecase.NewAuthUsecase(unknownRepo).Login(context.Background(),
		dto.LoginRequest{Username: "ghost", Password: testPassword})
	unknownAE := requireAppErr(t, unknownErr, apperr.KindUnauthorized, lang.ErrorInvalidCredentials, lang.MessageInvalidCredentials)
	if !errors.Is(unknownErr, notFoundErr) {
		t.Errorf("unknown-user error does not wrap the repo cause: %v", unknownErr)
	}
	if unknownResp != (dto.LoginResponse{}) {
		t.Errorf("unknown-user response = %+v, want zero value", unknownResp)
	}

	wrongRepo := &stubUserRepo{findID: 7, findHash: mustBcryptHash(t, "the-right-password")}
	wrongResp, wrongErr := usecase.NewAuthUsecase(wrongRepo).Login(context.Background(),
		dto.LoginRequest{Username: testUsername, Password: "the-wrong-password"})
	wrongAE := requireAppErr(t, wrongErr, apperr.KindUnauthorized, lang.ErrorInvalidCredentials, lang.MessageInvalidCredentials)
	if !errors.Is(wrongErr, hash.ErrPasswordMismatch) {
		t.Errorf("wrong-password error does not wrap hash.ErrPasswordMismatch: %v", wrongErr)
	}
	if wrongResp != (dto.LoginResponse{}) {
		t.Errorf("wrong-password response = %+v, want zero value", wrongResp)
	}

	if unknownAE.Kind != wrongAE.Kind || unknownAE.Name != wrongAE.Name || unknownAE.Message != wrongAE.Message {
		t.Errorf("unknown user (%s/%q/%q) and wrong password (%s/%q/%q) are distinguishable",
			unknownAE.Kind, unknownAE.Name, unknownAE.Message, wrongAE.Kind, wrongAE.Name, wrongAE.Message)
	}
}

func TestLoginValidationRunsBeforeRepo(t *testing.T) {
	t.Parallel()

	for _, tt := range validationCases() {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			repo := &stubUserRepo{findID: 1, findHash: "valid-hash-that-must-not-be-used"}
			uc := usecase.NewAuthUsecase(repo)

			_, err := uc.Login(context.Background(), dto.LoginRequest{Username: tt.username, Password: tt.password})
			requireAppErr(t, err, apperr.KindBadRequest, tt.wantName, tt.wantMsg)
			if repo.findCalls != 0 {
				t.Fatalf("FindCredentialsByUsername calls = %d, want 0", repo.findCalls)
			}
		})
	}
}

func TestLoginPropagatesNonNotFoundRepoErrorsUnchanged(t *testing.T) {
	t.Parallel()

	internalErr := apperr.Internal(errors.New("db down"))
	rawErr := errors.New("boom")

	tests := []struct {
		name     string
		repoErr  error
		wantKind apperr.Kind
		wantName string
		wantMsg  string
	}{
		{"internal error propagates", internalErr, apperr.KindInternal, lang.ErrorUnexpected, lang.MessageUnexpected},
		{"raw error propagates unchanged", rawErr, apperr.KindInternal, lang.ErrorUnexpected, lang.MessageUnexpected},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			repo := &stubUserRepo{findErr: tt.repoErr}
			uc := usecase.NewAuthUsecase(repo)

			resp, err := uc.Login(context.Background(), dto.LoginRequest{Username: testUsername, Password: testPassword})
			if err != tt.repoErr {
				t.Fatalf("Login() error = %v, want exact repo error %v", err, tt.repoErr)
			}
			requireAppErr(t, err, tt.wantKind, tt.wantName, tt.wantMsg)
			if resp != (dto.LoginResponse{}) {
				t.Errorf("response = %+v, want zero value", resp)
			}
		})
	}
}

func TestLoginCorruptStoredHashIsInternal(t *testing.T) {
	t.Parallel()

	for _, stored := range []string{"", "not-a-bcrypt-hash"} {
		repo := &stubUserRepo{findID: 7, findHash: stored}
		uc := usecase.NewAuthUsecase(repo)

		resp, err := uc.Login(context.Background(), dto.LoginRequest{Username: testUsername, Password: testPassword})
		ae := requireAppErr(t, err, apperr.KindInternal, lang.ErrorUnexpected, lang.MessageUnexpected)
		if ae.Name == lang.ErrorInvalidCredentials {
			t.Errorf("stored hash %q: corrupt hash was reported as invalid credentials", stored)
		}
		if resp != (dto.LoginResponse{}) {
			t.Errorf("stored hash %q: response = %+v, want zero value", stored, resp)
		}
	}
}
