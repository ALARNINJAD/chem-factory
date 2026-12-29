package config_test

import (
	"reflect"
	"strings"
	"testing"

	"chem-factory/internal/config"
)

// TestURLSecretsNeverEchoedInConfigErrors pins F-GP-02: invalid URL-valued
// settings may embed userinfo credentials, so LoadFrom errors must never echo
// the raw value.
func TestURLSecretsNeverEchoedInConfigErrors(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name    string
		key     string
		value   string
		secrets []string
		wantErr string
	}{
		{
			name:    "MINIO_ENDPOINT userinfo",
			key:     "MINIO_ENDPOINT",
			value:   "https://minio-user:s3cr3t-pass@minio.example.com/bucket",
			secrets: []string{"minio-user", "s3cr3t-pass"},
			wantErr: "config: MINIO_ENDPOINT must be an http or https URL with a host and no path, query, fragment or userinfo",
		},
		{
			name:    "MINIO_ENDPOINT userinfo without path",
			key:     "MINIO_ENDPOINT",
			value:   "http://endpoint-user:endpoint-secret@minio.example.com",
			secrets: []string{"endpoint-user", "endpoint-secret"},
			wantErr: "config: MINIO_ENDPOINT must be an http or https URL with a host and no path, query, fragment or userinfo",
		},
		{
			name:    "MINIO_PUBLIC_URL userinfo",
			key:     "MINIO_PUBLIC_URL",
			value:   "https://cdn-user:cdn-s3cr3t@cdn.example.com/assets",
			secrets: []string{"cdn-user", "cdn-s3cr3t"},
			wantErr: "config: MINIO_PUBLIC_URL must be an http or https URL with a host and no query, fragment or userinfo",
		},
		{
			name:    "MINIO_PUBLIC_URL userinfo only",
			key:     "MINIO_PUBLIC_URL",
			value:   "http://public-user:public-secret@cdn.example.com",
			secrets: []string{"public-user", "public-secret"},
			wantErr: "config: MINIO_PUBLIC_URL must be an http or https URL with a host and no query, fragment or userinfo",
		},
		{
			name:    "CORS_ALLOWED_ORIGINS userinfo",
			key:     "CORS_ALLOWED_ORIGINS",
			value:   "http://cors-user:cors-s3cr3t@example.com",
			secrets: []string{"cors-user", "cors-s3cr3t"},
			wantErr: "config: CORS_ALLOWED_ORIGINS entry must be an exact origin like http://localhost:3000",
		},
		{
			name:    "CORS_ALLOWED_ORIGINS query token and userinfo",
			key:     "CORS_ALLOWED_ORIGINS",
			value:   "https://cors-user2:cors-s3cr3t2@example.com/path?token=topsecret",
			secrets: []string{"cors-user2", "cors-s3cr3t2", "topsecret"},
			wantErr: "config: CORS_ALLOWED_ORIGINS entry must be an exact origin like http://localhost:3000",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			env := map[string]string{
				"SECRET_KEY": validSecret,
				tc.key:       tc.value,
			}
			cfg, err := loadMap(t, env)
			if err == nil {
				t.Fatalf("LoadFrom() error = nil, want %q", tc.wantErr)
			}
			if err.Error() != tc.wantErr {
				t.Fatalf("LoadFrom() error = %q, want %q", err.Error(), tc.wantErr)
			}
			if !reflect.DeepEqual(cfg, config.Config{}) {
				t.Fatalf("LoadFrom() config = %+v, want zero Config on error", cfg)
			}
			if strings.Contains(err.Error(), tc.value) {
				t.Fatalf("error echoes raw %s value: %q", tc.key, err.Error())
			}
			for _, secret := range tc.secrets {
				if strings.Contains(err.Error(), secret) {
					t.Fatalf("error leaks %s secret %q: %q", tc.key, secret, err.Error())
				}
			}
		})
	}
}

// TestCORSAllowedOriginsUserinfoErrorKeepsEntryCount verifies multiple invalid
// entries still produce one fixed error per entry without echoing any value.
func TestCORSAllowedOriginsUserinfoErrorKeepsEntryCount(t *testing.T) {
	t.Parallel()

	cfg, err := loadMap(t, map[string]string{
		"SECRET_KEY":           validSecret,
		"CORS_ALLOWED_ORIGINS": "*, http://user:pass@example.com, https://app.example.com",
	})
	const wantLine = "config: CORS_ALLOWED_ORIGINS entry must be an exact origin like http://localhost:3000"
	wantErr := strings.Join([]string{wantLine, wantLine}, "\n")
	if err == nil || err.Error() != wantErr {
		t.Fatalf("LoadFrom() error = %v, want %q", err, wantErr)
	}
	for _, leaked := range []string{"user:pass", "http://user:pass@example.com", "(got"} {
		if strings.Contains(err.Error(), leaked) {
			t.Fatalf("error leaks %q: %q", leaked, err.Error())
		}
	}
	if !reflect.DeepEqual(cfg, config.Config{}) {
		t.Fatalf("LoadFrom() config = %+v, want zero Config on error", cfg)
	}
}
