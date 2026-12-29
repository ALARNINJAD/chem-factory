package bootstrap

import (
	"log"

	"chem-factory/internal/modules/inventory/adapter/http/handler"
	"chem-factory/internal/modules/inventory/adapter/mysql"
	"chem-factory/internal/modules/inventory/core/usecase"
	materialRepository "chem-factory/internal/modules/material/adapter/mysql"
	userRepository "chem-factory/internal/modules/user/adapter/mysql"
	database "chem-factory/utils/mysql"
)

type Module struct {
	InventoryHandler *handler.InventoryHandler
}

func NewModule(db *database.Database) Module {
	log.Println("Creating inventory module")

	inventoryRepo := mysql.NewInventoryRepo(db)
	userRepo := userRepository.NewUserRepo(db)
	materialRepo := materialRepository.NewMaterialRepo(db)
	favoriteRepo := materialRepository.NewFavoriteRepo(db)

	inventoryUsecase := usecase.NewInventoryUsecase(inventoryRepo, userRepo, materialRepo, favoriteRepo, db)

	inventoryHandler := handler.NewInventoryHandler(inventoryUsecase)

	return Module{InventoryHandler: inventoryHandler}
}
