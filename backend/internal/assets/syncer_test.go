package assets

import (
	"context"
	"crypto/md5"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"
)

// --- pure helper tests -------------------------------------------------------

func TestValidateObjectKey(t *testing.T) {
	t.Parallel()

	valid := []string{
		"game/test.json",
		"game/materials/water.glb",
		"landing/hero.png",
		"landing/a/b/c.webp",
		"game/UPPER/Case File.PNG",
	}
	for _, key := range valid {
		if err := validateObjectKey(key); err != nil {
			t.Errorf("validateObjectKey(%q) = %v, want nil", key, err)
		}
	}

	invalid := []string{
		"",
		"test.json",
		"game",
		"game/",
		"landing/",
		"landing",
		"game/..",
		"game/../secret.txt",
		"landing/../game/x.json",
		"game//x.json",
		"game/./x.json",
		"game/sub//x.json",
		"/game/x.json",
		"/landing/x.json",
		"game/a\\b.json",
		"landing/a\x00b.png",
		"other/x.json",
		"gamex/a.json",
		"landingx/a.json",
		"game/a/",
	}
	want := "assets: file %q is not under game/ or landing/"
	for _, key := range invalid {
		err := validateObjectKey(key)
		if err == nil {
			t.Errorf("validateObjectKey(%q) = nil, want error", key)
			continue
		}
		if got, wantMsg := err.Error(), fmt.Sprintf(want, key); got != wantMsg {
			t.Errorf("validateObjectKey(%q) error = %q, want %q", key, got, wantMsg)
		}
	}
}

func TestPublicKeyPrefix(t *testing.T) {
	t.Parallel()

	tests := []struct {
		key  string
		want string
	}{
		{"game/a.json", "game/"},
		{"landing/a/b.png", "landing/"},
		{"game/", ""},
		{"landing/", ""},
		{"game/../landing/a.png", ""},
		{"other/a.png", ""},
		{"", ""},
	}
	for _, tt := range tests {
		if got := publicKeyPrefix(tt.key); got != tt.want {
			t.Errorf("publicKeyPrefix(%q) = %q, want %q", tt.key, got, tt.want)
		}
	}
}

func TestContentTypeFor(t *testing.T) {
	t.Parallel()

	tests := []struct {
		key  string
		want string
	}{
		{"game/model.glb", "model/gltf-binary"},
		{"game/model.gltf", "model/gltf+json"},
		{"landing/hero.png", "image/png"},
		{"landing/hero.jpg", "image/jpeg"},
		{"landing/hero.jpeg", "image/jpeg"},
		{"landing/hero.webp", "image/webp"},
		{"landing/hero.svg", "image/svg+xml"},
		{"game/config.json", "application/json"},
		{"game/theme.mp3", "audio/mpeg"},
		{"game/theme.wav", "audio/wav"},
		{"game/theme.ogg", "audio/ogg"},
		{"game/font.woff2", "font/woff2"},
		{"landing/HERO.PNG", "image/png"},
		{"landing/Hero.JpEg", "image/jpeg"},
		{"game/noext", "application/octet-stream"},
		{"game/archive.zip", "application/octet-stream"},
		{"game/archive.tar.gz", "application/octet-stream"},
		{"game/.png", "image/png"},
		{"", "application/octet-stream"},
	}
	for _, tt := range tests {
		if got := contentTypeFor(tt.key); got != tt.want {
			t.Errorf("contentTypeFor(%q) = %q, want %q", tt.key, got, tt.want)
		}
	}
}

func TestNormalizeETag(t *testing.T) {
	t.Parallel()

	tests := []struct {
		in   string
		want string
	}{
		{`"abc123"`, "abc123"},
		{"abc123", "abc123"},
		{`"ABC123"`, "abc123"},
		{"ABC123", "abc123"},
		{`W/"abc123"`, "abc123"},
		{` w/"ABC123" `, "abc123"},
		{`""`, ""},
		{"  ", ""},
		{`"abc123-2"`, "abc123-2"},
	}
	for _, tt := range tests {
		if got := normalizeETag(tt.in); got != tt.want {
			t.Errorf("normalizeETag(%q) = %q, want %q", tt.in, got, tt.want)
		}
	}
}

