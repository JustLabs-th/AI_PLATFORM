package rtspsafe

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"time"
)

// CaptureFrame grabs a single JPEG frame from rtspURL via ffmpeg, bounded by
// timeout. Mirrors edge-agent's CaptureFrame (camera.go) so both capture
// paths behave identically; kept as a separate copy since ai-service and
// edge-agent are independently deployable and share no Go module.
//
// ffmpeg's combined output routinely echoes the -i URL (including embedded
// credentials) verbatim — never surface it in the returned error, since it
// may be logged or forwarded to a browser as a capture failure reason.
func CaptureFrame(ctx context.Context, rtspURL string, timeout time.Duration) ([]byte, error) {
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()

	tmpFilepath := filepath.Join(os.TempDir(), fmt.Sprintf("direct_capture_%d.jpg", time.Now().UnixNano()))
	defer os.Remove(tmpFilepath)

	cmd := exec.CommandContext(ctx, "ffmpeg", "-y", "-rtsp_transport", "tcp", "-timeout", "5000000",
		"-i", rtspURL, "-vframes", "1", "-f", "image2", tmpFilepath)
	if err := cmd.Run(); err != nil {
		return nil, fmt.Errorf("ffmpeg failed (make sure ffmpeg is installed and the stream is online): %w", err)
	}

	data, err := os.ReadFile(tmpFilepath)
	if err != nil {
		return nil, fmt.Errorf("read captured frame: %w", err)
	}
	return data, nil
}
