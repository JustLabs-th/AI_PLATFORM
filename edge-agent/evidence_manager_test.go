package main

import (
	"encoding/json"
	"image"
	"image/color"
	"image/jpeg"
	"os"
	"path/filepath"
	"strconv"
	"testing"
	"time"
)

func TestSegmentWindowIncludesPrecedingKeyframeSegment(t *testing.T) {
	dir := t.TempDir()
	for _, sec := range []int64{100, 130, 160} {
		if err := os.WriteFile(filepath.Join(dir, strconv.FormatInt(sec, 10)+".ts"), []byte("segment"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	files := segmentWindow(dir, time.Unix(120, 0), time.Unix(140, 0))
	if len(files) != 2 || filepath.Base(files[0]) != "100.ts" || filepath.Base(files[1]) != "130.ts" {
		t.Fatalf("expected predecessor plus in-window segment, got %v", files)
	}
}

func TestFinalizedSegmentWindowExcludesActiveTail(t *testing.T) {
	dir := t.TempDir()
	for _, sec := range []int64{100, 130, 160} {
		if err := os.WriteFile(filepath.Join(dir, strconv.FormatInt(sec, 10)+".ts"), []byte("segment"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	files := finalizedSegmentWindow(dir, time.Unix(90, 0), time.Unix(170, 0))
	if len(files) != 2 || filepath.Base(files[0]) != "100.ts" || filepath.Base(files[1]) != "130.ts" {
		t.Fatalf("expected only closed segments, got %v", files)
	}
}

// evidenceDirName must be collision-safe: safePath alone strips a camera_key
// down to its alphanumeric/dash/underscore characters, so two different keys
// that differ only in punctuation ("cam-1!!!" vs "cam-1@@@") would otherwise
// map to the identical directory and silently mix one camera's footage into
// another's evidence — the "camera identity" the plan requires evidence to
// validate.
func TestEvidenceDirNameIsCollisionSafe(t *testing.T) {
	a := evidenceDirName("cam-1!!!")
	b := evidenceDirName("cam-1@@@")
	if a == b {
		t.Fatalf("distinct camera keys produced the same evidence directory: %q", a)
	}
	// Stable: the same key must always resolve to the same directory, or the
	// Go side and the previously-written segments on disk would disagree.
	if evidenceDirName("cam-1!!!") != a {
		t.Fatalf("evidenceDirName is not stable across calls")
	}
}

func TestClaimSnapshotCreatesIndependentEventFiles(t *testing.T) {
	root := t.TempDir()
	source := filepath.Join(root, "shared.jpg")
	writeTestJPEG(t, source, 64, 64)
	manager := NewEvidenceManager(&Config{EvidenceDir: root}, nil)
	first, err := manager.claimSnapshot("event-1", source)
	if err != nil {
		t.Fatal(err)
	}
	second, err := manager.claimSnapshot("event-2", source)
	if err != nil {
		t.Fatal(err)
	}
	if first == second {
		t.Fatal("events shared one claimed snapshot path")
	}
	if err := os.Remove(first); err != nil {
		t.Fatal(err)
	}
	if !validEvidenceImage(second) {
		t.Fatal("removing one event claim invalidated another event's snapshot")
	}
}

func TestPendingEvidenceSurvivesManagerRestart(t *testing.T) {
	root := t.TempDir()
	first := NewEvidenceManager(&Config{EvidenceDir: root}, nil)
	recordPath, err := first.persistPendingEvidence("event-1", "snapshot", "snapshot.jpg", []byte("jpeg-data"))
	if err != nil {
		t.Fatal(err)
	}
	second := NewEvidenceManager(&Config{EvidenceDir: root}, nil)
	encoded, err := os.ReadFile(recordPath)
	if err != nil {
		t.Fatal(err)
	}
	var record pendingEvidenceUpload
	if err := json.Unmarshal(encoded, &record); err != nil {
		t.Fatal(err)
	}
	if record.EventID != "event-1" || record.Kind != "snapshot" {
		t.Fatalf("unexpected persisted record: %+v", record)
	}
	data, err := os.ReadFile(filepath.Join(second.pendingDir(), record.DataFile))
	if err != nil || string(data) != "jpeg-data" {
		t.Fatalf("persisted evidence was not recoverable: %q, %v", data, err)
	}
}

func writeTestJPEG(t *testing.T, path string, width, height int) {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, width, height))
	for y := 0; y < height; y++ {
		for x := 0; x < width; x++ {
			img.Set(x, y, color.RGBA{R: uint8(x), G: uint8(y), B: 0, A: 255})
		}
	}
	f, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	if err := jpeg.Encode(f, img, nil); err != nil {
		t.Fatal(err)
	}
}

func TestValidEvidenceImage(t *testing.T) {
	dir := t.TempDir()

	good := filepath.Join(dir, "good.jpg")
	writeTestJPEG(t, good, 64, 48)
	if !validEvidenceImage(good) {
		t.Fatal("a well-formed JPEG was rejected")
	}

	empty := filepath.Join(dir, "empty.jpg")
	if err := os.WriteFile(empty, nil, 0600); err != nil {
		t.Fatal(err)
	}
	if validEvidenceImage(empty) {
		t.Fatal("a zero-byte file (the ffmpeg-seek-past-buffer case) was accepted")
	}

	garbage := filepath.Join(dir, "garbage.jpg")
	if err := os.WriteFile(garbage, []byte("not a jpeg"), 0600); err != nil {
		t.Fatal(err)
	}
	if validEvidenceImage(garbage) {
		t.Fatal("non-JPEG bytes were accepted")
	}

	if validEvidenceImage(filepath.Join(dir, "does-not-exist.jpg")) {
		t.Fatal("a missing file was accepted")
	}

	tooSmall := filepath.Join(dir, "tiny.jpg")
	writeTestJPEG(t, tooSmall, 1, 1)
	if validEvidenceImage(tooSmall) {
		t.Fatal("a 1x1 image was accepted — a plausible symptom of a degenerate crop filter")
	}
}

func TestCropEvidenceImage(t *testing.T) {
	dir := t.TempDir()
	snapshot := filepath.Join(dir, "snapshot.jpg")
	writeTestJPEG(t, snapshot, 800, 600)

	t.Run("crops to the bbox fraction of the frame", func(t *testing.T) {
		out := filepath.Join(dir, "crop.jpg")
		payload := json.RawMessage(`{"bbox":[0.25,0.5,0.5,0.25]}`)
		if err := cropEvidenceImage(snapshot, out, payload); err != nil {
			t.Fatal(err)
		}
		f, err := os.Open(out)
		if err != nil {
			t.Fatal(err)
		}
		defer f.Close()
		cfg, _, err := image.DecodeConfig(f)
		if err != nil {
			t.Fatal(err)
		}
		// 0.5 of 800 and 0.25 of 600.
		if cfg.Width != 400 || cfg.Height != 150 {
			t.Fatalf("crop dims = %dx%d, want 400x150", cfg.Width, cfg.Height)
		}
	})

	t.Run("rejects a bbox that would fall outside the frame", func(t *testing.T) {
		for _, bbox := range []string{
			`[-0.1,0.1,0.2,0.2]`, // negative origin
			`[0.1,0.1,0,0.2]`,    // zero width
			`[0.9,0.1,0.5,0.2]`,  // runs off the right edge
			`[0.1,0.9,0.2,0.5]`,  // runs off the bottom
		} {
			out := filepath.Join(dir, "bad.jpg")
			err := cropEvidenceImage(snapshot, out, json.RawMessage(`{"bbox":`+bbox+`}`))
			if err == nil {
				t.Fatalf("bbox %s was accepted", bbox)
			}
		}
	})

	t.Run("rejects a payload with no bbox", func(t *testing.T) {
		out := filepath.Join(dir, "nobbox.jpg")
		if err := cropEvidenceImage(snapshot, out, json.RawMessage(`{"track_id":1}`)); err == nil {
			t.Fatal("a payload without a bbox was accepted")
		}
	})

	t.Run("rejects a crop too small to be evidence", func(t *testing.T) {
		// 0.001 of 800 is well under one pixel of useful detail; this is what
		// a degenerate detection looks like and it must not reach upload.
		out := filepath.Join(dir, "tiny.jpg")
		if err := cropEvidenceImage(snapshot, out, json.RawMessage(`{"bbox":[0.1,0.1,0.001,0.001]}`)); err == nil {
			t.Fatal("a sub-pixel crop was accepted")
		}
	})
}
