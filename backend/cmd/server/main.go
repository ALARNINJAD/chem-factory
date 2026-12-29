package main

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"chem-factory/internal/config"
	httpserver "chem-factory/internal/gateway/http"
	authBootstrap "chem-factory/internal/modules/auth/bootstrap"
	inventoryBootstrap "chem-factory/internal/modules/inventory/bootstrap"
	marketBootstrap "chem-factory/internal/modules/market/bootstrap"
	marketport "chem-factory/internal/modules/market/core/port"
	materialBootstrap "chem-factory/internal/modules/material/bootstrap"
	mixerBootstrap "chem-factory/internal/modules/mixer/bootstrap"
	mixersBootstrap "chem-factory/internal/modules/mixers/bootstrap"
	roboteventsBootstrap "chem-factory/internal/modules/robotevents/bootstrap"
	userBootstrap "chem-factory/internal/modules/user/bootstrap"
	"chem-factory/pkg/jwt"
	"chem-factory/utils/mysql"
)

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}

// run loads the configuration, wires the database, JWT manager, modules and
// HTTP handler, serves until an interrupt/termination signal and then shuts
// down gracefully within cfg.ShutdownTimeout. The secret key is never logged.
func run() (err error) {
	cfg, err := config.Load()
	if err != nil {
		return err
	}

	db, err := mysql.New(mysql.Config{Host: cfg.DBHost, Port: cfg.DBPort, User: cfg.DBUser, Password: cfg.DBPassword, Name: cfg.DBName})
	if err != nil {
		return err
	}
	defer func() {
		if closeErr := db.Close(); closeErr != nil {
			if err == nil {
				err = closeErr
				return
			}
			log.Printf("server: close database: %v", closeErr)
		}
	}()

	tokens, err := jwt.NewManager(cfg.SecretKey)
	if err != nil {
		return fmt.Errorf("server: create token manager: %w", err)
	}

	marketModule := marketBootstrap.NewModule(db)

	modules := httpserver.Modules{
		User:        userBootstrap.NewModule(db),
		Auth:        authBootstrap.NewModule(db, tokens),
		Inventory:   inventoryBootstrap.NewModule(db),
		Market:      marketModule,
		Mixer:       mixerBootstrap.NewModule(db),
		Mixers:      mixersBootstrap.NewModule(db),
		RobotEvents: roboteventsBootstrap.NewModule(db),
		Material:    materialBootstrap.NewModule(db),
	}

	srv := httpserver.NewServer(cfg, tokens, modules)

	httpSrv := &http.Server{
		Addr:              cfg.Addr(),
		Handler:           srv.Handler(),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       60 * time.Second,
		MaxHeaderBytes:    1 << 20,
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	// Workshop NPC buyer worker: settles due player market listings once per
	// second until its context is canceled (by a signal or by run returning).
	// It is started only here (never in tests) and is canceled and waited on
	// before the database is closed, on every return path.
	workerCtx, cancelWorker := context.WithCancel(ctx)
	settlerDone := make(chan struct{})
	go func() {
		defer close(settlerDone)
		runWorkshopSettler(workerCtx, marketModule.Settler)
	}()
	defer func() {
		cancelWorker()
		<-settlerDone
	}()

	errCh := make(chan error, 1)
	go func() {
		errCh <- httpSrv.ListenAndServe()
	}()

	select {
	case serveErr := <-errCh:
		if serveErr != nil && !errors.Is(serveErr, http.ErrServerClosed) {
			return fmt.Errorf("server: listen: %w", serveErr)
		}
		return nil
	case <-ctx.Done():
	}

	log.Printf("server: shutting down")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), cfg.ShutdownTimeout)
	defer cancel()

	if shutdownErr := httpSrv.Shutdown(shutdownCtx); shutdownErr != nil {
		if closeErr := httpSrv.Close(); closeErr != nil {
			log.Printf("server: close listener: %v", closeErr)
		}
		return fmt.Errorf("server: shutdown: %w", shutdownErr)
	}

	if serveErr := <-errCh; serveErr != nil && !errors.Is(serveErr, http.ErrServerClosed) {
		return fmt.Errorf("server: listen: %w", serveErr)
	}
	return nil
}

// runWorkshopSettler ticks every second and asks the market settler to
// purchase due Workshop NPC listings. It returns when ctx is canceled; a nil
// settler is a no-op. Settlement counts and errors are logged without secrets.
func runWorkshopSettler(ctx context.Context, settler marketport.WorkshopSettler) {
	if settler == nil {
		return
	}
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			n, err := settler.SettleWorkshopBuys(ctx)
			if n > 0 {
				log.Printf("workshop settled %d listing(s)", n)
			}
			if err != nil {
				log.Printf("workshop settlement error: %v", err)
			}
		}
	}
}
