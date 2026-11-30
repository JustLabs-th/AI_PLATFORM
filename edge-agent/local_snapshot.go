package main

import (
	"context"
	"errors"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"time"
)

// A snapshot is the first frame of the newest finalized segment in a camera's rolling
// evidence buffer. The browser zone editor gets its still from a WebRTC preview session and
// copies a frame on the client; that path has no HTTP form, so an automation client (the MCP
// server) cannot use it. The buffer already holds the camera's own encoded frames, so decoding
// one costs no extra connection to the camera and no second owner of the camera handle.
//
// Limits, deliberately visible to the caller rather than hidden:
//   - only cameras that have a buffer directory (RTSP cameras recorded by the ingest runtime);
//   - the picture is at most a few seconds old, never "now" (segments are one second long and
//     the newest one is still being written);
//   - a stale buffer is refused instead of returning an old frame as if it were current.

const (
	snapshotMaxAge    = 30 * time.Second
	snapshotTimeout   = 15 * time.Second
	snapshotMaxBytes  = 8 << 20
	snapshotJPEGScore = "90"
)

var (
	errSnapshotNoBuffer = errors.New("camera has no evidence buffer on this Edge")
	errSnapshotStale    = errors.New("camera buffer is not being written (no recent segment)")
	errSnapshotDecode   = errors.New("could not decode a frame from the camera buffer")
	errSnapshotBusy     = errors.New("another snapshot is already being taken")
	errSnapshotUnknown  = errors.New("unknown camera")
)

// newestFinalizedSegment returns the second-newest .ts segment of dir: splitmuxsink creates
// the next file before it finishes the current one, so the newest file can still change while
// it is read (tsdemux then fails intermittently). Segment names are their start epoch second.
func newestFinalizedSegment(dir string, now time.Time) (path string, startedAt time.Time, err error) {
	entries, readErr := os.ReadDir(dir)
	if readErr != nil {
		return "", time.Time{}, errSnapshotNoBuffer
	}
	type seg struct {
		name  string
		epoch int64
	}
	var segs []seg
	for _, e := range entries {
		if e.IsDir() || filepath.Ext(e.Name()) != ".ts" {
			continue
		}
		epoch, parseErr := strconv.ParseInt(strings.TrimSuffix(e.Name(), ".ts"), 10, 64)
		if parseErr != nil {
			continue
		}
		segs = append(segs, seg{e.Name(), epoch})
	}
	sort.Slice(segs, func(i, j int) bool { return segs[i].epoch < segs[j].epoch })
	if len(segs) < 2 {
		return "", time.Time{}, errSnapshotStale
	}
	finalized := segs[len(segs)-2]
	startedAt = time.Unix(finalized.epoch, 0)
	if now.Sub(startedAt) > snapshotMaxAge {
		return "", time.Time{}, errSnapshotStale
	}
	return filepath.Join(dir, finalized.name), startedAt, nil
}

// snapshotPipelines are tried in order. The software decoders come first because they are
// available wherever GStreamer is; the NVIDIA decoders cover Edges without them. Both codecs
// are tried because the rolling directory carries no codec metadata.
func snapshotPipelines(segment, out string) [][]string {
	build := func(parser string, decode ...string) []string {
		args := []string{"-q", "filesrc", "location=" + segment, "!", "tsdemux", "!", parser, "!"}
		args = append(args, decode...)
		return append(args, "!", "jpegenc", "quality="+snapshotJPEGScore, "snapshot=true", "!", "filesink", "location="+out)
	}
	return [][]string{
		build("h264parse", "avdec_h264", "!", "videoconvert"),
		build("h265parse", "avdec_h265", "!", "videoconvert"),
		build("h264parse", "nvv4l2decoder", "!", "nvvidconv", "!", "video/x-raw,format=I420"),
		build("h265parse", "nvv4l2decoder", "!", "nvvidconv", "!", "video/x-raw,format=I420"),
	}
}

// runGst runs one gst-launch pipeline; a variable so tests do not need GStreamer.
var runGst = func(ctx context.Context, args []string) error {
	// Output is discarded: GStreamer echoes element properties, and the segment path should
	// not end up in a log line.
	return exec.CommandContext(ctx, "gst-launch-1.0", args...).Run()
}

func snapshotFromSegment(ctx context.Context, workDir, segment string) ([]byte, error) {
	if err := os.MkdirAll(workDir, 0700); err != nil {
		return nil, err
	}
	tmp, err := os.MkdirTemp(workDir, "snap-")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(tmp)
	out := filepath.Join(tmp, "frame.jpg")
	for _, args := range snapshotPipelines(segment, out) {
		_ = os.Remove(out)
		if runGst(ctx, args) != nil {
			continue
		}
		if !validEvidenceImage(out) {
			continue
		}
		info, statErr := os.Stat(out)
		if statErr != nil || info.Size() == 0 || info.Size() > snapshotMaxBytes {
			continue
		}
		return os.ReadFile(out)
	}
	return nil, errSnapshotDecode
}

// snapshotSlot allows one decode at a time: each one spawns a GStreamer process on a device
// that is already running the camera pipelines.
var snapshotSlot = make(chan struct{}, 1)

func takeSnapshot(ctx context.Context, cfg *Config, cameraKey string, now time.Time) ([]byte, time.Time, error) {
	var camera *CameraConfig
	for i := range cfg.Cameras {
		if cfg.Cameras[i].Key == cameraKey {
			camera = &cfg.Cameras[i]
			break
		}
	}
	if camera == nil {
		return nil, time.Time{}, errSnapshotUnknown
	}
	if camera.sourceType() != "rtsp" {
		return nil, time.Time{}, errSnapshotNoBuffer
	}
	select {
	case snapshotSlot <- struct{}{}:
		defer func() { <-snapshotSlot }()
	default:
		return nil, time.Time{}, errSnapshotBusy
	}
	segment, startedAt, err := newestFinalizedSegment(filepath.Join(cfg.EvidenceDir, "buffer", evidenceDirName(camera.Key)), now)
	if err != nil {
		return nil, time.Time{}, err
	}
	ctx, cancel := context.WithTimeout(ctx, snapshotTimeout)
	defer cancel()
	data, err := snapshotFromSegment(ctx, filepath.Join(cfg.EvidenceDir, "jobs"), segment)
	return data, startedAt, err
}

// handleCameraSnapshot is GET /api/cameras/{key}/snapshot. It sits behind the local Basic
// Auth boundary: unlike the public live monitor it returns a camera picture on demand to an
// automation client.
func handleCameraSnapshot(w http.ResponseWriter, r *http.Request) {
	data, startedAt, err := takeSnapshot(r.Context(), gConfig.Load(), r.PathValue("key"), time.Now())
	switch {
	case err == nil:
		w.Header().Set("Content-Type", "image/jpeg")
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Captured-At", startedAt.UTC().Format(time.RFC3339))
		_, _ = w.Write(data)
	case errors.Is(err, errSnapshotUnknown):
		writeError(w, "unknown camera", http.StatusNotFound)
	case errors.Is(err, errSnapshotBusy):
		writeError(w, err.Error(), http.StatusTooManyRequests)
	case errors.Is(err, errSnapshotNoBuffer), errors.Is(err, errSnapshotStale):
		writeError(w, err.Error(), http.StatusConflict)
	default:
		writeError(w, err.Error(), http.StatusBadGateway)
	}
}
