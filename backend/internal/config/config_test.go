package config_test

import (
	"fmt"
	"reflect"
	"strings"
	"testing"
	"time"

	"chem-factory/internal/config"
)

// validSecret is exactly 32 bytes and is not a placeholder.
const validSecret = "0123456789abcdef0123456789abcdef"

const (
	errSecretRequired    = "config: SECRET_KEY is required"
	errSecretTooShort    = "config: SECRET_KEY must be at least 32 characters"
	errSecretPlaceholder = "config: SECRET_KEY must not be a placeholder value"
	errHost              = "config: HOST must not be empty or contain whitespace"
)

func mapLookup(m map[string]string) func(string) (string, bool) {
	return func(key string) (string, bool) {
		v, ok := m[key]
		return v, ok
	}
}

func loadMap(t *testing.T, m map[string]string) (config.Config, error) {
	t.Helper()
	return config.LoadFrom(mapLookup(m))
}

func wantConfigError(t *testing.T, cfg config.Config, err error, wantErr string) {
	t.Helper()
	if err == nil {
		t.Fatalf("LoadFrom() error = nil, want %q", wantErr)
	}
	if err.Error() != wantErr {
		t.Fatalf("LoadFrom() error = %q, want %q", err.Error(), wantErr)
	}
	if !reflect.DeepEqual(cfg, config.Config{}) {
		t.Fatalf("LoadFrom() config = %+v, want zero Config on error", cfg)
	}
}

func TestDefaults(t *testing.T) {
	t.Parallel()

	cfg, err := loadMap(t, map[string]string{"SECRET_KEY": validSecret})
	if err != nil {
		t.Fatalf("LoadFrom() error = %v, want nil", err)
	}
	want := config.Config{
		Host:               "127.0.0.1",
		Port:               8090,
		SecretKey:          validSecret,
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
	if !reflect.DeepEqual(cfg, want) {
		t.Fatalf("LoadFrom() = %+v, want %+v", cfg, want)
	}
}

func TestLoadFromTrimsValuesAndEmptyMeansDefault(t *testing.T) {
	t.Parallel()

	cfg, err := loadMap(t, map[string]string{
		"SECRET_KEY":                  "  " + validSecret + "  ",
		"PORT":                        "   ",
		"HOST":                        "\t ",
		"DB_PATH":                     "   ",
		"GIN_MODE":                    "  ",
		"CORS_ALLOWED_ORIGINS":        "  ",
		"SHUTDOWN_TIMEOUT":            "\n ",
		"APP_ENV":                     "  ",
		"MINIO_ENDPOINT":              "  ",
		"MINIO_ACCESS_KEY":            "  ",
		"MINIO_SECRET_KEY":            "  ",
		"MINIO_BUCKET":                "  ",
		"MINIO_PUBLIC_URL":            "  ",
		"MINIO_API_CORS_ALLOW_ORIGIN": "  ",
	})
	if err != nil {
		t.Fatalf("LoadFrom() error = %v, want nil", err)
	}
	want := config.Config{
		Host:               "127.0.0.1",
		Port:               8090,
		SecretKey:          validSecret,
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
	if !reflect.DeepEqual(cfg, want) {
		t.Fatalf("LoadFrom() = %+v, want %+v", cfg, want)
	}
}

func TestLoadFromAllExplicitValid(t *testing.T) {
	t.Parallel()

	// All explicit values form a valid production configuration with
	// non-default MinIO credentials and explicitly provided MinIO URLs.
	cfg, err := loadMap(t, map[string]string{
		"SECRET_KEY":           " " + validSecret + " ",
		"PORT":                 " 9090 ",
		"HOST":                 " 0.0.0.0 ",
		"DB_PATH":              " /var/lib/app.db ",
		"GIN_MODE":             " debug ",
		"CORS_ALLOWED_ORIGINS": "HTTPS://App.Example.COM:443, http://localhost:5173 , https://app.example.com",
		"SHUTDOWN_TIMEOUT":     " 25s ",
		"APP_ENV":              " production ",
		"MINIO_ENDPOINT":       " https://minio.example.com ",
		"MINIO_ACCESS_KEY":     " asset-uploader ",
		"MINIO_SECRET_KEY":     " s3cr3t-value-xyz ",
		"MINIO_BUCKET":         " game-assets-2 ",
		"MINIO_PUBLIC_URL":     " https://cdn.example.com/game-assets-2/ ",
	})
	if err != nil {
		t.Fatalf("LoadFrom() error = %v, want nil", err)
	}
	want := config.Config{
		Host:               "0.0.0.0",
		Port:               9090,
		SecretKey:          validSecret,
		DBPath:             "/var/lib/app.db",
		GinMode:            "debug",
		CORSAllowedOrigins: []string{"https://app.example.com", "http://localhost:5173"},
		ShutdownTimeout:    25 * time.Second,
		AppEnv:             "production",
		MinioEndpoint:      "https://minio.example.com",
		MinioAccessKey:     "asset-uploader",
		MinioSecretKey:     "s3cr3t-value-xyz",
		MinioBucket:        "game-assets-2",
		MinioPublicURL:     "https://cdn.example.com/game-assets-2",
	}
	if !reflect.DeepEqual(cfg, want) {
		t.Fatalf("LoadFrom() = %+v, want %+v", cfg, want)
	}
}

func TestLookupNotOKIsUnset(t *testing.T) {
	t.Parallel()

	lookup := func(key string) (string, bool) {
		switch key {
		case "SECRET_KEY":
			return validSecret, true
		case "GIN_MODE":
			return "debug", false // value must be ignored when ok is false
		default:
			return "ignored", false
		}
	}
	cfg, err := config.LoadFrom(lookup)
	if err != nil {
		t.Fatalf("LoadFrom() error = %v, want nil", err)
	}
	if cfg.GinMode != "release" {
		t.Fatalf("GinMode = %q, want %q when lookup returns ok=false", cfg.GinMode, "release")
	}
	if cfg.Port != 8090 || cfg.Host != "127.0.0.1" {
		t.Fatalf("defaults not applied for ok=false values: %+v", cfg)
	}
}

func TestSecretKeyRequired(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name string
		env  map[string]string
	}{
		{name: "missing", env: map[string]string{}},
		{name: "empty", env: map[string]string{"SECRET_KEY": ""}},
		{name: "whitespace only", env: map[string]string{"SECRET_KEY": " \t\n "}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			cfg, err := loadMap(t, tc.env)
			wantConfigError(t, cfg, err, errSecretRequired)
		})
	}
}

func TestSecretKeyLength(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name    string
		secret  string
		wantErr string
	}{
		{name: "1 byte", secret: "a", wantErr: errSecretTooShort},
		{name: "31 bytes", secret: strings.Repeat("a", 31), wantErr: errSecretTooShort},
		{name: "31 bytes padded to 31 after trim", secret: "  " + strings.Repeat("a", 31) + "  ", wantErr: errSecretTooShort},
		{name: "short non-placeholder", secret: "short-secret-xyz", wantErr: errSecretTooShort},
		{name: "exactly 32 bytes", secret: validSecret, wantErr: ""},
		{name: "64 hex chars", secret: strings.Repeat("ab", 32), wantErr: ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			cfg, err := loadMap(t, map[string]string{"SECRET_KEY": tc.secret})
			if tc.wantErr == "" {
				if err != nil {
					t.Fatalf("LoadFrom() error = %v, want nil", err)
				}
				if cfg.SecretKey != strings.TrimSpace(tc.secret) {
					t.Fatalf("SecretKey = %q, want %q", cfg.SecretKey, strings.TrimSpace(tc.secret))
				}
				return
			}
			wantConfigError(t, cfg, err, tc.wantErr)
		})
	}
}