func TestShouldSkip(t *testing.T) {
	t.Parallel()

	const digest = "0cc175b9c0f1b6a831c399e269772661"
	const quoted = `"0CC175B9C0F1B6A831C399E269772661"`

	tests := []struct {
		name       string
		etag       string
		remoteSize int64
		localMD5   string
		localSize  int64
		want       bool
	}{
		{"match", quoted, 5, digest, 5, true},
		{"match unquoted lower", digest, 5, digest, 5, true},
		{"weak etag match", `W/"` + digest + `"`, 5, digest, 5, true},
		{"size differs", quoted, 6, digest, 5, false},
		{"etag differs", `"deadbeef"`, 5, digest, 5, false},
		{"multipart etag", `"0cc175b9c0f1b6a831c399e269772661-2"`, 5, digest, 5, false},
		{"empty remote etag", "", 5, digest, 5, false},
		{"empty local md5", quoted, 5, "", 5, false},
		{"zero sizes and empty md5", "", 0, "", 0, false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Parallel()
			if got := shouldSkip(tt.etag, tt.remoteSize, tt.localMD5, tt.localSize); got != tt.want {
				t.Errorf("shouldSkip(%q, %d, %q, %d) = %v, want %v", tt.etag, tt.remoteSize, tt.localMD5, tt.localSize, got, tt.want)
			}
		})
	}
}

func TestPublicReadPolicy(t *testing.T) {
	t.Parallel()

	const bucket = "chem-factory-assets"
	const wantExact = `{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"AWS":["*"]},"Action":["s3:GetObject"],"Resource":["arn:aws:s3:::chem-factory-assets/game/*","arn:aws:s3:::chem-factory-assets/landing/*"]}]}`

	got := publicReadPolicy(bucket)
	if got != wantExact {
		t.Fatalf("publicReadPolicy(%q) =\n%s\nwant\n%s", bucket, got, wantExact)
	}

	var doc struct {
		Version   string `json:"Version"`
		Statement []struct {
			Effect    string              `json:"Effect"`
			Principal map[string][]string `json:"Principal"`
			Action    []string            `json:"Action"`
			Resource  []string            `json:"Resource"`
		} `json:"Statement"`
	}
	if err := json.Unmarshal([]byte(got), &doc); err != nil {
		t.Fatalf("policy is not valid JSON: %v", err)
	}
	if doc.Version != "2012-10-17" {
		t.Errorf("Version = %q, want 2012-10-17", doc.Version)
	}
	if len(doc.Statement) != 1 {
		t.Fatalf("len(Statement) = %d, want 1", len(doc.Statement))
	}
	st := doc.Statement[0]
	if st.Effect != "Allow" {
		t.Errorf("Effect = %q, want Allow", st.Effect)
	}
	if !reflect.DeepEqual(st.Principal["AWS"], []string{"*"}) {
		t.Errorf("Principal.AWS = %v, want [*]", st.Principal["AWS"])
	}
	if !reflect.DeepEqual(st.Action, []string{"s3:GetObject"}) {
		t.Errorf("Action = %v, want [s3:GetObject]", st.Action)
	}
	wantResources := []string{
		"arn:aws:s3:::chem-factory-assets/game/*",
		"arn:aws:s3:::chem-factory-assets/landing/*",
	}
	if !reflect.DeepEqual(st.Resource, wantResources) {
		t.Errorf("Resource = %v, want %v", st.Resource, wantResources)
	}
	for _, forbidden := range []string{"ListBucket", "PutObject", "DeleteObject", "s3:*", "GetBucket"} {
		if strings.Contains(got, forbidden) {
			t.Errorf("policy must not contain %q: %s", forbidden, got)
		}
	}

	other := publicReadPolicy("my-bucket")
	if strings.Contains(other, bucket) {
		t.Errorf("policy for another bucket still mentions %q", bucket)
	}
	if !strings.Contains(other, "arn:aws:s3:::my-bucket/game/*") || !strings.Contains(other, "arn:aws:s3:::my-bucket/landing/*") {
		t.Errorf("policy does not interpolate the bucket: %s", other)
	}
}

