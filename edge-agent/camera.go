package main

import (
	"net"
	"net/url"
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
