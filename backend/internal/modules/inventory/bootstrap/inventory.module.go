package bootstrap

import (
	"log"

	"chem-factory/internal/modules/inventory/adapter/http/handler"
	"chem-factory/internal/modules/inventory/adapter/sqlite"
	"chem-factory/internal/modules/inventory/core/usecase"
	materialRepository "chem-factory/internal/modules/material/adapter/sqlite"
	userRepository "chem-factory/internal/modules/user/adapter/sqlite"
	database "chem-factory/utils/sqlite"
)

type Module struct {
	InventoryHandler *handler.InventoryHandler
}

func NewModule(db *database.Database) Module {
	log.Println("Creating inventory module")

	inventoryRepo := sqlite.NewInventoryRepo(db)
	userRepo := userRepository.NewUserRepo(db)
	materialRepo := materialRepository.NewMaterialRepo(db)
	favoriteRepo := materialRepository.NewFavoriteRepo(db)

	inventoryUsecase := usecase.NewInventoryUsecase(inventoryRepo, userRepo, materialRepo, favoriteRepo, db)

	inventoryHandler := handler.NewInventoryHandler(inventoryUsecase)

	return Module{InventoryHandler: inventoryHandler}
}