func TestParseEndpoint(t *testing.T) {
	t.Parallel()

	valid := []struct {
		raw        string
		wantHost   string
		wantSecure bool
	}{
		{"http://localhost:9000", "localhost:9000", false},
		{"https://minio.example.com", "minio.example.com", true},
		{"https://minio.example.com:9443/", "minio.example.com:9443", true},
		{" http://127.0.0.1:9000 ", "127.0.0.1:9000", false},
		{"HTTP://localhost:9000", "localhost:9000", false},
		{"http://[::1]:9000", "[::1]:9000", false},
	}
	for _, tt := range valid {
		host, secure, err := parseEndpoint(tt.raw)
		if err != nil {
			t.Errorf("parseEndpoint(%q) error = %v, want nil", tt.raw, err)
			continue
		}
		if host != tt.wantHost || secure != tt.wantSecure {
			t.Errorf("parseEndpoint(%q) = (%q, %v), want (%q, %v)", tt.raw, host, secure, tt.wantHost, tt.wantSecure)
		}
	}

	invalid := []string{
		"",
		"localhost:9000",
		"minio.example.com",
		"ftp://localhost:9000",
		"s3://bucket",
		"http://",
		"http://localhost:9000/path",
		"http://localhost:9000/?x=1",
		"http://localhost:9000?x=1",
		"http://localhost:9000#frag",
		"http://user:pass@localhost:9000",
		"http://localhost:",
		"://localhost:9000",
	}
	for _, raw := range invalid {
		if host, secure, err := parseEndpoint(raw); err == nil {
			t.Errorf("parseEndpoint(%q) = (%q, %v, nil), want error", raw, host, secure)
		}
	}
}

func TestValidBucketName(t *testing.T) {
	t.Parallel()

	valid := []string{"abc", "chem-factory-assets", "a-b-c", "123", "a" + strings.Repeat("b", 62)}
	invalid := []string{"", "ab", "a" + strings.Repeat("b", 63), "-abc", "abc-", "Abc", "ab_c", "ab.c", "ab c", "ab/c"}
	for _, b := range valid {
		if !validBucketName(b) {
			t.Errorf("validBucketName(%q) = false, want true", b)
		}
	}
	for _, b := range invalid {
		if validBucketName(b) {
			t.Errorf("validBucketName(%q) = true, want false", b)
		}
	}
}

