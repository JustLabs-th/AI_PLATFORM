package main

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"os"
	"path/filepath"
	"runtime"
)

// Offline bootstrap is invoked explicitly by the root installer, before config
// loading. The compiled public key is the trust anchor, just as for pull updates.
func runOfflineBundle(args []string) error {
	if len(args) != 4 {
		return errors.New("expected operation, archive, signature file and runtime fingerprint")
	}
	key, err := parseBundlePublicKey(updatePublicKey)
	if err != nil {
		return err
	}
	signature, err := os.ReadFile(args[2])
	if err != nil || len(signature) > 512 {
		return errors.New("invalid signature file")
	}
	input, err := os.Open(args[1])
	if err != nil {
		return err
	}
	defer input.Close()
	hash := sha256.New()
	size, err := io.Copy(hash, io.LimitReader(input, edgeBundleMaxArchive+1))
	if err != nil || size <= 0 || size > edgeBundleMaxArchive {
		return errors.New("invalid bundle size")
	}
	if err = verifyBundleDigest(key, hash.Sum(nil), string(signature)); err != nil {
		return err
	}
	if _, err = input.Seek(0, io.SeekStart); err != nil {
		return err
	}
	stage, err := os.MkdirTemp("", "edge-offline-bundle-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(stage)
	manifest, err := inspectEdgeBundle(input, func(name string, r io.Reader, _ int64) error {
		file, err := os.OpenFile(filepath.Join(stage, name), os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o755)
		if err != nil {
			return err
		}
		_, copyErr := io.Copy(file, r)
		if copyErr == nil {
			copyErr = file.Sync()
		}
		closeErr := file.Close()
		if copyErr != nil {
			return copyErr
		}
		return closeErr
	})
	if err != nil {
		return err
	}
	if manifest.Fingerprint != args[3] || manifest.Version != version {
		return errors.New("bootstrap release does not match verifier")
	}
	// Ensure the separately delivered trusted verifier is the exact signed Agent.
	executable, err := os.Executable()
	if err != nil {
		return err
	}
	own, err := os.Open(executable)
	if err != nil {
		return err
	}
	ownHash := sha256.New()
	_, err = io.Copy(ownHash, own)
	closeErr := own.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	if hex.EncodeToString(ownHash.Sum(nil)) != manifest.Files["edge-agent"] {
		return errors.New("verifier is not the signed candidate")
	}
	if args[0] == "--install-update-bundle" {
		if runtime.GOOS != "linux" || runtime.GOARCH != "arm64" || os.Geteuid() != 0 {
			return errors.New("bootstrap requires root on Linux ARM64")
		}
		var id [16]byte
		if _, err = rand.Read(id[:]); err != nil {
			return err
		}
		id[6] = (id[6] & 15) | 64
		id[8] = (id[8] & 63) | 128
		raw := hex.EncodeToString(id[:])
		request := raw[:8] + "-" + raw[8:12] + "-" + raw[12:16] + "-" + raw[16:20] + "-" + raw[20:]
		state := bundleUpdateState{RequestID: request, Version: manifest.Version}
		if err = commitBundle(stage, bundleStateDir(), "/usr/local/bin/edge-agent", "/usr/local/bin/ai-edge-ingest-manager", state); err != nil {
			return err
		}
	}
	return json.NewEncoder(os.Stdout).Encode(map[string]string{"version": manifest.Version, "key_id": bundleKeyID(key), "runtime_fingerprint": manifest.Fingerprint})
}
