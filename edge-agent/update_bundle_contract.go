// Bundle v1 contract mirror; keep aligned with ai-service/pkg/edgebundle.
package main

import (
	"archive/tar"
	"compress/gzip"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"regexp"
	"strconv"
	"strings"
)

const edgeBundleFormat = "edge-bundle-v1"
const edgeBundleMaxArchive = int64(256 << 20)
const edgeBundleMaxFile = int64(128 << 20)

var edgeBundleVersionRE = regexp.MustCompile(`^(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$`)
var edgeBundleFingerprintRE = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_.+-]{1,180}$`)

type edgeBundleManifest struct {
	SchemaVersion int               `json:"schema_version"`
	Version       string            `json:"version"`
	Architecture  string            `json:"architecture"`
	Fingerprint   string            `json:"runtime_fingerprint"`
	Files         map[string]string `json:"files"`
}

func compareBundleVersions(a, b string) (int, error) {
	if !edgeBundleVersionRE.MatchString(a) || !edgeBundleVersionRE.MatchString(b) {
		return 0, errors.New("invalid release version")
	}
	aa, bb := strings.Split(a, "."), strings.Split(b, ".")
	for i := range aa {
		x, _ := strconv.Atoi(aa[i])
		y, _ := strconv.Atoi(bb[i])
		if x < y {
			return -1, nil
		}
		if x > y {
			return 1, nil
		}
	}
	return 0, nil
}

func parseBundlePublicKey(value string) (ed25519.PublicKey, error) {
	key, err := base64.StdEncoding.DecodeString(strings.TrimSpace(value))
	if err != nil || len(key) != ed25519.PublicKeySize {
		return nil, errors.New("invalid update public key")
	}
	return ed25519.PublicKey(key), nil
}

func bundleKeyID(key ed25519.PublicKey) string {
	digest := sha256.Sum256(key)
	return hex.EncodeToString(digest[:])
}

func verifyBundleDigest(key ed25519.PublicKey, digest []byte, signature string) error {
	sig, err := base64.StdEncoding.DecodeString(strings.TrimSpace(signature))
	if err != nil || len(key) != ed25519.PublicKeySize || !ed25519.Verify(key, digest, sig) {
		return errors.New("release signature rejected")
	}
	return nil
}

func (m edgeBundleManifest) Validate() error {
	if m.SchemaVersion != 1 || !edgeBundleVersionRE.MatchString(m.Version) || m.Architecture != "arm64" || !edgeBundleFingerprintRE.MatchString(m.Fingerprint) || len(m.Files) != 2 {
		return errors.New("invalid bundle manifest")
	}
	for _, name := range []string{"edge-agent", "ai-edge-ingest-manager"} {
		digest, err := hex.DecodeString(m.Files[name])
		if err != nil || len(digest) != sha256.Size || m.Files[name] != strings.ToLower(m.Files[name]) {
			return errors.New("invalid bundle file digest")
		}
	}
	return nil
}

// inspectEdgeBundle streams every entry through a bounded reader. The callback must not
// interpret archive paths: the only accepted names are the two fixed binaries.
func inspectEdgeBundle(source io.Reader, consume func(string, io.Reader, int64) error) (edgeBundleManifest, error) {
	var manifest edgeBundleManifest
	gz, err := gzip.NewReader(source)
	if err != nil {
		return manifest, errors.New("invalid bundle compression")
	}
	defer gz.Close()
	reader := tar.NewReader(gz)
	seen := map[string]bool{}
	for {
		header, err := reader.Next()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return manifest, errors.New("invalid bundle archive")
		}
		name := header.Name
		if seen[name] || (header.Typeflag != tar.TypeReg && header.Typeflag != tar.TypeRegA) || header.Size <= 0 || header.Size > edgeBundleMaxFile {
			return manifest, errors.New("invalid bundle entry")
		}
		if len(seen) == 0 && name != "manifest.json" {
			return manifest, errors.New("manifest must be first")
		}
		seen[name] = true
		if name == "manifest.json" {
			if header.Size > 16<<10 {
				return manifest, errors.New("manifest too large")
			}
			decoder := json.NewDecoder(io.LimitReader(reader, header.Size))
			decoder.DisallowUnknownFields()
			if err := decoder.Decode(&manifest); err != nil {
				return manifest, errors.New("invalid manifest JSON")
			}
			if err := decoder.Decode(new(any)); !errors.Is(err, io.EOF) {
				return manifest, errors.New("trailing manifest JSON")
			}
			if err := manifest.Validate(); err != nil {
				return manifest, err
			}
			continue
		}
		want, ok := manifest.Files[name]
		if !ok {
			return manifest, errors.New("unexpected bundle file")
		}
		hash := sha256.New()
		bounded := io.LimitReader(reader, header.Size)
		if consume == nil {
			_, err = io.Copy(hash, bounded)
		} else {
			tee := io.TeeReader(bounded, hash)
			err = consume(name, tee, header.Size)
			if err == nil {
				_, err = io.Copy(io.Discard, tee)
			}
		}
		if err != nil {
			return manifest, fmt.Errorf("read bundle file: %w", err)
		}
		if hex.EncodeToString(hash.Sum(nil)) != want {
			return manifest, errors.New("bundle file digest mismatch")
		}
	}
	if len(seen) != 3 {
		return manifest, errors.New("bundle is incomplete")
	}
	var tail [1]byte
	if n, err := gz.Read(tail[:]); n != 0 || !errors.Is(err, io.EOF) {
		return manifest, errors.New("trailing or corrupt bundle data")
	}
	return manifest, nil
}
