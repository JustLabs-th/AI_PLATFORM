package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
)

const bundleStateName = "bundle-update.json"

var bundleRequestID = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)

type bundleUpdateState struct {
	RequestID string `json:"request_id"`
	Version   string `json:"version"`
	State     string `json:"state"`
	ErrorCode string `json:"error_code,omitempty"`
	Phase     string `json:"phase,omitempty"`
	Starts    int    `json:"starts"`
	KeyID     string `json:"key_id,omitempty"`
}

func readBundleState(dir string) bundleUpdateState {
	var state bundleUpdateState
	data, err := os.ReadFile(filepath.Join(dir, bundleStateName))
	if err != nil || len(data) > 4096 || json.Unmarshal(data, &state) != nil || !bundleRequestID.MatchString(state.RequestID) || !edgeBundleVersionRE.MatchString(state.Version) {
		return bundleUpdateState{}
	}
	return state
}

func syncBundleDir(dir string) error {
	if runtime.GOOS == "windows" {
		return nil
	}
	file, err := os.Open(dir)
	if err != nil {
		return err
	}
	defer file.Close()
	return file.Sync()
}

func writeBundleState(dir string, state bundleUpdateState) error {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	file, err := os.CreateTemp(dir, ".bundle-state-")
	if err != nil {
		return err
	}
	path := file.Name()
	defer os.Remove(path)
	if err = json.NewEncoder(file).Encode(state); err != nil {
		file.Close()
		return err
	}
	if err = file.Sync(); err != nil {
		file.Close()
		return err
	}
	if err = file.Close(); err != nil {
		return err
	}
	if err = os.Rename(path, filepath.Join(dir, bundleStateName)); err != nil {
		return err
	}
	return syncBundleDir(dir)
}

func replaceBundleFile(source, target string) error {
	in, err := os.Open(source)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.CreateTemp(filepath.Dir(target), ".edge-install-")
	if err != nil {
		return err
	}
	path := out.Name()
	defer os.Remove(path)
	if err = out.Chmod(0o755); err != nil {
		out.Close()
		return err
	}
	if _, err = io.Copy(out, in); err != nil {
		out.Close()
		return err
	}
	if err = out.Sync(); err != nil {
		out.Close()
		return err
	}
	if err = out.Close(); err != nil {
		return err
	}
	if err = os.Rename(path, target); err != nil {
		return err
	}
	return syncBundleDir(filepath.Dir(target))
}

func bundleBackupDir(stateDir, id string) string {
	return filepath.Join(stateDir, "update-backups", id)
}

func restoreBundle(stateDir, agentPath, nativePath string, state bundleUpdateState, code string) error {
	if !bundleRequestID.MatchString(state.RequestID) {
		return errors.New("invalid recovery identity")
	}
	dir := bundleBackupDir(stateDir, state.RequestID)
	// Keep the installing phase until both copies are restored, so the guard
	// can retry recovery after power loss in the middle of rollback itself.
	state.Phase = "installing"
	if err := writeBundleState(stateDir, state); err != nil {
		return err
	}
	if err := replaceBundleFile(filepath.Join(dir, "edge-agent"), agentPath); err != nil {
		return err
	}
	if err := replaceBundleFile(filepath.Join(dir, "ai-edge-ingest-manager"), nativePath); err != nil {
		return err
	}
	state.State = "rolled_back"
	state.ErrorCode = code
	state.Phase = "complete"
	return writeBundleState(stateDir, state)
}