func TestSecretKeyPlaceholderExactValues(t *testing.T) {
	t.Parallel()

	// Every listed placeholder value is shorter than 32 bytes, so a short
	// placeholder violates both the length rule and the placeholder rule; both
	// violations are collected in the documented order.
	values := []string{
		"secretkey", "SecretKey", "SECRETKEY",
		"secret", "SECRET",
		"changeme", "CHANGEME", "ChangeMe",
		"change-me", "change_me",
		"your-secret-key", "YOUR_SECRET_KEY",
		"placeholder", "Placeholder",
	}
	for _, value := range values {
		t.Run(value, func(t *testing.T) {
			t.Parallel()
			cfg, err := loadMap(t, map[string]string{"SECRET_KEY": value})
			// Exact equality with the fixed template also proves the value is
			// never echoed in the error.
			wantConfigError(t, cfg, err, errSecretTooShort+"\n"+errSecretPlaceholder)
		})
	}
}

func TestSecretKeyPlaceholderSubstrings(t *testing.T) {
	t.Parallel()

	// Each value is at least 32 bytes, so the placeholder rule is the only
	// violation and the exact placeholder error is returned.
	values := []string{
		"this-is-a-changeme-value-padded-to-32",
		"THIS-IS-A-CHANGEME-VALUE-PADDED-TO-32",
		"xxxxxxxxxxxxxxxxxxxxxxxxplaceholder!",
		"01-0123456789abcdefghijklmnopqrstuvwxyz-placeholder",
		"replace-with-openssl-rand-hex-32",
		"example-secret-key-0123456789abcdef",
		"my-secretkey-0123456789abcdefghijklmn",
	}
	for _, value := range values {
		t.Run(value, func(t *testing.T) {
			t.Parallel()
			if len(value) < 32 {
				t.Fatalf("test value %q must be >= 32 bytes to isolate the placeholder rule", value)
			}
			cfg, err := loadMap(t, map[string]string{"SECRET_KEY": value})
			wantConfigError(t, cfg, err, errSecretPlaceholder)
			if strings.Contains(err.Error(), value) {
				t.Fatalf("error echoes SECRET_KEY value: %q", err.Error())
			}
		})
	}
}

func TestSecretKeyErrorsNeverEchoValue(t *testing.T) {
	t.Parallel()

	invalid := []string{
		strings.Repeat("z", 31),
		"changeme",
		"this-is-a-changeme-value-padded-to-32",
		"replace-with-openssl-rand-hex-32",
	}
	for _, value := range invalid {
		t.Run(value, func(t *testing.T) {
			t.Parallel()
			_, err := loadMap(t, map[string]string{"SECRET_KEY": value})
			if err == nil {
				t.Fatalf("LoadFrom() error = nil, want error for %q", value)
			}
			if strings.Contains(err.Error(), value) {
				t.Fatalf("error echoes SECRET_KEY value: %q", err.Error())
			}
		})
	}
}

func TestPort(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name    string
		value   string
		set     bool
		want    int
		wantErr string
	}{
		{name: "unset", want: 8090},
		{name: "empty", value: "", set: true, want: 8090},
		{name: "whitespace", value: "   ", set: true, want: 8090},
		{name: "min", value: "1", set: true, want: 1},
		{name: "max", value: "65535", set: true, want: 65535},
		{name: "typical", value: "3000", set: true, want: 3000},
		{name: "trimmed", value: " 8080 ", set: true, want: 8080},
		{name: "zero", value: "0", set: true, wantErr: `config: PORT must be an integer between 1 and 65535 (got "0")`},
		{name: "too high", value: "65536", set: true, wantErr: `config: PORT must be an integer between 1 and 65535 (got "65536")`},
		{name: "negative", value: "-1", set: true, wantErr: `config: PORT must be an integer between 1 and 65535 (got "-1")`},
		{name: "not a number", value: "abc", set: true, wantErr: `config: PORT must be an integer between 1 and 65535 (got "abc")`},
		{name: "float", value: "80.90", set: true, wantErr: `config: PORT must be an integer between 1 and 65535 (got "80.90")`},
		{name: "hex", value: "0x1f90", set: true, wantErr: `config: PORT must be an integer between 1 and 65535 (got "0x1f90")`},
		{name: "trailing junk", value: "8090 extra", set: true, wantErr: `config: PORT must be an integer between 1 and 65535 (got "8090 extra")`},
		{name: "got is trimmed", value: " 70000 ", set: true, wantErr: `config: PORT must be an integer between 1 and 65535 (got "70000")`},
		{name: "overflow", value: "99999999999999999999999999", set: true, wantErr: `config: PORT must be an integer between 1 and 65535 (got "99999999999999999999999999")`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			env := map[string]string{"SECRET_KEY": validSecret}
			if tc.set {
				env["PORT"] = tc.value
			}
			cfg, err := loadMap(t, env)
			if tc.wantErr != "" {
				wantConfigError(t, cfg, err, tc.wantErr)
				return
			}
			if err != nil {
				t.Fatalf("LoadFrom() error = %v, want nil", err)
			}
			if cfg.Port != tc.want {
				t.Fatalf("Port = %d, want %d", cfg.Port, tc.want)
			}
		})
	}
}

func TestHost(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name    string
		value   string
		set     bool
		want    string
		wantErr bool
	}{
		{name: "unset", want: "127.0.0.1"},
		{name: "empty", value: "", set: true, want: "127.0.0.1"},
		{name: "whitespace only", value: " \t ", set: true, want: "127.0.0.1"},
		{name: "all interfaces", value: "0.0.0.0", set: true, want: "0.0.0.0"},
		{name: "localhost trimmed", value: " localhost ", set: true, want: "localhost"},
		{name: "ipv6", value: "::1", set: true, want: "::1"},
		{name: "space inside", value: "local host", set: true, wantErr: true},
		{name: "tab inside", value: "localhost\tfoo", set: true, wantErr: true},
		{name: "newline inside", value: "localhost\nfoo", set: true, wantErr: true},
		{name: "unicode space inside", value: "local\u00a0host", set: true, wantErr: true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			env := map[string]string{"SECRET_KEY": validSecret}
			if tc.set {
				env["HOST"] = tc.value
			}
			cfg, err := loadMap(t, env)
			if tc.wantErr {
				wantConfigError(t, cfg, err, errHost)
				return
			}
			if err != nil {
				t.Fatalf("LoadFrom() error = %v, want nil", err)
			}
			if cfg.Host != tc.want {
				t.Fatalf("Host = %q, want %q", cfg.Host, tc.want)
			}
		})
	}
}

