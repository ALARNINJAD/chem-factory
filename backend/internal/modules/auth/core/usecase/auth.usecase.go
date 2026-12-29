package usecase

import (
	"context"
	"errors"

	"chem-factory/internal/modules/auth/core/dto"
	"chem-factory/internal/modules/auth/core/port"
	"chem-factory/internal/modules/user/domain"
	"chem-factory/pkg/apperr"
	o "chem-factory/pkg/dto"
	"chem-factory/pkg/hash"
	"chem-factory/pkg/lang"
)

// bcryptCost is the cost used for password hashing and verification.
const bcryptCost = 10

type AuthUsecase struct {
	userRepo port.UserRepository
}

func NewAuthUsecase(userRepo port.UserRepository) *AuthUsecase {
	return &AuthUsecase{userRepo: userRepo}
}

// Register validates the input, hashes the password and inserts the user. The
// insert is the single race-safe existence check: a duplicate username is
// reported by the repository as a Forbidden error and propagated unchanged.
func (service *AuthUsecase) Register(ctx context.Context, request dto.RegisterRequest) (dto.RegisterResponse, error) {
	if err := domain.ValidateUsername(request.Username); err != nil {
		return dto.RegisterResponse{}, err
	}
	if err := domain.ValidatePassword(request.Password); err != nil {
		return dto.RegisterResponse{}, err
	}

	passwordHash, err := hash.New(bcryptCost).HashPassword(request.Password)
	if err != nil {
		return dto.RegisterResponse{}, err
	}

	var user domain.User
	if err := user.New(request.Username, passwordHash); err != nil {
		return dto.RegisterResponse{}, err
	}

	if err := service.userRepo.Add(ctx, user); err != nil {
		return dto.RegisterResponse{}, err
	}

	return dto.RegisterResponse{MessageResponse: o.MessageResponse{Message: lang.MessageRegisterSuccessfully}}, nil
}

// Login validates the input, then verifies the credentials in one repository
// lookup. An unknown username and a wrong password both return the same
// Unauthorized invalid-credentials error so callers cannot enumerate users.
// Tokens are issued by the HTTP handler after this method succeeds.
func (service *AuthUsecase) Login(ctx context.Context, request dto.LoginRequest) (dto.LoginResponse, error) {
	if err := domain.ValidateUsername(request.Username); err != nil {
		return dto.LoginResponse{}, err
	}
	if err := domain.ValidatePassword(request.Password); err != nil {
		return dto.LoginResponse{}, err
	}

	userID, passwordHash, err := service.userRepo.FindCredentialsByUsername(ctx, request.Username)
	if err != nil {
		if apperr.Is(err, apperr.KindNotFound) {
			return dto.LoginResponse{}, apperr.Unauthorized(lang.ErrorInvalidCredentials, lang.MessageInvalidCredentials, err)
		}
		return dto.LoginResponse{}, err
	}

	if err := hash.New(bcryptCost).CheckPassword(request.Password, passwordHash); err != nil {
		if errors.Is(err, hash.ErrPasswordMismatch) {
			return dto.LoginResponse{}, apperr.Unauthorized(lang.ErrorInvalidCredentials, lang.MessageInvalidCredentials, err)
		}
		return dto.LoginResponse{}, err
	}

	return dto.LoginResponse{UserID: userID, MessageResponse: o.MessageResponse{Message: lang.MessageLoginSuccessfully}}, nil
}
