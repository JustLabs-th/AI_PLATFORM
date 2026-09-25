package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"testing"
	"time"
)

func jpegFrame(payload string) []byte {
	var b bytes.Buffer
	b.WriteByte(0xFF)
	b.WriteByte(0xD8)
	b.WriteString(payload)
	b.WriteByte(0xFF)
	b.WriteByte(0xD9)
	return b.Bytes()
}

func TestReadMJPEGFrames_ExtractsMultipleFrames(t *testing.T) {
	var stream bytes.Buffer
	stream.Write(jpegFrame("frame-one"))
	stream.Write(jpegFrame("frame-two"))
	stream.Write(jpegFrame("frame-three"))

	var got []string
	err := readMJPEGFrames(context.Background(), &stream, 1<<20, func(data []byte) bool {
		got = append(got, string(data))
		return true
	})
	if err != io.EOF {
		t.Fatalf("expected io.EOF, got %v", err)
	}
	want := []string{
		string(jpegFrame("frame-one")),
		string(jpegFrame("frame-two")),
		string(jpegFrame("frame-three")),
	}
	if len(got) != len(want) {
		t.Fatalf("expected %d frames, got %d: %v", len(want), len(got), got)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("frame %d mismatch:\n got=%q\nwant=%q", i, got[i], want[i])
		}
	}
}

func TestReadMJPEGFrames_SkipsGarbageBetweenFrames(t *testing.T) {
	var stream bytes.Buffer
	stream.Write([]byte{0x00, 0x11, 0x22}) // noise before any SOI
	stream.Write(jpegFrame("real-frame"))
	stream.Write([]byte{0x01, 0x02}) // trailing noise after EOI, before next SOI
	stream.Write(jpegFrame("second-frame"))

	var got [][]byte
	_ = readMJPEGFrames(context.Background(), &stream, 1<<20, func(data []byte) bool {
		got = append(got, data)
		return true
	})
	if len(got) != 2 {
		t.Fatalf("expected 2 frames, got %d", len(got))
	}
	if string(got[0]) != string(jpegFrame("real-frame")) {
		t.Fatalf("unexpected first frame: %q", got[0])
	}
	if string(got[1]) != string(jpegFrame("second-frame")) {
		t.Fatalf("unexpected second frame: %q", got[1])
	}
}

func TestReadMJPEGFrames_DropsOversizedFrameAndResyncs(t *testing.T) {
	const limit = 20
	var stream bytes.Buffer
	// A "frame" that never terminates within the byte budget before the
	// real next frame starts — must be dropped, not returned, and scanning
	// must recover afterward. The valid frame's total size (SOI+payload+EOI)
	// must itself stay under the limit or it would be dropped too.
	stream.WriteByte(0xFF)
	stream.WriteByte(0xD8)
	stream.Write(bytes.Repeat([]byte{0x42}, 100)) // no EOI within limit
	stream.Write(jpegFrame("ok"))                 // 2+2+2 = 6 bytes, well under limit

	var got [][]byte
	_ = readMJPEGFrames(context.Background(), &stream, limit, func(data []byte) bool {
		got = append(got, data)
		return true
	})
	if len(got) != 1 {
		t.Fatalf("expected exactly 1 (valid) frame, got %d: %v", len(got), got)
	}
	if string(got[0]) != string(jpegFrame("ok")) {
		t.Fatalf("unexpected frame: %q", got[0])
	}
}

func TestReadMJPEGFrames_StopsWhenOnFrameReturnsFalse(t *testing.T) {
	var stream bytes.Buffer
	stream.Write(jpegFrame("frame-one"))
	stream.Write(jpegFrame("frame-two"))

	calls := 0
	err := readMJPEGFrames(context.Background(), &stream, 1<<20, func(data []byte) bool {
		calls++
		return false // stop after the first frame
	})
	if err != nil {
		t.Fatalf("expected nil error on early stop, got %v", err)
	}
	if calls != 1 {
		t.Fatalf("expected exactly 1 call, got %d", calls)
	}
}

// blockingReader never returns, simulating ffmpeg stdout with no data yet —
// used to prove readMJPEGFrames respects context cancellation.
type blockingReader struct {
	unblock chan struct{}
}

func (r *blockingReader) Read(p []byte) (int, error) {
	<-r.unblock
	return 0, errors.New("unblocked read (should not be reached in the cancellation test)")
}