// prepareBundle verifies signature and archive/file hashes before exposing any
// staged executable. It never writes an installed binary or changes service state.
func prepareBundle(ctx context.Context, info AgentUpdateInfo, running, fingerprint, architecture, stateDir string, client *http.Client) (string, error) {
	if info.Format != edgeBundleFormat || !bundleRequestID.MatchString(info.RequestID) || info.Fingerprint != fingerprint || architecture != "arm64" {
		return "", errors.New("incompatible update offer")
	}
	cmp, err := compareBundleVersions(info.Version, running)
	if err != nil || cmp == 0 || cmp < 0 && !info.AllowDowngrade {
		return "", errors.New("update version rejected")
	}
	key, err := parseBundlePublicKey(updatePublicKey)
	if err != nil {
		return "", errors.New("no trusted update key")
	}
	if len(info.URL) < 8 || info.URL[:8] != "https://" {
		return "", errors.New("update requires https")
	}
	if err = os.MkdirAll(stateDir, 0o700); err != nil {
		return "", err
	}
	stage, err := os.MkdirTemp(stateDir, ".edge-bundle-")
	if err != nil {
		return "", err
	}
	ok := false
	defer func() {
		if !ok {
			os.RemoveAll(stage)
		}
	}()
	archive, err := os.OpenFile(filepath.Join(stage, "bundle.tar.gz"), os.O_CREATE|os.O_EXCL|os.O_RDWR, 0o600)
	if err != nil {
		return "", err
	}
	defer archive.Close()
	digest, err := downloadRelease(ctx, client, info.URL, archive)
	if err != nil {
		return "", err
	}
	want, err := hex.DecodeString(info.SHA256)
	if err != nil || len(want) != sha256.Size || hex.EncodeToString(digest) != info.SHA256 {
		return "", errors.New("archive digest rejected")
	}
	if err = verifyBundleDigest(key, digest, info.Signature); err != nil {
		return "", err
	}
	if _, err = archive.Seek(0, io.SeekStart); err != nil {
		return "", err
	}
	manifest, err := inspectEdgeBundle(archive, func(name string, input io.Reader, size int64) error {
		file, err := os.OpenFile(filepath.Join(stage, name), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o700)
		if err != nil {
			return err
		}
		n, err := io.Copy(file, input)
		if err == nil && n != size {
			err = io.ErrUnexpectedEOF
		}
		if err == nil {
			err = file.Sync()
		}
		closeErr := file.Close()
		if err != nil {
			return err
		}
		return closeErr
	})
	if err != nil {
		return "", err
	}
	if manifest.Version != info.Version || manifest.Fingerprint != fingerprint || manifest.Architecture != architecture {
		return "", errors.New("signed manifest does not match offer")
	}
	ok = true
	return stage, nil
}

// commitBundle runs only with the maintenance gate held and all safety checks
// satisfied. An installing journal is durable before the first binary swap.
func commitBundle(stage, stateDir, agentPath, nativePath string, state bundleUpdateState) error {
	backup := bundleBackupDir(stateDir, state.RequestID)
	if err := os.MkdirAll(filepath.Dir(backup), 0o700); err != nil {
		return err
	}
	if err := os.Mkdir(backup, 0o700); err != nil {
		return err
	}
	for name, path := range map[string]string{"edge-agent": agentPath, "ai-edge-ingest-manager": nativePath} {
		if err := backupBinary(path, filepath.Join(backup, name)); err != nil {
			return err
		}
	}
	if err := syncBundleDir(backup); err != nil {
		return err
	}
	if err := syncBundleDir(filepath.Dir(backup)); err != nil {
		return err
	}
	key, err := parseBundlePublicKey(updatePublicKey)
	if err != nil {
		return err
	}
	state.KeyID = bundleKeyID(key)
	state.Phase = "installing"
	state.State = "verifying"
	if err := writeBundleState(stateDir, state); err != nil {
		return err
	}
	for _, file := range []struct{ name, path string }{{"edge-agent", agentPath}, {"ai-edge-ingest-manager", nativePath}} {
		if err := replaceBundleFile(filepath.Join(stage, file.name), file.path); err != nil {
			return errors.Join(err, restoreBundle(stateDir, agentPath, nativePath, state, "install_failed"))
		}
	}
	state.Phase = "complete"
	state.State = "installed_unverified"
	state.Starts = 0
	state.ErrorCode = ""
	if err := writeBundleState(stateDir, state); err != nil {
		return errors.Join(err, restoreBundle(stateDir, agentPath, nativePath, state, "install_failed"))
	}
	return nil
}
