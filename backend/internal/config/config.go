// Package config is the only place in the repository that reads process
// environment variables or a .env file. Configuration is loaded once per
// process and passed explicitly to the components that need it.
package config

import (
	"errors"
	"fmt"
	"net"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/joho/godotenv"
)

const (
	defaultHost            = "127.0.0.1"
	defaultPort            = 8090
	defaultDBHost          = "127.0.0.1"
	defaultDBPort          = 3306
	defaultDBUser          = "chem_factory"
	defaultDBPassword      = "chem_factory"
	defaultDBName          = "chem_factory"
	defaultGinMode         = "release"
	defaultShutdownTimeout = 10 * time.Second

	defaultAppEnv         = "development"
	defaultMinioEndpoint  = "http://localhost:9000"
	defaultMinioAccessKey = "minioadmin"
	defaultMinioSecretKey = "minioadmin"
	defaultMinioBucket    = "chem-factory"
	defaultMinioPublicURL = "http://localhost:9000/chem-factory"

	minSecretKeyLen = 32
	redactedSecret  = "<redacted>"

	minioBucketMinLen = 3
	minioBucketMaxLen = 63
)

// placeholderSecretValues are rejected when they equal the lowercased
// SECRET_KEY exactly.
var placeholderSecretValues = []string{
	"secretkey",
	"secret",
	"changeme",
	"change-me",
	"change_me",
	"your-secret-key",
	"your_secret_key",
	"placeholder",
}

// placeholderSecretSubstrings are rejected when they occur anywhere in the
// lowercased SECRET_KEY.
var placeholderSecretSubstrings = []string{
	"changeme",
	"placeholder",
	"replace-with",
	"example",
	"secretkey",
}

// Config holds the validated process configuration.
type Config struct {
	Host               string        // HOST
	Port               int           // PORT
	SecretKey          string        // SECRET_KEY (never logged)
	DBHost             string        // DB_HOST
	DBPort             int           // DB_PORT
	DBUser             string        // DB_USER
	DBPassword         string        // DB_PASSWORD (never logged)
	DBName             string        // DB_NAME
	GinMode            string        // GIN_MODE: "debug" | "test" | "release"
	CORSAllowedOrigins []string      // normalized exact origins; empty = deny all cross-origin
	ShutdownTimeout    time.Duration // SHUTDOWN_TIMEOUT

	AppEnv         string // APP_ENV: "development" | "production"
	MinioEndpoint  string // MINIO_ENDPOINT: http(s) base URL of the MinIO S3 API
	MinioAccessKey string // MINIO_ACCESS_KEY (redacted in String)
	MinioSecretKey string // MINIO_SECRET_KEY (never logged)
	MinioBucket    string // MINIO_BUCKET
	MinioPublicURL string // MINIO_PUBLIC_URL: public base URL that serves bucket objects
}

// Load loads an optional .env file from the current working directory and
// then builds the Config from the process environment. Variables already set
// in the environment are never overridden by .env. A missing .env file is
// ignored; any other load error is returned. Load never logs.
func Load() (Config, error) {
	if err := godotenv.Load(); err != nil && !errors.Is(err, os.ErrNotExist) {
		return Config{}, fmt.Errorf("config: load .env: %w", err)
	}
	return LoadFrom(os.LookupEnv)
}

