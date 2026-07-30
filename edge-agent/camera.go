package main

import (
	"fmt"
	"net"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"time"
)

type CameraConfig struct {
	Key     string `json:"key"`
	RtspURL string `json:"rtsp_url"`
}

type CameraStatus struct {
	CameraKey string `json:"camera_key"`
	RtspURL   string `json:"rtsp_url"`
	Status    string `json:"status"` // ok | disconnected
}

// CheckCameras pings each camera's host:port via TCP.
// RTSP URLs (rtsp://host:554/path) are resolved to host:port for a quick
// connectivity check without requiring an RTSP library.
func CheckCameras(cameras []CameraConfig) []CameraStatus {
	out := make([]CameraStatus, 0, len(cameras))
	for _, cam := range cameras {
		status := "disconnected"
		if dialRTSP(cam.RtspURL) {
			status = "ok"
		}
		out = append(out, CameraStatus{
			CameraKey: cam.Key,
			RtspURL:   cam.RtspURL,
			Status:    status,
		})
	}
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
