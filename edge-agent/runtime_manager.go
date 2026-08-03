package main

import (
	"bufio"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strings"
	"sync"
	"time"
)

const runtimeMetadataFile = "runtime.json"

// RuntimeInstallSpec is the immutable runtime contract delivered by the backend.
// RequirementsLock must contain fully resolved versions. RequirementsSHA256 is
// mandatory so the edge never installs a lock file that was modified in transit.
type RuntimeInstallSpec struct {
	RuntimeHash        string `json:"runtime_hash"`
	PythonVersion      string `json:"python_version"`
	RequirementsLock   string `json:"requirements_lock"`
	RequirementsSHA256 string `json:"requirements_sha256"`
	IndexURL           string `json:"index_url,omitempty"`
}

type RuntimeMetadata struct {
	RuntimeHash   string    `json:"runtime_hash"`
	PythonVersion string    `json:"python_version"`
	Status        string    `json:"status"`
	InstalledAt   time.Time `json:"installed_at"`
	LastUsedAt    time.Time `json:"last_used_at"`
}

type RuntimeProgress struct {
	Status   string `json:"status"`
	Progress int    `json:"progress"`
	Message  string `json:"message,omitempty"`
}

type RuntimeManager struct {
	root       string
	python     string
	version    string
	allowedURL string
	mu         sync.Mutex
}

func NewRuntimeManager(root, python, version, allowedIndexURL string) *RuntimeManager {
	return &RuntimeManager{
		root:       filepath.Clean(root),
		python:     python,
		version:    version,
		allowedURL: strings.TrimSuffix(strings.TrimSpace(allowedIndexURL), "/"),
	}
}

// resolveIndexURL picks the pip --index-url to actually use. ai-service's
// RuntimeLock has no per-deployment concept of "which index URL is
// reachable from this particular Edge" — that's edge-local knowledge (an
// Edge with no public internet needs its own configured internal index; one
// that does have internet needs none at all, falling back to public PyPI).
// specIndexURL (currently never set by ai-service) is only an optional
// override — the edge's own PACKAGE_INDEX_URL (allowedURL) is the real
// default whenever the caller didn't specify one.
func resolveIndexURL(specIndexURL, allowedURL string) string {
	if specIndexURL != "" {
		return specIndexURL
	}
	return allowedURL
}