func TestDBPath(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name  string
		value string
		set   bool
		want  string
	}{
		{name: "unset", want: "sqlite.db"},
		{name: "empty", value: "", set: true, want: "sqlite.db"},
		{name: "whitespace only", value: "   ", set: true, want: "sqlite.db"},
		{name: "custom", value: "data/app.db", set: true, want: "data/app.db"},
		{name: "trimmed", value: " /tmp/app.db ", set: true, want: "/tmp/app.db"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			env := map[string]string{"SECRET_KEY": validSecret}
			if tc.set {
				env["DB_PATH"] = tc.value
			}
			cfg, err := loadMap(t, env)
			if err != nil {
				t.Fatalf("LoadFrom() error = %v, want nil", err)
			}
			if cfg.DBPath != tc.want {
				t.Fatalf("DBPath = %q, want %q", cfg.DBPath, tc.want)
			}
		})
	}
}

func TestGinMode(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name    string
		value   string
		set     bool
		want    string
		wantErr string
	}{
		{name: "unset", want: "release"},
		{name: "empty", value: "", set: true, want: "release"},
		{name: "whitespace only", value: "  ", set: true, want: "release"},
		{name: "debug", value: "debug", set: true, want: "debug"},
		{name: "test", value: "test", set: true, want: "test"},
		{name: "release", value: "release", set: true, want: "release"},
		{name: "trimmed", value: " debug ", set: true, want: "debug"},
		{name: "unknown", value: "staging", set: true, wantErr: `config: GIN_MODE must be one of debug, test, release (got "staging")`},
		{name: "wrong case", value: "Release", set: true, wantErr: `config: GIN_MODE must be one of debug, test, release (got "Release")`},
		{name: "trimmed in got", value: " production ", set: true, wantErr: `config: GIN_MODE must be one of debug, test, release (got "production")`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			env := map[string]string{"SECRET_KEY": validSecret}
			if tc.set {
				env["GIN_MODE"] = tc.value
			}
			cfg, err := loadMap(t, env)
			if tc.wantErr != "" {
				wantConfigError(t, cfg, err, tc.wantErr)
				return
			}
			if err != nil {
				t.Fatalf("LoadFrom() error = %v, want nil", err)
			}
			if cfg.GinMode != tc.want {
				t.Fatalf("GinMode = %q, want %q", cfg.GinMode, tc.want)
			}
		})
	}
}

func TestCORSAllowedOriginsValid(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name  string
		value string
		set   bool
		want  []string
	}{
		{name: "unset", want: nil},
		{name: "empty", value: "", set: true, want: nil},
		{name: "whitespace only", value: "   ", set: true, want: nil},
		{name: "only commas", value: " , , ", set: true, want: nil},
		{name: "single", value: "http://localhost:3000", set: true, want: []string{"http://localhost:3000"}},
		{name: "two", value: "http://localhost:3000, https://app.example.com", set: true, want: []string{"http://localhost:3000", "https://app.example.com"}},
		{name: "trim and drop empty", value: " http://a.com , , https://b.com ,", set: true, want: []string{"http://a.com", "https://b.com"}},
		{name: "dedupe exact", value: "http://a.com,http://a.com, http://a.com", set: true, want: []string{"http://a.com"}},
		{name: "lowercase scheme and host", value: "HTTP://LocalHost:3000", set: true, want: []string{"http://localhost:3000"}},
		{name: "lowercase no port", value: "Https://Example.COM", set: true, want: []string{"https://example.com"}},
		{name: "strip http default port", value: "http://example.com:80", set: true, want: []string{"http://example.com"}},
		{name: "strip https default port", value: "https://example.com:443", set: true, want: []string{"https://example.com"}},
		{name: "keep https on http port", value: "https://example.com:80", set: true, want: []string{"https://example.com:80"}},
		{name: "keep http on https port", value: "http://example.com:443", set: true, want: []string{"http://example.com:443"}},
		{name: "keep non-default port", value: "http://example.com:8080", set: true, want: []string{"http://example.com:8080"}},
		{name: "ipv4 with port", value: "http://127.0.0.1:5173", set: true, want: []string{"http://127.0.0.1:5173"}},
		{name: "ipv6 with port", value: "http://[::1]:3000", set: true, want: []string{"http://[::1]:3000"}},
		{name: "ipv6 default port stripped", value: "http://[::1]:80", set: true, want: []string{"http://[::1]"}},
		{name: "ipv6 https lowercase default stripped", value: "HTTPS://[2001:DB8::1]:443", set: true, want: []string{"https://[2001:db8::1]"}},
		{name: "dedupe after normalization", value: "HTTP://A.COM:80, http://a.com, http://a.com:80", set: true, want: []string{"http://a.com"}},
		{name: "preserve order", value: "https://z.com,http://a.com,https://m.com", set: true, want: []string{"https://z.com", "http://a.com", "https://m.com"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			env := map[string]string{"SECRET_KEY": validSecret}
			if tc.set {
				env["CORS_ALLOWED_ORIGINS"] = tc.value
			}
			cfg, err := loadMap(t, env)
			if err != nil {
				t.Fatalf("LoadFrom() error = %v, want nil", err)
			}
			if !reflect.DeepEqual(cfg.CORSAllowedOrigins, tc.want) {
				t.Fatalf("CORSAllowedOrigins = %#v, want %#v", cfg.CORSAllowedOrigins, tc.want)
			}
		})
	}
}

func TestCORSAllowedOriginsInvalid(t *testing.T) {
	t.Parallel()

	const wantEntryErr = "config: CORS_ALLOWED_ORIGINS entry must be an exact origin like http://localhost:3000"

	cases := []struct {
		name  string
		value string
	}{
		{name: "wildcard", value: "*"},
		{name: "wildcard trimmed", value: " * "},
		{name: "wildcard in host", value: "http://*.example.com"},
		{name: "null", value: "null"},
		{name: "null case-insensitive", value: "NULL"},
		{name: "no scheme", value: "localhost:3000"},
		{name: "no scheme host only", value: "example.com"},
		{name: "scheme-relative", value: "//localhost:3000"},
		{name: "ftp scheme", value: "ftp://example.com"},
		{name: "ws scheme", value: "ws://example.com"},
		{name: "empty host http", value: "http://"},
		{name: "empty host https", value: "https://"},
		{name: "port only host", value: "http://:3000"},
		{name: "userinfo user", value: "http://user@example.com"},
		{name: "userinfo user and password", value: "http://user:pass@example.com"},
		{name: "path", value: "http://example.com/path"},
		{name: "trailing slash", value: "http://example.com/"},
		{name: "query", value: "http://example.com?x=1"},
		{name: "empty query", value: "http://example.com?"},
		{name: "fragment", value: "http://example.com#frag"},
		{name: "empty fragment", value: "http://example.com#"},
		{name: "space inside", value: "http://local host"},
		{name: "non-numeric port", value: "http://example.com:abc"},
		{name: "empty port", value: "http://example.com:"},
		{name: "opaque", value: "http:example.com"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			cfg, err := loadMap(t, map[string]string{
				"SECRET_KEY":           validSecret,
				"CORS_ALLOWED_ORIGINS": tc.value,
			})
			wantConfigError(t, cfg, err, wantEntryErr)
		})
	}
}

