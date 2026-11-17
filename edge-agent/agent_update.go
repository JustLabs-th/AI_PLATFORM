package main

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

// updatePublicKey is the base64 Ed25519 public key that release binaries must be
// signed with. It is injected at build time:
//
//	go build -ldflags "-X main.updatePublicKey=<base64>" ...
//
// Empty means this build has no update key and refuses every update (fail closed).
var updatePublicKey = ""

// updateDownloadLimit caps one release download. A variable so tests can lower it.
var updateDownloadLimit int64 = 256 << 20

// updateVerifyAfter is how long a freshly installed binary must keep running before
// the update counts as good. It is deliberately not tied to the backend: a network
// outage must never roll back a good release.
var updateVerifyAfter = 2 * time.Minute

const (
	// updateExitCode is the exit status after a successful swap. The unit file lists
	// it in RestartForceExitStatus so systemd starts the new binary.
	updateExitCode = 75

	// updateFailureBackoff keeps a rejected release from being re-downloaded on every heartbeat.
	updateFailureBackoff = 30 * time.Minute

	// updateStateFile records the pending update. The ExecStartPre guard reads it.
	updateStateFile = "pending-update.env"
)

var (
	versionPattern      = regexp.MustCompile(`^\d+\.\d+\.\d+$`)
	updateFailedVersion string
	updateFailedAt      time.Time
	errAlreadyRunning   = errors.New("release is already running")
)

// AgentUpdateInfo is the optional agent_update object in the heartbeat response.
// The URL is a short-lived presigned link; it is never logged.
type AgentUpdateInfo struct {
	Format         string `json:"format,omitempty"`
	RequestID      string `json:"request_id,omitempty"`
	Fingerprint    string `json:"runtime_fingerprint,omitempty"`
	Trigger        string `json:"trigger,omitempty"`
	Version        string `json:"version"`
	URL            string `json:"url"`
	SHA256         string `json:"sha256"`
	Signature      string `json:"signature"`
	AllowDowngrade bool   `json:"allow_downgrade,omitempty"`
}

// pendingUpdate is what the guard needs to decide a rollback.
type pendingUpdate struct {
	Version  string
	Previous string
	Since    int64
	Starts   int
}

// compareVersions returns -1, 0 or 1 comparing two MAJOR.MINOR.PATCH strings.
func compareVersions(a, b string) (int, error) {
	if !versionPattern.MatchString(a) {
		return 0, fmt.Errorf("invalid version %q", a)
	}
	if !versionPattern.MatchString(b) {
		return 0, fmt.Errorf("invalid version %q", b)
	}
	pa, pb := strings.Split(a, "."), strings.Split(b, ".")
	for i := range pa {
		na, errA := strconv.Atoi(pa[i])
		nb, errB := strconv.Atoi(pb[i])
		if errA != nil || errB != nil {
			return 0, fmt.Errorf("version component out of range in %q or %q", a, b)
		}
		if na != nb {
			if na < nb {
				return -1, nil
			}
			return 1, nil
		}
	}
	return 0, nil
}

// verifyReleaseSignature checks an Ed25519 signature over the raw SHA-256 digest.
func verifyReleaseSignature(pubB64 string, digest []byte, sigB64 string) error {
	pub, err := base64.StdEncoding.DecodeString(pubB64)
	if err != nil || len(pub) != ed25519.PublicKeySize {
		return errors.New("update public key is not a valid Ed25519 key")
	}
	sig, err := base64.StdEncoding.DecodeString(sigB64)
	if err != nil || len(sig) != ed25519.SignatureSize {
		return errors.New("update signature is malformed")
	}
	if !ed25519.Verify(pub, digest, sig) {
		return errors.New("update signature does not match the release")
	}
	return nil
}

// downloadRelease streams the release into dst and returns its SHA-256 digest.
// Errors are generic on purpose: transport errors embed the presigned URL.
func downloadRelease(ctx context.Context, client *http.Client, url string, dst *os.File) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, errors.New("invalid update URL")
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, errors.New("release download failed")
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("release download returned HTTP %d", resp.StatusCode)
	}
	h := sha256.New()
	n, err := io.Copy(io.MultiWriter(dst, h), io.LimitReader(resp.Body, updateDownloadLimit+1))
	if err != nil {
		return nil, errors.New("release download interrupted")
	}
	if n > updateDownloadLimit {
		return nil, errors.New("release exceeds the download size limit")
	}
	if err := dst.Sync(); err != nil {
		return nil, err
	}
	return h.Sum(nil), nil
}

// backupBinary copies the running binary to dst with the same mode, fsynced.
func backupBinary(src, dst string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(dst, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o755)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		return err
	}
	if err := out.Sync(); err != nil {
		out.Close()
		return err
	}
	return out.Close()
}

