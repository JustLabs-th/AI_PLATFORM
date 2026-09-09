package main

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func writeDiskTestFile(t *testing.T, path string, size int, mod time.Time) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, make([]byte, size), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.Chtimes(path, mod, mod); err != nil {
		t.Fatal(err)
	}
}

func TestDiskGuardianCriticalCleanupPreservesCurrentModel(t *testing.T) {
	root := t.TempDir()
	cfg := &Config{
		ModelDir: filepath.Join(root, "models"), RuntimeDir: filepath.Join(root, "runtimes"),
		EventSpoolDir: filepath.Join(root, "events"), EvidenceDir: filepath.Join(root, "evidence"),
		DiskWarningPercent: 80, DiskCriticalPercent: 90, EventSpoolMaxItems: 2, EventSpoolMaxBytes: 1024, EvidencePendingMaxBytes: 1024,
	}
	now := time.Now()
	for i := 0; i < 12; i++ {
		writeDiskTestFile(t, filepath.Join(cfg.EventSpoolDir, string(rune('a'+i))+eventSpoolSuffix), 10, now.Add(time.Duration(i)*time.Minute))
		writeDiskTestFile(t, filepath.Join(cfg.EvidenceDir, "buffer", "cam-a", string(rune('a'+i))+".ts"), 10, now.Add(time.Duration(i)*time.Minute))
	}
	current := filepath.Join(cfg.ModelDir, "model_v2.pt")
	writeDiskTestFile(t, filepath.Join(cfg.ModelDir, "model_v1.pt"), 20, now)
	writeDiskTestFile(t, current, 20, now)
	if err := os.Symlink(current, filepath.Join(cfg.ModelDir, "current.pt")); err != nil {
		t.Skipf("symlinks unavailable: %v", err)
	}

	result := runDiskGuardianOnce(cfg, 95, 100, now)
	if result.Files != 13 { // ten excess spool records, two evidence segments and model_v1
		t.Fatalf("removed %d files, want 13", result.Files)
	}
	if _, err := os.Stat(current); err != nil {
		t.Fatalf("current model was removed: %v", err)
	}
	if _, err := os.Stat(filepath.Join(cfg.ModelDir, "model_v1.pt")); !os.IsNotExist(err) {
		t.Fatal("inactive legacy model was not removed")
	}
}

func TestPrunePendingEvidenceRemovesCompleteOldestPair(t *testing.T) {
	dir := t.TempDir()
	now := time.Now()
	writeDiskTestFile(t, filepath.Join(dir, "old.json"), 10, now.Add(-time.Hour))
	writeDiskTestFile(t, filepath.Join(dir, "old.evidence"), 70, now.Add(-time.Hour))
	writeDiskTestFile(t, filepath.Join(dir, "new.json"), 10, now)
	writeDiskTestFile(t, filepath.Join(dir, "new.evidence"), 70, now)

	result := prunePendingEvidence(dir, 100)
	if result.Files != 2 || result.Bytes != 80 {
		t.Fatalf("cleanup = %+v, want one 80-byte pair", result)
	}
	for _, name := range []string{"old.json", "old.evidence"} {
		if _, err := os.Stat(filepath.Join(dir, name)); !os.IsNotExist(err) {
			t.Fatalf("%s was not removed", name)
		}
	}
	for _, name := range []string{"new.json", "new.evidence"} {
		if _, err := os.Stat(filepath.Join(dir, name)); err != nil {
			t.Fatalf("%s was removed: %v", name, err)
		}
	}
}

func TestDiskGuardianWarningRemovesOnlyStaleTemporaryFiles(t *testing.T) {
	root := t.TempDir()
	cfg := &Config{ModelDir: filepath.Join(root, "models"), RuntimeDir: filepath.Join(root, "runtimes"),
		EventSpoolDir: filepath.Join(root, "events"), EvidenceDir: filepath.Join(root, "evidence"),
		DiskWarningPercent: 80, DiskCriticalPercent: 90, EventSpoolMaxItems: 100, EventSpoolMaxBytes: 1024, EvidencePendingMaxBytes: 1024}
	now := time.Now()
	old := filepath.Join(cfg.RuntimeDir, "download.tmp")
	fresh := filepath.Join(cfg.RuntimeDir, "active.tmp")
	writeDiskTestFile(t, old, 7, now.Add(-2*time.Hour))
	writeDiskTestFile(t, fresh, 7, now)

	runDiskGuardianOnce(cfg, 85, 100, now)
	if _, err := os.Stat(old); !os.IsNotExist(err) {
		t.Fatal("stale temporary file was not removed")
	}
	if _, err := os.Stat(fresh); err != nil {
		t.Fatalf("fresh temporary file was removed: %v", err)
	}
}