func TestCORSAllowedOriginsCollectsAllInvalidEntries(t *testing.T) {
	t.Parallel()

	cfg, err := loadMap(t, map[string]string{
		"SECRET_KEY":           validSecret,
		"CORS_ALLOWED_ORIGINS": "*, http://ok.com, http://a.com/path, null",
	})
	wantEntryErr := "config: CORS_ALLOWED_ORIGINS entry must be an exact origin like http://localhost:3000"
	wantErr := strings.Join([]string{wantEntryErr, wantEntryErr, wantEntryErr}, "\n")
	wantConfigError(t, cfg, err, wantErr)
}

func TestCORSAllowedOriginsDedupesBeforeValidating(t *testing.T) {
	t.Parallel()

	cfg, err := loadMap(t, map[string]string{
		"SECRET_KEY":           validSecret,
		"CORS_ALLOWED_ORIGINS": "*, *,  * ",
	})
	wantConfigError(t, cfg, err,
		"config: CORS_ALLOWED_ORIGINS entry must be an exact origin like http://localhost:3000")
}

func TestShutdownTimeout(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name    string
		value   string
		set     bool
		want    time.Duration
		wantErr string
	}{
		{name: "unset", want: 10 * time.Second},
		{name: "empty", value: "", set: true, want: 10 * time.Second},
		{name: "whitespace only", value: "  ", set: true, want: 10 * time.Second},
		{name: "seconds", value: "30s", set: true, want: 30 * time.Second},
		{name: "compound", value: "1m30s", set: true, want: 90 * time.Second},
		{name: "milliseconds", value: "500ms", set: true, want: 500 * time.Millisecond},
		{name: "trimmed", value: " 15s ", set: true, want: 15 * time.Second},
		{name: "zero", value: "0s", set: true, wantErr: `config: SHUTDOWN_TIMEOUT must be a positive duration (got "0s")`},
		{name: "negative", value: "-5s", set: true, wantErr: `config: SHUTDOWN_TIMEOUT must be a positive duration (got "-5s")`},
		{name: "missing unit", value: "10", set: true, wantErr: `config: SHUTDOWN_TIMEOUT must be a positive duration (got "10")`},
		{name: "not a duration", value: "abc", set: true, wantErr: `config: SHUTDOWN_TIMEOUT must be a positive duration (got "abc")`},
		{name: "trimmed in got", value: " -1s ", set: true, wantErr: `config: SHUTDOWN_TIMEOUT must be a positive duration (got "-1s")`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			env := map[string]string{"SECRET_KEY": validSecret}
			if tc.set {
				env["SHUTDOWN_TIMEOUT"] = tc.value
			}
			cfg, err := loadMap(t, env)
			if tc.wantErr != "" {
				wantConfigError(t, cfg, err, tc.wantErr)
				return
			}
			if err != nil {
				t.Fatalf("LoadFrom() error = %v, want nil", err)
			}
			if cfg.ShutdownTimeout != tc.want {
				t.Fatalf("ShutdownTimeout = %s, want %s", cfg.ShutdownTimeout, tc.want)
			}
		})
	}
}

func TestMultipleErrorsJoinedInDocumentedOrder(t *testing.T) {
	t.Parallel()

	cfg, err := loadMap(t, map[string]string{
		"PORT":                 "0",
		"HOST":                 "bad host",
		"GIN_MODE":             "staging",
		"CORS_ALLOWED_ORIGINS": "*, http://a.com/path",
		"SHUTDOWN_TIMEOUT":     "-1s",
	})
	wantErr := strings.Join([]string{
		errSecretRequired,
		`config: PORT must be an integer between 1 and 65535 (got "0")`,
		errHost,
		`config: GIN_MODE must be one of debug, test, release (got "staging")`,
		`config: CORS_ALLOWED_ORIGINS entry must be an exact origin like http://localhost:3000`,
		`config: CORS_ALLOWED_ORIGINS entry must be an exact origin like http://localhost:3000`,
		`config: SHUTDOWN_TIMEOUT must be a positive duration (got "-1s")`,
	}, "\n")
	wantConfigError(t, cfg, err, wantErr)
}

func TestMultipleSecretErrorsJoinedBeforeLaterChecks(t *testing.T) {
	t.Parallel()

	cfg, err := loadMap(t, map[string]string{
		"SECRET_KEY": "changeme",
		"PORT":       "abc",
	})
	wantErr := strings.Join([]string{
		errSecretTooShort,
		errSecretPlaceholder,
		`config: PORT must be an integer between 1 and 65535 (got "abc")`,
	}, "\n")
	wantConfigError(t, cfg, err, wantErr)
}

func TestAddr(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name string
		cfg  config.Config
		want string
	}{
		{name: "ipv4", cfg: config.Config{Host: "127.0.0.1", Port: 8090}, want: "127.0.0.1:8090"},
		{name: "all interfaces", cfg: config.Config{Host: "0.0.0.0", Port: 80}, want: "0.0.0.0:80"},
		{name: "hostname", cfg: config.Config{Host: "localhost", Port: 3000}, want: "localhost:3000"},
		{name: "ipv6 loopback", cfg: config.Config{Host: "::1", Port: 8090}, want: "[::1]:8090"},
		{name: "ipv6 global", cfg: config.Config{Host: "2001:db8::1", Port: 443}, want: "[2001:db8::1]:443"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			if got := tc.cfg.Addr(); got != tc.want {
				t.Fatalf("Addr() = %q, want %q", got, tc.want)
			}
		})
	}

	cfg, err := loadMap(t, map[string]string{"SECRET_KEY": validSecret})
	if err != nil {
		t.Fatalf("LoadFrom() error = %v, want nil", err)
	}
	if got := cfg.Addr(); got != "127.0.0.1:8090" {
		t.Fatalf("default Addr() = %q, want %q", got, "127.0.0.1:8090")
	}
}

func TestStringRedactsSecretKey(t *testing.T) {
	t.Parallel()

	const secret = "super-secret-value-that-must-never-appear-0123456789"
	const minioSecret = "minio-secret-that-must-never-appear-0123456789"
	const minioAccess = "minio-access-that-must-not-appear-9876543210"
	cfg := config.Config{
		Host:               "127.0.0.1",
		Port:               8090,
		SecretKey:          secret,
		DBPath:             "sqlite.db",
		GinMode:            "release",
		CORSAllowedOrigins: []string{"http://localhost:3000"},
		ShutdownTimeout:    10 * time.Second,
		AppEnv:             "production",
		MinioEndpoint:      "https://minio.example.com",
		MinioAccessKey:     minioAccess,
		MinioSecretKey:     minioSecret,
		MinioBucket:        "chem-factory-assets",
		MinioPublicURL:     "https://cdn.example.com/chem-factory-assets",
	}

	// %#v is intentionally not included: Go's Go-syntax dump bypasses
	// Stringer for every type and cannot be redacted by String().
	renderings := []string{
		cfg.String(),
		fmt.Sprint(cfg),
		fmt.Sprintf("%v", cfg),
		fmt.Sprintf("%+v", cfg),
	}
	for i, got := range renderings {
		for _, leaked := range []string{secret, minioSecret, minioAccess} {
			if strings.Contains(got, leaked) {
				t.Fatalf("rendering %d leaks a credential (%q): %q", i, leaked, got)
			}
		}
	}
	for _, want := range []string{
		`SecretKey:"<redacted>"`,
		`MinioAccessKey:"<redacted>"`,
		`MinioSecretKey:"<redacted>"`,
	} {
		if !strings.Contains(cfg.String(), want) {
			t.Fatalf("String() = %q, want it to contain %q", cfg.String(), want)
		}
	}
	for _, want := range []string{
		"127.0.0.1", "8090", "sqlite.db", "release", "http://localhost:3000", "10s",
		"production", "https://minio.example.com", "chem-factory-assets",
		"https://cdn.example.com/chem-factory-assets",
	} {
		if !strings.Contains(cfg.String(), want) {
			t.Fatalf("String() = %q, want it to contain %q", cfg.String(), want)
		}
	}

	// A zero Config and a populated one from LoadFrom redact as well.
	if got := (config.Config{}).String(); !strings.Contains(got, "<redacted>") {
		t.Fatalf("zero Config.String() = %q, want redacted marker", got)
	}
	loaded, err := loadMap(t, map[string]string{"SECRET_KEY": validSecret})
	if err != nil {
		t.Fatalf("LoadFrom() error = %v, want nil", err)
	}
	if strings.Contains(loaded.String(), validSecret) {
		t.Fatalf("String() leaks secret: %q", loaded.String())
	}
	if strings.Contains(loaded.String(), "minioadmin") {
		t.Fatalf("String() leaks MinIO credential defaults: %q", loaded.String())
	}
}

