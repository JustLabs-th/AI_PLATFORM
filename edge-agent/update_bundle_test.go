package main

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"context"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

const bundleFixtureID = "11111111-2222-4333-8444-555555555555"

func TestBundleQueueWaitsForPreviousVerification(t *testing.T) {
	bundleController.Lock()
	previousState, previousGuard, previousContext, previousBusy := bundleController.state, bundleController.guard, bundleController.ctx, bundleController.busy
	bundleController.Unlock()
	t.Cleanup(func() {
		bundleController.Lock()
		defer bundleController.Unlock()
		bundleController.state = previousState
		bundleController.guard = previousGuard
		bundleController.ctx = previousContext
		bundleController.busy = previousBusy
	})
	for _, state := range []bundleUpdateState{{State: "installed_unverified"}, {Phase: "installing"}} {
		bundleController.Lock()
		bundleController.state = state
		bundleController.guard = true
		bundleController.ctx = context.Background()
		bundleController.busy = false
		bundleController.Unlock()
		queueBundleUpdate(AgentUpdateInfo{RequestID: bundleFixtureID, Version: "1.9.42", Trigger: "manual"})
		bundleController.Lock()
		busy := bundleController.busy
		bundleController.Unlock()
		if busy {
			t.Fatal("new update started before previous pair verified")
		}
	}
}

func bundleFixture(t *testing.T, f *updateFixture, unsafe bool) (AgentUpdateInfo, []byte) {
	t.Helper()
	a, n := sha256.Sum256([]byte("new-agent")), sha256.Sum256([]byte("new-native"))
	m := edgeBundleManifest{SchemaVersion: 1, Version: "1.9.42", Architecture: "arm64", Fingerprint: "jetpack-6.2_test", Files: map[string]string{
		"edge-agent": hex.EncodeToString(a[:]), "ai-edge-ingest-manager": hex.EncodeToString(n[:])}}
	body, err := json.Marshal(m)
	if err != nil {
		t.Fatal(err)
	}
	var buffer bytes.Buffer
	gz := gzip.NewWriter(&buffer)
	writer := tar.NewWriter(gz)
	for _, entry := range []struct {
		name string
		body []byte
	}{{"manifest.json", body}, {"edge-agent", []byte("new-agent")}, {"ai-edge-ingest-manager", []byte("new-native")}} {
		if err := writer.WriteHeader(&tar.Header{Name: entry.name, Typeflag: tar.TypeReg, Mode: 0o755, Size: int64(len(entry.body))}); err != nil {
			t.Fatal(err)
		}
		if _, err := writer.Write(entry.body); err != nil {
			t.Fatal(err)
		}
	}
	if unsafe {
		if err := writer.WriteHeader(&tar.Header{Name: "../escape", Typeflag: tar.TypeSymlink, Linkname: "/tmp/escape"}); err != nil {
			t.Fatal(err)
		}
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	if err := gz.Close(); err != nil {
		t.Fatal(err)
	}
	data := buffer.Bytes()
	digest := sha256.Sum256(data)
	return AgentUpdateInfo{Format: edgeBundleFormat, RequestID: bundleFixtureID, Version: m.Version, Fingerprint: m.Fingerprint,
		Trigger: "manual", SHA256: hex.EncodeToString(digest[:]), Signature: base64.StdEncoding.EncodeToString(ed25519.Sign(f.priv, digest[:]))}, data
}

func TestBundleInstallAndPartialFailureRestoreBoth(t *testing.T) {
	for _, fail := range []bool{false, true} {
		t.Run(map[bool]string{false: "success", true: "partial_install_failure"}[fail], func(t *testing.T) {
			f := newUpdateFixture(t)
			native := filepath.Join(f.dir, "ai-edge-ingest-manager")
			if err := os.WriteFile(native, []byte("old-native"), 0o755); err != nil {
				t.Fatal(err)
			}
			info, body := bundleFixture(t, f, false)
			url, client := f.serve(t, body)
			info.URL = url
			stage, err := prepareBundle(context.Background(), info, "1.9.41", info.Fingerprint, "arm64", f.state, client)
			if err != nil {
				t.Fatal(err)
			}
			defer os.RemoveAll(stage)
			if fail {
				if err := os.Remove(filepath.Join(stage, "ai-edge-ingest-manager")); err != nil {
					t.Fatal(err)
				}
			}
			err = commitBundle(stage, f.state, f.bin, native, bundleUpdateState{RequestID: info.RequestID, Version: info.Version})
			if fail {
				if err == nil || readFile(t, f.bin) != "old-binary" || readFile(t, native) != "old-native" || readBundleState(f.state).State != "rolled_back" {
					t.Fatal("partial failure did not restore both original executables")
				}
			} else if err != nil || readFile(t, f.bin) != "new-agent" || readFile(t, native) != "new-native" || readBundleState(f.state).State != "installed_unverified" {
				t.Fatalf("bundle install: %v", err)
			}
		})
	}
}

func TestBundleRejectionsDoNotChangeInstalledBinary(t *testing.T) {
	for _, test := range []string{"signature", "digest", "fingerprint", "version", "archive_path", "architecture"} {
		t.Run(test, func(t *testing.T) {
			f := newUpdateFixture(t)
			info, body := bundleFixture(t, f, test == "archive_path")
			url, client := f.serve(t, body)
			info.URL = url
			arch := "arm64"
			switch test {
			case "signature":
				info.Signature = "bad"
			case "digest":
				info.SHA256 = hex.EncodeToString(make([]byte, 32))
			case "fingerprint":
				info.Fingerprint = "other"
			case "version":
				info.Version = "1.9.40"
			case "architecture":
				arch = "amd64"
			}
			if _, err := prepareBundle(context.Background(), info, "1.9.41", "jetpack-6.2_test", arch, f.state, client); err == nil {
				t.Fatal("invalid bundle accepted")
			}
			if readFile(t, f.bin) != "old-binary" {
				t.Fatal("rejected bundle changed installed binary")
			}
			if readBundleState(f.state).RequestID != "" {
				t.Fatal("rejected bundle wrote installation journal")
			}
		})
	}
}

func TestBundleSafetyDefersInteractiveAndAutoWorkflow(t *testing.T) {
	previous := gIngestManager
	supervisor := bundleSupervisor.Load()
	t.Cleanup(func() { gIngestManager = previous; bundleSupervisor.Store(supervisor) })
	gIngestManager = &IngestManager{up: true, statuses: map[string]IngestCameraStatus{}, preview: map[string]chan ingestStatusLine{}}
	s := &DeploymentSupervisor{procs: map[string]*deploymentProc{"running": {status: "running"}}}
	bundleSupervisor.Store(s)
	if got := bundleSafety("manual"); got != "" {
		t.Fatal(got)
	}
	if got := bundleSafety("auto_idle"); got != "workflow_active" {
		t.Fatal(got)
	}
	s.procs["running"].stopping = true
	if got := bundleSafety("manual"); got != "deployment_transition" {
		t.Fatal(got)
	}
	s.procs["running"].stopping = false
	gIngestManager.preview["viewer"] = make(chan ingestStatusLine)
	if got := bundleSafety("manual"); got != "preview_active" {
		t.Fatal(got)
	}
	delete(gIngestManager.preview, "viewer")
	s.procs["running"].status = "starting"
	if got := bundleSafety("manual"); got != "deployment_transition" {
		t.Fatal(got)
	}
	s.procs = map[string]*deploymentProc{}
	gIngestManager.statuses["cam"] = IngestCameraStatus{State: "reconnecting"}
	if got := bundleSafety("manual"); got != "ingest_unhealthy" {
		t.Fatal(got)
	}
}