// writePendingUpdate persists the pending update atomically before the swap, so a
// crash between the state write and the rename leaves a state the guard can clean up.
func writePendingUpdate(stateDir string, p pendingUpdate) error {
	body := fmt.Sprintf("VERSION=%s\nPREVIOUS=%s\nSINCE=%d\nSTARTS=%d\n", p.Version, p.Previous, p.Since, p.Starts)
	path := filepath.Join(stateDir, updateStateFile)
	tmp := path + ".tmp"
	f, err := os.OpenFile(tmp, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	if _, err := f.WriteString(body); err != nil {
		f.Close()
		return err
	}
	if err := f.Sync(); err != nil {
		f.Close()
		return err
	}
	if err := f.Close(); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

// applyAgentUpdate downloads, verifies, and stages a release, then swaps it in.
// Nothing under binPath changes unless the sha256 and the signature both pass.
func applyAgentUpdate(ctx context.Context, info AgentUpdateInfo, running, binPath, stateDir string, client *http.Client) error {
	if updatePublicKey == "" {
		return errors.New("self-update is disabled: this build has no update signing key")
	}
	if !strings.HasPrefix(info.URL, "https://") {
		return errors.New("update URL must use https")
	}
	cmp, err := compareVersions(info.Version, running)
	if err != nil {
		return err
	}
	if cmp == 0 {
		return errAlreadyRunning
	}
	if cmp < 0 && !info.AllowDowngrade {
		return fmt.Errorf("refusing downgrade %s -> %s", running, info.Version)
	}
	want, err := hex.DecodeString(info.SHA256)
	if err != nil || len(want) != sha256.Size {
		return errors.New("update sha256 is not a 64-character hex digest")
	}

	staged := filepath.Join(filepath.Dir(binPath), ".edge-agent-update-"+info.Version)
	f, err := os.OpenFile(staged, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	digest, err := downloadRelease(ctx, client, info.URL, f)
	if closeErr := f.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		_ = os.Remove(staged)
		return err
	}
	if !bytes.Equal(digest, want) {
		_ = os.Remove(staged)
		return errors.New("release sha256 does not match the advertised digest")
	}
	if err := verifyReleaseSignature(updatePublicKey, digest, info.Signature); err != nil {
		_ = os.Remove(staged)
		return err
	}
	if err := os.Chmod(staged, 0o755); err != nil {
		_ = os.Remove(staged)
		return err
	}

	previous := binPath + ".previous"
	if err := backupBinary(binPath, previous); err != nil {
		_ = os.Remove(staged)
		return fmt.Errorf("back up current binary: %w", err)
	}
	pending := pendingUpdate{Version: info.Version, Previous: previous, Since: time.Now().Unix()}
	if err := writePendingUpdate(stateDir, pending); err != nil {
		_ = os.Remove(staged)
		return fmt.Errorf("record pending update: %w", err)
	}
	if err := os.Rename(staged, binPath); err != nil {
		_ = os.Remove(filepath.Join(stateDir, updateStateFile))
		_ = os.Remove(staged)
		return fmt.Errorf("swap binary: %w", err)
	}
	return nil
}

// maybeApplyAgentUpdate is called from the heartbeat when the backend names a newer
// release. On success it exits so systemd starts the new binary.
func maybeApplyAgentUpdate(info AgentUpdateInfo) {
	if info.Format != edgeBundleFormat {
		log.Print("[update] unsupported legacy update offer ignored")
		return
	}
	queueBundleUpdate(info)
}

// startUpdateVerification clears the pending-update record once the running binary
// has stayed up for updateVerifyAfter. If the binary crashes first, the guard counts
// the restarts and restores the previous binary.
func startUpdateVerification(stateDir, running string) {
	path := filepath.Join(stateDir, updateStateFile)
	body, err := os.ReadFile(path)
	if err != nil || updateValue(body, "VERSION") != running {
		return
	}
	verifyAfter := updateVerifyAfter
	go func() {
		time.Sleep(verifyAfter)
		current, err := os.ReadFile(path)
		if err != nil || updateValue(current, "VERSION") != running {
			return
		}
		if err := os.Remove(path); err == nil {
			log.Printf("[update] release %s verified after %s", running, verifyAfter)
		}
	}()
}

// updateValue reads KEY from a KEY=VALUE state file.
func updateValue(body []byte, key string) string {
	for _, line := range strings.Split(string(body), "\n") {
		if k, v, ok := strings.Cut(line, "="); ok && k == key {
			return strings.TrimSpace(v)
		}
	}
	return ""
}
