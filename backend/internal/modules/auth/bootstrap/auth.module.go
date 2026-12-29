package bootstrap

import (
	"chem-factory/internal/modules/auth/adapter/http/handler"
	"chem-factory/internal/modules/auth/core/usecase"
	"chem-factory/internal/modules/user/adapter/sqlite"
	"chem-factory/pkg/jwt"
	database "chem-factory/utils/sqlite"
	"log"
)

type Module struct {
	AuthHandler *handler.AuthHandler
}

func NewModule(db *database.Database, tokens jwt.Generator) Module {
	log.Println("Creating auth module")

	userRepo := sqlite.NewUserRepo(db)

	authUsecase := usecase.NewAuthUsecase(userRepo)

	authHandler := handler.NewAuthHandler(authUsecase, tokens)

	return Module{AuthHandler: authHandler}
}
