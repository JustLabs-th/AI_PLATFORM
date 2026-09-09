package main

import (
	"context"
	"log"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync/atomic"
	"time"
)

const (
	diskPressureOK int32 = iota
	diskPressureWarning
	diskPressureCritical
)

var diskPressureState atomic.Int32

type diskCleanupResult struct {
	Files int
	Bytes int64
}

func currentDiskPressure() string {
	switch diskPressureState.Load() {
	case diskPressureWarning:
		return "warning"
	case diskPressureCritical:
		return "critical"
	default:
		return "ok"
	}
}

// RunDiskGuardian bounds agent-owned storage. It intentionally never removes
// deployment directories, runtime environments, the current model, config, or
// credentials. A cleanup failure is best-effort and must not stop inference.
func RunDiskGuardian(ctx context.Context) {
	for {
		cfg := gConfig.Load()
		used, total := diskUsage(cfg.RuntimeDir)
		result := runDiskGuardianOnce(cfg, used, total, time.Now())
		if result.Files > 0 {
			log.Printf("[disk-guardian] pressure=%s removed_files=%d freed_bytes=%d", currentDiskPressure(), result.Files, result.Bytes)
		}

		timer := time.NewTimer(time.Duration(cfg.DiskGuardianIntervalSec) * time.Second)
		select {
		case <-ctx.Done():
			if !timer.Stop() {
				<-timer.C
			}
			return
		case <-timer.C:
		}
	}
}

func runDiskGuardianOnce(cfg *Config, used, total uint64, now time.Time) diskCleanupResult {
	pressure := diskPressureOK
	percent := 0.0
	if total > 0 {
		percent = 100 * float64(used) / float64(total)
		if percent >= float64(cfg.DiskCriticalPercent) {
			pressure = diskPressureCritical
		} else if percent >= float64(cfg.DiskWarningPercent) {
			pressure = diskPressureWarning
		}
	}
	old := diskPressureState.Swap(int32(pressure))
	if int32(pressure) != old {
		log.Printf("[disk-guardian] pressure changed to %s (used=%.1f%%)", currentDiskPressure(), percent)
	}

	var result diskCleanupResult
	// The event spool is intrinsically unbounded while the server is offline;
	// enforce its explicit quota even before filesystem pressure begins.
	spoolPrune := pruneOldestFiles(cfg.EventSpoolDir, eventSpoolSuffix, cfg.EventSpoolMaxItems, cfg.EventSpoolMaxBytes)
	if spoolPrune.Files > 0 {
		// tools.event.emit tracks spool usage incrementally in the quota
		// sidecar and only rescans every couple of seconds. Remove it so the
		// next emit rescans immediately and sees the space just freed, rather
		// than rejecting events against a stale count.
		_ = os.Remove(filepath.Join(cfg.EventSpoolDir, eventQuotaSidecar))
	}
	result.add(spoolPrune)
	result.add(prunePendingEvidence(filepath.Join(cfg.EvidenceDir, "pending"), cfg.EvidencePendingMaxBytes))
	if pressure < diskPressureWarning {
		return result
	}

	cutoff := now.Add(-time.Hour)
	for _, root := range []string{cfg.ModelDir, cfg.RuntimeDir, cfg.EventSpoolDir, cfg.EvidenceDir} {
		result.add(removeStaleTemporaryFiles(root, cutoff))
	}
	if pressure == diskPressureCritical {
		// Rolling video is disposable and immediately regenerated. Preserve the
		// newest ten segments per camera so evidence still has a short pre-roll.
		result.add(pruneEvidenceBuffers(filepath.Join(cfg.EvidenceDir, "buffer"), 10))
		result.add(pruneInactiveLegacyModels(cfg.ModelDir))
	}
	return result
}

func (r *diskCleanupResult) add(other diskCleanupResult) {
	r.Files += other.Files
	r.Bytes += other.Bytes
}

type diskFile struct {
	path string
	size int64
	mod  time.Time
}

