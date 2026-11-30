package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"image"
	"image/jpeg"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func touchSegments(t *testing.T, dir string, epochs ...string) {
	t.Helper()
	if err := os.MkdirAll(dir, 0700); err != nil {
		t.Fatal(err)
	}
	for _, e := range epochs {
		if err := os.WriteFile(filepath.Join(dir, e), []byte("ts"), 0600); err != nil {
			t.Fatal(err)
		}
	}
}

func TestNewestFinalizedSegmentSkipsTheActiveTail(t *testing.T) {
	dir := t.TempDir()
	now := time.Unix(1000, 0)
	touchSegments(t, dir, "00997.ts", "00998.ts", "00999.ts", "notes.txt", "abc.ts")
	if err := os.Mkdir(filepath.Join(dir, "00999.d.ts"), 0700); err != nil {
		t.Fatal(err)
	}

	path, startedAt, err := newestFinalizedSegment(dir, now)
	if err != nil {
		t.Fatal(err)
	}
	// 00999 is still being written; 00998 is the newest finished one.
	if filepath.Base(path) != "00998.ts" || startedAt.Unix() != 998 {
		t.Fatalf("got %s at %v, want 00998.ts", filepath.Base(path), startedAt)
	}
}

func TestNewestFinalizedSegmentRefusesAStaleOrMissingBuffer(t *testing.T) {
	dir := t.TempDir()
	touchSegments(t, dir, "00100.ts", "00101.ts", "00102.ts")
	if _, _, err := newestFinalizedSegment(dir, time.Unix(102+int64(snapshotMaxAge/time.Second)+5, 0)); !errors.Is(err, errSnapshotStale) {
		t.Fatalf("stale buffer: err = %v, want errSnapshotStale", err)
	}
	single := t.TempDir()
	touchSegments(t, single, "00100.ts")
	if _, _, err := newestFinalizedSegment(single, time.Unix(101, 0)); !errors.Is(err, errSnapshotStale) {
		t.Fatalf("single segment: err = %v, want errSnapshotStale", err)
	}
	if _, _, err := newestFinalizedSegment(filepath.Join(dir, "missing"), time.Unix(101, 0)); !errors.Is(err, errSnapshotNoBuffer) {
		t.Fatalf("missing dir: err = %v, want errSnapshotNoBuffer", err)
	}
}

func fakeJPEG(t *testing.T) []byte {
	t.Helper()
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, image.NewRGBA(image.Rect(0, 0, 32, 32)), nil); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func outputPath(t *testing.T, args []string) string {
	t.Helper()
	for i := len(args) - 1; i >= 0; i-- {
		if strings.HasPrefix(args[i], "location=") && i > 0 && args[i-1] == "filesink" {
			return strings.TrimPrefix(args[i], "location=")
		}
	}
	t.Fatalf("no filesink location in %v", args)
	return ""
}

func withRunGst(t *testing.T, fn func(context.Context, []string) error) {
	t.Helper()
	previous := runGst
	runGst = fn
	t.Cleanup(func() { runGst = previous })
}

func TestSnapshotFallsBackToTheNextDecoder(t *testing.T) {
	good := fakeJPEG(t)
	var tried []string
	withRunGst(t, func(_ context.Context, args []string) error {
		joined := strings.Join(args, " ")
		tried = append(tried, joined)
		if !strings.Contains(joined, "avdec_h265") {
			return errors.New("no such element") // h264 software path unavailable on this Edge
		}
		return os.WriteFile(outputPath(t, args), good, 0600)
	})

	data, err := snapshotFromSegment(context.Background(), t.TempDir(), "/buffer/00998.ts")
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(data, good) || len(tried) != 2 {
		t.Fatalf("expected the second pipeline to win, tried %d", len(tried))
	}
}

func TestSnapshotRejectsGarbageOutput(t *testing.T) {
	// GStreamer can exit 0 yet leave a truncated or empty file; that must not be served.
	withRunGst(t, func(_ context.Context, args []string) error {
		return os.WriteFile(outputPath(t, args), []byte("not a jpeg"), 0600)
	})
	if _, err := snapshotFromSegment(context.Background(), t.TempDir(), "/buffer/00998.ts"); !errors.Is(err, errSnapshotDecode) {
		t.Fatalf("err = %v, want errSnapshotDecode", err)
	}
}

func TestSnapshotLeavesNoFilesBehind(t *testing.T) {
	work := t.TempDir()
	good := fakeJPEG(t)
	withRunGst(t, func(_ context.Context, args []string) error { return os.WriteFile(outputPath(t, args), good, 0600) })
	if _, err := snapshotFromSegment(context.Background(), work, "/buffer/00998.ts"); err != nil {
		t.Fatal(err)
	}
	if entries, _ := os.ReadDir(work); len(entries) != 0 {
		t.Fatalf("snapshot left %d entries in the work dir", len(entries))
	}
}

