package bootstrap

import (
	"chem-factory/internal/modules/auth/adapter/http/handler"
	"chem-factory/internal/modules/auth/core/usecase"
	"chem-factory/internal/modules/user/adapter/mysql"
	"chem-factory/pkg/jwt"
	database "chem-factory/utils/mysql"
	"log"
)

type Module struct {
	AuthHandler *handler.AuthHandler
}

func NewModule(db *database.Database, tokens jwt.Generator) Module {
	log.Println("Creating auth module")

	userRepo := mysql.NewUserRepo(db)

	authUsecase := usecase.NewAuthUsecase(userRepo)

	authHandler := handler.NewAuthHandler(authUsecase, tokens)

	return Module{AuthHandler: authHandler}
}