func pruneOldestFiles(dir, suffix string, maxItems int, maxBytes int64) diskCleanupResult {
	entries, err := os.ReadDir(dir)
	if err != nil {
		return diskCleanupResult{}
	}
	var files []diskFile
	var bytes int64
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), suffix) {
			continue
		}
		info, err := entry.Info()
		if err != nil {
			continue
		}
		files = append(files, diskFile{filepath.Join(dir, entry.Name()), info.Size(), info.ModTime()})
		bytes += info.Size()
	}
	sort.Slice(files, func(i, j int) bool { return files[i].mod.Before(files[j].mod) })
	var result diskCleanupResult
	for len(files) > 0 && ((maxItems > 0 && len(files) > maxItems) || (maxBytes > 0 && bytes > maxBytes)) {
		victim := files[0]
		files = files[1:]
		if os.Remove(victim.path) == nil {
			bytes -= victim.size
			result.Files++
			result.Bytes += victim.size
		}
	}
	return result
}

func removeStaleTemporaryFiles(root string, cutoff time.Time) diskCleanupResult {
	var result diskCleanupResult
	_ = filepath.WalkDir(root, func(path string, entry os.DirEntry, err error) error {
		if err != nil || entry.IsDir() || entry.Type()&os.ModeSymlink != 0 {
			return nil
		}
		name := strings.ToLower(entry.Name())
		if !strings.HasSuffix(name, ".tmp") && !strings.HasSuffix(name, ".part") {
			return nil
		}
		info, err := entry.Info()
		if err != nil || !info.ModTime().Before(cutoff) {
			return nil
		}
		if os.Remove(path) == nil {
			result.Files++
			result.Bytes += info.Size()
		}
		return nil
	})
	return result
}

func pruneEvidenceBuffers(root string, keepPerCamera int) diskCleanupResult {
	var result diskCleanupResult
	dirs, err := os.ReadDir(root)
	if err != nil {
		return result
	}
	for _, dir := range dirs {
		if dir.IsDir() {
			result.add(pruneOldestFiles(filepath.Join(root, dir.Name()), ".ts", keepPerCamera, 0))
		}
	}
	return result
}

// prunePendingEvidence removes complete record/data pairs, oldest first. It
// never deletes a data file without its metadata record, avoiding corrupt
// orphan entries when the server comes back online.
func prunePendingEvidence(dir string, maxBytes int64) diskCleanupResult {
	if maxBytes <= 0 {
		return diskCleanupResult{}
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return diskCleanupResult{}
	}
	var records []diskFile
	var total int64
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		info, err := entry.Info()
		if err != nil {
			continue
		}
		total += info.Size()
		if strings.HasSuffix(entry.Name(), ".json") {
			records = append(records, diskFile{filepath.Join(dir, entry.Name()), info.Size(), info.ModTime()})
		}
	}
	if total <= maxBytes {
		return diskCleanupResult{}
	}
	sort.Slice(records, func(i, j int) bool { return records[i].mod.Before(records[j].mod) })
	var result diskCleanupResult
	for _, record := range records {
		if total <= maxBytes {
			break
		}
		dataPath := strings.TrimSuffix(record.path, ".json") + ".evidence"
		if info, err := os.Stat(dataPath); err == nil && os.Remove(dataPath) == nil {
			total -= info.Size()
			result.Files++
			result.Bytes += info.Size()
		}
		if os.Remove(record.path) == nil {
			total -= record.size
			result.Files++
			result.Bytes += record.size
		}
	}
	return result
}

func pruneInactiveLegacyModels(modelDir string) diskCleanupResult {
	currentTarget := ""
	for _, name := range []string{"current.pt", "current.onnx"} {
		if target, err := filepath.EvalSymlinks(filepath.Join(modelDir, name)); err == nil {
			currentTarget = filepath.Clean(target)
			break
		}
	}
	entries, err := os.ReadDir(modelDir)
	if err != nil {
		return diskCleanupResult{}
	}
	var result diskCleanupResult
	for _, entry := range entries {
		name := entry.Name()
		if entry.IsDir() || (!strings.HasPrefix(name, "model_v") || (!strings.HasSuffix(name, ".pt") && !strings.HasSuffix(name, ".onnx"))) {
			continue
		}
		path := filepath.Join(modelDir, name)
		if currentTarget != "" && filepath.Clean(path) == currentTarget {
			continue
		}
		info, err := entry.Info()
		if err == nil && os.Remove(path) == nil {
			result.Files++
			result.Bytes += info.Size()
		}
	}
	return result
}
