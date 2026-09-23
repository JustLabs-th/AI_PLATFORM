package main

import (
	"fmt"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

type CameraConfig struct {
	Key        string            `json:"key"`
	SourceType string            `json:"source_type,omitempty"` // rtsp | gige_mvs
	RtspURL    string            `json:"rtsp_url,omitempty"`
	GigE       *GigECameraConfig `json:"gige,omitempty"`
}

// GigEDevice is the non-secret identity returned by MVS discovery. GigE Vision
// has no discovery credentials; image controls are configured directly on the
// camera via the MVS GUI. Discovery runs in the native ai-edge-ingest-manager
// process (one owner of the camera handle) — see IngestManager.MVSDiscover.
type GigEDevice struct {
	Model        string `json:"model"`
	DeviceIP     string `json:"device_ip"`
	SerialNumber string `json:"serial_number"`
	NICIP        string `json:"nic_ip"`
}

// GigECameraConfig is deliberately local to the Edge. It identifies a
// physically-connected MVS camera and stores the desired image controls that
// the native runtime applies. The workflow continues to refer to
// CameraConfig.Key, regardless of the source transport.
type GigECameraConfig struct {
	DeviceIP         string  `json:"device_ip"`
	SerialNumber     string  `json:"serial_number"`
	Model            string  `json:"model,omitempty"`
	NICIP            string  `json:"nic_ip,omitempty"`
	ExposureUS       float64 `json:"exposure_us,omitempty"`
	GainDB           float64 `json:"gain_db,omitempty"`
	AutoExposure     bool    `json:"auto_exposure,omitempty"`
	AutoWhiteBalance bool    `json:"auto_white_balance,omitempty"`
	FrameRate        float64 `json:"frame_rate,omitempty"`
	PixelFormat      string  `json:"pixel_format,omitempty"`
	ReverseX         bool    `json:"reverse_x,omitempty"`
	ReverseY         bool    `json:"reverse_y,omitempty"`
	OffsetX          int     `json:"offset_x,omitempty"`
	OffsetY          int     `json:"offset_y,omitempty"`
	Width            int     `json:"width,omitempty"`
	Height           int     `json:"height,omitempty"`
	// Crop* is the authoring representation of the sensor ROI: a rectangle in
	// normalized [0,1] sensor coordinates that the operator draws on the live
	// preview. The Edge resolves it against the camera's WidthMax/HeightMax and
	// alignment increment at apply time, so it stays correct regardless of the
	// sensor's native resolution. CropW/CropH <= 0 means "full sensor".
	CropX float64 `json:"crop_x,omitempty"`
	CropY float64 `json:"crop_y,omitempty"`
	CropW float64 `json:"crop_w,omitempty"`
	CropH float64 `json:"crop_h,omitempty"`
}

func (c CameraConfig) sourceType() string {
	if c.SourceType == "gige_mvs" {
		return c.SourceType
	}
	return "rtsp"
}

func validateCameraConfigs(cameras []CameraConfig) error {
	seen := make(map[string]struct{}, len(cameras))
	for _, camera := range cameras {
		key := strings.TrimSpace(camera.Key)
		if key == "" {
			return fmt.Errorf("camera key is required")
		}
		lower := strings.ToLower(key)
		if _, exists := seen[lower]; exists {
			return fmt.Errorf("camera key %q is duplicated", key)
		}
		seen[lower] = struct{}{}
		switch camera.sourceType() {
		case "rtsp":
			if strings.TrimSpace(camera.RtspURL) == "" {
				return fmt.Errorf("camera %q needs an RTSP URL", key)
			}
		case "gige_mvs":
			if camera.GigE == nil || strings.TrimSpace(camera.GigE.SerialNumber) == "" || strings.TrimSpace(camera.GigE.DeviceIP) == "" {
				return fmt.Errorf("GigE camera %q needs a discovered serial number and IP", key)
			}
		}
	}
	return nil
}

type CameraStatus struct {
	CameraKey   string     `json:"camera_key"`
	RtspURL     string     `json:"-"`      // local secret/config; never sent in heartbeat
	Status      string     `json:"status"` // connected | no_signal | streaming | stalled | reconnecting
	LatencyMS   float64    `json:"latency_ms,omitempty"`
	LastFrameAt *time.Time `json:"last_frame_at,omitempty"`
	LastError   string     `json:"last_error,omitempty"`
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
			if cam.sourceType() == "gige_mvs" {
				// MVS discovery is intentionally performed on demand from the
				// protected local UI, rather than on every heartbeat: it uses a
				// broadcast and may take seconds on a busy camera LAN. The GigE
				// Discovery stays on-demand because it broadcasts on the camera
				// LAN and may take seconds. Native ingest resolves this identity.
				out[index] = CameraStatus{CameraKey: cam.Key, Status: "configured"}
				return
			}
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
	return overlayIngestStatus(out)
}

// overlayIngestStatus replaces the crude TCP-reachability check above with the
// real per-camera pipeline health from the native single-ingest v2 process,
// when it is running. dialRTSP only proves the RTSP port accepts a
// connection — it stayed "connected" for three days straight on a camera
// whose actual GStreamer pipeline was wedged and delivering zero frames,
// which is exactly the gap this closes: the backend gets streaming/stalled/
// reconnecting instead of a TCP check that can't see past the handshake.
func overlayIngestStatus(cameras []CameraStatus) []CameraStatus {
	if gIngestManager == nil {
		return cameras
	}
	ingestCameras, _, _ := gIngestManager.Snapshot()
	byKey := make(map[string]IngestCameraStatus, len(ingestCameras))
	for _, ic := range ingestCameras {
		byKey[ic.CameraKey] = ic
	}
	for i := range cameras {
		ic, ok := byKey[cameras[i].CameraKey]
		if !ok {
			continue
		}
		cameras[i].Status = ingestStateToHeartbeatStatus(ic.State)
		cameras[i].LastError = ic.LastError
		if ic.LastFrameAt != nil {
			cameras[i].LastFrameAt = ic.LastFrameAt
		}
	}
	return cameras
}

func ingestStateToHeartbeatStatus(state string) string {
	switch state {
	case "streaming", "stalled", "reconnecting", "connecting":
		return state
	default: // unbound|down|""
		return "no_signal"
	}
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
