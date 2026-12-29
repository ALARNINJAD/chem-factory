package bootstrap

import (
	"chem-factory/internal/modules/user/adapter/http/handler"
	"chem-factory/internal/modules/user/adapter/mysql"
	"chem-factory/internal/modules/user/core/usecase"
	database "chem-factory/utils/mysql"
	"log"
)

type Module struct {
	UserHandler *handler.UserHandler
}

func NewModule(db *database.Database) Module {
	log.Println("Creating user module")

	userRepo := mysql.NewUserRepo(db)

	userUsecase := usecase.NewUserUsecase(userRepo)

	userHandler := handler.NewUserHandler(userUsecase)

	return Module{UserHandler: userHandler}
}
