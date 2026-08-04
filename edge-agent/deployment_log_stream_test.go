package main

import (
	"strings"
	"testing"
)

func TestSanitizeDeploymentLogRedactsCredentials(t *testing.T) {
	got := sanitizeDeploymentLog("open rtsp://camera-user:secret@10.0.0.2/live Authorization: Bearer abc.def.ghi")
	if strings.Contains(got, "camera-user") || strings.Contains(got, "secret") || strings.Contains(got, "abc.def.ghi") {
		t.Fatalf("credential leaked: %s", got)
	}
	if !strings.Contains(got, "rtsp://***:***@") || !strings.Contains(got, "Bearer ***") {
		t.Fatalf("missing redaction marker: %s", got)
	}
}

func TestLineForwardWriterSplitsProcessOutput(t *testing.T) {
	var lines []string
	w := &lineForwardWriter{callback: func(line string) { lines = append(lines, line) }}
	_, _ = w.Write([]byte("first\nsec"))
	_, _ = w.Write([]byte("ond\nthird"))
	w.Flush()
	if strings.Join(lines, "|") != "first|second|third" {
		t.Fatalf("unexpected lines: %v", lines)
	}
}