func (m *RuntimeManager) Prepare(
	ctx context.Context,
	spec RuntimeInstallSpec,
	report func(RuntimeProgress),
) error {
	m.mu.Lock()
	defer m.mu.Unlock()

	if report == nil {
		report = func(RuntimeProgress) {}
	}
	runtimeID, err := safeRuntimeID(spec.RuntimeHash)
	if err != nil {
		return err
	}
	if err := verifyLock(spec.RequirementsLock, spec.RequirementsSHA256); err != nil {
		return err
	}
	if spec.PythonVersion != "" && spec.PythonVersion != m.version {
		return fmt.Errorf("Python %s is not supported by this edge (has %s)", spec.PythonVersion, m.version)
	}
	if spec.IndexURL != "" && strings.TrimSuffix(spec.IndexURL, "/") != m.allowedURL {
		return fmt.Errorf("package index is not allowed")
	}
	effectiveIndexURL := resolveIndexURL(spec.IndexURL, m.allowedURL)

	target := filepath.Join(m.root, runtimeID)
	if metadata, err := readRuntimeMetadata(target); err == nil && metadata.Status == "ready" {
		metadata.LastUsedAt = time.Now().UTC()
		_ = writeRuntimeMetadata(target, metadata)
		report(RuntimeProgress{Status: "ready", Progress: 100, Message: "runtime cache reused"})
		return nil
	}

	staging := target + ".staging"
	if err := os.RemoveAll(staging); err != nil {
		return fmt.Errorf("clean runtime staging directory: %w", err)
	}
	if err := os.MkdirAll(staging, 0750); err != nil {
		return fmt.Errorf("create runtime staging directory: %w", err)
	}
	defer os.RemoveAll(staging)

	lockPath := filepath.Join(staging, "requirements.lock")
	if err := os.WriteFile(lockPath, []byte(spec.RequirementsLock), 0600); err != nil {
		return fmt.Errorf("write requirements lock: %w", err)
	}

	report(RuntimeProgress{Status: "installing", Progress: 10, Message: "creating Python environment"})
	if err := runCommand(ctx, m.python, "-m", "venv", filepath.Join(staging, "venv")); err != nil {
		return fmt.Errorf("create Python environment: %w", err)
	}

	// Best-effort: a venv's own bundled pip comes from Python's vendored
	// ensurepip, frozen at whatever version shipped with the OS image (e.g.
	// Ubuntu 20.04 ships pip 20.0.2, released before PEP 600 perennial
	// manylinux tags existed -- it silently treats every manylinux_2_24+/
	// manylinux_2_28+ wheel as "no matching distribution", which is most
	// current releases of anything with compiled extensions). Upgrading pip
	// itself is not fatal if it fails (e.g. no "pip" entry in this edge's
	// configured index) -- the locked-package install below will surface
	// a real, actionable error either way.
	if effectiveIndexURL != "" {
		upgradeArgs := []string{"-m", "pip", "install", "--disable-pip-version-check", "--no-input", "--upgrade", "pip"}
		upgradeArgs = append(upgradeArgs, "--index-url", effectiveIndexURL)
		if host := indexURLHost(effectiveIndexURL); host != "" {
			upgradeArgs = append(upgradeArgs, "--trusted-host", host)
		}
		_ = runCommand(ctx, venvPython(staging), upgradeArgs...)
	}

	report(RuntimeProgress{Status: "installing", Progress: 30, Message: "installing locked packages"})
	// --pre: vendor-published wheels for accelerator hardware (e.g. NVIDIA's
	// own Jetson torch builds, versioned like "2.1.0a0+<gitsha>.nv23.06")
	// are pre-release version strings by PEP 440's rules. pip's resolver
	// excludes pre-releases by default even when a package that's actually
	// installed and exactly satisfies a numeric constraint (e.g.
	// "torch>=1.8.0") is the only candidate available -- without --pre, a
	// transitive dependency merely requiring "torch>=X" fails to resolve
	// even though the locked, already-verified torch build clears X.
	pipArgs := []string{"-m", "pip", "install", "--disable-pip-version-check", "--no-input", "--pre"}
	// --require-hashes only when the lock actually carries per-package
	// hashes: ai-service's current RuntimeLock (workflow deployments) pins
	// exact versions but has no per-package hash field yet, so a lock
	// rendered from it can't satisfy pip's all-or-nothing hash requirement.
	// Version-pinned-but-unhashed installs are still reproducible by
	// version; hash pinning stays enforced wherever the lock does supply it.
	if lockHasHashes(spec.RequirementsLock) {
		pipArgs = append(pipArgs, "--require-hashes")
	}
	if effectiveIndexURL != "" {
		pipArgs = append(pipArgs, "--index-url", effectiveIndexURL)
		// Internal deployments (RTSP-style local gateways, self-signed certs
		// on private IPs) are reached the same way this repo's own tooling
		// already reaches them elsewhere (curl -k) — pip has no blanket
		// "insecure" flag, only a scoped --trusted-host allowlist for the
		// exact index host, which keeps this narrow rather than disabling
		// TLS verification for every host pip might touch.
		if host := indexURLHost(effectiveIndexURL); host != "" {
			pipArgs = append(pipArgs, "--trusted-host", host)
		}
	}
	pipArgs = append(pipArgs, "-r", lockPath)

	total := countLockPackages(spec.RequirementsLock)
	installed := 0
	onLine := func(line string) {
		m := pipCollectingRe.FindStringSubmatch(line)
		if m == nil {
			return
		}
		installed++
		progress := 30
		if total > 0 {
			progress = 30 + int(float64(installed)/float64(total)*55.0)
			if progress > 85 {
				progress = 85
			}
		}
		report(RuntimeProgress{
			Status:   "installing",
			Progress: progress,
			Message:  fmt.Sprintf("installing package %d/%d: %s", installed, total, m[1]),
		})
	}
	if err := runCommandStreaming(ctx, onLine, venvPython(staging), pipArgs...); err != nil {
		return fmt.Errorf("install locked packages: %w", err)
	}

	report(RuntimeProgress{Status: "verifying", Progress: 90, Message: "verifying runtime"})
	if err := runCommand(ctx, venvPython(staging), "-m", "pip", "check"); err != nil {
		return fmt.Errorf("verify Python environment: %w", err)
	}

	now := time.Now().UTC()
	metadata := RuntimeMetadata{
		RuntimeHash: spec.RuntimeHash, PythonVersion: spec.PythonVersion,
		Status: "ready", InstalledAt: now, LastUsedAt: now,
	}
	if err := writeRuntimeMetadata(staging, metadata); err != nil {
		return err
	}
	if err := os.RemoveAll(target); err != nil {
		return fmt.Errorf("replace old runtime: %w", err)
	}
	if err := os.Rename(staging, target); err != nil {
		return fmt.Errorf("activate runtime: %w", err)
	}
	report(RuntimeProgress{Status: "ready", Progress: 100, Message: "runtime ready"})
	return nil
}

