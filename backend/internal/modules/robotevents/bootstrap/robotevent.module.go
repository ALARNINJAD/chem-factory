package bootstrap

import (
	"log"

	"chem-factory/internal/modules/material/adapter/sqlite"
	"chem-factory/internal/modules/robotevents/adapter/http/handler"
	robotEventRepository "chem-factory/internal/modules/robotevents/adapter/sqlite"
	"chem-factory/internal/modules/robotevents/core/usecase"
	database "chem-factory/utils/sqlite"
)

type Module struct {
	RobotEventHandler *handler.RobotEventHandler
}

func NewModule(db *database.Database) Module {
	log.Println("Creating robot events module")

	eventRepo := robotEventRepository.NewRobotEventRepo(db)
	materialRepo := sqlite.NewMaterialRepo(db)
	favoriteRepo := sqlite.NewFavoriteRepo(db)

	robotEventUsecase := usecase.NewRobotEventUsecase(eventRepo, materialRepo, favoriteRepo)
	robotEventHandler := handler.NewRobotEventHandler(robotEventUsecase)

	return Module{RobotEventHandler: robotEventHandler}
}
