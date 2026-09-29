package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"image"
	"image/jpeg"
	"log"
	"math"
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
	// SnapshotPath is the full-resolution frame the detection was made on,
	// captured by the native ingest process at the instant the zone fired and
	// matched to the detection by presentation timestamp. Empty under the v1
	// runtime, which has no way to reach into the decoded pipeline.
	SnapshotPath string `json:"-"`
}

// EvidenceManager keeps a bounded, encoded H.264 pre-buffer. Evidence work is
// deliberately isolated from inference: a slow upload can never stall DeepStream.
type EvidenceManager struct {
	cfg         *Config
	client      *Client
	jobs        chan EvidenceJob
	mu          sync.RWMutex
	segmentDirs map[string]string
	uploadMu    sync.Mutex
}

type pendingEvidenceUpload struct {
	EventID   string    `json:"event_id"`
	Kind      string    `json:"kind"`
	Filename  string    `json:"filename"`
	DataFile  string    `json:"data_file"`
	CreatedAt time.Time `json:"created_at"`
}

func NewEvidenceManager(cfg *Config, client *Client) *EvidenceManager {
	return &EvidenceManager{cfg: cfg, client: client, jobs: make(chan EvidenceJob, 256), segmentDirs: map[string]string{}}
}

func (m *EvidenceManager) Run(ctx context.Context) {
	go m.pendingUploadLoop(ctx)
	for _, camera := range m.cfg.Cameras {
		if camera.Key == "" || camera.RtspURL == "" {
			continue
		}
		dir := filepath.Join(m.cfg.EvidenceDir, "buffer", evidenceDirName(camera.Key))
		m.mu.Lock()
		m.segmentDirs[camera.Key] = dir
		m.mu.Unlock()
		if m.cfg.SingleIngestV2 {
			// Under v2 the shared native ingest process records segments
			// directly off the camera's encoded tee (ingest_manager.cpp's
			// evidence leg). Running a recorder here would open a SECOND
			// upstream connection per camera — exactly the duplicate-connection
			// problem single ingest exists to eliminate. The native side also
			// creates the directory and prunes it itself, so this loop's only
			// job for a v2 camera is recording where process() should look for
			// segments.
			continue
		}
		_ = os.MkdirAll(dir, 0700)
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
	if job.SnapshotPath != "" && (job.Request.Snapshot || job.Request.ObjectCrop) {
		claimed, err := m.claimSnapshot(job.EventID, job.SnapshotPath)
		if err != nil {
			log.Printf("[evidence] event=%s could not claim exact frame: %v", job.EventID, err)
			job.SnapshotPath = ""
		} else {
			job.SnapshotPath = claimed
		}
	}
	delay := time.Duration(0)
	if job.Request.VideoBeforeSec > 0 || job.Request.VideoAfterSec > 0 {
		delay = time.Duration(job.Request.VideoAfterSec+2) * time.Second
	}
	go func() {
		cleanupClaim := func() {
			if job.SnapshotPath != "" {
				_ = os.Remove(job.SnapshotPath)
			}
		}
		timer := time.NewTimer(delay)
		defer timer.Stop()
		select {
		case <-timer.C:
		case <-time.After(35 * time.Second):
			cleanupClaim()
			return
		}
		select {
		case m.jobs <- job:
		default:
			cleanupClaim()
			log.Printf("[evidence] queue full; event=%s", job.EventID)
		}
	}()
}

func (m *EvidenceManager) claimSnapshot(eventID, source string) (string, error) {
	if !validEvidenceImage(source) {
		return "", fmt.Errorf("snapshot is missing or invalid")
	}
	dir := filepath.Join(m.cfg.EvidenceDir, "claims")
	if err := os.MkdirAll(dir, 0700); err != nil {
		return "", err
	}
	target := filepath.Join(dir, safePath(eventID)+".jpg")
	_ = os.Remove(target)
	if err := os.Link(source, target); err == nil {
		return target, nil
	}
	data, err := os.ReadFile(source)
	if err != nil {
		return "", err
	}
	if err := writeFileAtomic(target, data, 0600); err != nil {
		return "", err
	}
	return target, nil
}

// recordLoop is the v1 rolling recorder: it opens its own RTSP session per
// camera, which is precisely the duplication single ingest removes — under v2
// this never runs (see Run) and the native side records off the shared tee
// instead.
//
// It uses GStreamer rather than ffmpeg because ffmpeg is no longer a
// dependency of this agent at all. splitmuxsink writes the same one-second
// .ts segments named by epoch second, so segmentWindow and assembleClip do not
// care which recorder produced them.
func (m *EvidenceManager) recordLoop(ctx context.Context, camera CameraConfig, dir string) {
	for ctx.Err() == nil {
		// The RTSP URL carries credentials, so it goes in as an argument to a
		// child we control and is never logged. CombinedOutput is deliberately
		// discarded on failure for the same reason: GStreamer echoes the
		// location back in its error messages.
		cmd := exec.CommandContext(ctx, "gst-launch-1.0", "-q",
			"rtspsrc", "location="+camera.RtspURL, "protocols=tcp", "latency=200",
			"!", "rtph264depay",
			"!", "h264parse", "config-interval=-1",
			"!", "video/x-h264,stream-format=byte-stream,alignment=au",
			"!", "splitmuxsink",
			"location="+filepath.Join(dir, "%05d.ts"),
			"muxer-factory=mpegtsmux",
			"max-size-time=1000000000",
			"max-files=90",
		)
		if err := cmd.Run(); err != nil && ctx.Err() == nil {
			log.Printf("[evidence] recorder %s failed, retrying", camera.Key)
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
	work := filepath.Join(m.cfg.EvidenceDir, "jobs", job.EventID)
	_ = os.MkdirAll(work, 0700)
	defer os.RemoveAll(work)

	if job.Request.Snapshot || job.Request.ObjectCrop {
		m.processStills(ctx, job, work)
	}
	if job.Request.VideoBeforeSec > 0 || job.Request.VideoAfterSec > 0 {
		m.mu.RLock()
		dir := m.segmentDirs[job.CameraKey]
		m.mu.RUnlock()
		if dir == "" {
			log.Printf("[evidence] camera not buffered: %s", job.CameraKey)
			return
		}
		files := finalizedSegmentWindow(dir, job.OccurredAt.Add(-time.Duration(job.Request.VideoBeforeSec+2)*time.Second), job.OccurredAt.Add(time.Duration(job.Request.VideoAfterSec+2)*time.Second))
		if len(files) == 0 {
			log.Printf("[evidence] no buffered video event=%s", job.EventID)
			return
		}
		clip, err := assembleClip(ctx, files, work)
		if err != nil {
			log.Printf("[evidence] clip event=%s: %v", job.EventID, err)
			return
		}
		m.uploadRetry(ctx, job.EventID, "video", clip)
	}
}

// processStills uploads the snapshot and object crop.
//
// The snapshot is the frame the detection was actually made on: the native
// ingest process captured it off the decoded NVMM tee at the moment the zone
// fired, at full camera resolution, and handed over its path. That replaces
// v1's approach of seeking into the assembled clip, which could only land on
// the nearest keyframe and produced a snapshot at whatever resolution the clip
// happened to be — "close to the detection" rather than the detection.
func (m *EvidenceManager) processStills(ctx context.Context, job EvidenceJob, work string) {
	if job.SnapshotPath == "" {
		log.Printf("[evidence] event=%s requested stills but no exact frame was captured", job.EventID)
		return
	}
	// The native side prunes its frames directory on a bound, so a snapshot
	// can legitimately be gone by the time the job runs (VideoAfterSec+2 of
	// deferral). Treat that as "no evidence" rather than an error.
	if !validEvidenceImage(job.SnapshotPath) {
		log.Printf("[evidence] event=%s exact frame missing or unreadable: %s", job.EventID, job.SnapshotPath)
		return
	}
	// The native process writes one frame per zone event whether or not the
	// Workflow's Python logic ends up asking for evidence; claiming it here is
	// what keeps the unclaimed ones from being the only thing pruning handles.
	defer os.Remove(job.SnapshotPath)
	gLocalEvents.SaveThumbnail(job.EventID, job.SnapshotPath)

	if job.Request.Snapshot {
		m.uploadRetry(ctx, job.EventID, "snapshot", job.SnapshotPath)
	}
	if job.Request.ObjectCrop {
		crop := filepath.Join(work, "object_crop.jpg")
		if err := cropEvidenceImage(job.SnapshotPath, crop, job.Payload); err != nil {
			log.Printf("[evidence] object_crop event=%s: %v", job.EventID, err)
			return
		}
		if !validEvidenceImage(crop) {
			log.Printf("[evidence] object_crop event=%s failed validation — skipping", job.EventID)
			return
		}
		m.uploadRetry(ctx, job.EventID, "object_crop", crop)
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

// finalizedSegmentWindow excludes the newest segment in the rolling buffer.
// splitmuxsink creates the next path before it has finished writing the current
// fragment, so the newest .ts is the only path that can still change while an
// evidence worker reads it. Feeding that partial file to tsdemux intermittently
// produced "Internal data stream error" on live traffic. The evidence job is
// already delayed beyond VideoAfterSec, so at least one newer fragment normally
// exists and excluding the active tail does not shorten the requested clip.
func finalizedSegmentWindow(dir string, from, to time.Time) []string {
	files := segmentWindow(dir, from, to)
	entries, _ := os.ReadDir(dir)
	newest := ""
	var newestEpoch int64 = math.MinInt64
	for _, entry := range entries {
		if entry.IsDir() || filepath.Ext(entry.Name()) != ".ts" {
			continue
		}
		epoch, err := strconv.ParseInt(strings.TrimSuffix(entry.Name(), ".ts"), 10, 64)
		if err == nil && epoch > newestEpoch {
			newestEpoch = epoch
			newest = filepath.Join(dir, entry.Name())
		}
	}
	if newest == "" {
		return files
	}
	finalized := files[:0]
	for _, file := range files {
		if file != newest {
			finalized = append(finalized, file)
		}
	}
	return finalized
}

// assembleClip turns the selected rolling segments into one MP4.
//
// The segments are MPEG-TS carrying the camera's own encoded frames, so
// joining them is a byte concatenation — TS is designed to be sliced and
// rejoined at packet boundaries — and the only real work is remuxing the
// result into the MP4 container ai-service stores. gst-launch uses parsebin
// to select h264parse or h265parse before qtmux, without touching the encoded
// frames, so the uploaded video is bit-for-bit what the camera produced.
//
// GStreamer rather than ffmpeg: the Edge already requires GStreamer for the
// whole ingest pipeline, whereas ffmpeg was a second media stack that had to
// be installed separately and in practice was not present on the device at
// all. Keeping assembly in a short-lived child process rather than inside the
// ingest process preserves the isolation rule — a malformed segment can only
// fail this one job.
func assembleClip(ctx context.Context, segments []string, work string) (string, error) {
	clip := filepath.Join(work, "clip.mp4")
	var lastErr error
	// A splitmuxsink fragment is an independent transport stream with its own
	// PAT/PMT and EOS. Byte-concatenating those files makes tsdemux stop at the
	// first program boundary. Demux each closed fragment separately and join
	// the elementary streams with concat, which also adjusts timestamps.
	// Try both codecs because the rolling directory intentionally carries no
	// codec metadata and both H.264 and H.265 cameras are supported.
	for _, parser := range []string{"h264parse", "h265parse"} {
		args := []string{"-q", "concat", "name=c", "!", parser, "!", "qtmux", "faststart=true", "!", "filesink", "location=" + clip}
		readable := 0
		for _, segment := range segments {
			if info, err := os.Stat(segment); err != nil || info.Size() == 0 {
				continue
			}
			args = append(args, "filesrc", "location="+segment, "!", "tsdemux", "!", parser, "!", "c.")
			readable++
		}
		if readable == 0 {
			return "", fmt.Errorf("no readable segments in the requested window")
		}
		_ = os.Remove(clip)
		cmd := exec.CommandContext(ctx, "gst-launch-1.0", args...)
		if output, runErr := cmd.CombinedOutput(); runErr != nil {
			lastErr = fmt.Errorf("%s remux failed: %w: %s", parser, runErr, strings.TrimSpace(string(output)))
			continue
		}
		if info, statErr := os.Stat(clip); statErr == nil && info.Size() > 0 {
			return clip, nil
		}
		lastErr = fmt.Errorf("%s remux produced no output", parser)
	}
	return "", lastErr
}

// cropEvidenceImage cuts the detected object out of the snapshot using the
// normalised bbox from the event payload. Pure Go: image/jpeg is in the
// standard library, so the crop needs no media stack at all.
//
// The bbox is normalised against the frame inference ran on, and the snapshot
// is the full-resolution source frame. Those share an origin and scale as long
// as the branch's mux keeps the camera's aspect ratio — which is the case for
// every camera in service today, and is the same constraint recorded against
// 4:3 cameras in pland.md.
func cropEvidenceImage(snapshotPath, cropPath string, payload json.RawMessage) error {
	var p struct {
		BBox []float64 `json:"bbox"`
	}
	if err := json.Unmarshal(payload, &p); err != nil || len(p.BBox) != 4 {
		return fmt.Errorf("payload carries no usable bbox")
	}
	x, y, w, h := p.BBox[0], p.BBox[1], p.BBox[2], p.BBox[3]
	// Reject a bbox that is not a sane fraction of the frame before it can
	// produce a zero-sized or out-of-bounds crop. The 1.01 tolerance absorbs
	// rounding at the frame edge, matching what v1 accepted.
	if x < 0 || y < 0 || w <= 0 || h <= 0 || x+w > 1.01 || y+h > 1.01 {
		return fmt.Errorf("bbox out of bounds: [%g %g %g %g]", x, y, w, h)
	}

	file, err := os.Open(snapshotPath)
	if err != nil {
		return err
	}
	defer file.Close()
	source, err := jpeg.Decode(file)
	if err != nil {
		return fmt.Errorf("decode snapshot: %w", err)
	}

	bounds := source.Bounds()
	left := bounds.Min.X + int(math.Round(x*float64(bounds.Dx())))
	top := bounds.Min.Y + int(math.Round(y*float64(bounds.Dy())))
	right := left + int(math.Round(w*float64(bounds.Dx())))
	bottom := top + int(math.Round(h*float64(bounds.Dy())))
	// Clamp: the tolerance above allows a bbox to reach fractionally past the
	// edge, and SubImage on an out-of-bounds rectangle yields an empty image.
	rect := image.Rect(left, top, right, bottom).Intersect(bounds)
	if rect.Dx() < minEvidenceImageDim || rect.Dy() < minEvidenceImageDim {
		return fmt.Errorf("crop degenerate after clamping: %dx%d", rect.Dx(), rect.Dy())
	}

	type subImager interface {
		SubImage(image.Rectangle) image.Image
	}
	cropper, ok := source.(subImager)
	if !ok {
		return fmt.Errorf("decoded snapshot does not support cropping")
	}

	target, err := os.OpenFile(cropPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0600)
	if err != nil {
		return err
	}
	defer target.Close()
	// Quality 90: v1 used ffmpeg -q:v 2, which is its near-top quality rung.
	// The crop is usually small and is the image a human inspects to confirm a
	// detection, so it is the wrong place to save bytes.
	if err := jpeg.Encode(target, cropper.SubImage(rect), &jpeg.Options{Quality: 90}); err != nil {
		return fmt.Errorf("encode crop: %w", err)
	}
	return target.Close()
}

func (m *EvidenceManager) uploadRetry(ctx context.Context, eventID, kind, path string) {
	data, err := os.ReadFile(path)
	if err != nil || len(data) == 0 {
		return
	}
	recordPath, err := m.persistPendingEvidence(eventID, kind, filepath.Base(path), data)
	if err != nil {
		log.Printf("[evidence] could not persist upload event=%s kind=%s: %v", eventID, kind, err)
		return
	}
	for attempt := 0; attempt < 12; attempt++ {
		if err = m.sendPendingEvidence(recordPath); err == nil {
			log.Printf("[evidence] uploaded event=%s kind=%s", eventID, kind)
			return
		}
		if !sleepCtx(ctx, time.Duration(attempt+1)*time.Second) {
			return
		}
	}
	log.Printf("[evidence] upload deferred event=%s kind=%s: %v", eventID, kind, err)
}

func (m *EvidenceManager) pendingUploadLoop(ctx context.Context) {
	ticker := time.NewTicker(10 * time.Second)
	defer ticker.Stop()
	for {
		m.dispatchPendingEvidence(ctx)
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func (m *EvidenceManager) pendingDir() string {
	return filepath.Join(m.cfg.EvidenceDir, "pending")
}

func (m *EvidenceManager) persistPendingEvidence(eventID, kind, filename string, data []byte) (string, error) {
	m.uploadMu.Lock()
	defer m.uploadMu.Unlock()
	dir := m.pendingDir()
	if err := os.MkdirAll(dir, 0700); err != nil {
		return "", err
	}
	base := safePath(eventID) + "-" + safePath(kind)
	dataName := base + ".evidence"
	recordPath := filepath.Join(dir, base+".json")
	if err := writeFileAtomic(filepath.Join(dir, dataName), data, 0600); err != nil {
		return "", err
	}
	record := pendingEvidenceUpload{EventID: eventID, Kind: kind, Filename: filename, DataFile: dataName, CreatedAt: time.Now().UTC()}
	encoded, err := json.Marshal(record)
	if err != nil {
		return "", err
	}
	if err := writeFileAtomic(recordPath, encoded, 0600); err != nil {
		return "", err
	}
	return recordPath, nil
}

func (m *EvidenceManager) sendPendingEvidence(recordPath string) error {
	m.uploadMu.Lock()
	defer m.uploadMu.Unlock()
	encoded, err := os.ReadFile(recordPath)
	if err != nil {
		if os.IsNotExist(err) {
			return nil
		}
		return err
	}
	var record pendingEvidenceUpload
	if err := json.Unmarshal(encoded, &record); err != nil {
		return err
	}
	dataPath := filepath.Join(filepath.Dir(recordPath), filepath.Base(record.DataFile))
	data, err := os.ReadFile(dataPath)
	if err != nil {
		return err
	}
	if err := m.client.UploadEventEvidence(m.cfg, record.EventID, record.Kind, record.Filename, data); err != nil {
		return err
	}
	_ = os.Remove(recordPath)
	_ = os.Remove(dataPath)
	return nil
}

func (m *EvidenceManager) dispatchPendingEvidence(ctx context.Context) {
	entries, err := os.ReadDir(m.pendingDir())
	if err != nil && !os.IsNotExist(err) {
		log.Printf("[evidence] pending spool unavailable: %v", err)
		return
	}
	for _, entry := range entries {
		if ctx.Err() != nil {
			return
		}
		if entry.IsDir() || filepath.Ext(entry.Name()) != ".json" {
			continue
		}
		path := filepath.Join(m.pendingDir(), entry.Name())
		if err := m.sendPendingEvidence(path); err != nil {
			return // Backend is likely unavailable; retry the bounded spool later.
		}
	}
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

// evidenceDirName maps a camera_key to its evidence buffer directory name.
// Sanitizing alone is not collision-safe: "cam-1!!!" and "cam-1@@@" both
// strip to "cam-1" via safePath, and two distinct camera keys silently
// sharing one directory would mix one camera's footage into another's
// evidence — exactly the "camera identity" the plan calls out as something
// evidence must validate. The hash suffix makes that structurally
// impossible, since it is only equal when the raw key is.
func evidenceDirName(cameraKey string) string {
	sum := sha256.Sum256([]byte(cameraKey))
	return safePath(cameraKey) + "-" + hex.EncodeToString(sum[:4])
}

const (
	minEvidenceImageDim = 8
	// Generous upper bound: guards against a corrupt header claiming an
	// absurd size rather than constraining any real camera resolution.
	maxEvidenceImageDim = 7680
)

// validEvidenceImage rejects a truncated or corrupt frame before it is
// uploaded. ffmpeg can produce a zero-byte or malformed JPEG when a seek
// offset lands outside the buffered window or a segment was mid-write when
// read; DecodeConfig reads only the header, so this is cheap enough to run
// on every snapshot and crop without materially slowing the evidence path.
func validEvidenceImage(path string) bool {
	f, err := os.Open(path)
	if err != nil {
		return false
	}
	defer f.Close()
	cfg, _, err := image.DecodeConfig(f)
	if err != nil {
		return false
	}
	return cfg.Width >= minEvidenceImageDim && cfg.Width <= maxEvidenceImageDim &&
		cfg.Height >= minEvidenceImageDim && cfg.Height <= maxEvidenceImageDim
}