// LoadFrom builds and validates a Config purely from lookup, without touching
// the process environment or the filesystem. It collects every violation in a
// fixed order and returns the zero Config together with the joined error.
//
// Check order: SECRET_KEY, PORT, HOST, DB_HOST, DB_PORT, DB_USER,
// DB_PASSWORD, DB_NAME, GIN_MODE, CORS_ALLOWED_ORIGINS, SHUTDOWN_TIMEOUT,
// APP_ENV, MINIO_ENDPOINT, MINIO_ACCESS_KEY, MINIO_SECRET_KEY, MINIO_BUCKET,
// MINIO_PUBLIC_URL.
// Production fail-closed checks are emitted inline with their variable.
func LoadFrom(lookup func(string) (string, bool)) (Config, error) {
	get := func(key string) string {
		v, ok := lookup(key)
		if !ok {
			return ""
		}
		return strings.TrimSpace(v)
	}

	var (
		cfg  Config
		errs []error
	)

	// SECRET_KEY: required, trimmed length >= 32 bytes, not a placeholder.
	secretKey := get("SECRET_KEY")
	if secretKey == "" {
		errs = append(errs, errors.New("config: SECRET_KEY is required"))
	} else {
		if len(secretKey) < minSecretKeyLen {
			errs = append(errs, errors.New("config: SECRET_KEY must be at least 32 characters"))
		}
		if isPlaceholderSecret(secretKey) {
			errs = append(errs, errors.New("config: SECRET_KEY must not be a placeholder value"))
		}
	}
	cfg.SecretKey = secretKey

	// PORT: base-10 integer in 1..65535.
	port := defaultPort
	if raw := get("PORT"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 1 || n > 65535 {
			errs = append(errs, fmt.Errorf("config: PORT must be an integer between 1 and 65535 (got %q)", raw))
		} else {
			port = n
		}
	}
	cfg.Port = port

	// HOST: non-empty, no whitespace.
	host := get("HOST")
	if host == "" {
		host = defaultHost
	}
	if host == "" || strings.IndexFunc(host, unicode.IsSpace) >= 0 {
		errs = append(errs, errors.New("config: HOST must not be empty or contain whitespace"))
	}
	cfg.Host = host

	// DB_HOST: non-empty, no whitespace.
	dbHost := get("DB_HOST")
	if dbHost == "" {
		dbHost = defaultDBHost
	}
	if dbHost == "" || strings.IndexFunc(dbHost, unicode.IsSpace) >= 0 {
		errs = append(errs, errors.New("config: DB_HOST must not be empty or contain whitespace"))
	}
	cfg.DBHost = dbHost

	// DB_PORT: base-10 integer in 1..65535.
	dbPort := defaultDBPort
	if raw := get("DB_PORT"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 1 || n > 65535 {
			errs = append(errs, fmt.Errorf("config: DB_PORT must be an integer between 1 and 65535 (got %q)", raw))
		} else {
			dbPort = n
		}
	}
	cfg.DBPort = dbPort

	// DB_USER: non-empty, no whitespace.
	dbUser := get("DB_USER")
	if dbUser == "" {
		dbUser = defaultDBUser
	}
	if dbUser == "" || strings.IndexFunc(dbUser, unicode.IsSpace) >= 0 {
		errs = append(errs, errors.New("config: DB_USER must not be empty or contain whitespace"))
	}
	cfg.DBUser = dbUser

	// DB_PASSWORD: defaults to the local development password; the value is
	// never echoed in errors or logs.
	dbPassword := get("DB_PASSWORD")
	if dbPassword == "" {
		dbPassword = defaultDBPassword
	}
	cfg.DBPassword = dbPassword

	// DB_NAME: non-empty, no whitespace.
	dbName := get("DB_NAME")
	if dbName == "" {
		dbName = defaultDBName
	}
	if dbName == "" || strings.IndexFunc(dbName, unicode.IsSpace) >= 0 {
		errs = append(errs, errors.New("config: DB_NAME must not be empty or contain whitespace"))
	}
	cfg.DBName = dbName

	// GIN_MODE: debug | test | release.
	ginMode := get("GIN_MODE")
	if ginMode == "" {
		ginMode = defaultGinMode
	}
	switch ginMode {
	case "debug", "test", "release":
	default:
		errs = append(errs, fmt.Errorf("config: GIN_MODE must be one of debug, test, release (got %q)", ginMode))
	}
	cfg.GinMode = ginMode

	// CORS_ALLOWED_ORIGINS: comma-separated normalized exact origins.
	origins, corsErrs := parseCORSAllowedOrigins(get("CORS_ALLOWED_ORIGINS"))
	errs = append(errs, corsErrs...)
	cfg.CORSAllowedOrigins = origins

	// SHUTDOWN_TIMEOUT: positive duration.
	shutdownTimeout := defaultShutdownTimeout
	if raw := get("SHUTDOWN_TIMEOUT"); raw != "" {
		d, err := time.ParseDuration(raw)
		if err != nil || d <= 0 {
			errs = append(errs, fmt.Errorf("config: SHUTDOWN_TIMEOUT must be a positive duration (got %q)", raw))
		} else {
			shutdownTimeout = d
		}
	}
	cfg.ShutdownTimeout = shutdownTimeout

	// APP_ENV: development | production.
	appEnv := get("APP_ENV")
	if appEnv == "" {
		appEnv = defaultAppEnv
	}
	switch appEnv {
	case "development", "production":
	default:
		errs = append(errs, fmt.Errorf("config: APP_ENV must be one of development, production (got %q)", appEnv))
	}
	cfg.AppEnv = appEnv
	isProduction := appEnv == "production"

	// MINIO_ENDPOINT: http/https URL with a host and no path, query, fragment
	// or userinfo. In production it must be explicitly provided.
	minioEndpoint := get("MINIO_ENDPOINT")
	if minioEndpoint == "" {
		if isProduction {
			errs = append(errs, errors.New("config: MINIO_ENDPOINT must be explicitly set in production"))
		}
		minioEndpoint = defaultMinioEndpoint
	}
	if !isValidMinioEndpoint(minioEndpoint) {
		// Never echo the raw value: a URL may embed userinfo credentials.
		errs = append(errs, errors.New("config: MINIO_ENDPOINT must be an http or https URL with a host and no path, query, fragment or userinfo"))
	}
	cfg.MinioEndpoint = minioEndpoint

	// MINIO_ACCESS_KEY: non-empty, no whitespace. In production it must be
	// explicitly provided and must not equal the development default.
	minioAccessKey := get("MINIO_ACCESS_KEY")
	if minioAccessKey == "" {
		minioAccessKey = defaultMinioAccessKey
	}
	if minioAccessKey == "" || strings.IndexFunc(minioAccessKey, unicode.IsSpace) >= 0 {
		errs = append(errs, errors.New("config: MINIO_ACCESS_KEY must not be empty or contain whitespace"))
	}
	if isProduction && strings.EqualFold(minioAccessKey, defaultMinioAccessKey) {
		errs = append(errs, errors.New("config: MINIO_ACCESS_KEY must not use the development default in production"))
	}
	cfg.MinioAccessKey = minioAccessKey

	// MINIO_SECRET_KEY: non-empty. In production it must be explicitly
	// provided and must not equal the development default. The value is never
	// echoed in errors.
	minioSecretKey := get("MINIO_SECRET_KEY")
	if minioSecretKey == "" {
		minioSecretKey = defaultMinioSecretKey
	}
	if minioSecretKey == "" {
		errs = append(errs, errors.New("config: MINIO_SECRET_KEY must not be empty"))
	}
	if isProduction && strings.EqualFold(minioSecretKey, defaultMinioSecretKey) {
		errs = append(errs, errors.New("config: MINIO_SECRET_KEY must not use the development default in production"))
	}
	cfg.MinioSecretKey = minioSecretKey

	// MINIO_BUCKET: 3..63 characters from [a-z0-9-], starting and ending with
	// a lowercase letter or digit (S3 bucket naming rule).
	minioBucket := get("MINIO_BUCKET")
	if minioBucket == "" {
		minioBucket = defaultMinioBucket
	}
	if !isValidMinioBucket(minioBucket) {
		errs = append(errs, fmt.Errorf("config: MINIO_BUCKET must be 3 to 63 characters of lowercase letters, digits or hyphens, starting and ending with a letter or digit (got %q)", minioBucket))
	}
	cfg.MinioBucket = minioBucket

	// MINIO_PUBLIC_URL: http/https URL with a host and no query, fragment or
	// userinfo; trailing slashes are stripped. In production it must be
	// explicitly provided.
	minioPublicURL := get("MINIO_PUBLIC_URL")
	if minioPublicURL == "" {
		if isProduction {
			errs = append(errs, errors.New("config: MINIO_PUBLIC_URL must be explicitly set in production"))
		}
		minioPublicURL = defaultMinioPublicURL
	}
	if normalized, ok := normalizeMinioPublicURL(minioPublicURL); ok {
		cfg.MinioPublicURL = normalized
	} else {
		cfg.MinioPublicURL = minioPublicURL
		// Never echo the raw value: a URL may embed userinfo credentials.
		errs = append(errs, errors.New("config: MINIO_PUBLIC_URL must be an http or https URL with a host and no query, fragment or userinfo"))
	}

	if len(errs) > 0 {
		return Config{}, errors.Join(errs...)
	}
	return cfg, nil
}