func TestEnvExamplePlaceholderIsRejected(t *testing.T) {
	t.Parallel()

	// Literal from .env.example (section 4 of the foundation design).
	const envExamplePlaceholder = "replace-with-openssl-rand-hex-32"
	if len(envExamplePlaceholder) < 32 {
		t.Fatalf("placeholder literal length = %d, want >= 32 so rejection is due to the placeholder rule", len(envExamplePlaceholder))
	}

	cfg, err := loadMap(t, map[string]string{"SECRET_KEY": envExamplePlaceholder})
	wantConfigError(t, cfg, err, errSecretPlaceholder)
	if strings.Contains(err.Error(), envExamplePlaceholder) {
		t.Fatalf("error echoes SECRET_KEY value: %q", err.Error())
	}
}

const (
	errAppEnvFmt          = "config: APP_ENV must be one of development, production (got %q)"
	errMinioEndpoint      = "config: MINIO_ENDPOINT must be an http or https URL with a host and no path, query, fragment or userinfo"
	errMinioAccessKey     = "config: MINIO_ACCESS_KEY must not be empty or contain whitespace"
	errMinioBucketFmt     = "config: MINIO_BUCKET must be 3 to 63 characters of lowercase letters, digits or hyphens, starting and ending with a letter or digit (got %q)"
	errMinioPublicURL     = "config: MINIO_PUBLIC_URL must be an http or https URL with a host and no query, fragment or userinfo"
	errMinioEndpointProd  = "config: MINIO_ENDPOINT must be explicitly set in production"
	errMinioAccessKeyProd = "config: MINIO_ACCESS_KEY must not use the development default in production"
	errMinioSecretKeyProd = "config: MINIO_SECRET_KEY must not use the development default in production"
	errMinioPublicURLProd = "config: MINIO_PUBLIC_URL must be explicitly set in production"
)

// validProductionEnv returns a minimal valid production environment.
func validProductionEnv() map[string]string {
	return map[string]string{
		"SECRET_KEY":       validSecret,
		"APP_ENV":          "production",
		"MINIO_ENDPOINT":   "https://minio.example.com",
		"MINIO_ACCESS_KEY": "asset-uploader",
		"MINIO_SECRET_KEY": "asset-secret-value",
		"MINIO_PUBLIC_URL": "https://cdn.example.com/assets",
	}
}

// withEnv returns a copy of base with key set to value.
func withEnv(base map[string]string, key, value string) map[string]string {
	out := make(map[string]string, len(base)+1)
	for k, v := range base {
		out[k] = v
	}
	out[key] = value
	return out
}

func TestAppEnv(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name    string
		env     map[string]string
		want    string
		wantErr string
	}{
		{name: "unset", env: map[string]string{"SECRET_KEY": validSecret}, want: "development"},
		{name: "empty", env: map[string]string{"SECRET_KEY": validSecret, "APP_ENV": ""}, want: "development"},
		{name: "whitespace only", env: map[string]string{"SECRET_KEY": validSecret, "APP_ENV": " \t "}, want: "development"},
		{name: "development", env: map[string]string{"SECRET_KEY": validSecret, "APP_ENV": "development"}, want: "development"},
		{name: "development trimmed", env: map[string]string{"SECRET_KEY": validSecret, "APP_ENV": " development "}, want: "development"},
		{name: "production", env: validProductionEnv(), want: "production"},
		{name: "production trimmed", env: withEnv(validProductionEnv(), "APP_ENV", " production "), want: "production"},
		{name: "unknown staging", env: map[string]string{"SECRET_KEY": validSecret, "APP_ENV": "staging"}, wantErr: fmt.Sprintf(errAppEnvFmt, "staging")},
		{name: "wrong case", env: map[string]string{"SECRET_KEY": validSecret, "APP_ENV": "Production"}, wantErr: fmt.Sprintf(errAppEnvFmt, "Production")},
		{name: "upper case", env: map[string]string{"SECRET_KEY": validSecret, "APP_ENV": "PRODUCTION"}, wantErr: fmt.Sprintf(errAppEnvFmt, "PRODUCTION")},
		{name: "abbreviation", env: map[string]string{"SECRET_KEY": validSecret, "APP_ENV": "prod"}, wantErr: fmt.Sprintf(errAppEnvFmt, "prod")},
		{name: "trimmed in error", env: map[string]string{"SECRET_KEY": validSecret, "APP_ENV": " staging "}, wantErr: fmt.Sprintf(errAppEnvFmt, "staging")},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			cfg, err := loadMap(t, tc.env)
			if tc.wantErr != "" {
				wantConfigError(t, cfg, err, tc.wantErr)
				return
			}
			if err != nil {
				t.Fatalf("LoadFrom() error = %v, want nil", err)
			}
			if cfg.AppEnv != tc.want {
				t.Fatalf("AppEnv = %q, want %q", cfg.AppEnv, tc.want)
			}
		})
	}
}

