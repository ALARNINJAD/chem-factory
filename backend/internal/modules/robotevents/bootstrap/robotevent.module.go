package bootstrap

import (
	"log"

	"chem-factory/internal/modules/material/adapter/mysql"
	"chem-factory/internal/modules/robotevents/adapter/http/handler"
	robotEventRepository "chem-factory/internal/modules/robotevents/adapter/mysql"
	"chem-factory/internal/modules/robotevents/core/usecase"
	database "chem-factory/utils/mysql"
)

type Module struct {
	RobotEventHandler *handler.RobotEventHandler
}

func NewModule(db *database.Database) Module {
	log.Println("Creating robot events module")

	eventRepo := robotEventRepository.NewRobotEventRepo(db)
	materialRepo := mysql.NewMaterialRepo(db)
	favoriteRepo := mysql.NewFavoriteRepo(db)

	robotEventUsecase := usecase.NewRobotEventUsecase(eventRepo, materialRepo, favoriteRepo)
	robotEventHandler := handler.NewRobotEventHandler(robotEventUsecase)

	return Module{RobotEventHandler: robotEventHandler}
}