// Addr returns the host:port listen address using net.JoinHostPort, so IPv6
// hosts are bracketed correctly.
func (c Config) Addr() string {
	return net.JoinHostPort(c.Host, strconv.Itoa(c.Port))
}

// String returns a human-readable representation of the Config with the
// SecretKey, DBPassword, MinioAccessKey and MinioSecretKey values redacted.
// Secret values are never included; both MinIO credential fields are redacted
// even though only the secret key is strictly confidential.
func (c Config) String() string {
	return fmt.Sprintf(
		"config.Config{Host:%q, Port:%d, SecretKey:%q, DBHost:%q, DBPort:%d, DBUser:%q, DBPassword:%q, DBName:%q, GinMode:%q, CORSAllowedOrigins:%q, ShutdownTimeout:%s, AppEnv:%q, MinioEndpoint:%q, MinioAccessKey:%q, MinioSecretKey:%q, MinioBucket:%q, MinioPublicURL:%q}",
		c.Host, c.Port, redactedSecret, c.DBHost, c.DBPort, c.DBUser, redactedSecret, c.DBName, c.GinMode, c.CORSAllowedOrigins, c.ShutdownTimeout,
		c.AppEnv, c.MinioEndpoint, redactedSecret, redactedSecret, c.MinioBucket, c.MinioPublicURL,
	)
}