func (m *RuntimeManager) CachedRuntimeHashes() []string {
	entries, err := os.ReadDir(m.root)
	if err != nil {
		return nil
	}
	hashes := make([]string, 0, len(entries))
	for _, entry := range entries {
		if !entry.IsDir() || strings.HasSuffix(entry.Name(), ".staging") {
			continue
		}
		metadata, err := readRuntimeMetadata(filepath.Join(m.root, entry.Name()))
		if err == nil && metadata.Status == "ready" {
			hashes = append(hashes, metadata.RuntimeHash)
		}
	}
	sort.Strings(hashes)
	return hashes
}

func (m *RuntimeManager) PythonPath(runtimeHash string) (string, error) {
	runtimeID, err := safeRuntimeID(runtimeHash)
	if err != nil {
		return "", err
	}
	target := filepath.Join(m.root, runtimeID)
	metadata, err := readRuntimeMetadata(target)
	if err != nil || metadata.Status != "ready" {
		return "", errors.New("runtime is not ready")
	}
	return venvPython(target), nil
}

func safeRuntimeID(runtimeHash string) (string, error) {
	value := strings.TrimPrefix(strings.TrimSpace(runtimeHash), "sha256:")
	if len(value) != 64 {
		return "", errors.New("runtime_hash must be a SHA-256 digest")
	}
	if _, err := hex.DecodeString(value); err != nil {
		return "", errors.New("runtime_hash must be a SHA-256 digest")
	}
	return strings.ToLower(value), nil
}

func verifyLock(content, expected string) error {
	expected = strings.TrimPrefix(strings.TrimSpace(expected), "sha256:")
	if len(expected) != 64 {
		return errors.New("requirements_sha256 must be a SHA-256 digest")
	}
	actual := sha256.Sum256([]byte(content))
	if !strings.EqualFold(hex.EncodeToString(actual[:]), expected) {
		return errors.New("requirements lock checksum mismatch")
	}
	return nil
}

// lockHasHashes reports whether every non-blank, non-comment line of a
// requirements.lock carries a pip --hash= entry — pip's --require-hashes
// mode rejects the install outright if even one dependency line lacks one,
// so this must be all-or-nothing, not "at least one."
func lockHasHashes(content string) bool {
	found := false
	for _, line := range strings.Split(content, "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		if !strings.Contains(line, "--hash=") {
			return false
		}
		found = true
	}
	return found
}

