package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

type EvidenceJob struct {
	EventID    string          `json:"event_id"`
	CameraKey  string          `json:"camera_key"`
	OccurredAt time.Time       `json:"occurred_at"`
	Payload    json.RawMessage `json:"payload"`
	Request    EvidenceRequest `json:"request"`
}

// EvidenceManager keeps a bounded, encoded H.264 pre-buffer. Evidence work is
// deliberately isolated from inference: a slow upload can never stall DeepStream.
type EvidenceManager struct {
	cfg         *Config
	client      *Client
	jobs        chan EvidenceJob
	mu          sync.RWMutex
	segmentDirs map[string]string
}

func NewEvidenceManager(cfg *Config, client *Client) *EvidenceManager {
	return &EvidenceManager{cfg: cfg, client: client, jobs: make(chan EvidenceJob, 256), segmentDirs: map[string]string{}}
}

func (m *EvidenceManager) Run(ctx context.Context) {
	for _, camera := range m.cfg.Cameras {
		if camera.Key == "" || camera.RtspURL == "" {
			continue
		}
		dir := filepath.Join(m.cfg.EvidenceDir, "buffer", safePath(camera.Key))
		_ = os.MkdirAll(dir, 0700)
		m.mu.Lock()
		m.segmentDirs[camera.Key] = dir
		m.mu.Unlock()
		go m.recordLoop(ctx, camera, dir)
		go m.pruneLoop(ctx, dir)
	}
	for i := 0; i < 2; i++ {
		go m.worker(ctx)
	}
	<-ctx.Done()
}

func (m *EvidenceManager) Enqueue(job EvidenceJob) {
	if !job.Request.Snapshot && !job.Request.ObjectCrop && job.Request.VideoBeforeSec == 0 && job.Request.VideoAfterSec == 0 {
		return
	}
	delay := time.Duration(job.Request.VideoAfterSec+2) * time.Second
	go func() {
		timer := time.NewTimer(delay)
		defer timer.Stop()
		select {
		case <-timer.C:
		case <-time.After(35 * time.Second):
			return
		}
		select {
		case m.jobs <- job:
		default:
			log.Printf("[evidence] queue full; event=%s", job.EventID)
		}
	}()
}

func (m *EvidenceManager) recordLoop(ctx context.Context, camera CameraConfig, dir string) {
	for ctx.Err() == nil {
		pattern := filepath.Join(dir, "%s.ts")
		cmd := exec.CommandContext(ctx, m.cfg.FFmpegBinary,
			"-hide_banner", "-loglevel", "error", "-rtsp_transport", "tcp",
			"-fflags", "+genpts+discardcorrupt", "-use_wallclock_as_timestamps", "1",
			"-i", camera.RtspURL, "-map", "0:v:0", "-an", "-c:v", "copy",
			"-avoid_negative_ts", "make_zero", "-muxdelay", "0", "-f", "segment",
			"-segment_time", "1", "-segment_atclocktime", "1", "-reset_timestamps", "1",
			"-strftime", "1", pattern)
		cmd.Stdout = os.Stderr
		cmd.Stderr = os.Stderr
		if err := cmd.Run(); err != nil && ctx.Err() == nil {
			log.Printf("[evidence] recorder %s: %v", camera.Key, err)
		}
		if !sleepCtx(ctx, 2*time.Second) {
			return
		}
	}
}

func (m *EvidenceManager) pruneLoop(ctx context.Context, dir string) {
	ticker := time.NewTicker(10 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			m.prune(dir, 90*time.Second)
		}
	}
}

func (m *EvidenceManager) prune(dir string, keep time.Duration) {
	entries, _ := os.ReadDir(dir)
	cutoff := time.Now().Add(-keep)
	for _, e := range entries {
		if info, err := e.Info(); err == nil && !info.IsDir() && info.ModTime().Before(cutoff) {
			_ = os.Remove(filepath.Join(dir, e.Name()))
		}
	}
}

func (m *EvidenceManager) worker(ctx context.Context) {
	for {
		select {
		case <-ctx.Done():
			return
		case job := <-m.jobs:
			m.process(ctx, job)
		}
	}
}

