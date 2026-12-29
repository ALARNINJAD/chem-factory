// Package bootstrap wires the mixers module's dependencies and exposes its
// HTTP handler for the gateway.
package bootstrap

import (
	"log"

	mixerMySQL "chem-factory/internal/modules/mixer/adapter/mysql"
	"chem-factory/internal/modules/mixers/adapter/http/handler"
	mixersMySQL "chem-factory/internal/modules/mixers/adapter/mysql"
	"chem-factory/internal/modules/mixers/core/usecase"
	userMySQL "chem-factory/internal/modules/user/adapter/mysql"
	database "chem-factory/utils/mysql"
)

// Module bundles the HTTP handlers exposed by the mixers module.
type Module struct {
	MixerHandler *handler.MixerHandler
}

// NewModule builds the mixers module from the shared database handle. The
// active-mix lookup is served by the mixer module's MixerRepo
// (FindActiveByMixerID); owned mixers, tiers and slot insertion live in the
// mixers repo; users come from the user repo; db is the transactor.
func NewModule(db *database.Database) Module {
	log.Println("Creating mixers module")

	mixersRepo := mixersMySQL.NewMixersRepo(db)
	mixerRepo := mixerMySQL.NewMixerRepo(db)
	userRepo := userMySQL.NewUserRepo(db)

	mixersUsecase := usecase.NewMixersUsecase(mixersRepo, mixerRepo, userRepo, db)
	mixerHandler := handler.NewMixerHandler(mixersUsecase)

	return Module{MixerHandler: mixerHandler}
}