func TestMinioEndpoint(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name    string
		value   string
		set     bool
		want    string
		wantErr string
	}{
		{name: "unset", want: "http://localhost:9000"},
		{name: "empty", value: "", set: true, want: "http://localhost:9000"},
		{name: "whitespace only", value: "  \t ", set: true, want: "http://localhost:9000"},
		{name: "http localhost", value: "http://localhost:9000", set: true, want: "http://localhost:9000"},
		{name: "https host", value: "https://minio.example.com", set: true, want: "https://minio.example.com"},
		{name: "https host with port", value: "https://minio.example.com:9443", set: true, want: "https://minio.example.com:9443"},
		{name: "ipv4", value: "http://127.0.0.1:9000", set: true, want: "http://127.0.0.1:9000"},
		{name: "ipv6", value: "http://[::1]:9000", set: true, want: "http://[::1]:9000"},
		{name: "trimmed", value: " https://minio.example.com ", set: true, want: "https://minio.example.com"},
		{name: "uppercase scheme and host accepted", value: "HTTPS://MinIO.Example.com", set: true, want: "HTTPS://MinIO.Example.com"},

		{name: "no scheme host port", value: "localhost:9000", set: true, wantErr: errMinioEndpoint},
		{name: "no scheme host", value: "minio.example.com", set: true, wantErr: errMinioEndpoint},
		{name: "scheme relative", value: "//minio.example.com:9000", set: true, wantErr: errMinioEndpoint},
		{name: "ftp scheme", value: "ftp://minio.example.com", set: true, wantErr: errMinioEndpoint},
		{name: "ws scheme", value: "ws://minio.example.com", set: true, wantErr: errMinioEndpoint},
		{name: "empty host http", value: "http://", set: true, wantErr: errMinioEndpoint},
		{name: "empty host https", value: "https://", set: true, wantErr: errMinioEndpoint},
		{name: "port only host", value: "http://:9000", set: true, wantErr: errMinioEndpoint},
		{name: "userinfo user", value: "http://user@minio.example.com", set: true, wantErr: errMinioEndpoint},
		{name: "userinfo user and password", value: "http://user:pass@minio.example.com", set: true, wantErr: errMinioEndpoint},
		{name: "path", value: "http://minio.example.com/bucket", set: true, wantErr: errMinioEndpoint},
		{name: "trailing slash", value: "http://minio.example.com/", set: true, wantErr: errMinioEndpoint},
		{name: "query", value: "http://minio.example.com?x=1", set: true, wantErr: errMinioEndpoint},
		{name: "empty query", value: "http://minio.example.com?", set: true, wantErr: errMinioEndpoint},
		{name: "fragment", value: "http://minio.example.com#frag", set: true, wantErr: errMinioEndpoint},
		{name: "empty fragment", value: "http://minio.example.com#", set: true, wantErr: errMinioEndpoint},
		{name: "space inside", value: "http://local host", set: true, wantErr: errMinioEndpoint},
		{name: "wildcard host", value: "https://*.example.com", set: true, wantErr: errMinioEndpoint},
		{name: "non-numeric port", value: "http://minio.example.com:abc", set: true, wantErr: errMinioEndpoint},
		{name: "empty port", value: "http://minio.example.com:", set: true, wantErr: errMinioEndpoint},
		{name: "opaque", value: "http:minio.example.com", set: true, wantErr: errMinioEndpoint},
		{name: "trimmed in error", value: "  ftp://minio.example.com  ", set: true, wantErr: errMinioEndpoint},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			env := map[string]string{"SECRET_KEY": validSecret}
			if tc.set {
				env["MINIO_ENDPOINT"] = tc.value
			}
			cfg, err := loadMap(t, env)
			if tc.wantErr != "" {
				wantConfigError(t, cfg, err, tc.wantErr)
				return
			}
			if err != nil {
				t.Fatalf("LoadFrom() error = %v, want nil", err)
			}
			if cfg.MinioEndpoint != tc.want {
				t.Fatalf("MinioEndpoint = %q, want %q", cfg.MinioEndpoint, tc.want)
			}
		})
	}
}

func TestMinioAccessKey(t *testing.T) {
	t.Parallel()

	valid := []struct {
		name  string
		value string
		set   bool
		want  string
	}{
		{name: "unset", want: "minioadmin"},
		{name: "empty", value: "", set: true, want: "minioadmin"},
		{name: "whitespace only", value: " \t\n ", set: true, want: "minioadmin"},
		{name: "custom", value: "asset-uploader", set: true, want: "asset-uploader"},
		{name: "trimmed", value: "  asset-uploader  ", set: true, want: "asset-uploader"},
		{name: "symbols", value: "AKIA1234-_./", set: true, want: "AKIA1234-_./"},
	}
	for _, tc := range valid {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			env := map[string]string{"SECRET_KEY": validSecret}
			if tc.set {
				env["MINIO_ACCESS_KEY"] = tc.value
			}
			cfg, err := loadMap(t, env)
			if err != nil {
				t.Fatalf("LoadFrom() error = %v, want nil", err)
			}
			if cfg.MinioAccessKey != tc.want {
				t.Fatalf("MinioAccessKey = %q, want %q", cfg.MinioAccessKey, tc.want)
			}
		})
	}

	invalid := []string{"bad key", "bad\tkey", "bad\nkey", "bad\u00a0key"}
	for _, value := range invalid {
		t.Run(fmt.Sprintf("invalid %q", value), func(t *testing.T) {
			t.Parallel()
			cfg, err := loadMap(t, map[string]string{
				"SECRET_KEY":       validSecret,
				"MINIO_ACCESS_KEY": value,
			})
			wantConfigError(t, cfg, err, errMinioAccessKey)
			if strings.Contains(err.Error(), value) {
				t.Fatalf("error echoes MINIO_ACCESS_KEY value: %q", err.Error())
			}
		})
	}
}

func TestMinioSecretKey(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name  string
		value string
		set   bool
		want  string
	}{
		{name: "unset", want: "minioadmin"},
		{name: "empty", value: "", set: true, want: "minioadmin"},
		{name: "whitespace only", value: " \t\n ", set: true, want: "minioadmin"},
		{name: "custom", value: "asset-secret-value", set: true, want: "asset-secret-value"},
		{name: "trimmed", value: "  asset-secret-value  ", set: true, want: "asset-secret-value"},
		{name: "internal space allowed", value: "pass word", set: true, want: "pass word"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			env := map[string]string{"SECRET_KEY": validSecret}
			if tc.set {
				env["MINIO_SECRET_KEY"] = tc.value
			}
			cfg, err := loadMap(t, env)
			if err != nil {
				t.Fatalf("LoadFrom() error = %v, want nil", err)
			}
			if cfg.MinioSecretKey != tc.want {
				t.Fatalf("MinioSecretKey = %q, want %q", cfg.MinioSecretKey, tc.want)
			}
		})
	}
}

func TestMinioBucket(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name    string
		value   string
		set     bool
		want    string
		wantErr string
	}{
		{name: "unset", want: "chem-factory-assets"},
		{name: "empty", value: "", set: true, want: "chem-factory-assets"},
		{name: "whitespace only", value: " \t ", set: true, want: "chem-factory-assets"},
		{name: "trimmed", value: " game-assets ", set: true, want: "game-assets"},
		{name: "min length 3", value: "abc", set: true, want: "abc"},
		{name: "max length 63", value: strings.Repeat("a", 63), set: true, want: strings.Repeat("a", 63)},
		{name: "hyphen inside", value: "game-assets-2", set: true, want: "game-assets-2"},
		{name: "double hyphen", value: "a--b", set: true, want: "a--b"},
		{name: "digits with hyphen", value: "0-9", set: true, want: "0-9"},

		{name: "too short", value: "ab", set: true, wantErr: fmt.Sprintf(errMinioBucketFmt, "ab")},
		{name: "too long", value: strings.Repeat("a", 64), set: true, wantErr: fmt.Sprintf(errMinioBucketFmt, strings.Repeat("a", 64))},
		{name: "uppercase", value: "Game-Assets", set: true, wantErr: fmt.Sprintf(errMinioBucketFmt, "Game-Assets")},
		{name: "underscore", value: "game_assets", set: true, wantErr: fmt.Sprintf(errMinioBucketFmt, "game_assets")},
		{name: "dot", value: "game.assets", set: true, wantErr: fmt.Sprintf(errMinioBucketFmt, "game.assets")},
		{name: "leading hyphen", value: "-game", set: true, wantErr: fmt.Sprintf(errMinioBucketFmt, "-game")},
		{name: "trailing hyphen", value: "game-", set: true, wantErr: fmt.Sprintf(errMinioBucketFmt, "game-")},
		{name: "space inside", value: "game assets", set: true, wantErr: fmt.Sprintf(errMinioBucketFmt, "game assets")},
		{name: "tab inside", value: "game\tassets", set: true, wantErr: fmt.Sprintf(errMinioBucketFmt, "game\tassets")},
		{name: "slash", value: "game/assets", set: true, wantErr: fmt.Sprintf(errMinioBucketFmt, "game/assets")},
		{name: "non-ascii", value: "gämes", set: true, wantErr: fmt.Sprintf(errMinioBucketFmt, "gämes")},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			env := map[string]string{"SECRET_KEY": validSecret}
			if tc.set {
				env["MINIO_BUCKET"] = tc.value
			}
			cfg, err := loadMap(t, env)
			if tc.wantErr != "" {
				wantConfigError(t, cfg, err, tc.wantErr)
				return
			}
			if err != nil {
				t.Fatalf("LoadFrom() error = %v, want nil", err)
			}
			if cfg.MinioBucket != tc.want {
				t.Fatalf("MinioBucket = %q, want %q", cfg.MinioBucket, tc.want)
			}
		})
	}
}