func (m *EvidenceManager) process(ctx context.Context, job EvidenceJob) {
	m.mu.RLock()
	dir := m.segmentDirs[job.CameraKey]
	m.mu.RUnlock()
	if dir == "" {
		log.Printf("[evidence] camera not buffered: %s", job.CameraKey)
		return
	}
	files := segmentWindow(dir, job.OccurredAt.Add(-time.Duration(job.Request.VideoBeforeSec+2)*time.Second), job.OccurredAt.Add(time.Duration(job.Request.VideoAfterSec+2)*time.Second))
	if len(files) == 0 {
		log.Printf("[evidence] no buffered media event=%s", job.EventID)
		return
	}
	work := filepath.Join(m.cfg.EvidenceDir, "jobs", job.EventID)
	_ = os.MkdirAll(work, 0700)
	defer os.RemoveAll(work)
	list := filepath.Join(work, "segments.txt")
	var b strings.Builder
	for _, f := range files {
		b.WriteString("file '")
		b.WriteString(strings.ReplaceAll(f, "'", "'\\''"))
		b.WriteString("'\n")
	}
	if err := os.WriteFile(list, []byte(b.String()), 0600); err != nil {
		return
	}
	clip := filepath.Join(work, "clip.mp4")
	args := []string{"-hide_banner", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", list, "-c", "copy", "-movflags", "+faststart", "-y", clip}
	if err := exec.CommandContext(ctx, m.cfg.FFmpegBinary, args...).Run(); err != nil {
		log.Printf("[evidence] clip event=%s: %v", job.EventID, err)
		return
	}
	// The selected window includes a two-second safety margin before the
	// requested pre-roll. Seeking by video_before_sec therefore captured a
	// frame roughly two seconds before the detection. Derive the seek point
	// from the first segment's wall-clock filename so snapshot/crop align with
	// the exact DeepStream occurred_at timestamp.
	offset := job.OccurredAt.Sub(segmentTimestamp(files[0]))
	if offset < 0 {
		offset = 0
	}
	if job.Request.Snapshot || job.Request.ObjectCrop {
		snapshot := filepath.Join(work, "snapshot.jpg")
		_ = exec.CommandContext(ctx, m.cfg.FFmpegBinary, "-hide_banner", "-loglevel", "error", "-ss", fmt.Sprintf("%.3f", offset.Seconds()), "-i", clip, "-frames:v", "1", "-q:v", "2", "-y", snapshot).Run()
		if job.Request.Snapshot {
			m.uploadRetry(ctx, job.EventID, "snapshot", snapshot)
		}
		if job.Request.ObjectCrop {
			crop := filepath.Join(work, "object_crop.jpg")
			if filter := cropFilter(job.Payload); filter != "" {
				_ = exec.CommandContext(ctx, m.cfg.FFmpegBinary, "-hide_banner", "-loglevel", "error", "-i", snapshot, "-vf", filter, "-frames:v", "1", "-q:v", "2", "-y", crop).Run()
				m.uploadRetry(ctx, job.EventID, "object_crop", crop)
			}
		}
	}
	if job.Request.VideoBeforeSec > 0 || job.Request.VideoAfterSec > 0 {
		m.uploadRetry(ctx, job.EventID, "video", clip)
	}
}

func segmentWindow(dir string, from, to time.Time) []string {
	entries, _ := os.ReadDir(dir)
	out := []string{}
	previous := ""
	previousAt := time.Time{}
	for _, e := range entries {
		if e.IsDir() || filepath.Ext(e.Name()) != ".ts" {
			continue
		}
		sec, err := strconv.ParseInt(strings.TrimSuffix(e.Name(), ".ts"), 10, 64)
		if err != nil {
			continue
		}
		t := time.Unix(sec, 0)
		path := filepath.Join(dir, e.Name())
		if t.Before(from) && (previousAt.IsZero() || t.After(previousAt)) {
			previous = path
			previousAt = t
		}
		if !t.Before(from) && !t.After(to) {
			out = append(out, path)
		}
	}
	// With stream-copy segmentation ffmpeg can only cut on camera keyframes.
	// A segment whose filename predates the requested window may still contain
	// the event frame until the next keyframe. Include the nearest predecessor.
	if previous != "" {
		out = append(out, previous)
	}
	sort.Strings(out)
	return out
}

func segmentTimestamp(path string) time.Time {
	seconds, err := strconv.ParseInt(strings.TrimSuffix(filepath.Base(path), filepath.Ext(path)), 10, 64)
	if err != nil {
		return time.Time{}
	}
	return time.Unix(seconds, 0)
}

func cropFilter(payload json.RawMessage) string {
	var p struct {
		BBox []float64 `json:"bbox"`
	}
	if json.Unmarshal(payload, &p) != nil || len(p.BBox) != 4 {
		return ""
	}
	x, y, w, h := p.BBox[0], p.BBox[1], p.BBox[2], p.BBox[3]
	if x < 0 || y < 0 || w <= 0 || h <= 0 || x+w > 1.01 || y+h > 1.01 {
		return ""
	}
	return fmt.Sprintf("crop=max(2\\,trunc(iw*%.8f/2)*2):max(2\\,trunc(ih*%.8f/2)*2):trunc(iw*%.8f/2)*2:trunc(ih*%.8f/2)*2", w, h, x, y)
}

func (m *EvidenceManager) uploadRetry(ctx context.Context, eventID, kind, path string) {
	data, err := os.ReadFile(path)
	if err != nil || len(data) == 0 {
		return
	}
	for attempt := 0; attempt < 12; attempt++ {
		if err = m.client.UploadEventEvidence(m.cfg, eventID, kind, filepath.Base(path), data); err == nil {
			log.Printf("[evidence] uploaded event=%s kind=%s", eventID, kind)
			return
		}
		if !sleepCtx(ctx, time.Duration(attempt+1)*time.Second) {
			return
		}
	}
	log.Printf("[evidence] upload failed event=%s kind=%s: %v", eventID, kind, err)
}

func safePath(v string) string {
	var b bytes.Buffer
	for _, r := range v {
		if r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '-' || r == '_' {
			b.WriteRune(r)
		}
	}
	if b.Len() == 0 {
		return "camera"
	}
	return b.String()
}
