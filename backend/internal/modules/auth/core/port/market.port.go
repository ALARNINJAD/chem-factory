package port

import (
	"context"

	"chem-factory/internal/modules/auth/core/dto"
	"chem-factory/internal/modules/user/domain"
)

type UserRepository interface {
	FindCredentialsByUsername(ctx context.Context, username string) (id uint, passwordHash string, err error)
	Add(ctx context.Context, user domain.User) error
}

type AuthService interface {
	Register(ctx context.Context, request dto.RegisterRequest) (dto.RegisterResponse, error)
	Login(ctx context.Context, request dto.LoginRequest) (dto.LoginResponse, error)
}
