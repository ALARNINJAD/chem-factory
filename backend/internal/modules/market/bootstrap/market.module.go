package bootstrap

import (
	"log"

	inventoryRepository "chem-factory/internal/modules/inventory/adapter/sqlite"
	"chem-factory/internal/modules/market/adapter/http/handler"
	marketRepository "chem-factory/internal/modules/market/adapter/sqlite"
	"chem-factory/internal/modules/market/core/port"
	"chem-factory/internal/modules/market/core/usecase"
	materialRepository "chem-factory/internal/modules/material/adapter/sqlite"
	robotEventRepository "chem-factory/internal/modules/robotevents/adapter/sqlite"
	userRepository "chem-factory/internal/modules/user/adapter/sqlite"
	database "chem-factory/utils/sqlite"
)

type Module struct {
	MarketHandler *handler.MarketHandler
	// Settler settles due Workshop NPC buyouts; cmd/server runs it on a ticker.
	Settler port.WorkshopSettler
}

func NewModule(db *database.Database) Module {
	log.Println("Creating market module")

	materialRepo := materialRepository.NewMaterialRepo(db)
	favoriteRepo := materialRepository.NewFavoriteRepo(db)
	userRepo := userRepository.NewUserRepo(db)
	marketRepo := marketRepository.NewMarketRepo(db)
	marketSlotRepo := marketRepository.NewMarketSlotRepo(db)
	inventoryRepo := inventoryRepository.NewInventoryRepo(db)
	robotEventRepo := robotEventRepository.NewRobotEventRepo(db)

	marketUsecase := usecase.NewMarketUsecase(
		materialRepo,
		userRepo,
		marketRepo,
		marketSlotRepo,
		inventoryRepo,
		robotEventRepo,
		favoriteRepo,
		db,
	)

	marketHandler := handler.NewMarketHandler(marketUsecase)

	return Module{MarketHandler: marketHandler, Settler: marketUsecase}
}