func TestNewSyncerValidation(t *testing.T) {
	t.Parallel()

	valid := Config{Endpoint: "http://localhost:9000", AccessKey: "access", SecretKey: "secret", Bucket: "chem-factory-assets"}
	s, err := NewSyncer(valid)
	if err != nil {
		t.Fatalf("NewSyncer(valid) error = %v", err)
	}
	if s == nil || s.store == nil || s.client == nil {
		t.Fatalf("NewSyncer(valid) returned incomplete Syncer: %+v", s)
	}
	if s.cfg != valid {
		t.Errorf("cfg = %+v, want %+v", s.cfg, valid)
	}

	cases := []struct {
		name string
		cfg  Config
	}{
		{"missing endpoint", Config{AccessKey: "a", SecretKey: "s", Bucket: "chem-factory-assets"}},
		{"endpoint without scheme", Config{Endpoint: "localhost:9000", AccessKey: "a", SecretKey: "s", Bucket: "chem-factory-assets"}},
		{"endpoint with path", Config{Endpoint: "http://localhost:9000/bucket", AccessKey: "a", SecretKey: "s", Bucket: "chem-factory-assets"}},
		{"endpoint non-http scheme", Config{Endpoint: "ftp://localhost:9000", AccessKey: "a", SecretKey: "s", Bucket: "chem-factory-assets"}},
		{"missing access key", Config{Endpoint: "http://localhost:9000", SecretKey: "s", Bucket: "chem-factory-assets"}},
		{"missing secret key", Config{Endpoint: "http://localhost:9000", AccessKey: "a", Bucket: "chem-factory-assets"}},
		{"missing bucket", Config{Endpoint: "http://localhost:9000", AccessKey: "a", SecretKey: "s"}},
		{"invalid bucket", Config{Endpoint: "http://localhost:9000", AccessKey: "a", SecretKey: "s", Bucket: "Bad_Bucket"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			got, err := NewSyncer(tc.cfg)
			if err == nil {
				t.Fatalf("NewSyncer(%+v) = %+v, nil; want error", tc.cfg, got)
			}
			if got != nil {
				t.Errorf("NewSyncer returned non-nil Syncer with error: %+v", got)
			}
		})
	}
}

func TestNewSyncerErrorsNeverContainSecrets(t *testing.T) {
	t.Parallel()

	const access = "AKIA-SUPER-SECRET-ACCESS"
	const secret = "super-secret-key-value-do-not-print"

	cases := []struct {
		name string
		cfg  Config
	}{
		{"missing access key", Config{Endpoint: "http://localhost:9000", SecretKey: secret, Bucket: "chem-factory-assets"}},
		{"missing secret key", Config{Endpoint: "http://localhost:9000", AccessKey: access, Bucket: "chem-factory-assets"}},
		{"invalid bucket", Config{Endpoint: "http://localhost:9000", AccessKey: access, SecretKey: secret, Bucket: "Bad_Bucket"}},
		{"invalid endpoint", Config{Endpoint: "http://localhost:9000/path", AccessKey: access, SecretKey: secret, Bucket: "chem-factory-assets"}},
	}
	for _, tc := range cases {
		_, err := NewSyncer(tc.cfg)
		if err == nil {
			t.Fatalf("%s: NewSyncer() = nil error, want error", tc.name)
		}
		msg := err.Error()
		if strings.Contains(msg, secret) || strings.Contains(msg, access) {
			t.Errorf("%s: error message leaks credentials: %q", tc.name, msg)
		}
	}
}

// --- filesystem walking ------------------------------------------------------

func writeAsset(t *testing.T, dir, rel string, data []byte) {
	t.Helper()
	full := filepath.Join(dir, filepath.FromSlash(rel))
	if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
		t.Fatalf("mkdir for %s: %v", rel, err)
	}
	if err := os.WriteFile(full, data, 0o644); err != nil {
		t.Fatalf("write %s: %v", rel, err)
	}
}

func TestCollectFilesSkipsHiddenAndSorts(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	writeAsset(t, dir, "landing/b.png", []byte("png"))
	writeAsset(t, dir, "game/a.json", []byte("{}"))
	writeAsset(t, dir, "game/sub/c.txt", []byte("c"))
	writeAsset(t, dir, ".DS_Store", []byte("x"))
	writeAsset(t, dir, "game/.hidden", []byte("x"))
	writeAsset(t, dir, "game/.hidden-dir/x.json", []byte("x"))
	writeAsset(t, dir, ".git/config", []byte("x"))
	writeAsset(t, dir, "landing/.keep", []byte("x"))
	if err := os.Symlink(filepath.Join(dir, "game/a.json"), filepath.Join(dir, "game/link.json")); err != nil {
		t.Logf("symlink not supported, skipping symlink check: %v", err)
	}

	files, err := collectFiles(dir)
	if err != nil {
		t.Fatalf("collectFiles() error = %v", err)
	}
	var keys []string
	for _, f := range files {
		keys = append(keys, f.key)
	}
	want := []string{"game/a.json", "game/sub/c.txt", "landing/b.png"}
	if !reflect.DeepEqual(keys, want) {
		t.Fatalf("keys = %v, want %v", keys, want)
	}
	for _, f := range files {
		if !strings.HasPrefix(f.path, dir) {
			t.Errorf("path %q is not under %q", f.path, dir)
		}
	}
}