func TestMinioPublicURL(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name    string
		value   string
		set     bool
		want    string
		wantErr string
	}{
		{name: "unset", want: "http://localhost:9000/chem-factory-assets"},
		{name: "empty", value: "", set: true, want: "http://localhost:9000/chem-factory-assets"},
		{name: "whitespace only", value: " \t ", set: true, want: "http://localhost:9000/chem-factory-assets"},
		{name: "default explicit", value: "http://localhost:9000/chem-factory-assets", set: true, want: "http://localhost:9000/chem-factory-assets"},
		{name: "custom host trim", value: " https://cdn.example.com/assets/ ", set: true, want: "https://cdn.example.com/assets"},
		{name: "strips multiple trailing slashes", value: "https://cdn.example.com/assets///", set: true, want: "https://cdn.example.com/assets"},
		{name: "strips root slash", value: "https://cdn.example.com/", set: true, want: "https://cdn.example.com"},
		{name: "no path stays", value: "https://cdn.example.com", set: true, want: "https://cdn.example.com"},
		{name: "ipv6 with path", value: "http://[::1]:9000/bucket/", set: true, want: "http://[::1]:9000/bucket"},
		{name: "preserves case", value: "HTTPS://CDN.Example.com/Assets/", set: true, want: "HTTPS://CDN.Example.com/Assets"},

		{name: "no scheme", value: "cdn.example.com/assets", set: true, wantErr: errMinioPublicURL},
		{name: "ftp scheme", value: "ftp://cdn.example.com/assets", set: true, wantErr: errMinioPublicURL},
		{name: "scheme relative", value: "//cdn.example.com/assets", set: true, wantErr: errMinioPublicURL},
		{name: "empty host", value: "https://", set: true, wantErr: errMinioPublicURL},
		{name: "empty host with path", value: "https:///assets", set: true, wantErr: errMinioPublicURL},
		{name: "port only host", value: "http://:9000/assets", set: true, wantErr: errMinioPublicURL},
		{name: "userinfo", value: "https://user:pass@cdn.example.com/assets", set: true, wantErr: errMinioPublicURL},
		{name: "query", value: "https://cdn.example.com/assets?x=1", set: true, wantErr: errMinioPublicURL},
		{name: "empty query", value: "https://cdn.example.com/assets?", set: true, wantErr: errMinioPublicURL},
		{name: "fragment", value: "https://cdn.example.com/assets#frag", set: true, wantErr: errMinioPublicURL},
		{name: "space inside", value: "https://cdn.example.com/my assets", set: true, wantErr: errMinioPublicURL},
		{name: "wildcard host", value: "https://*.example.com/assets", set: true, wantErr: errMinioPublicURL},
		{name: "non-numeric port", value: "https://cdn.example.com:abc/assets", set: true, wantErr: errMinioPublicURL},
		{name: "empty port", value: "https://cdn.example.com:/assets", set: true, wantErr: errMinioPublicURL},
		{name: "opaque", value: "https:cdn.example.com/assets", set: true, wantErr: errMinioPublicURL},
		{name: "trimmed in error", value: "  https://cdn.example.com/assets?x=1  ", set: true, wantErr: errMinioPublicURL},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			env := map[string]string{"SECRET_KEY": validSecret}
			if tc.set {
				env["MINIO_PUBLIC_URL"] = tc.value
			}
			cfg, err := loadMap(t, env)
			if tc.wantErr != "" {
				wantConfigError(t, cfg, err, tc.wantErr)
				return
			}
			if err != nil {
				t.Fatalf("LoadFrom() error = %v, want nil", err)
			}
			if cfg.MinioPublicURL != tc.want {
				t.Fatalf("MinioPublicURL = %q, want %q", cfg.MinioPublicURL, tc.want)
			}
		})
	}
}