// isPlaceholderSecret reports whether secret is a known placeholder. The
// comparison is case-insensitive and the secret is never echoed in errors.
func isPlaceholderSecret(secret string) bool {
	lower := strings.ToLower(secret)
	for _, v := range placeholderSecretValues {
		if lower == v {
			return true
		}
	}
	for _, s := range placeholderSecretSubstrings {
		if strings.Contains(lower, s) {
			return true
		}
	}
	return false
}

// parseCORSAllowedOrigins splits raw on commas, trims entries, drops empty
// entries and duplicates, validates every remaining entry and returns the
// normalized origins in first-occurrence order together with the violations.
func parseCORSAllowedOrigins(raw string) ([]string, []error) {
	if raw == "" {
		return nil, nil
	}

	var (
		origins []string
		errs    []error
	)
	seenRaw := make(map[string]struct{})
	seenNormalized := make(map[string]struct{})

	for _, entry := range strings.Split(raw, ",") {
		entry = strings.TrimSpace(entry)
		if entry == "" {
			continue
		}
		if _, dup := seenRaw[entry]; dup {
			continue
		}
		seenRaw[entry] = struct{}{}

		normalized, ok := normalizeOrigin(entry)
		if !ok {
			// Never echo the raw entry: an invalid origin may embed userinfo
			// credentials or other URL secrets.
			errs = append(errs, errors.New("config: CORS_ALLOWED_ORIGINS entry must be an exact origin like http://localhost:3000"))
			continue
		}
		if _, dup := seenNormalized[normalized]; dup {
			continue
		}
		seenNormalized[normalized] = struct{}{}
		origins = append(origins, normalized)
	}

	return origins, errs
}