func TestCollectFilesRejectsFilesOutsidePublicPrefixes(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name string
		rels []string // the last entry is the one expected to be rejected
	}{
		{"root file", []string{"game/ok.json", "root.txt"}},
		{"other top-level directory", []string{"game/ok.json", "audio/song.mp3"}},
		{"file named game", []string{"game"}},
		{"file named landing", []string{"landing"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			dir := t.TempDir()
			for _, rel := range tc.rels {
				writeAsset(t, dir, rel, []byte("x"))
			}

			files, err := collectFiles(dir)
			if err == nil {
				t.Fatalf("collectFiles(%v) = %v, nil; want error", tc.rels, files)
			}
			want := fmt.Sprintf("assets: file %q is not under game/ or landing/", tc.rels[len(tc.rels)-1])
			if err.Error() != want {
				t.Errorf("collectFiles(%v) error = %q, want %q", tc.rels, err.Error(), want)
			}
			if files != nil {
				t.Errorf("collectFiles returned files %v together with error", files)
			}
		})
	}
}

func TestCollectFilesDirectoryErrors(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	file := filepath.Join(dir, "game.json")
	if err := os.WriteFile(file, []byte("{}"), 0o644); err != nil {
		t.Fatalf("write file: %v", err)
	}

	if _, err := collectFiles(file); err == nil || !strings.Contains(err.Error(), "is not a directory") {
		t.Errorf("collectFiles(file) error = %v, want not a directory", err)
	}
	if _, err := collectFiles(filepath.Join(dir, "missing")); err == nil || !strings.Contains(err.Error(), "inspect directory") {
		t.Errorf("collectFiles(missing) error = %v, want inspect directory", err)
	}

	empty := t.TempDir()
	files, err := collectFiles(empty)
	if err != nil {
		t.Fatalf("collectFiles(empty) error = %v", err)
	}
	if len(files) != 0 {
		t.Errorf("collectFiles(empty) = %v, want no files", files)
	}
}

// --- fake store and Sync -----------------------------------------------------

type putMeta struct {
	contentType  string
	cacheControl string
}

type fakeStore struct {
	objects     map[string]object
	contents    map[string][]byte
	meta        map[string]putMeta
	puts        []string
	statErr     error
	failKey     string
	hasDeadline bool
	deadline    time.Duration
}

func newFakeStore() *fakeStore {
	return &fakeStore{
		objects:  map[string]object{},
		contents: map[string][]byte{},
		meta:     map[string]putMeta{},
	}
}

func (f *fakeStore) Stat(ctx context.Context, bucket, key string) (object, error) {
	f.recordDeadline(ctx)
	if f.statErr != nil {
		return object{}, f.statErr
	}
	obj, ok := f.objects[bucket+"/"+key]
	if !ok {
		return object{}, errObjectNotFound
	}
	return obj, nil
}

func (f *fakeStore) Put(ctx context.Context, bucket, key string, r io.Reader, size int64, contentType, cacheControl string) error {
	f.recordDeadline(ctx)
	if f.failKey == key {
		return errors.New("simulated put failure")
	}
	data, err := io.ReadAll(r)
	if err != nil {
		return err
	}
	if int64(len(data)) != size {
		return fmt.Errorf("declared size %d, read %d bytes", size, len(data))
	}
	sum := md5.Sum(data)
	id := bucket + "/" + key
	f.objects[id] = object{ETag: `"` + strings.ToUpper(hex.EncodeToString(sum[:])) + `"`, Size: size}
	f.contents[id] = data
	f.meta[id] = putMeta{contentType: contentType, cacheControl: cacheControl}
	f.puts = append(f.puts, key)
	return nil
}

