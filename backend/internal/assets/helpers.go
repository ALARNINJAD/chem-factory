package assets

import (
	"crypto/md5"
	"encoding/hex"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"unicode"
)

const (
	publicGamePrefix    = "game/"
	publicLandingPrefix = "landing/"
	policyVersion       = "2012-10-17"
)

// contentTypes maps lower-case file extensions (including the leading dot) to
// the Content-Type stored with uploaded objects. Anything else falls back to
// defaultContentType.
var contentTypes = map[string]string{
	".glb":   "model/gltf-binary",
	".gltf":  "model/gltf+json",
	".png":   "image/png",
	".jpg":   "image/jpeg",
	".jpeg":  "image/jpeg",
	".webp":  "image/webp",
	".svg":   "image/svg+xml",
	".json":  "application/json",
	".mp3":   "audio/mpeg",
	".wav":   "audio/wav",
	".ogg":   "audio/ogg",
	".woff2": "font/woff2",
}

// contentTypeFor returns the Content-Type for an object key based on its file
// extension (case-insensitive), or defaultContentType when unknown.
func contentTypeFor(key string) string {
	if ct, ok := contentTypes[strings.ToLower(path.Ext(key))]; ok {
		return ct
	}
	return defaultContentType
}

// validKeyRemainder reports whether rest is a valid slash-separated relative
// object path: no empty, "." or ".." segments and no backslashes or control
// characters.
func validKeyRemainder(rest string) bool {
	if rest == "" {
		return false
	}
	for _, seg := range strings.Split(rest, "/") {
		if seg == "" || seg == "." || seg == ".." {
			return false
		}
	}
	for _, r := range rest {
		if r == '\\' || unicode.IsControl(r) {
			return false
		}
	}
	return true
}

// publicKeyPrefix returns the public prefix ("game/" or "landing/") that key
// lives under, or "" when key is not a valid public object key.
func publicKeyPrefix(key string) string {
	for _, prefix := range []string{publicGamePrefix, publicLandingPrefix} {
		if strings.HasPrefix(key, prefix) && validKeyRemainder(key[len(prefix):]) {
			return prefix
		}
	}
	return ""
}

// validateObjectKey rejects any object key that is not under game/ or
// landing/, so uploads can never land outside the public read policy.
func validateObjectKey(key string) error {
	if publicKeyPrefix(key) == "" {
		return fmt.Errorf("assets: file %q is not under game/ or landing/", key)
	}
	return nil
}

// publicReadPolicy returns the bucket policy that allows anonymous
// s3:GetObject on game/* and landing/* only; it grants no listing or write
// permissions. bucket must already be validated as [a-z0-9-] because it is
// interpolated into the JSON document.
func publicReadPolicy(bucket string) string {
	return fmt.Sprintf(
		`{"Version":%q,"Statement":[{"Effect":"Allow","Principal":{"AWS":["*"]},"Action":["s3:GetObject"],"Resource":["arn:aws:s3:::%s/game/*","arn:aws:s3:::%s/landing/*"]}]}`,
		policyVersion, bucket, bucket,
	)
}

// normalizeETag makes a remote ETag comparable to a lower-case hex MD5:
// surrounding whitespace, an optional weak validator prefix and surrounding
// double quotes are removed and the result is lower-cased.
func normalizeETag(etag string) string {
	e := strings.TrimSpace(etag)
	if len(e) >= 2 && (e[0] == 'W' || e[0] == 'w') && e[1] == '/' {
		e = strings.TrimSpace(e[2:])
	}
	return strings.ToLower(strings.Trim(e, `"`))
}

// shouldSkip reports whether the remote object already matches the local file:
// same size and the ETag equal to the file's MD5 hex digest. Multipart ETags
// (which carry a "-N" suffix) never match and are re-uploaded.
func shouldSkip(remoteETag string, remoteSize int64, localMD5 string, localSize int64) bool {
	if localMD5 == "" || remoteSize != localSize {
		return false
	}
	return normalizeETag(remoteETag) == strings.ToLower(localMD5)
}

// hashFile returns the lower-case hex MD5 digest and size in bytes of the file
// at path.
func hashFile(path string) (string, int64, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", 0, fmt.Errorf("assets: open %q: %w", path, err)
	}
	defer f.Close()
	h := md5.New()
	n, err := io.Copy(h, f)
	if err != nil {
		return "", 0, fmt.Errorf("assets: read %q: %w", path, err)
	}
	return hex.EncodeToString(h.Sum(nil)), n, nil
}

// assetFile pairs a local filesystem path with its slash-separated object key.
type assetFile struct {
	path string
	key  string
}

// collectFiles walks dir and returns the regular, non-hidden files sorted by
// object key. Dotfiles and dot-directories are skipped at any depth. Every
// returned key is validated to be under game/ or landing/; the first file
// outside those prefixes aborts the whole collection so nothing is uploaded.
func collectFiles(dir string) ([]assetFile, error) {
	info, err := os.Stat(dir)
	if err != nil {
		return nil, fmt.Errorf("assets: inspect directory %q: %w", dir, err)
	}
	if !info.IsDir() {
		return nil, fmt.Errorf("assets: %q is not a directory", dir)
	}

	var files []assetFile
	err = filepath.WalkDir(dir, func(p string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return fmt.Errorf("assets: walk %q: %w", p, walkErr)
		}
		if p == dir {
			return nil
		}
		if strings.HasPrefix(d.Name(), ".") {
			if d.IsDir() {
				return fs.SkipDir
			}
			return nil
		}
		if d.IsDir() || !d.Type().IsRegular() {
			return nil
		}
		rel, err := filepath.Rel(dir, p)
		if err != nil {
			return fmt.Errorf("assets: resolve %q: %w", p, err)
		}
		key := filepath.ToSlash(rel)
		if err := validateObjectKey(key); err != nil {
			return err
		}
		files = append(files, assetFile{path: p, key: key})
		return nil
	})
	if err != nil {
		return nil, err
	}

	sort.Slice(files, func(i, j int) bool { return files[i].key < files[j].key })
	return files, nil
}
