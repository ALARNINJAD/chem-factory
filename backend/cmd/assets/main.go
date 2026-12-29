// Command assets uploads static game and landing assets into the MinIO bucket
// configured by internal/config and applies the bucket's public read policy.
//
// Usage (run from the repository root so .env is found):
//
//	go run ./cmd/assets sync <dir> [--force]
//	go run ./cmd/assets policy
package main

import (
	"context"
	"fmt"
	"log"
	"os"
	"strings"

	"chem-factory/internal/assets"
	"chem-factory/internal/config"
)

const usage = "assets sync <dir> [--force] | assets policy"

func main() {
	if err := run(os.Args[1:]); err != nil {
		log.Fatal(err)
	}
}

func run(args []string) error {
	if len(args) == 0 {
		return fmt.Errorf("assets: missing command (usage: %s)", usage)
	}
	switch args[0] {
	case "sync":
		return runSync(args[1:])
	case "policy":
		if len(args) != 1 {
			return fmt.Errorf("assets: policy takes no arguments (usage: %s)", usage)
		}
		return runPolicy()
	default:
		return fmt.Errorf("assets: unknown command %q (usage: %s)", args[0], usage)
	}
}

// parseSyncArgs accepts the directory and --force in either order, e.g.
// "sync ./assets --force" or "sync --force ./assets".
func parseSyncArgs(args []string) (dir string, force bool, err error) {
	for _, arg := range args {
		switch {
		case arg == "--force" || arg == "-force":
			force = true
		case strings.HasPrefix(arg, "-") && arg != "-":
			return "", false, fmt.Errorf("assets: unknown flag %q (usage: %s)", arg, usage)
		case dir != "":
			return "", false, fmt.Errorf("assets: sync accepts exactly one directory (usage: %s)", usage)
		default:
			dir = arg
		}
	}
	if dir == "" {
		return "", false, fmt.Errorf("assets: sync requires a directory (usage: %s)", usage)
	}
	return dir, force, nil
}

func runSync(args []string) error {
	dir, force, err := parseSyncArgs(args)
	if err != nil {
		return err
	}
	cfg, syncer, err := newSyncer()
	if err != nil {
		return err
	}
	ctx := context.Background()
	if err := syncer.EnsureBucket(ctx); err != nil {
		return err
	}
	if err := syncer.EnsurePublicReadPolicy(ctx); err != nil {
		return err
	}
	summary, err := syncer.Sync(ctx, dir, force)
	if err != nil {
		return err
	}
	fmt.Printf("uploaded %d, skipped %d\n", summary.Uploaded, summary.Skipped)
	fmt.Printf("public base URL: %s/\n", cfg.MinioPublicURL)
	return nil
}

func runPolicy() error {
	cfg, syncer, err := newSyncer()
	if err != nil {
		return err
	}
	ctx := context.Background()
	if err := syncer.EnsureBucket(ctx); err != nil {
		return err
	}
	if err := syncer.EnsurePublicReadPolicy(ctx); err != nil {
		return err
	}
	fmt.Printf("bucket %q ready with public read policy\n", cfg.MinioBucket)
	fmt.Printf("public base URL: %s/\n", cfg.MinioPublicURL)
	return nil
}

// newSyncer loads the configuration and builds the MinIO syncer. Errors never
// include credential values.
func newSyncer() (config.Config, *assets.Syncer, error) {
	cfg, err := config.Load()
	if err != nil {
		return config.Config{}, nil, fmt.Errorf("assets: load config: %w", err)
	}
	syncer, err := assets.NewSyncer(assets.Config{
		Endpoint:  cfg.MinioEndpoint,
		AccessKey: cfg.MinioAccessKey,
		SecretKey: cfg.MinioSecretKey,
		Bucket:    cfg.MinioBucket,
	})
	if err != nil {
		return config.Config{}, nil, err
	}
	return cfg, syncer, nil
}