func (f *fakeStore) recordDeadline(ctx context.Context) {
	if dl, ok := ctx.Deadline(); ok {
		f.hasDeadline = true
		f.deadline = time.Until(dl)
	}
}

func newTestSyncer(store objectStore) *Syncer {
	return &Syncer{store: store, cfg: Config{Bucket: "chem-factory-assets"}}
}

func TestSyncUploadsThenSkipsThenForces(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	writeAsset(t, dir, "game/a.json", []byte(`{"a":1}`))
	writeAsset(t, dir, "game/materials/water.glb", []byte("glb-data"))
	writeAsset(t, dir, "game/noext", []byte("raw"))
	writeAsset(t, dir, "landing/hero.SVG", []byte("<svg/>"))
	writeAsset(t, dir, "game/.hidden", []byte("secret"))
	writeAsset(t, dir, ".DS_Store", []byte("junk"))

	store := newFakeStore()
	s := newTestSyncer(store)
	ctx := context.Background()

	first, err := s.Sync(ctx, dir, false)
	if err != nil {
		t.Fatalf("first Sync error = %v", err)
	}
	if first.Uploaded != 4 || first.Skipped != 0 {
		t.Fatalf("first Sync = %+v, want Uploaded 4 Skipped 0", first)
	}
	wantOrder := []string{"game/a.json", "game/materials/water.glb", "game/noext", "landing/hero.SVG"}
	if !reflect.DeepEqual(store.puts, wantOrder) {
		t.Errorf("upload order = %v, want %v", store.puts, wantOrder)
	}
	wantMeta := map[string]putMeta{
		"game/a.json":              {"application/json", "public, max-age=3600"},
		"game/materials/water.glb": {"model/gltf-binary", "public, max-age=3600"},
		"game/noext":               {"application/octet-stream", "public, max-age=3600"},
		"landing/hero.SVG":         {"image/svg+xml", "public, max-age=3600"},
	}
	wantContents := map[string][]byte{
		"game/a.json":              []byte(`{"a":1}`),
		"game/materials/water.glb": []byte("glb-data"),
		"game/noext":               []byte("raw"),
		"landing/hero.SVG":         []byte("<svg/>"),
	}
	for key, want := range wantMeta {
		id := "chem-factory-assets/" + key
		if got := store.meta[id]; got != want {
			t.Errorf("%s meta = %+v, want %+v", key, got, want)
		}
		if got := store.contents[id]; !reflect.DeepEqual(got, wantContents[key]) {
			t.Errorf("%s contents = %q, want %q", key, got, wantContents[key])
		}
		if obj := store.objects[id]; obj.Size != int64(len(wantContents[key])) {
			t.Errorf("%s stored size = %d, want %d", key, obj.Size, len(wantContents[key]))
		}
	}
	if len(store.objects) != 4 {
		t.Errorf("stored %d objects, want 4 (dotfiles must not be uploaded)", len(store.objects))
	}
	if !store.hasDeadline {
		t.Errorf("store calls had no deadline; expected a bounded per-call timeout")
	}
	if store.deadline > callTimeout || store.deadline <= 0 {
		t.Errorf("per-call deadline = %s, want (0, %s]", store.deadline, callTimeout)
	}

	second, err := s.Sync(ctx, dir, false)
	if err != nil {
		t.Fatalf("second Sync error = %v", err)
	}
	if second.Uploaded != 0 || second.Skipped != 4 {
		t.Fatalf("second Sync = %+v, want Uploaded 0 Skipped 4", second)
	}
	if len(store.puts) != 4 {
		t.Errorf("second Sync performed %d extra puts, want 0", len(store.puts)-4)
	}

	forced, err := s.Sync(ctx, dir, true)
	if err != nil {
		t.Fatalf("forced Sync error = %v", err)
	}
	if forced.Uploaded != 4 || forced.Skipped != 0 {
		t.Fatalf("forced Sync = %+v, want Uploaded 4 Skipped 0", forced)
	}
	if len(store.puts) != 8 {
		t.Errorf("forced Sync puts total = %d, want 8", len(store.puts))
	}
}

