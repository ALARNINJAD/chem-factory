package config_test

import (
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"chem-factory/internal/config"
)

// Secrets used only by the Load() tests. Both are >= 32 bytes and contain none
// of the placeholder words.
const (
	loadEnvSecret  = "env-secret-key-0123456789abcdef0123456789"
	loadFileSecret = "file-secret-key-0123456789abcdef0123456789"
)

// loadEnvKeys lists every environment variable config.Load reads.
var loadEnvKeys = []string{
	"SECRET_KEY", "HOST", "PORT", "DB_PATH", "GIN_MODE", "CORS_ALLOWED_ORIGINS", "SHUTDOWN_TIMEOUT",
	"APP_ENV", "MINIO_ENDPOINT", "MINIO_ACCESS_KEY", "MINIO_SECRET_KEY", "MINIO_BUCKET", "MINIO_PUBLIC_URL",
}

// isolateLoadEnv unsets every config variable for the duration of the test and
// restores the original process environment when the test ends. It uses
// t.Cleanup instead of t.Setenv because godotenv writes variables into the
// process environment for keys that were absent; those writes must be undone
// too. It must be called before any t.Setenv in the test so that cleanups
// (LIFO) restore the original values last.
func isolateLoadEnv(t *testing.T) {
	t.Helper()
	for _, key := range loadEnvKeys {
		key := key
		old, had := os.LookupEnv(key)
		if err := os.Unsetenv(key); err != nil {
			t.Fatalf("unset %s: %v", key, err)
		}
		t.Cleanup(func() {
			if had {
				_ = os.Setenv(key, old)
			} else {
				_ = os.Unsetenv(key)
			}
		})
	}
}

// setupLoadTest switches into a fresh empty temp directory so the repository's
// .env can never be read, and isolates all config environment variables.
// Tests using it must not call t.Parallel.
func setupLoadTest(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	t.Chdir(dir)
	isolateLoadEnv(t)
	return dir
}

func writeLoadTestDotEnv(t *testing.T, dir, content string) {
	t.Helper()
	if err := os.WriteFile(filepath.Join(dir, ".env"), []byte(content), 0o600); err != nil {
		t.Fatalf("write .env: %v", err)
	}
}

func loadDefaults(secret string) config.Config {
	return config.Config{
		Host:               "127.0.0.1",
		Port:               8090,
		SecretKey:          secret,
		DBPath:             "sqlite.db",
		GinMode:            "release",
		CORSAllowedOrigins: nil,
		ShutdownTimeout:    10 * time.Second,
		AppEnv:             "development",
		MinioEndpoint:      "http://localhost:9000",
		MinioAccessKey:     "minioadmin",
		MinioSecretKey:     "minioadmin",
		MinioBucket:        "chem-factory-assets",
		MinioPublicURL:     "http://localhost:9000/chem-factory-assets",
	}
}

func TestLoadMissingDotEnvUsesEnvAndDefaults(t *testing.T) {
	dir := setupLoadTest(t)
	if _, err := os.Stat(filepath.Join(dir, ".env")); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("test setup: .env should be absent, stat err = %v", err)
	}
	t.Setenv("SECRET_KEY", loadEnvSecret)

	cfg, err := config.Load()
	if err != nil {
		t.Fatalf("Load() error = %v, want nil", err)
	}
	if want := loadDefaults(loadEnvSecret); !reflect.DeepEqual(cfg, want) {
		t.Fatalf("Load() = %+v, want %+v", cfg, want)
	}

	// With .env absent, explicit (trimmed) env values are used.
	t.Setenv("HOST", " 0.0.0.0 ")
	t.Setenv("PORT", "9191")
	t.Setenv("DB_PATH", "env.db")
	t.Setenv("GIN_MODE", "test")
	t.Setenv("CORS_ALLOWED_ORIGINS", "http://localhost:5173,https://App.Example.com:443")
	t.Setenv("SHUTDOWN_TIMEOUT", "3s")
	cfg, err = config.Load()
	if err != nil {
		t.Fatalf("Load() with env overrides error = %v, want nil", err)
	}
	want := config.Config{
		Host:               "0.0.0.0",
		Port:               9191,
		SecretKey:          loadEnvSecret,
		DBPath:             "env.db",
		GinMode:            "test",
		CORSAllowedOrigins: []string{"http://localhost:5173", "https://app.example.com"},
		ShutdownTimeout:    3 * time.Second,
		AppEnv:             "development",
		MinioEndpoint:      "http://localhost:9000",
		MinioAccessKey:     "minioadmin",
		MinioSecretKey:     "minioadmin",
		MinioBucket:        "chem-factory-assets",
		MinioPublicURL:     "http://localhost:9000/chem-factory-assets",
	}
	if !reflect.DeepEqual(cfg, want) {
		t.Fatalf("Load() with env overrides = %+v, want %+v", cfg, want)
	}
}

