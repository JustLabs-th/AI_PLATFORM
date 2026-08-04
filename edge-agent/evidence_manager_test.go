package main

import (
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
