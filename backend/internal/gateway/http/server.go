// Package httpserver builds the HTTP handler chain for the Chem-Factory API.
//
// NewServer wires the CORS wrapper, Gin middleware and the module routes into
// a single http.Handler. It never opens a listener, reads the environment or
// exits the process: cmd/server owns the http.Server lifecycle.
package httpserver

import (
	"fmt"
	"net/http"
	"runtime/debug"

	"github.com/gin-gonic/gin"

	"chem-factory/internal/config"
	"chem-factory/internal/gateway/http/middleware"
	"chem-factory/internal/gateway/http/respond"
	authBootstrap "chem-factory/internal/modules/auth/bootstrap"
	inventoryBootstrap "chem-factory/internal/modules/inventory/bootstrap"
	marketBootstrap "chem-factory/internal/modules/market/bootstrap"
	materialBootstrap "chem-factory/internal/modules/material/bootstrap"
	mixerBootstrap "chem-factory/internal/modules/mixer/bootstrap"
	mixersBootstrap "chem-factory/internal/modules/mixers/bootstrap"
	roboteventsBootstrap "chem-factory/internal/modules/robotevents/bootstrap"
	userBootstrap "chem-factory/internal/modules/user/bootstrap"
	"chem-factory/pkg/apperr"
	"chem-factory/pkg/jwt"
	"chem-factory/pkg/lang"
)

const (
	maxBodyBytes = 1 << 20 // 1 MiB
)

// Modules bundles the HTTP handlers exposed by each feature module.
type Modules struct {
	User        userBootstrap.Module
	Auth        authBootstrap.Module
	Inventory   inventoryBootstrap.Module
	Market      marketBootstrap.Module
	Mixer       mixerBootstrap.Module
	Mixers      mixersBootstrap.Module
	RobotEvents roboteventsBootstrap.Module
	Material    materialBootstrap.Module
}

// Server holds the fully assembled HTTP handler chain.
type Server struct {
	handler http.Handler
}

// NewServer builds the Gin engine with the shared middleware chain and routes,
// wrapped in the CORS handler. cfg.GinMode configures Gin's global mode.
func NewServer(cfg config.Config, verifier jwt.Verifier, modules Modules) *Server {
	gin.SetMode(cfg.GinMode)
	engine := gin.New()
	engine.Use(gin.Logger())
	engine.Use(gin.CustomRecovery(recoverWithJSON))
	engine.Use(middleware.BodyLimit(maxBodyBytes))

	auth := middleware.Auth(verifier)

	api := engine.Group("/api")
	{
		user := api.Group("/user")
		user.Use(auth)
		{
			user.GET("/profile", modules.User.UserHandler.GetProfile)
		}
	}
	{
		authGroup := api.Group("/auth")
		{
			authGroup.POST("/register", modules.Auth.AuthHandler.Register)
			authGroup.POST("/login", modules.Auth.AuthHandler.Login)
		}
	}
	{
		inventory := api.Group("/inventory")
		inventory.Use(auth)
		{
			inventory.GET("/export", modules.Inventory.InventoryHandler.Export)
			inventory.POST("/shelves", modules.Inventory.InventoryHandler.BuyShelf)
			inventory.POST("/slots/:slot_index/upgrade", modules.Inventory.InventoryHandler.UpgradeSlot)
		}
	}
	{
		market := api.Group("/market")
		market.Use(auth)
		{
			market.GET("/export", modules.Market.MarketHandler.Export)
			market.POST("/buy", modules.Market.MarketHandler.Buy)
			market.POST("/set-for-sell", modules.Market.MarketHandler.SetForSell)
			market.POST("/expand", modules.Market.MarketHandler.Expand)
		}
	}
	{
		mixer := api.Group("/mixer")
		mixer.Use(auth)
		{
			mixer.POST("", modules.Mixer.MixerHandler.Mix)
			mixer.POST("/check", modules.Mixer.MixerHandler.Check)
			mixer.GET("", modules.Mixer.MixerHandler.Mixes)
			mixer.PATCH("/new", modules.Mixer.MixerHandler.NewMaterial)
			mixer.PATCH("", modules.Mixer.MixerHandler.Pick)
		}
	}
	{
		mixers := api.Group("/mixers")
		mixers.Use(auth)
		{
			mixers.GET("", modules.Mixers.MixerHandler.GetMixers)
			mixers.POST("/slots", modules.Mixers.MixerHandler.BuySlot)
			mixers.POST("/:id/upgrade", modules.Mixers.MixerHandler.Upgrade)
		}
	}
	{
		materials := api.Group("/materials")
		materials.Use(auth)
		{
			materials.PUT("/:id/favorite", modules.Material.FavoriteHandler.AddFavorite)
			materials.DELETE("/:id/favorite", modules.Material.FavoriteHandler.RemoveFavorite)
		}
	}
	{
		robotEvents := api.Group("/robot-events")
		robotEvents.Use(auth)
		{
			robotEvents.GET("", modules.RobotEvents.RobotEventHandler.List)
			robotEvents.PATCH("/:id/ack", modules.RobotEvents.RobotEventHandler.Ack)
		}
	}

	handler := middleware.CORS(cfg.CORSAllowedOrigins)(engine)
	return &Server{handler: handler}
}

// Handler returns the complete HTTP handler chain (CORS outermost, then Gin).
func (s *Server) Handler() http.Handler {
	return s.handler
}

// recoverWithJSON turns a recovered panic into the generic 500 JSON envelope.
// respond.Error aborts the context, so Gin's recovery wrapper does not write a
// second response.
func recoverWithJSON(c *gin.Context, recovered any) {
	respond.Error(c, apperr.New(
		apperr.KindInternal,
		lang.ErrorUnexpected,
		lang.MessageUnexpected,
		fmt.Errorf("panic: %v\n%s", recovered, debug.Stack()),
	))
}