func TestReadMJPEGFrames_RespectsCancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	r := &blockingReader{unblock: make(chan struct{})}
	defer close(r.unblock)

	done := make(chan error, 1)
	go func() {
		done <- readMJPEGFrames(ctx, r, 1<<20, func([]byte) bool { return true })
	}()

	// Give the goroutine a moment to enter the blocking read... actually
	// readMJPEGFrames checks ctx.Done() before each ReadByte, but
	// bufio.Reader.ReadByte will call the underlying Read and block. To
	// exercise the ctx-check path deterministically, cancel immediately;
	// the reader will still be unblocked by closing r.unblock on defer so
	// the goroutine doesn't leak past the test.
	cancel()

	select {
	case err := <-done:
		if err != nil && err != context.Canceled {
			// bufio may have already been blocked inside Read when we
			// cancelled — in that case the goroutine exits only once
			// r.unblock closes (via defer), returning the reader's error
			// instead. Both outcomes prove the goroutine is not stuck.
			t.Logf("readMJPEGFrames returned %v (acceptable — see comment)", err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("readMJPEGFrames did not return promptly; goroutine appears stuck")
	}
}

func TestPushLatestFrame_DropsStaleUnsentFrame(t *testing.T) {
	ch := make(chan []byte, 1)
	pushLatestFrame(ch, []byte("stale"))
	pushLatestFrame(ch, []byte("fresh")) // must replace "stale", not queue behind it

	select {
	case got := <-ch:
		if string(got) != "fresh" {
			t.Fatalf("expected latest frame to win, got %q", got)
		}
	default:
		t.Fatal("expected a frame to be available")
	}

	select {
	case got := <-ch:
		t.Fatalf("expected channel to be empty after one read, got %q", got)
	default:
	}
}

func TestLiveFFmpegArgs_ContainsExpectedFlags(t *testing.T) {
	args := liveFFmpegArgs("rtsp://user:pass@camera.local:554/stream", 5, 1280, 5)

	joined := func(args []string) map[string]string {
		m := map[string]string{}
		for i := 0; i+1 < len(args); i++ {
			m[args[i]] = args[i+1]
		}
		return m
	}(args)

	if joined["-rtsp_transport"] != "tcp" {
		t.Fatalf("expected -rtsp_transport tcp, got args=%v", args)
	}
	if joined["-i"] != "rtsp://user:pass@camera.local:554/stream" {
		t.Fatalf("expected -i to carry the RTSP URL, got args=%v", args)
	}
	if joined["-q:v"] != "5" {
		t.Fatalf("expected -q:v 5, got args=%v", args)
	}
	if joined["-f"] != "mjpeg" {
		t.Fatalf("expected -f mjpeg, got args=%v", args)
	}
	vf, ok := joined["-vf"]
	if !ok {
		t.Fatalf("expected -vf filter argument, got args=%v", args)
	}
	if !bytes.Contains([]byte(vf), []byte("fps=5")) {
		t.Fatalf("expected fps=5 in filter, got %q", vf)
	}
	if !bytes.Contains([]byte(vf), []byte("1280")) {
		t.Fatalf("expected max width 1280 in filter, got %q", vf)
	}
}

func TestLookupCameraURL_AndCameraKeyKnown(t *testing.T) {
	cfg := &Config{FileConfig: FileConfig{Cameras: []CameraConfig{
		{Key: "cam1", RtspURL: "rtsp://cam1.local/stream"},
		{Key: "gige1", SourceType: "gige_mvs", GigE: &GigECameraConfig{SerialNumber: "DA5231116"}},
	}}}

	if !cameraKeyKnown(cfg, "cam1") {
		t.Fatal("expected cam1 to be known")
	}
	if cameraKeyKnown(cfg, "cam2") {
		t.Fatal("expected cam2 to be unknown")
	}
	if !cameraKeyKnown(cfg, "gige1") {
		t.Fatal("expected configured GigE camera to be known without an RTSP URL")
	}
	if got := lookupCameraURL(cfg, "gige1"); got != "" {
		t.Fatalf("GigE camera must not expose an RTSP URL, got %q", got)
	}
	if got := lookupCamera(cfg, "gige1"); got == nil || got.GigE == nil || got.GigE.SerialNumber != "DA5231116" {
		t.Fatalf("unexpected GigE lookup result: %#v", got)
	}
	if got := lookupCameraURL(cfg, "cam1"); got != "rtsp://cam1.local/stream" {
		t.Fatalf("unexpected URL: %q", got)
	}
}

func TestLiveSessionGoneOnlyForMissingOrEndedSessions(t *testing.T) {
	cases := []struct {
		err  error
		gone bool
	}{
		{&HTTPError{StatusCode: http.StatusNotFound}, true},
		{&HTTPError{StatusCode: http.StatusGone}, true},
		{fmt.Errorf("relay: %w", &HTTPError{StatusCode: http.StatusGone}), true},
		{&HTTPError{StatusCode: http.StatusInternalServerError}, false},
		{&HTTPError{StatusCode: http.StatusForbidden}, false},
		{errors.New("connection refused"), false},
	}
	for _, c := range cases {
		if got := liveSessionGone(c.err); got != c.gone {
			t.Errorf("liveSessionGone(%v) = %v, want %v", c.err, got, c.gone)
		}
	}
}
