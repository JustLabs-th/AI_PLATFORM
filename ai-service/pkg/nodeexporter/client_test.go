package nodeexporter

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// Trimmed from a real node-exporter 1.10.2 response (jm-agent, 2026-10-07).
const body = `# HELP node_memory_MemAvailable_bytes Memory information field MemAvailable_bytes.
# TYPE node_memory_MemAvailable_bytes gauge
node_memory_MemAvailable_bytes 7.084224512e+09
node_memory_MemTotal_bytes 7.763406848e+09
node_filesystem_size_bytes{device="/dev/mapper/ubuntu--vg-ubuntu--lv",device_error="",fstype="ext4",mountpoint="/"} 1.05089261568e+11
node_filesystem_avail_bytes{device="/dev/mapper/ubuntu--vg-ubuntu--lv",device_error="",fstype="ext4",mountpoint="/"} 8.0e+10
node_filesystem_size_bytes{device="/dev/sda2",device_error="",fstype="ext4",mountpoint="/boot"} 2.0e+09
node_cpu_seconds_total{cpu="0",mode="idle"} 900
node_cpu_seconds_total{cpu="0",mode="user"} 100
node_cpu_seconds_total{cpu="1",mode="idle"} 800
node_cpu_seconds_total{cpu="1",mode="system"} 200
node_boot_time_seconds 1.7e+09
node_time_seconds 1.7000864e+09
node_weird{label="a,b=\"c\"",mountpoint="/"} 5
`

func TestParseRealShapedResponse(t *testing.T) {
	s, err := Parse(strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	if s.MemTotalBytes != 7763406848 || s.MemAvailableBytes != 7084224512 {
		t.Fatalf("memory = %+v", s)
	}
	if s.RootSizeBytes != 105089261568 || s.RootAvailBytes != 8e10 {
		t.Fatalf("root fs (not /boot) = %+v", s)
	}
	if s.CPUCount != 2 || s.CPUIdleSeconds != 1700 || s.CPUTotalSeconds != 2000 {
		t.Fatalf("cpu = %+v", s)
	}
	if s.TimeSeconds-s.BootTimeSeconds != 86400 {
		t.Fatalf("uptime = %v", s.TimeSeconds-s.BootTimeSeconds)
	}
}

func TestParseRejectsResponseWithoutMemory(t *testing.T) {
	if _, err := Parse(strings.NewReader("node_load1 0.1\n")); err == nil {
		t.Fatal("accepted a response with no memory metrics")
	}
}

func TestScrapeSendsBasicAuthAndReportsStatus(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		u, p, ok := r.BasicAuth()
		if !ok || u != "tianyan" || p != "pw" || r.URL.Path != "/metrics" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		_, _ = w.Write([]byte(body))
	}))
	defer srv.Close()
	addr := strings.TrimPrefix(srv.URL, "http://")

	good, _ := New("tianyan", "pw")
	if s, err := good.Scrape(context.Background(), addr); err != nil || s.MemTotalBytes == 0 {
		t.Fatalf("scrape = %+v, %v", s, err)
	}
	bad, _ := New("tianyan", "wrong")
	_, err := bad.Scrape(context.Background(), addr)
	if err == nil || !strings.Contains(err.Error(), "HTTP 401") || strings.Contains(err.Error(), "wrong") {
		t.Fatalf("err = %v", err)
	}
	if _, err := New("tianyan", ""); err == nil {
		t.Fatal("empty password accepted")
	}
}