// normalizeOrigin validates an exact http/https origin and returns its
// normalized form: lowercase scheme and host with the default port stripped.
func normalizeOrigin(entry string) (string, bool) {
	if entry == "" || strings.Contains(entry, "*") || strings.EqualFold(entry, "null") {
		return "", false
	}
	if strings.IndexFunc(entry, unicode.IsSpace) >= 0 || strings.ContainsAny(entry, "?#") {
		return "", false
	}

	u, err := url.Parse(entry)
	if err != nil {
		return "", false
	}

	scheme := strings.ToLower(u.Scheme)
	if scheme != "http" && scheme != "https" {
		return "", false
	}
	if u.Opaque != "" || u.User != nil {
		return "", false
	}
	if u.Host == "" || u.Hostname() == "" || strings.HasSuffix(u.Host, ":") {
		return "", false
	}
	if u.Path != "" || u.RawPath != "" {
		return "", false
	}
	if u.RawQuery != "" || u.ForceQuery || u.Fragment != "" || u.RawFragment != "" {
		return "", false
	}

	host := strings.ToLower(u.Host)
	switch scheme {
	case "http":
		host = strings.TrimSuffix(host, ":80")
	case "https":
		host = strings.TrimSuffix(host, ":443")
	}
	if host == "" {
		return "", false
	}
	return scheme + "://" + host, true
}

// parseMinioBaseURL parses raw as an absolute http/https URL with a host and
// no query, fragment or userinfo. It returns the parsed URL when valid.
func parseMinioBaseURL(raw string) (*url.URL, bool) {
	if raw == "" || strings.IndexFunc(raw, unicode.IsSpace) >= 0 {
		return nil, false
	}
	if strings.ContainsAny(raw, "?#*") {
		return nil, false
	}
	u, err := url.Parse(raw)
	if err != nil {
		return nil, false
	}
	scheme := strings.ToLower(u.Scheme)
	if scheme != "http" && scheme != "https" {
		return nil, false
	}
	if u.Opaque != "" || u.User != nil {
		return nil, false
	}
	if u.Host == "" || u.Hostname() == "" || strings.HasSuffix(u.Host, ":") {
		return nil, false
	}
	if u.RawQuery != "" || u.ForceQuery || u.Fragment != "" || u.RawFragment != "" {
		return nil, false
	}
	return u, true
}

// isValidMinioEndpoint reports whether raw is an http/https URL with a host
// and no path, query, fragment or userinfo.
func isValidMinioEndpoint(raw string) bool {
	u, ok := parseMinioBaseURL(raw)
	if !ok {
		return false
	}
	return u.Path == "" && u.RawPath == ""
}

// normalizeMinioPublicURL validates raw as an http/https URL with a host and
// no query, fragment or userinfo, and strips trailing slashes from its path.
func normalizeMinioPublicURL(raw string) (string, bool) {
	if _, ok := parseMinioBaseURL(raw); !ok {
		return "", false
	}
	return strings.TrimRight(raw, "/"), true
}

// isValidMinioBucket reports whether bucket is 3..63 characters from
// [a-z0-9-] and starts and ends with a lowercase letter or digit.
func isValidMinioBucket(bucket string) bool {
	if len(bucket) < minioBucketMinLen || len(bucket) > minioBucketMaxLen {
		return false
	}
	isAlnum := func(b byte) bool {
		return (b >= 'a' && b <= 'z') || (b >= '0' && b <= '9')
	}
	if !isAlnum(bucket[0]) || !isAlnum(bucket[len(bucket)-1]) {
		return false
	}
	for i := 0; i < len(bucket); i++ {
		if b := bucket[i]; !isAlnum(b) && b != '-' {
			return false
		}
	}
	return true
}
