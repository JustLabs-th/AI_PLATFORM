package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"runtime"
	"strings"
	"testing"
)

func TestSafeRuntimeID(t *testing.T) {
	hash := "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	got, err := safeRuntimeID("sha256:" + hash)
	if err != nil {
		t.Fatalf("safeRuntimeID returned error: %v", err)
	}
	if got != hash {
		t.Fatalf("safeRuntimeID = %q, want %q", got, hash)
	}

	if _, err := safeRuntimeID("../../etc"); err == nil {
		t.Fatal("safeRuntimeID accepted unsafe path")
	}
}

func TestVerifyLock(t *testing.T) {
	content := "numpy==2.4.1 --hash=sha256:abc\n"
	sum := sha256.Sum256([]byte(content))
	checksum := hex.EncodeToString(sum[:])

	if err := verifyLock(content, "sha256:"+checksum); err != nil {
		t.Fatalf("verifyLock returned error: %v", err)
	}
	if err := verifyLock(content+"changed", checksum); err == nil {
		t.Fatal("verifyLock accepted modified content")
	}
}

func TestResolveIndexURL_FallsBackToAllowedURLWhenSpecEmpty(t *testing.T) {
	// Regression: ai-service never sets RuntimeInstallSpec.IndexURL today,
	// so an edge's own configured PACKAGE_INDEX_URL (m.allowedURL) used to
	// be silently ignored — pip always fell through to public PyPI even
	// when an Edge had no internet access at all and an internal index was
	// configured specifically for this.
	if got := resolveIndexURL("", "https://ai-service.local/v1/pip/simple/"); got != "https://ai-service.local/v1/pip/simple/" {
		t.Fatalf("expected fallback to allowedURL, got %q", got)
	}
}

func TestResolveIndexURL_PrefersExplicitSpecValue(t *testing.T) {
	if got := resolveIndexURL("https://explicit.example/simple/", "https://ai-service.local/v1/pip/simple/"); got != "https://explicit.example/simple/" {
		t.Fatalf("expected explicit spec.IndexURL to win, got %q", got)
	}
}

func TestResolveIndexURL_EmptyWhenNeitherConfigured(t *testing.T) {
	if got := resolveIndexURL("", ""); got != "" {
		t.Fatalf("expected empty (public PyPI, no --index-url), got %q", got)
	}
}

func TestIndexURLHost(t *testing.T) {
	cases := map[string]string{
		"https://192.168.89.15/api/ai/v1/pip/simple/": "192.168.89.15",
		"http://ai-service.local:8080/v1/pip/simple/":  "ai-service.local:8080",
		"not a url \x7f":                                "",
		"":                                              "",
	}
	for input, want := range cases {
		if got := indexURLHost(input); got != want {
			t.Errorf("indexURLHost(%q) = %q, want %q", input, got, want)
		}
	}
}

func TestCountLockPackages(t *testing.T) {
	lock := "# generated lock\n\nnumpy==2.4.1\nopencv-python-headless>=4.8,<5\n\n# comment\nPillow==10.0.0\n"
	if got := countLockPackages(lock); got != 3 {
		t.Fatalf("countLockPackages = %d, want 3", got)
	}
	if got := countLockPackages(""); got != 0 {
		t.Fatalf("countLockPackages(empty) = %d, want 0", got)
	}
}

func TestPipCollectingRe(t *testing.T) {
	cases := map[string]string{
		"Collecting numpy==2.4.1":                    "numpy==2.4.1",
		"Collecting opencv-python-headless (>=4.8)":  "opencv-python-headless",
		"  Downloading numpy-2.4.1-cp312-none.whl":   "",
		"Using cached Pillow-10.0.0-py3-none-any.whl": "",
	}
	for line, want := range cases {
		m := pipCollectingRe.FindStringSubmatch(line)
		if want == "" {
			if m != nil {
				t.Errorf("pipCollectingRe unexpectedly matched %q -> %v", line, m)
			}
			continue
		}
		if m == nil {
			t.Errorf("pipCollectingRe did not match %q", line)
			continue
		}
		if m[1] != want {
			t.Errorf("pipCollectingRe(%q) = %q, want %q", line, m[1], want)
		}
	}
}

func TestRunCommandStreaming_InvokesOnLineAndSucceeds(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("uses a POSIX shell command")
	}
	var lines []string
	err := runCommandStreaming(context.Background(), func(line string) {
		lines = append(lines, line)
	}, "sh", "-c", "echo Collecting numpy==2.4.1; echo Collecting Pillow==10.0.0")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(lines) != 2 {
		t.Fatalf("expected 2 streamed lines, got %d: %v", len(lines), lines)
	}
}

func TestRunCommandStreaming_ReturnsOutputOnFailure(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("uses a POSIX shell command")
	}
	err := runCommandStreaming(context.Background(), nil, "sh", "-c", "echo boom 1>&2; exit 1")
	if err == nil {
		t.Fatal("expected error")
	}
	if !strings.Contains(err.Error(), "boom") {
		t.Fatalf("expected error to include captured output, got: %v", err)
	}
}
