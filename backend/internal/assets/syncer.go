// Package assets uploads static game and landing assets to a MinIO bucket and
// applies the bucket's public read-only policy. It is the only package in the
// repository that imports minio-go; the game server never talks to MinIO.
package assets

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"
)

const (
	region             = "us-east-1"
	callTimeout        = 15 * time.Second
	cacheControl       = "public, max-age=3600"
	defaultContentType = "application/octet-stream"
)

// Config holds the MinIO settings the Syncer needs.
type Config struct {
	Endpoint  string // http(s) base URL, e.g. http://localhost:9000
	AccessKey string
	SecretKey string
	Bucket    string
}

// Summary reports how many files Sync uploaded and how many it skipped
// because the remote object already matched the local file.
type Summary struct {
	Uploaded int
	Skipped  int
}

// object is the subset of remote object metadata needed for the skip decision.
type object struct {
	ETag string
	Size int64
}

// errObjectNotFound is returned by an objectStore when the object is missing.
var errObjectNotFound = errors.New("object not found")

// objectStore abstracts the remote object calls Sync needs so the sync logic
// can be unit-tested without a MinIO server.
type objectStore interface {
	Stat(ctx context.Context, bucket, key string) (object, error)
	Put(ctx context.Context, bucket, key string, r io.Reader, size int64, contentType, cacheControl string) error
}

// Syncer uploads local asset files into a MinIO bucket.
type Syncer struct {
	client *minio.Client
	store  objectStore
	cfg    Config
}

// NewSyncer validates cfg and builds a MinIO-backed Syncer. The endpoint must
// be an http or https URL; the scheme selects TLS and is stripped before the
// client is built because minio.New expects host[:port] without a scheme.
func NewSyncer(cfg Config) (*Syncer, error) {
	host, secure, err := parseEndpoint(cfg.Endpoint)
	if err != nil {
		return nil, err
	}
	if cfg.AccessKey == "" || cfg.SecretKey == "" {
		return nil, errors.New("assets: access key and secret key are required")
	}
	if !validBucketName(cfg.Bucket) {
		return nil, errors.New("assets: bucket name must be 3 to 63 lowercase letters, digits or hyphens, starting and ending with a letter or digit")
	}
	client, err := minio.New(host, &minio.Options{
		Creds:  credentials.NewStaticV4(cfg.AccessKey, cfg.SecretKey, ""),
		Secure: secure,
		Region: region,
	})
	if err != nil {
		return nil, fmt.Errorf("assets: create MinIO client: %w", err)
	}
	return &Syncer{
		client: client,
		store:  &minioStore{client: client},
		cfg:    cfg,
	}, nil
}

// parseEndpoint splits an http(s) endpoint URL into the host[:port] expected
// by minio.New and the TLS flag. Paths (other than "/"), queries, fragments
// and userinfo are rejected.
func parseEndpoint(raw string) (host string, secure bool, err error) {
	const msg = "assets: endpoint must be an http or https URL with a host and no path, query or fragment"
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return "", false, errors.New(msg)
	}
	scheme := strings.ToLower(u.Scheme)
	if scheme != "http" && scheme != "https" {
		return "", false, errors.New(msg)
	}
	if u.Opaque != "" || u.User != nil || u.Host == "" || u.Hostname() == "" || strings.HasSuffix(u.Host, ":") {
		return "", false, errors.New(msg)
	}
	if u.Path != "" && u.Path != "/" {
		return "", false, errors.New(msg)
	}
	if u.RawQuery != "" || u.ForceQuery || u.Fragment != "" {
		return "", false, errors.New(msg)
	}
	return u.Host, scheme == "https", nil
}

