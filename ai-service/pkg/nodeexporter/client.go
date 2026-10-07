// Package nodeexporter scrapes a Prometheus node-exporter /metrics endpoint
// (basic auth) and extracts the handful of host numbers the platform shows.
// No Prometheus server is involved.
package nodeexporter

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"
)

const maxBody = 8 << 20

// Sample is one scrape's worth of host numbers. Zero-valued fields were absent.
type Sample struct {
	MemTotalBytes     float64
	MemAvailableBytes float64
	RootSizeBytes     float64
	RootAvailBytes    float64
	CPUIdleSeconds    float64 // sum over CPUs of mode="idle"
	CPUTotalSeconds   float64 // sum over CPUs of every mode
	CPUCount          int
	BootTimeSeconds   float64
	TimeSeconds       float64
}

type Client struct {
	user, password string
	http           *http.Client
}

func New(user, password string) (*Client, error) {
	if user == "" || password == "" {
		return nil, errors.New("nodeexporter: user and password are required")
	}
	return &Client{user: user, password: password, http: &http.Client{Timeout: 3 * time.Second}}, nil
}

// Scrape fetches http://addr/metrics. addr is host:port and must already be
// validated by the caller against its allowlist.
func (c *Client) Scrape(ctx context.Context, addr string) (*Sample, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "http://"+addr+"/metrics", nil)
	if err != nil {
		return nil, err
	}
	req.SetBasicAuth(c.user, c.password)
	resp, err := c.http.Do(req)
	if err != nil {
		return nil, fmt.Errorf("node-exporter %s: unreachable", addr)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, maxBody))
		return nil, fmt.Errorf("node-exporter %s: HTTP %d", addr, resp.StatusCode)
	}
	return Parse(io.LimitReader(resp.Body, maxBody))
}

// Parse reads the Prometheus text exposition format, keeping only the
// metrics in Sample.
func Parse(r io.Reader) (*Sample, error) {
	s := &Sample{}
	cpus := map[string]bool{}
	sc := bufio.NewScanner(r)
	sc.Buffer(make([]byte, 64*1024), 1024*1024)
	for sc.Scan() {
		line := sc.Text()
		if line == "" || line[0] == '#' {
			continue
		}
		name, labels, value, ok := splitLine(line)
		if !ok {
			continue
		}
		switch name {
		case "node_memory_MemTotal_bytes":
			s.MemTotalBytes = value
		case "node_memory_MemAvailable_bytes":
			s.MemAvailableBytes = value
		case "node_filesystem_size_bytes":
			if labels["mountpoint"] == "/" {
				s.RootSizeBytes = value
			}
		case "node_filesystem_avail_bytes":
			if labels["mountpoint"] == "/" {
				s.RootAvailBytes = value
			}
		case "node_cpu_seconds_total":
			cpus[labels["cpu"]] = true
			s.CPUTotalSeconds += value
			if labels["mode"] == "idle" {
				s.CPUIdleSeconds += value
			}
		case "node_boot_time_seconds":
			s.BootTimeSeconds = value
		case "node_time_seconds":
			s.TimeSeconds = value
		}
	}
	if err := sc.Err(); err != nil {
		return nil, err
	}
	s.CPUCount = len(cpus)
	if s.MemTotalBytes == 0 {
		return nil, errors.New("node-exporter: no memory metrics in response")
	}
	return s, nil
}

// splitLine parses `name{k="v",...} value [timestamp]`.
func splitLine(line string) (string, map[string]string, float64, bool) {
	var name, rest string
	labels := map[string]string{}
	if i := strings.IndexByte(line, '{'); i >= 0 {
		j := strings.LastIndexByte(line, '}')
		if j < i {
			return "", nil, 0, false
		}
		name, rest = line[:i], strings.TrimSpace(line[j+1:])
		for _, pair := range splitLabels(line[i+1 : j]) {
			if k, v, ok := strings.Cut(pair, "="); ok {
				if uq, err := strconv.Unquote(v); err == nil {
					labels[strings.TrimSpace(k)] = uq
				}
			}
		}
	} else {
		var ok bool
		name, rest, ok = strings.Cut(line, " ")
		if !ok {
			return "", nil, 0, false
		}
	}
	fields := strings.Fields(rest)
	if len(fields) == 0 {
		return "", nil, 0, false
	}
	v, err := strconv.ParseFloat(fields[0], 64)
	if err != nil {
		return "", nil, 0, false
	}
	return name, labels, v, true
}

// splitLabels splits on commas outside quoted values.
func splitLabels(s string) []string {
	var out []string
	inQuote, escaped, start := false, false, 0
	for i := 0; i < len(s); i++ {
		switch {
		case escaped:
			escaped = false
		case s[i] == '\\':
			escaped = true
		case s[i] == '"':
			inQuote = !inQuote
		case s[i] == ',' && !inQuote:
			out = append(out, s[start:i])
			start = i + 1
		}
	}
	if start < len(s) {
		out = append(out, s[start:])
	}
	return out
}
