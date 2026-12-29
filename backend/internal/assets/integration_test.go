package assets

import (
	"bytes"
	"context"
	"encoding/base64"
	"io"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/minio/minio-go/v7"
)

// tinyPNGBase64 is a valid 1x1 transparent PNG used as a landing asset.
const tinyPNGBase64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg=="

func integrationEnv(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func skipUnlessIntegration(t *testing.T) {
	t.Helper()
	if os.Getenv("MINIO_INTEGRATION") != "1" {
		t.Skip("set MINIO_INTEGRATION=1 to run against a live MinIO (MINIO_ENDPOINT, MINIO_ACCESS_KEY, MINIO_SECRET_KEY, MINIO_BUCKET)")
	}
}

// TestIntegrationSyncAndPolicy exercises Sync against a live MinIO started by
// docker-compose.yml: the first forced sync uploads two files, the second sync
// skips both, anonymous GET succeeds and anonymous list/write are denied.
func TestIntegrationSyncAndPolicy(t *testing.T) {
	skipUnlessIntegration(t)

	cfg := Config{
		Endpoint:  integrationEnv("MINIO_ENDPOINT", "http://localhost:9000"),
		AccessKey: integrationEnv("MINIO_ACCESS_KEY", "minioadmin"),
		SecretKey: integrationEnv("MINIO_SECRET_KEY", "minioadmin"),
		Bucket:    integrationEnv("MINIO_BUCKET", "chem-factory-assets"),
	}
	syncer, err := NewSyncer(cfg)
	if err != nil {
		t.Fatalf("NewSyncer() error = %v", err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 60*time.Second)
	defer cancel()

	if err := syncer.EnsureBucket(ctx); err != nil {
		t.Fatalf("EnsureBucket() error = %v", err)
	}
	if err := syncer.EnsureBucket(ctx); err != nil {
		t.Fatalf("second EnsureBucket() error = %v", err)
	}
	if err := syncer.EnsurePublicReadPolicy(ctx); err != nil {
		t.Fatalf("EnsurePublicReadPolicy() error = %v", err)
	}

	dir := t.TempDir()
	const (
		jsonKey  = "game/integration-test.json"
		jsonBody = `{"integration":true}`
		pngKey   = "landing/integration-test.png"
	)
	writeAsset(t, dir, jsonKey, []byte(jsonBody))
	pngData, err := base64.StdEncoding.DecodeString(tinyPNGBase64)
	if err != nil {
		t.Fatalf("decode PNG fixture: %v", err)
	}
	writeAsset(t, dir, pngKey, pngData)

	first, err := syncer.Sync(ctx, dir, true)
	if err != nil {
		t.Fatalf("first Sync() error = %v", err)
	}
	if first.Uploaded != 2 || first.Skipped != 0 {
		t.Fatalf("first (forced) Sync() = %+v, want Uploaded 2 Skipped 0", first)
	}

	second, err := syncer.Sync(ctx, dir, false)
	if err != nil {
		t.Fatalf("second Sync() error = %v", err)
	}
	if second.Uploaded != 0 || second.Skipped != 2 {
		t.Fatalf("second Sync() = %+v, want Uploaded 0 Skipped 2", second)
	}

	// Object-level checks are done through the authenticated client.
	for key, want := range map[string][]byte{jsonKey: []byte(jsonBody), pngKey: pngData} {
		obj, err := syncer.client.GetObject(ctx, cfg.Bucket, key, minio.GetObjectOptions{})
		if err != nil {
			t.Fatalf("GetObject(%q) error = %v", key, err)
		}
		got, readErr := io.ReadAll(obj)
		obj.Close()
		if readErr != nil {
			t.Fatalf("read %q: %v", key, readErr)
		}
		if !bytes.Equal(got, want) {
			t.Errorf("%q contents = %q, want %q", key, got, want)
		}
	}

	publicBase := strings.TrimRight(cfg.Endpoint, "/") + "/" + cfg.Bucket
	hc := &http.Client{Timeout: 10 * time.Second}

	// Anonymous GET of a public object works.
	resp, err := hc.Get(publicBase + "/" + jsonKey)
	if err != nil {
		t.Fatalf("anonymous GET error = %v", err)
	}
	body, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if resp.StatusCode != http.StatusOK || string(body) != jsonBody {
		t.Fatalf("anonymous GET %s = %d %q, want 200 %q", jsonKey, resp.StatusCode, string(body), jsonBody)
	}

	// Anonymous list of the bucket is denied.
	resp, err = hc.Get(publicBase + "?list-type=2")
	if err != nil {
		t.Fatalf("anonymous list error = %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("anonymous list status = %d, want 403", resp.StatusCode)
	}

	// Anonymous write is denied.
	req, err := http.NewRequest(http.MethodPut, publicBase+"/game/anonymous-write.json", strings.NewReader(`{}`))
	if err != nil {
		t.Fatalf("build anonymous PUT: %v", err)
	}
	resp, err = hc.Do(req)
	if err != nil {
		t.Fatalf("anonymous PUT error = %v", err)
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusForbidden {
		t.Fatalf("anonymous PUT status = %d, want 403", resp.StatusCode)
	}

	// A file outside game/ or landing/ is rejected and nothing else is uploaded.
	badDir := t.TempDir()
	writeAsset(t, badDir, "root.json", []byte(`{}`))
	sum, err := syncer.Sync(ctx, badDir, false)
	if err == nil || !strings.Contains(err.Error(), `assets: file "root.json" is not under game/ or landing/`) {
		t.Fatalf("Sync(badDir) error = %v, want prefix rejection", err)
	}
	if sum != (Summary{}) {
		t.Fatalf("Sync(badDir) summary = %+v, want zero", sum)
	}
	if _, err := syncer.client.StatObject(ctx, cfg.Bucket, "root.json", minio.StatObjectOptions{}); err == nil {
		t.Errorf("root.json exists in bucket after rejected sync")
	}
}
