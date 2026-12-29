package bootstrap

import (
	inventoryMySQL "chem-factory/internal/modules/inventory/adapter/mysql"
	materialMySQL "chem-factory/internal/modules/material/adapter/mysql"
	"chem-factory/internal/modules/mixer/adapter/http/handler"
	mixerMySQL "chem-factory/internal/modules/mixer/adapter/mysql"
	"chem-factory/internal/modules/mixer/core/usecase"
	mixersMySQL "chem-factory/internal/modules/mixers/adapter/mysql"
	userMySQL "chem-factory/internal/modules/user/adapter/mysql"
	database "chem-factory/utils/mysql"
	"log"
)

type Module struct {
	MixerHandler *handler.MixerHandler
}

func NewModule(db *database.Database) Module {
	log.Println("Creating mixer module")

	mixerRepo := mixerMySQL.NewMixerRepo(db)
	mixersRepo := mixersMySQL.NewMixersRepo(db)
	userRepo := userMySQL.NewUserRepo(db)
	materialRepo := materialMySQL.NewMaterialRepo(db)
	favoriteRepo := materialMySQL.NewFavoriteRepo(db)
	inventoryRepo := inventoryMySQL.NewInventoryRepo(db)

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