func snapshotConfig(t *testing.T) (*Config, string) {
	t.Helper()
	dir := t.TempDir()
	cfg := &Config{EvidenceDir: dir}
	cfg.Cameras = []CameraConfig{
		{Key: "cam-a", SourceType: "rtsp", RtspURL: "rtsp://h/x"},
		{Key: "cam-gige", SourceType: "gige_mvs", GigE: &GigECameraConfig{SerialNumber: "S", DeviceIP: "10.0.0.1"}},
	}
	return cfg, filepath.Join(dir, "buffer", evidenceDirName("cam-a"))
}

func TestTakeSnapshotEndToEndWithFakeDecoder(t *testing.T) {
	cfg, bufDir := snapshotConfig(t)
	now := time.Now()
	touchSegments(t, bufDir, segName(now.Add(-4*time.Second)), segName(now.Add(-3*time.Second)), segName(now.Add(-2*time.Second)))
	good := fakeJPEG(t)
	withRunGst(t, func(_ context.Context, args []string) error { return os.WriteFile(outputPath(t, args), good, 0600) })

	data, startedAt, err := takeSnapshot(context.Background(), cfg, "cam-a", now)
	if err != nil || !bytes.Equal(data, good) {
		t.Fatalf("err=%v", err)
	}
	if want := now.Add(-3 * time.Second).Unix(); startedAt.Unix() != want {
		t.Fatalf("captured at %v, want the finalized segment %d", startedAt, want)
	}
	if _, _, err := takeSnapshot(context.Background(), cfg, "cam-gige", now); !errors.Is(err, errSnapshotNoBuffer) {
		t.Fatalf("GigE: err = %v, want errSnapshotNoBuffer", err)
	}
	if _, _, err := takeSnapshot(context.Background(), cfg, "../etc", now); !errors.Is(err, errSnapshotUnknown) {
		t.Fatalf("unknown key must not be used to build a path: err = %v", err)
	}
}

func segName(at time.Time) string { return fmt.Sprintf("%d.ts", at.Unix()) }

func TestSnapshotEndpointStatusCodesAndAuth(t *testing.T) {
	cfg, bufDir := snapshotConfig(t)
	cfg.WebUsername, cfg.WebPassword = "edge", "pw"
	previous := gConfig.Load()
	gConfig.Store(cfg)
	t.Cleanup(func() { gConfig.Store(previous) })
	now := time.Now()
	touchSegments(t, bufDir, segName(now.Add(-4*time.Second)), segName(now.Add(-3*time.Second)), segName(now.Add(-2*time.Second)))
	good := fakeJPEG(t)
	calls := 0
	withRunGst(t, func(_ context.Context, args []string) error {
		calls++
		return os.WriteFile(outputPath(t, args), good, 0600)
	})

	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/cameras/{key}/snapshot", handleCameraSnapshot)
	h := requireWebAuth(mux)
	get := func(key string, auth bool) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodGet, "/api/cameras/"+key+"/snapshot", nil)
		if auth {
			req.SetBasicAuth("edge", "pw")
		}
		res := httptest.NewRecorder()
		h.ServeHTTP(res, req)
		return res
	}

	if res := get("cam-a", false); res.Code != http.StatusUnauthorized || calls != 0 {
		t.Fatalf("unauthenticated snapshot must be refused without decoding: code=%d calls=%d", res.Code, calls)
	}
	res := get("cam-a", true)
	if res.Code != http.StatusOK || res.Header().Get("Content-Type") != "image/jpeg" || !bytes.Equal(res.Body.Bytes(), good) {
		t.Fatalf("snapshot: code=%d type=%q", res.Code, res.Header().Get("Content-Type"))
	}
	if res.Header().Get("X-Captured-At") == "" {
		t.Fatal("the capture time must be reported so a caller can see how old the picture is")
	}
	if res := get("nope", true); res.Code != http.StatusNotFound {
		t.Fatalf("unknown camera: %d", res.Code)
	}
	if res := get("cam-gige", true); res.Code != http.StatusConflict {
		t.Fatalf("GigE camera: %d", res.Code)
	}
}

func TestSnapshotRefusesAConcurrentRequest(t *testing.T) {
	cfg, bufDir := snapshotConfig(t)
	now := time.Now()
	touchSegments(t, bufDir, segName(now.Add(-4*time.Second)), segName(now.Add(-3*time.Second)), segName(now.Add(-2*time.Second)))
	snapshotSlot <- struct{}{}
	t.Cleanup(func() { <-snapshotSlot })
	if _, _, err := takeSnapshot(context.Background(), cfg, "cam-a", now); !errors.Is(err, errSnapshotBusy) {
		t.Fatalf("err = %v, want errSnapshotBusy", err)
	}
}
