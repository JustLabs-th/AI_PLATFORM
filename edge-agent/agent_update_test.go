package main

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"
)

type updateFixture struct {
	dir, bin, state string
	priv            ed25519.PrivateKey
	client          *http.Client
}

// newUpdateFixture installs a fake running binary and a test signing key, and points
// updatePublicKey at that key for the test only.
func newUpdateFixture(t *testing.T) *updateFixture {
	t.Helper()
	dir := t.TempDir()
	pub, priv, err := ed25519.GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	prev := updatePublicKey
	updatePublicKey = base64.StdEncoding.EncodeToString(pub)
	t.Cleanup(func() { updatePublicKey = prev })

	bin := filepath.Join(dir, "edge-agent")
	if err := os.WriteFile(bin, []byte("old-binary"), 0o755); err != nil {
		t.Fatal(err)
	}
	return &updateFixture{dir: dir, bin: bin, state: dir, priv: priv}
}

// serve starts an HTTPS release server; the returned client trusts its certificate.
func (f *updateFixture) serve(t *testing.T, body []byte) (url string, client *http.Client) {
	t.Helper()
	srv := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write(body)
	}))
	t.Cleanup(srv.Close)
	return srv.URL + "/edge-agent", srv.Client()
}

func (f *updateFixture) release(t *testing.T, version string, body []byte) (AgentUpdateInfo, *http.Client) {
	t.Helper()
	url, client := f.serve(t, body)
	digest := sha256.Sum256(body)
	return AgentUpdateInfo{
		Version:   version,
		URL:       url,
		SHA256:    hex.EncodeToString(digest[:]),
		Signature: base64.StdEncoding.EncodeToString(ed25519.Sign(f.priv, digest[:])),
	}, client
}