func TestProductionMinioFailClosed(t *testing.T) {
	t.Parallel()

	t.Run("valid production config passes", func(t *testing.T) {
		t.Parallel()
		cfg, err := loadMap(t, validProductionEnv())
		if err != nil {
			t.Fatalf("LoadFrom() error = %v, want nil", err)
		}
		if cfg.AppEnv != "production" || cfg.MinioAccessKey != "asset-uploader" ||
			cfg.MinioSecretKey != "asset-secret-value" || cfg.MinioEndpoint != "https://minio.example.com" ||
			cfg.MinioPublicURL != "https://cdn.example.com/assets" {
			t.Fatalf("unexpected production config: %+v", cfg)
		}
	})

	t.Run("explicit local default URLs accepted in production", func(t *testing.T) {
		t.Parallel()
		env := validProductionEnv()
		env["MINIO_ENDPOINT"] = "http://localhost:9000"
		env["MINIO_PUBLIC_URL"] = "http://localhost:9000/chem-factory-assets"
		cfg, err := loadMap(t, env)
		if err != nil {
			t.Fatalf("LoadFrom() error = %v, want nil", err)
		}
		if cfg.MinioEndpoint != "http://localhost:9000" || cfg.MinioPublicURL != "http://localhost:9000/chem-factory-assets" {
			t.Fatalf("unexpected production config: %+v", cfg)
		}
	})

	allMissingWantErr := strings.Join([]string{
		errMinioEndpointProd,
		errMinioAccessKeyProd,
		errMinioSecretKeyProd,
		errMinioPublicURLProd,
	}, "\n")

	t.Run("production defaults fail closed", func(t *testing.T) {
		t.Parallel()
		cfg, err := loadMap(t, map[string]string{
			"SECRET_KEY": validSecret,
			"APP_ENV":    "production",
		})
		wantConfigError(t, cfg, err, allMissingWantErr)
	})

	t.Run("explicit empty values fail closed", func(t *testing.T) {
		t.Parallel()
		cfg, err := loadMap(t, map[string]string{
			"SECRET_KEY":       validSecret,
			"APP_ENV":          "production",
			"MINIO_ENDPOINT":   "",
			"MINIO_ACCESS_KEY": "",
			"MINIO_SECRET_KEY": "",
			"MINIO_PUBLIC_URL": "",
		})
		wantConfigError(t, cfg, err, allMissingWantErr)
	})

	t.Run("whitespace-only values fail closed", func(t *testing.T) {
		t.Parallel()
		cfg, err := loadMap(t, map[string]string{
			"SECRET_KEY":       validSecret,
			"APP_ENV":          "production",
			"MINIO_ENDPOINT":   "   ",
			"MINIO_ACCESS_KEY": "   ",
			"MINIO_SECRET_KEY": "   ",
			"MINIO_PUBLIC_URL": "   ",
		})
		wantConfigError(t, cfg, err, allMissingWantErr)
	})

	t.Run("errors are joined after earlier checks", func(t *testing.T) {
		t.Parallel()
		cfg, err := loadMap(t, map[string]string{
			"SECRET_KEY": validSecret,
			"PORT":       "0",
			"APP_ENV":    "production",
		})
		wantErr := strings.Join([]string{
			`config: PORT must be an integer between 1 and 65535 (got "0")`,
			errMinioEndpointProd,
			errMinioAccessKeyProd,
			errMinioSecretKeyProd,
			errMinioPublicURLProd,
		}, "\n")
		wantConfigError(t, cfg, err, wantErr)
	})

	accessKeyDefaults := []string{"minioadmin", "MINIOADMIN", "MinIoAdmin", "  minioadmin  "}
	for _, value := range accessKeyDefaults {
		t.Run(fmt.Sprintf("access key default rejected %q", value), func(t *testing.T) {
			t.Parallel()
			cfg, err := loadMap(t, withEnv(validProductionEnv(), "MINIO_ACCESS_KEY", value))
			wantConfigError(t, cfg, err, errMinioAccessKeyProd)
			if strings.Contains(strings.ToLower(err.Error()), "minioadmin") {
				t.Fatalf("error echoes MINIO_ACCESS_KEY value: %q", err.Error())
			}
		})
	}

	secretKeyDefaults := []string{"minioadmin", "MINIOADMIN", "MinIoAdmin", "  minioadmin  "}
	for _, value := range secretKeyDefaults {
		t.Run(fmt.Sprintf("secret key default rejected %q", value), func(t *testing.T) {
			t.Parallel()
			cfg, err := loadMap(t, withEnv(validProductionEnv(), "MINIO_SECRET_KEY", value))
			wantConfigError(t, cfg, err, errMinioSecretKeyProd)
			if strings.Contains(strings.ToLower(err.Error()), "minioadmin") {
				t.Fatalf("error echoes MINIO_SECRET_KEY value: %q", err.Error())
			}
		})
	}

	t.Run("missing endpoint only", func(t *testing.T) {
		t.Parallel()
		env := validProductionEnv()
		delete(env, "MINIO_ENDPOINT")
		cfg, err := loadMap(t, env)
		wantConfigError(t, cfg, err, errMinioEndpointProd)
	})

	t.Run("missing public URL only", func(t *testing.T) {
		t.Parallel()
		env := validProductionEnv()
		delete(env, "MINIO_PUBLIC_URL")
		cfg, err := loadMap(t, env)
		wantConfigError(t, cfg, err, errMinioPublicURLProd)
	})

	t.Run("invalid explicit endpoint", func(t *testing.T) {
		t.Parallel()
		cfg, err := loadMap(t, withEnv(validProductionEnv(), "MINIO_ENDPOINT", "ftp://minio.example.com"))
		wantConfigError(t, cfg, err, errMinioEndpoint)
	})

	t.Run("invalid explicit public URL", func(t *testing.T) {
		t.Parallel()
		cfg, err := loadMap(t, withEnv(validProductionEnv(), "MINIO_PUBLIC_URL", "https://cdn.example.com/assets?x=1"))
		wantConfigError(t, cfg, err, errMinioPublicURL)
	})

	t.Run("access key with whitespace rejected", func(t *testing.T) {
		t.Parallel()
		cfg, err := loadMap(t, withEnv(validProductionEnv(), "MINIO_ACCESS_KEY", "asset key"))
		wantConfigError(t, cfg, err, errMinioAccessKey)
	})
}

func TestMinioSecretNeverEchoedInErrors(t *testing.T) {
	t.Parallel()

	const secret = "unique-minio-secret-value-9f8e7d6c5b4a"
	env := validProductionEnv()
	env["MINIO_SECRET_KEY"] = secret
	env["PORT"] = "0"
	env["MINIO_BUCKET"] = "B"
	_, err := loadMap(t, env)
	if err == nil {
		t.Fatal("LoadFrom() error = nil, want errors")
	}
	if strings.Contains(err.Error(), secret) {
		t.Fatalf("error echoes MINIO_SECRET_KEY value: %q", err.Error())
	}

	// The production default rejection never echoes the rejected value either.
	for _, value := range []string{"minioadmin", "MinIoAdmin"} {
		_, err := loadMap(t, withEnv(validProductionEnv(), "MINIO_SECRET_KEY", value))
		if err == nil || err.Error() != errMinioSecretKeyProd {
			t.Fatalf("LoadFrom() with secret %q error = %v, want %q", value, err, errMinioSecretKeyProd)
		}
		if strings.Contains(err.Error(), value) {
			t.Fatalf("error echoes MINIO_SECRET_KEY value %q: %q", value, err.Error())
		}
	}
}

func TestMinioCORSAllowOriginIsIgnoredByGoConfig(t *testing.T) {
	t.Parallel()

	cfg, err := loadMap(t, map[string]string{
		"SECRET_KEY":                  validSecret,
		"MINIO_API_CORS_ALLOW_ORIGIN": "not a valid origin *, http://a.com/path",
	})
	if err != nil {
		t.Fatalf("LoadFrom() error = %v, want nil", err)
	}
	if cfg.AppEnv != "development" || cfg.MinioEndpoint != "http://localhost:9000" ||
		cfg.MinioAccessKey != "minioadmin" || cfg.MinioSecretKey != "minioadmin" ||
		cfg.MinioBucket != "chem-factory-assets" || cfg.MinioPublicURL != "http://localhost:9000/chem-factory-assets" {
		t.Fatalf("unexpected MinIO defaults: %+v", cfg)
	}
}

func TestMinioErrorsJoinedInDocumentedOrder(t *testing.T) {
	t.Parallel()

	cfg, err := loadMap(t, map[string]string{
		"SECRET_KEY":       validSecret,
		"APP_ENV":          "staging",
		"MINIO_ENDPOINT":   "ftp://minio.example.com",
		"MINIO_ACCESS_KEY": "bad key",
		"MINIO_BUCKET":     "Bad_Bucket",
		"MINIO_PUBLIC_URL": "https://cdn.example.com/assets?x=1",
	})
	wantErr := strings.Join([]string{
		fmt.Sprintf(errAppEnvFmt, "staging"),
		errMinioEndpoint,
		errMinioAccessKey,
		fmt.Sprintf(errMinioBucketFmt, "Bad_Bucket"),
		errMinioPublicURL,
	}, "\n")
	wantConfigError(t, cfg, err, wantErr)
}