func TestSyncDetectsChangedContent(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	writeAsset(t, dir, "game/a.json", []byte(`{"a":1}`))
	writeAsset(t, dir, "game/b.json", []byte(`{"b":1}`))

	store := newFakeStore()
	s := newTestSyncer(store)
	ctx := context.Background()
	if _, err := s.Sync(ctx, dir, false); err != nil {
		t.Fatalf("initial Sync error = %v", err)
	}

	// Same size, different content: ETag differs, so only this file uploads.
	writeAsset(t, dir, "game/a.json", []byte(`{"a":2}`))
	sum, err := s.Sync(ctx, dir, false)
	if err != nil {
		t.Fatalf("Sync after same-size edit error = %v", err)
	}
	if sum.Uploaded != 1 || sum.Skipped != 1 {
		t.Fatalf("Sync after same-size edit = %+v, want Uploaded 1 Skipped 1", sum)
	}
	if got := store.puts[len(store.puts)-1]; got != "game/a.json" {
		t.Errorf("last uploaded key = %q, want game/a.json", got)
	}

	// Different size with the same prefix: size differs, uploads again.
	writeAsset(t, dir, "game/a.json", []byte(`{"a":22}`))
	sum, err = s.Sync(ctx, dir, false)
	if err != nil {
		t.Fatalf("Sync after size edit error = %v", err)
	}
	if sum.Uploaded != 1 || sum.Skipped != 1 {
		t.Fatalf("Sync after size edit = %+v, want Uploaded 1 Skipped 1", sum)
	}
}

func TestSyncSkipsWhenRemoteETagIsUnquotedOrLowerCase(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	data := []byte(`{"x":1}`)
	writeAsset(t, dir, "game/x.json", data)

	sum := md5.Sum(data)
	store := newFakeStore()
	id := "chem-factory-assets/game/x.json"
	store.objects[id] = object{ETag: hex.EncodeToString(sum[:]), Size: int64(len(data))}

	s := newTestSyncer(store)
	got, err := s.Sync(context.Background(), dir, false)
	if err != nil {
		t.Fatalf("Sync error = %v", err)
	}
	if got.Uploaded != 0 || got.Skipped != 1 {
		t.Fatalf("Sync = %+v, want Uploaded 0 Skipped 1", got)
	}
}

func TestSyncRejectsOutOfPolicyFilesBeforeAnyUpload(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	writeAsset(t, dir, "game/a.json", []byte(`{"a":1}`))
	writeAsset(t, dir, "root.txt", []byte("nope"))

	store := newFakeStore()
	s := newTestSyncer(store)
	sum, err := s.Sync(context.Background(), dir, false)
	if err == nil {
		t.Fatalf("Sync() = %+v, nil; want prefix error", sum)
	}
	if want := `assets: file "root.txt" is not under game/ or landing/`; err.Error() != want {
		t.Errorf("Sync error = %q, want %q", err.Error(), want)
	}
	if sum != (Summary{}) {
		t.Errorf("Summary = %+v, want zero", sum)
	}
	if len(store.puts) != 0 {
		t.Errorf("uploads happened despite prefix error: %v", store.puts)
	}
	if len(store.objects) != 0 {
		t.Errorf("objects stored despite prefix error: %v", store.objects)
	}
}