func venvPython(runtimeDir string) string {
	if runtime.GOOS == "windows" {
		return filepath.Join(runtimeDir, "venv", "Scripts", "python.exe")
	}
	return filepath.Join(runtimeDir, "venv", "bin", "python")
}

func runCommand(ctx context.Context, name string, args ...string) error {
	cmd := exec.CommandContext(ctx, name, args...)
	output, err := cmd.CombinedOutput()
	if err != nil {
		message := strings.TrimSpace(string(output))
		if len(message) > 2000 {
			message = message[len(message)-2000:]
		}
		return fmt.Errorf("%w: %s", err, message)
	}
	return nil
}

// indexURLHost extracts the host[:port] from a pip index URL, for use with
// pip's --trusted-host. Returns "" if the URL doesn't parse or has no host,
// in which case the caller simply omits --trusted-host.
func indexURLHost(indexURL string) string {
	parsed, err := url.Parse(indexURL)
	if err != nil {
		return ""
	}
	return parsed.Host
}

// countLockPackages counts requirement lines in a requirements.lock — one
// package per non-blank, non-comment line (mirrors the line classification
// lockHasHashes already uses; ai-service's lock renderer never emits
// continuation lines, see edge-agent's translateRuntimeLock).
func countLockPackages(content string) int {
	count := 0
	for _, line := range strings.Split(content, "\n") {
		line = strings.TrimSpace(line)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		count++
	}
	return count
}

// pipCollectingRe matches pip's own "Collecting <name>..." line, printed
// once per requirement as it starts resolving/downloading it. This only
// gives one event per package (not per download chunk), which is exactly
// the milestone-rate granularity already proven reliable for the
// deployment status WebSocket, unlike per-batch training progress.
var pipCollectingRe = regexp.MustCompile(`^Collecting\s+(\S+)`)

// runCommandStreaming runs name with args, invoking onLine for each line of
// combined stdout+stderr as it is produced (unlike runCommand, which only
// returns output after the process exits). Output is still buffered for the
// error message on failure, identically to runCommand.
func runCommandStreaming(ctx context.Context, onLine func(line string), name string, args ...string) error {
	cmd := exec.CommandContext(ctx, name, args...)
	pr, pw := io.Pipe()
	cmd.Stdout = pw
	cmd.Stderr = pw

	var buf strings.Builder
	done := make(chan struct{})
	go func() {
		defer close(done)
		scanner := bufio.NewScanner(pr)
		scanner.Buffer(make([]byte, 0, 64*1024), 1024*1024)
		for scanner.Scan() {
			line := scanner.Text()
			buf.WriteString(line)
			buf.WriteByte('\n')
			if onLine != nil {
				onLine(line)
			}
		}
	}()

	err := cmd.Start()
	if err == nil {
		err = cmd.Wait()
	}
	_ = pw.Close()
	<-done

	if err != nil {
		message := strings.TrimSpace(buf.String())
		if len(message) > 2000 {
			message = message[len(message)-2000:]
		}
		return fmt.Errorf("%w: %s", err, message)
	}
	return nil
}

func readRuntimeMetadata(runtimeDir string) (RuntimeMetadata, error) {
	var metadata RuntimeMetadata
	data, err := os.ReadFile(filepath.Join(runtimeDir, runtimeMetadataFile))
	if err != nil {
		return metadata, err
	}
	err = json.Unmarshal(data, &metadata)
	return metadata, err
}

func writeRuntimeMetadata(runtimeDir string, metadata RuntimeMetadata) error {
	data, err := json.MarshalIndent(metadata, "", "  ")
	if err != nil {
		return err
	}
	if err := os.WriteFile(filepath.Join(runtimeDir, runtimeMetadataFile), data, 0600); err != nil {
		return fmt.Errorf("write runtime metadata: %w", err)
	}
	return nil
}
