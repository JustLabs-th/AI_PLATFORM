package main

import (
	"fmt"
	"net"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"time"
)

type CameraConfig struct {
	Key     string `json:"key"`
	RtspURL string `json:"rtsp_url"`
}

type CameraStatus struct {
	CameraKey   string     `json:"camera_key"`
	RtspURL     string     `json:"-"`      // local secret/config; never sent in heartbeat
	Status      string     `json:"status"` // connected | no_signal
	LatencyMS   float64    `json:"latency_ms,omitempty"`
	LastFrameAt *time.Time `json:"last_frame_at,omitempty"`
}

// CheckCameras pings each camera's host:port via TCP.
// RTSP URLs (rtsp://host:554/path) are resolved to host:port for a quick
// connectivity check without requiring an RTSP library.
func CheckCameras(cameras []CameraConfig) []CameraStatus {
	out := make([]CameraStatus, len(cameras))
	var wg sync.WaitGroup
	for index, cam := range cameras {
		wg.Add(1)
		go func(index int, cam CameraConfig) {
			defer wg.Done()
			started := time.Now()
			connected := dialRTSP(cam.RtspURL)
			status := "no_signal"
			var lastFrameAt *time.Time
			if cfg := gConfig.Load(); cfg != nil {
				entries, _ := os.ReadDir(filepath.Join(cfg.EvidenceDir, "buffer", cam.Key))
				for _, entry := range entries {
					if info, err := entry.Info(); err == nil && !info.IsDir() && (lastFrameAt == nil || info.ModTime().After(*lastFrameAt)) {
						value := info.ModTime().UTC()
						lastFrameAt = &value
					}
				}
			}
			if lastFrameAt != nil && time.Since(*lastFrameAt) < 15*time.Second {
				status = "streaming"
			} else if connected {
				status = "connected"
			}
			out[index] = CameraStatus{CameraKey: cam.Key, RtspURL: cam.RtspURL, Status: status,
				LatencyMS: float64(time.Since(started).Microseconds()) / 1000, LastFrameAt: lastFrameAt}
		}(index, cam)
	}
	wg.Wait()
	return out
}

// dialRTSP attempts a TCP connection to the host:port extracted from the URL.
// Returns true if the port is reachable within 3 seconds.
func dialRTSP(rawURL string) bool {
	u, err := url.Parse(rawURL)
	if err != nil {
		return false
	}
	host := u.Host
	if host == "" {
		return false
	}
	// Ensure port is present; RTSP default is 554
	if u.Port() == "" {
		host = net.JoinHostPort(u.Hostname(), "554")
	}
	conn, err := net.DialTimeout("tcp", host, 3*time.Second)
	if err != nil {
		return false
	}
	conn.Close()
	return true
}

// CaptureFrame grabs a single JPEG frame from rtspURL via ffmpeg, returning
// the raw bytes. Used both by the local /api/capture endpoint and by the
// remote capture long-poll loop.
func CaptureFrame(rtspURL, cameraKey string) ([]byte, error) {
	tmpFilepath := filepath.Join(os.TempDir(), fmt.Sprintf("capture_%s_%d.jpg", cameraKey, time.Now().UnixNano()))
	defer os.Remove(tmpFilepath)

	cmd := exec.Command("ffmpeg", "-y", "-rtsp_transport", "tcp", "-timeout", "5000000",
		"-i", rtspURL, "-vframes", "1", "-f", "image2", tmpFilepath)
	// ffmpeg's combined output routinely echoes the -i URL (including
	// embedded credentials) verbatim. Never surface it in the returned
	// error — it may be logged locally or forwarded to ai-service as a
	// capture failure reason. Callers that want raw diagnostics for local
	// debugging only should log cmd.CombinedOutput() output separately
	// with their own redaction, not via this error.
	if err := cmd.Run(); err != nil {
		return nil, fmt.Errorf("ffmpeg failed (make sure ffmpeg is installed and the stream is online): %w", err)
	}

	data, err := os.ReadFile(tmpFilepath)
	if err != nil {
		return nil, fmt.Errorf("read captured frame: %w", err)
	}
	return data, nil
}