func readFile(t *testing.T, path string) string {
	t.Helper()
	b, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func assertUntouched(t *testing.T, f *updateFixture) {
	t.Helper()
	if got := readFile(t, f.bin); got != "old-binary" {
		t.Fatalf("binary changed despite rejected update: %q", got)
	}
	if _, err := os.Stat(filepath.Join(f.state, updateStateFile)); err == nil {
		t.Fatal("pending-update state written for a rejected update")
	}
	matches, _ := filepath.Glob(filepath.Join(f.dir, ".edge-agent-update-*"))
	if len(matches) != 0 {
		t.Fatalf("staged file left behind: %v", matches)
	}
}

func TestApplyInstallsSignedRelease(t *testing.T) {
	f := newUpdateFixture(t)
	info, client := f.release(t, "1.9.40", []byte("new-binary"))

	if err := applyAgentUpdate(context.Background(), info, "1.9.39", f.bin, f.state, client); err != nil {
		t.Fatalf("expected success, got %v", err)
	}
	if got := readFile(t, f.bin); got != "new-binary" {
		t.Fatalf("binary = %q, want new-binary", got)
	}
	if got := readFile(t, f.bin+".previous"); got != "old-binary" {
		t.Fatalf("previous = %q, want old-binary", got)
	}
	state := readFile(t, filepath.Join(f.state, updateStateFile))
	if updateValue([]byte(state), "VERSION") != "1.9.40" || updateValue([]byte(state), "PREVIOUS") != f.bin+".previous" {
		t.Fatalf("pending state incomplete: %q", state)
	}
}

func TestApplyRejectsDigestMismatch(t *testing.T) {
	f := newUpdateFixture(t)
	info, client := f.release(t, "1.9.40", []byte("new-binary"))
	other := sha256.Sum256([]byte("something else"))
	info.SHA256 = hex.EncodeToString(other[:])

	if err := applyAgentUpdate(context.Background(), info, "1.9.39", f.bin, f.state, client); err == nil {
		t.Fatal("expected sha256 mismatch to be rejected")
	}
	assertUntouched(t, f)
}

func TestApplyRejectsSignatureFromAnotherKey(t *testing.T) {
	f := newUpdateFixture(t)
	info, client := f.release(t, "1.9.40", []byte("new-binary"))
	_, otherPriv, _ := ed25519.GenerateKey(rand.Reader)
	digest := sha256.Sum256([]byte("new-binary"))
	info.Signature = base64.StdEncoding.EncodeToString(ed25519.Sign(otherPriv, digest[:]))

	if err := applyAgentUpdate(context.Background(), info, "1.9.39", f.bin, f.state, client); err == nil {
		t.Fatal("expected a signature from another key to be rejected")
	}
	assertUntouched(t, f)
}

func TestApplyRefusesDowngrade(t *testing.T) {
	f := newUpdateFixture(t)
	info, client := f.release(t, "1.9.38", []byte("older-binary"))

	if err := applyAgentUpdate(context.Background(), info, "1.9.39", f.bin, f.state, client); err == nil {
		t.Fatal("expected downgrade to be refused")
	}
	assertUntouched(t, f)
}

func TestApplyAllowsFlaggedDowngrade(t *testing.T) {
	f := newUpdateFixture(t)
	info, client := f.release(t, "1.9.38", []byte("older-binary"))
	info.AllowDowngrade = true

	if err := applyAgentUpdate(context.Background(), info, "1.9.39", f.bin, f.state, client); err != nil {
		t.Fatalf("flagged downgrade should be applied: %v", err)
	}
}

func TestApplyFailsClosedWithoutUpdateKey(t *testing.T) {
	f := newUpdateFixture(t)
	updatePublicKey = ""
	info, client := f.release(t, "1.9.40", []byte("new-binary"))

	if err := applyAgentUpdate(context.Background(), info, "1.9.39", f.bin, f.state, client); err == nil {
		t.Fatal("a build without an update key must refuse every update")
	}
	assertUntouched(t, f)
}

func TestApplyRejectsPlainHTTP(t *testing.T) {
	f := newUpdateFixture(t)
	info, client := f.release(t, "1.9.40", []byte("new-binary"))
	info.URL = "http://insecure.example/edge-agent"

	if err := applyAgentUpdate(context.Background(), info, "1.9.39", f.bin, f.state, client); err == nil {
		t.Fatal("expected a non-https URL to be rejected")
	}
	assertUntouched(t, f)
}

func TestApplyRejectsOversizedDownload(t *testing.T) {
	f := newUpdateFixture(t)
	prev := updateDownloadLimit
	updateDownloadLimit = 4
	t.Cleanup(func() { updateDownloadLimit = prev })
	info, client := f.release(t, "1.9.40", []byte("new-binary-is-longer-than-four"))

	if err := applyAgentUpdate(context.Background(), info, "1.9.39", f.bin, f.state, client); err == nil {
		t.Fatal("expected an oversized download to be rejected")
	}
	assertUntouched(t, f)
}

func TestCompareVersions(t *testing.T) {
	cases := []struct {
		a, b string
		want int
	}{
		{"1.9.40", "1.9.39", 1},
		{"1.9.39", "1.9.40", -1},
		{"1.10.0", "1.9.99", 1},
		{"2.0.0", "2.0.0", 0},
	}
	for _, c := range cases {
		got, err := compareVersions(c.a, c.b)
		if err != nil || got != c.want {
			t.Fatalf("compareVersions(%s,%s) = %d,%v; want %d", c.a, c.b, got, err, c.want)
		}
	}
	for _, bad := range []string{"dev", "1.9", "1.9.40-rc1", "1.9.x"} {
		if _, err := compareVersions(bad, "1.9.39"); err == nil {
			t.Fatalf("expected %q to be an invalid version", bad)
		}
	}
}

func TestStartUpdateVerificationClearsPendingForRunningVersion(t *testing.T) {
	dir := t.TempDir()
	prev := updateVerifyAfter
	updateVerifyAfter = 20 * time.Millisecond
	t.Cleanup(func() { updateVerifyAfter = prev })
	path := filepath.Join(dir, updateStateFile)
	if err := writePendingUpdate(dir, pendingUpdate{Version: "1.9.40", Previous: "/x/previous", Since: 1}); err != nil {
		t.Fatal(err)
	}

	startUpdateVerification(dir, "1.9.39") // a different binary is running: must leave the record alone
	time.Sleep(60 * time.Millisecond)
	if _, err := os.Stat(path); err != nil {
		t.Fatal("record for another version was removed")
	}

	startUpdateVerification(dir, "1.9.40")
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if _, err := os.Stat(path); os.IsNotExist(err) {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("pending record was not cleared after the verification window")
}
