package bootstrap

import (
	"log"

	"chem-factory/internal/modules/material/adapter/http/handler"
	materialRepository "chem-factory/internal/modules/material/adapter/mysql"
	"chem-factory/internal/modules/material/core/usecase"
	database "chem-factory/utils/mysql"
)

type Module struct {
	FavoriteHandler *handler.FavoriteHandler
}

func NewModule(db *database.Database) Module {
	log.Println("Creating material module")

	materialRepo := materialRepository.NewMaterialRepo(db)
	favoriteRepo := materialRepository.NewFavoriteRepo(db)

	materialUsecase := usecase.NewMaterialUsecase(materialRepo, favoriteRepo)

	favoriteHandler := handler.NewFavoriteHandler(materialUsecase)

	return Module{FavoriteHandler: favoriteHandler}
}