func TestLoadReadsDotEnvFile(t *testing.T) {
	t.Run("valid .env supplies all values when env is unset", func(t *testing.T) {
		dir := setupLoadTest(t)
		writeLoadTestDotEnv(t, dir, strings.Join([]string{
			"SECRET_KEY=" + loadFileSecret,
			"HOST=0.0.0.0",
			"PORT=9191",
			"DB_PATH=dotenv.db",
			"GIN_MODE=test",
			`CORS_ALLOWED_ORIGINS="http://localhost:5173,https://app.example.com"`,
			"SHUTDOWN_TIMEOUT=3s",
		}, "\n")+"\n")

		cfg, err := config.Load()
		if err != nil {
			t.Fatalf("Load() error = %v, want nil", err)
		}
		want := config.Config{
			Host:               "0.0.0.0",
			Port:               9191,
			SecretKey:          loadFileSecret,
			DBPath:             "dotenv.db",
			GinMode:            "test",
			CORSAllowedOrigins: []string{"http://localhost:5173", "https://app.example.com"},
			ShutdownTimeout:    3 * time.Second,
			AppEnv:             "development",
			MinioEndpoint:      "http://localhost:9000",
			MinioAccessKey:     "minioadmin",
			MinioSecretKey:     "minioadmin",
			MinioBucket:        "chem-factory-assets",
			MinioPublicURL:     "http://localhost:9000/chem-factory-assets",
		}
		if !reflect.DeepEqual(cfg, want) {
			t.Fatalf("Load() from .env = %+v, want %+v", cfg, want)
		}
	})

	t.Run("empty .env file loads but SECRET_KEY is still required", func(t *testing.T) {
		dir := setupLoadTest(t)
		writeLoadTestDotEnv(t, dir, "\n")

		cfg, err := config.Load()
		if err == nil || err.Error() != "config: SECRET_KEY is required" {
			t.Fatalf("Load() with empty .env error = %v, want %q", err, "config: SECRET_KEY is required")
		}
		if !reflect.DeepEqual(cfg, config.Config{}) {
			t.Fatalf("Load() config = %+v, want zero Config on error", cfg)
		}
	})
}

func TestLoadEnvOverridesDotEnv(t *testing.T) {
	dir := setupLoadTest(t)
	writeLoadTestDotEnv(t, dir, strings.Join([]string{
		"SECRET_KEY=" + loadFileSecret,
		"HOST=0.0.0.0",
		"PORT=9191",
		"DB_PATH=dotenv.db",
		"GIN_MODE=test",
		"SHUTDOWN_TIMEOUT=3s",
	}, "\n")+"\n")
	t.Setenv("SECRET_KEY", loadEnvSecret)
	t.Setenv("PORT", "9292")
	t.Setenv("GIN_MODE", "debug")

	cfg, err := config.Load()
	if err != nil {
		t.Fatalf("Load() error = %v, want nil", err)
	}
	want := config.Config{
		Host:               "0.0.0.0",
		Port:               9292,
		SecretKey:          loadEnvSecret,
		DBPath:             "dotenv.db",
		GinMode:            "debug",
		CORSAllowedOrigins: nil,
		ShutdownTimeout:    3 * time.Second,
		AppEnv:             "development",
		MinioEndpoint:      "http://localhost:9000",
		MinioAccessKey:     "minioadmin",
		MinioSecretKey:     "minioadmin",
		MinioBucket:        "chem-factory-assets",
		MinioPublicURL:     "http://localhost:9000/chem-factory-assets",
	}
	if !reflect.DeepEqual(cfg, want) {
		t.Fatalf("Load() with env overriding .env = %+v, want %+v", cfg, want)
	}
}