func TestSyncStatErrorAborts(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	writeAsset(t, dir, "game/a.json", []byte(`{"a":1}`))

	store := newFakeStore()
	store.statErr = errors.New("connection refused")

	sum, err := newTestSyncer(store).Sync(context.Background(), dir, false)
	if err == nil {
		t.Fatalf("Sync() = %+v, nil; want stat error", sum)
	}
	if !strings.Contains(err.Error(), `assets: stat "game/a.json"`) || !strings.Contains(err.Error(), "connection refused") {
		t.Errorf("Sync error = %q, want wrapped stat error", err.Error())
	}
	if sum != (Summary{}) {
		t.Errorf("Summary = %+v, want zero", sum)
	}
	if len(store.puts) != 0 {
		t.Errorf("upload attempted after stat error: %v", store.puts)
	}
}

func TestSyncPutErrorReportsPartialSummary(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	writeAsset(t, dir, "game/a.json", []byte(`{"a":1}`))
	writeAsset(t, dir, "game/b.json", []byte(`{"b":1}`))
	writeAsset(t, dir, "game/c.json", []byte(`{"c":1}`))

	store := newFakeStore()
	store.failKey = "game/b.json"
	sum, err := newTestSyncer(store).Sync(context.Background(), dir, false)
	if err == nil {
		t.Fatalf("Sync() = %+v, nil; want put error", sum)
	}
	if !strings.Contains(err.Error(), `assets: upload "game/b.json"`) || !strings.Contains(err.Error(), "simulated put failure") {
		t.Errorf("Sync error = %q, want wrapped put error", err.Error())
	}
	if sum.Uploaded != 1 || sum.Skipped != 0 {
		t.Errorf("Summary = %+v, want Uploaded 1 Skipped 0", sum)
	}
	if !reflect.DeepEqual(store.puts, []string{"game/a.json"}) {
		t.Errorf("puts = %v, want [game/a.json]", store.puts)
	}
}

func TestSyncCanceledContextStopsBeforeUpload(t *testing.T) {
	t.Parallel()

	dir := t.TempDir()
	writeAsset(t, dir, "game/a.json", []byte(`{"a":1}`))

	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	store := newFakeStore()
	sum, err := newTestSyncer(store).Sync(ctx, dir, false)
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("Sync error = %v, want context.Canceled", err)
	}
	if sum != (Summary{}) || len(store.puts) != 0 {
		t.Errorf("Sync = %+v with puts %v, want zero summary and no uploads", sum, store.puts)
	}
}

func TestSyncEmptyDirectory(t *testing.T) {
	t.Parallel()

	store := newFakeStore()
	sum, err := newTestSyncer(store).Sync(context.Background(), t.TempDir(), false)
	if err != nil {
		t.Fatalf("Sync() error = %v", err)
	}
	if sum != (Summary{}) {
		t.Errorf("Sync() = %+v, want zero summary", sum)
	}
}

// --- minio adapter error mapping --------------------------------------------

func TestMinioStoreStatMapsNotFound(t *testing.T) {
	t.Parallel()

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.Contains(r.URL.Path, "forbidden") {
			w.WriteHeader(http.StatusForbidden)
			return
		}
		w.WriteHeader(http.StatusNotFound)
	}))
	defer srv.Close()

	client, err := minio.New(strings.TrimPrefix(srv.URL, "http://"), &minio.Options{
		Creds:  credentials.NewStaticV4("access", "secret", ""),
		Secure: false,
		Region: "us-east-1",
	})
	if err != nil {
		t.Fatalf("minio.New() error = %v", err)
	}
	store := &minioStore{client: client}

	if _, err := store.Stat(context.Background(), "chem-factory-assets", "game/missing.json"); !errors.Is(err, errObjectNotFound) {
		t.Errorf("Stat(404) error = %v, want errObjectNotFound", err)
	}
	_, err = store.Stat(context.Background(), "chem-factory-assets", "game/forbidden.json")
	if err == nil {
		t.Fatalf("Stat(403) error = nil, want access denied error")
	}
	if errors.Is(err, errObjectNotFound) {
		t.Errorf("Stat(403) error = %v, must not be mapped to errObjectNotFound", err)
	}
}