// validBucketName reports whether bucket is 3..63 characters of [a-z0-9-]
// starting and ending with a lowercase letter or digit.
func validBucketName(bucket string) bool {
	if len(bucket) < 3 || len(bucket) > 63 {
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

// EnsureBucket creates the configured bucket in us-east-1 when it does not
// exist yet. It is idempotent and tolerates a concurrent creation of the same
// bucket.
func (s *Syncer) EnsureBucket(ctx context.Context) error {
	cctx, cancel := context.WithTimeout(ctx, callTimeout)
	exists, err := s.client.BucketExists(cctx, s.cfg.Bucket)
	cancel()
	if err != nil {
		return fmt.Errorf("assets: check bucket %q: %w", s.cfg.Bucket, err)
	}
	if exists {
		return nil
	}

	cctx, cancel = context.WithTimeout(ctx, callTimeout)
	err = s.client.MakeBucket(cctx, s.cfg.Bucket, minio.MakeBucketOptions{Region: region})
	cancel()
	if err != nil {
		switch minio.ToErrorResponse(err).Code {
		case "BucketAlreadyOwnedByYou", "BucketAlreadyExists":
			return nil
		}
		return fmt.Errorf("assets: create bucket %q: %w", s.cfg.Bucket, err)
	}
	return nil
}

// EnsurePublicReadPolicy applies the anonymous GetObject-only bucket policy
// for game/* and landing/*. It replaces any previous policy on the bucket.
func (s *Syncer) EnsurePublicReadPolicy(ctx context.Context) error {
	cctx, cancel := context.WithTimeout(ctx, callTimeout)
	defer cancel()
	if err := s.client.SetBucketPolicy(cctx, s.cfg.Bucket, publicReadPolicy(s.cfg.Bucket)); err != nil {
		return fmt.Errorf("assets: set public read policy on bucket %q: %w", s.cfg.Bucket, err)
	}
	return nil
}

// Sync uploads the files under dir (dotfiles and dot-directories are skipped)
// into the configured bucket. It does not create the bucket or apply the
// policy; callers run EnsureBucket and EnsurePublicReadPolicy first (see
// cmd/assets). Every file is validated to be under game/ or landing/ before
// anything is uploaded. Unless force is true, a file is skipped when the
// remote object has the same size and an ETag equal to the file's MD5 digest.
func (s *Syncer) Sync(ctx context.Context, dir string, force bool) (Summary, error) {
	var summary Summary
	files, err := collectFiles(dir)
	if err != nil {
		return summary, err
	}
	for _, f := range files {
		if err := ctx.Err(); err != nil {
			return summary, fmt.Errorf("assets: sync %q: %w", f.key, err)
		}
		skipped, err := s.syncFile(ctx, f, force)
		if err != nil {
			return summary, err
		}
		if skipped {
			summary.Skipped++
		} else {
			summary.Uploaded++
		}
	}
	return summary, nil
}

// syncFile syncs one file and reports whether it was skipped.
func (s *Syncer) syncFile(ctx context.Context, f assetFile, force bool) (skipped bool, err error) {
	info, statErr := s.stat(ctx, f.key)
	exists := statErr == nil
	if statErr != nil && !errors.Is(statErr, errObjectNotFound) {
		return false, fmt.Errorf("assets: stat %q: %w", f.key, statErr)
	}
	if exists && !force {
		digest, size, err := hashFile(f.path)
		if err != nil {
			return false, err
		}
		if shouldSkip(info.ETag, info.Size, digest, size) {
			return true, nil
		}
	}

	file, err := os.Open(f.path)
	if err != nil {
		return false, fmt.Errorf("assets: open %q: %w", f.key, err)
	}
	defer file.Close()
	fi, err := file.Stat()
	if err != nil {
		return false, fmt.Errorf("assets: inspect %q: %w", f.key, err)
	}
	if err := s.put(ctx, f.key, file, fi.Size(), contentTypeFor(f.key)); err != nil {
		return false, fmt.Errorf("assets: upload %q: %w", f.key, err)
	}
	return false, nil
}

// stat calls the object store with a bounded per-call timeout.
func (s *Syncer) stat(ctx context.Context, key string) (object, error) {
	cctx, cancel := context.WithTimeout(ctx, callTimeout)
	defer cancel()
	return s.store.Stat(cctx, s.cfg.Bucket, key)
}

// put calls the object store with a bounded per-call timeout.
func (s *Syncer) put(ctx context.Context, key string, r io.Reader, size int64, contentType string) error {
	cctx, cancel := context.WithTimeout(ctx, callTimeout)
	defer cancel()
	return s.store.Put(cctx, s.cfg.Bucket, key, r, size, contentType, cacheControl)
}

// minioStore adapts *minio.Client to the objectStore interface.
type minioStore struct {
	client *minio.Client
}

func (m *minioStore) Stat(ctx context.Context, bucket, key string) (object, error) {
	info, err := m.client.StatObject(ctx, bucket, key, minio.StatObjectOptions{})
	if err != nil {
		switch minio.ToErrorResponse(err).Code {
		case "NoSuchKey", "NotFound":
			return object{}, errObjectNotFound
		}
		return object{}, err
	}
	return object{ETag: info.ETag, Size: info.Size}, nil
}

func (m *minioStore) Put(ctx context.Context, bucket, key string, r io.Reader, size int64, contentType, cacheCtl string) error {
	_, err := m.client.PutObject(ctx, bucket, key, r, size, minio.PutObjectOptions{
		ContentType:  contentType,
		CacheControl: cacheCtl,
	})
	return err
}
