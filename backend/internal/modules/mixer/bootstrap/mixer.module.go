package bootstrap

import (
	inventorySQLite "chem-factory/internal/modules/inventory/adapter/sqlite"
	materialSQLite "chem-factory/internal/modules/material/adapter/sqlite"
	"chem-factory/internal/modules/mixer/adapter/http/handler"
	mixerSQLite "chem-factory/internal/modules/mixer/adapter/sqlite"
	"chem-factory/internal/modules/mixer/core/usecase"
	mixersSQLite "chem-factory/internal/modules/mixers/adapter/sqlite"
	userSQLite "chem-factory/internal/modules/user/adapter/sqlite"
	database "chem-factory/utils/sqlite"
	"log"
)

type Module struct {
	MixerHandler *handler.MixerHandler
}

func NewModule(db *database.Database) Module {
	log.Println("Creating mixer module")

	mixerRepo := mixerSQLite.NewMixerRepo(db)
	mixersRepo := mixersSQLite.NewMixersRepo(db)
	userRepo := userSQLite.NewUserRepo(db)
	materialRepo := materialSQLite.NewMaterialRepo(db)
	favoriteRepo := materialSQLite.NewFavoriteRepo(db)
	inventoryRepo := inventorySQLite.NewInventoryRepo(db)

	mixerUsecase := usecase.NewMixerUsecase(
		mixerRepo,
		mixersRepo,
		userRepo,
		materialRepo,
		favoriteRepo,
		inventoryRepo,
		db,
	)

	mixerHandler := handler.NewMixerHandler(mixerUsecase)

	return Module{MixerHandler: mixerHandler}
}