func TestLoadMalformedDotEnvReturnsWrappedError(t *testing.T) {
	cases := []struct {
		name    string
		content string
	}{
		{"invalid assignment line", "SECRET_KEY=" + loadFileSecret + "\nTHIS IS NOT VALID DOTENV\n"},
		{"unterminated quoted value", `SECRET_KEY="unterminated` + "\n"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			dir := setupLoadTest(t)
			writeLoadTestDotEnv(t, dir, tc.content)
			t.Setenv("SECRET_KEY", loadEnvSecret) // a valid env secret must not mask the load error

			cfg, err := config.Load()
			if err == nil {
				t.Fatalf("Load() error = nil, want wrapped .env error")
			}
			if !strings.Contains(err.Error(), "config: load .env") {
				t.Fatalf("Load() error = %q, want it to contain %q", err.Error(), "config: load .env")
			}
			if !reflect.DeepEqual(cfg, config.Config{}) {
				t.Fatalf("Load() config = %+v, want zero Config on error", cfg)
			}
		})
	}
}

func TestLoadEmptyEnvValueBlocksDotEnvOverride(t *testing.T) {
	t.Run("empty SECRET_KEY in env is treated as set and blocks .env", func(t *testing.T) {
		dir := setupLoadTest(t)
		writeLoadTestDotEnv(t, dir, "SECRET_KEY="+loadFileSecret+"\nHOST=0.0.0.0\n")
		t.Setenv("SECRET_KEY", "")

		// godotenv v1.5.1 checks keys present in os.Environ(), so an existing
		// empty variable is not overridden by .env. LoadFrom then sees an empty
		// secret and rejects it as required-level invalid instead of replacing it.
		cfg, err := config.Load()
		if err == nil || err.Error() != "config: SECRET_KEY is required" {
			t.Fatalf("Load() error = %v, want %q", err, "config: SECRET_KEY is required")
		}
		if !reflect.DeepEqual(cfg, config.Config{}) {
			t.Fatalf("Load() config = %+v, want zero Config on error", cfg)
		}
	})

	t.Run("whitespace SECRET_KEY in env blocks .env too", func(t *testing.T) {
		dir := setupLoadTest(t)
		writeLoadTestDotEnv(t, dir, "SECRET_KEY="+loadFileSecret+"\n")
		t.Setenv("SECRET_KEY", "   ")

		cfg, err := config.Load()
		if err == nil || err.Error() != "config: SECRET_KEY is required" {
			t.Fatalf("Load() error = %v, want %q (whitespace-only env secret trims to empty)", err, "config: SECRET_KEY is required")
		}
		if !reflect.DeepEqual(cfg, config.Config{}) {
			t.Fatalf("Load() config = %+v, want zero Config on error", cfg)
		}
	})

	t.Run("empty non-secret env var blocks .env and falls back to the default", func(t *testing.T) {
		dir := setupLoadTest(t)
		writeLoadTestDotEnv(t, dir, "SECRET_KEY="+loadFileSecret+"\nPORT=9191\nGIN_MODE=test\n")
		t.Setenv("PORT", "")

		// PORT is "set" (empty) so .env cannot override it; LoadFrom treats an
		// empty non-secret value as unset -> default 8090. GIN_MODE still comes
		// from .env.
		cfg, err := config.Load()
		if err != nil {
			t.Fatalf("Load() error = %v, want nil", err)
		}
		want := loadDefaults(loadFileSecret)
		want.GinMode = "test"
		if !reflect.DeepEqual(cfg, want) {
			t.Fatalf("Load() = %+v, want %+v", cfg, want)
		}
	})
}
