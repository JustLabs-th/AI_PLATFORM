package main

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"os"
	"os/exec"
	"sort"
	"strings"
	"sync"
	"time"
)

// Phase 1 of the single-ingest v2 migration: the Go side of the Edge-owned
// camera pipeline manager. One native ai-edge-ingest-manager process holds
// every upstream RTSP session; this supervisor keeps it running, feeds it the
// deduplicated camera set derived from the singleIngestCoordinator topology,
// and folds its per-camera stats into heartbeat state.
//
// Secrets: RTSP URIs travel exclusively over the child's stdin pipe. They are
// never part of IngestCameraStatus, never logged, and never written to disk.

// ingestCameraBinding is the desired state for one upstream camera session.
type ingestCameraBinding struct {
	CameraKey string
	URI       string // secret — stdin-only, excluded from every status struct
	LatencyMS int
	SourceID  int
}

// IngestCameraStatus is the operator-visible health of one ingest source.
// It deliberately has no URI field: everything here flows into heartbeat.
type IngestCameraStatus struct {
	CameraKey      string     `json:"camera_key"`
	SourceID       int        `json:"source_id"`
	State          string     `json:"state"` // connecting|streaming|stalled|reconnecting|unbound|down
	Codec          string     `json:"codec,omitempty"`
	FPS            float64    `json:"fps"`
	KBps           float64    `json:"kbps"`
	Reconnects     int        `json:"reconnects"`
	LastFrameAt    *time.Time `json:"last_frame_at,omitempty"`
	LastError      string     `json:"last_error,omitempty"`
}

// desiredIngestCameras resolves the coordinator topology against this Edge's
// local camera bindings. Cameras referenced by a Workflow but not configured
// locally come back as unbound keys — surfaced in health, never fatal.
func desiredIngestCameras(cfg *Config, topology EdgeIngestTopology) (map[string]ingestCameraBinding, []string) {
	urls := make(map[string]string, len(cfg.Cameras))
	for _, camera := range cfg.Cameras {
		urls[camera.Key] = camera.RtspURL
	}
	// One camera may be referenced by branches with different latency
	// requirements; a single upstream session must satisfy the strictest
	// consumer, so take the maximum.
	latency := map[string]int{}
	for _, branch := range topology.Branches {
		for _, source := range branch.Sources {
			if source.LatencyMS > latency[source.CameraKey] {
				latency[source.CameraKey] = source.LatencyMS
			}
		}
	}

	desired := make(map[string]ingestCameraBinding, len(topology.Sources))
	var unbound []string
	for _, source := range topology.Sources {
		uri := urls[source.CameraKey]
		if uri == "" {
			unbound = append(unbound, source.CameraKey)
			continue
		}
		latencyMS := latency[source.CameraKey]
		if latencyMS <= 0 {
			latencyMS = 200
		}
		desired[source.CameraKey] = ingestCameraBinding{
			CameraKey: source.CameraKey, URI: uri, LatencyMS: latencyMS, SourceID: source.SourceID,
		}
	}
	sort.Strings(unbound)
	return desired, unbound
}

// diffIngestCameras computes the control ops that move the native process
// from applied to desired. A changed URI or latency is an add (the native
// side replaces that source in place); a changed SourceID alone is also an
// add but the native side treats it as metadata and does not reconnect.
func diffIngestCameras(applied, desired map[string]ingestCameraBinding) (adds []ingestCameraBinding, removes []string) {
	for key, binding := range desired {
		if current, ok := applied[key]; !ok || current != binding {
			adds = append(adds, binding)
		}
	}
	for key := range applied {
		if _, ok := desired[key]; !ok {
			removes = append(removes, key)
		}
	}
	sort.Slice(adds, func(i, j int) bool { return adds[i].CameraKey < adds[j].CameraKey })
	sort.Strings(removes)
	return adds, removes
}

type ingestControlOp struct {
	Op           string   `json:"op"`
	CameraKey    string   `json:"camera_key,omitempty"`
	URI          string   `json:"uri,omitempty"`
	LatencyMS    int      `json:"latency_ms,omitempty"`
	SourceID     int      `json:"source_id,omitempty"`
	DeploymentID string   `json:"deployment_id,omitempty"`
	Cameras      []string `json:"cameras,omitempty"`
}

// desiredIngestBranches maps each active deployment to the sorted camera
// keys it consumes, restricted to cameras actually bound on this Edge.
func desiredIngestBranches(topology EdgeIngestTopology, bound map[string]ingestCameraBinding) map[string][]string {
	desired := make(map[string][]string, len(topology.Branches))
	for _, branch := range topology.Branches {
		var keys []string
		for _, source := range branch.Sources {
			if _, ok := bound[source.CameraKey]; ok {
				keys = append(keys, source.CameraKey)
			}
		}
		if len(keys) == 0 {
			continue
		}
		sort.Strings(keys)
		desired[branch.Deployment.DeploymentID] = keys
	}
	return desired
}

// diffIngestBranches: a changed camera set is an add (the native side
// replaces the branch's legs atomically on re-add).
func diffIngestBranches(applied, desired map[string][]string) (adds []ingestControlOp, removes []string) {
	for deploymentID, cameras := range desired {
		current, ok := applied[deploymentID]
		if ok && len(current) == len(cameras) {
			same := true
			for i := range cameras {
				if current[i] != cameras[i] {
					same = false
					break
				}
			}
			if same {
				continue
			}
		}
		adds = append(adds, ingestControlOp{Op: "add_branch", DeploymentID: deploymentID, Cameras: cameras})
	}
	for deploymentID := range applied {
		if _, ok := desired[deploymentID]; !ok {
			removes = append(removes, deploymentID)
		}
	}
	sort.Slice(adds, func(i, j int) bool { return adds[i].DeploymentID < adds[j].DeploymentID })
	sort.Strings(removes)
	return adds, removes
}

// IngestBranchStatus is the operator-visible state of one Workflow branch
// inside the ingest process.
type IngestBranchStatus struct {
	DeploymentID string   `json:"deployment_id"`
	State        string   `json:"state"`
	Cameras      []string `json:"cameras"`
}

// writeIngestOps sends the diff to the native process. On any write error the
// caller must treat the whole applied set as unknown (the process is dying or
// dead) rather than assume partial application.
func writeIngestOps(w io.Writer, adds []ingestCameraBinding, removes []string) error {
	encoder := json.NewEncoder(w)
	for _, key := range removes {
		if err := encoder.Encode(ingestControlOp{Op: "remove_camera", CameraKey: key}); err != nil {
			return fmt.Errorf("write remove_camera: %w", err)
		}
	}
	for _, binding := range adds {
		op := ingestControlOp{Op: "add_camera", CameraKey: binding.CameraKey, URI: binding.URI,
			LatencyMS: binding.LatencyMS, SourceID: binding.SourceID}
		if err := encoder.Encode(op); err != nil {
			return fmt.Errorf("write add_camera: %w", err)
		}
	}
	return nil
}

// ingestStatusLine is one NDJSON line from the native process's stdout.
type ingestStatusLine struct {
	Type           string   `json:"type"`
	CameraKey      string   `json:"camera_key"`
	SourceID       int      `json:"source_id"`
	State          string   `json:"state"`
	Codec          string   `json:"codec"`
	FPS            float64  `json:"fps"`
	KBps           float64  `json:"kbps"`
	Reconnects     int      `json:"reconnects"`
	LastFrameAgeMS int64    `json:"last_frame_age_ms"`
	LastError      string   `json:"last_error"`
	Reason         string   `json:"reason"`
	DeploymentID   string   `json:"deployment_id"`
	Cameras        []string `json:"cameras"`
}

func parseIngestStatusLine(line []byte) (ingestStatusLine, bool) {
	var status ingestStatusLine
	if err := json.Unmarshal(line, &status); err != nil {
		return ingestStatusLine{}, false
	}
	switch status.Type {
	case "ready", "ingest_state", "ingest_stats", "branch_state":
		return status, true
	}
	return ingestStatusLine{}, false
}

// IngestManager supervises the native ingest process. launch, loadConfig, and
// snapshot are injectable so tests can drive the reconcile loop against a
// fake process and a local coordinator.
type IngestManager struct {
	launch     func(ctx context.Context) (stdin io.WriteCloser, stdout io.ReadCloser, wait func() error, err error)
	loadConfig func() *Config
	snapshot   func() (EdgeIngestTopology, uint64, error)

	mu       sync.Mutex
	statuses map[string]IngestCameraStatus
	branches map[string]IngestBranchStatus
	restarts int
	up       bool
}

func NewIngestManager(binary string) *IngestManager {
	return &IngestManager{
		loadConfig: func() *Config { return gConfig.Load() },
		snapshot:   gSingleIngestCoordinator.Snapshot,
		launch: func(ctx context.Context) (io.WriteCloser, io.ReadCloser, func() error, error) {
			cmd := exec.CommandContext(ctx, binary)
			// Camera ingest is LAN-only; proxy env vars reroute rtspsrc's
			// GSocketClient through an HTTP proxy and break every connect.
			// The native side also unsets these defensively, but the
			// supervisor owns the child environment.
			cmd.Env = withoutProxyEnv(os.Environ())
			stdin, err := cmd.StdinPipe()
			if err != nil {
				return nil, nil, nil, err
			}
			stdout, err := cmd.StdoutPipe()
			if err != nil {
				return nil, nil, nil, err
			}
			// stderr is the native side's redacted log channel; inherit it so
			// journald captures it alongside the agent's own logs.
			cmd.Stderr = nil
			if err := cmd.Start(); err != nil {
				return nil, nil, nil, err
			}
			return stdin, stdout, cmd.Wait, nil
		},
		statuses: map[string]IngestCameraStatus{},
		branches: map[string]IngestBranchStatus{},
	}
}

var gIngestManager *IngestManager

// Run keeps exactly one native ingest process alive until ctx is done,
// replaying the full desired camera set after every (re)launch.
func (m *IngestManager) Run(ctx context.Context) {
	backoff := time.Second
	for ctx.Err() == nil {
		err := m.runOnce(ctx)
		if ctx.Err() != nil {
			return
		}
		m.mu.Lock()
		m.up = false
		m.restarts++
		m.markAllDown()
		// The process is gone, so its branches are too; the next launch
		// replays them and fresh branch_state lines repopulate this map.
		m.branches = map[string]IngestBranchStatus{}
		m.mu.Unlock()
		m.publish()
		if err != nil {
			log.Printf("[ingest] native process exited: %v — restarting in %s", err, backoff)
		} else {
			log.Printf("[ingest] native process exited — restarting in %s", backoff)
		}
		select {
		case <-time.After(backoff):
		case <-ctx.Done():
			return
		}
		if backoff *= 2; backoff > 30*time.Second {
			backoff = 30 * time.Second
		}
	}
}

func (m *IngestManager) runOnce(ctx context.Context) error {
	procCtx, cancel := context.WithCancel(ctx)
	defer cancel()

	stdin, stdout, wait, err := m.launch(procCtx)
	if err != nil {
		return fmt.Errorf("launch: %w", err)
	}
	defer stdin.Close()

	m.mu.Lock()
	m.up = true
	m.mu.Unlock()

	readerDone := make(chan struct{})
	go func() {
		defer close(readerDone)
		scanner := bufio.NewScanner(stdout)
		scanner.Buffer(make([]byte, 0, 64<<10), 256<<10)
		for scanner.Scan() {
			status, ok := parseIngestStatusLine(scanner.Bytes())
			if !ok || status.Type == "ready" {
				continue
			}
			m.applyStatus(status)
			m.publish()
		}
	}()

	// Reconcile loop: a fresh process starts with empty applied sets, so the
	// first pass replays every desired camera and branch.
	applied := map[string]ingestCameraBinding{}
	appliedBranches := map[string][]string{}
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	encoder := json.NewEncoder(stdin)
	syncErr := func() error {
		cfg := m.loadConfig()
		topology, _, err := m.snapshot()
		if err != nil {
			// An invalid topology never tears down running cameras; keep the
			// last applied set until the coordinator is coherent again.
			log.Printf("[ingest] topology snapshot failed: %v", err)
			return nil
		}
		desired, unbound := desiredIngestCameras(cfg, topology)
		m.noteUnbound(unbound)
		adds, removes := diffIngestCameras(applied, desired)
		// Cameras must exist before branch legs can attach to their tees.
		if len(adds) > 0 || len(removes) > 0 {
			if err := writeIngestOps(stdin, adds, removes); err != nil {
				return err
			}
			for _, key := range removes {
				delete(applied, key)
				m.dropStatus(key)
			}
			for _, binding := range adds {
				applied[binding.CameraKey] = binding
			}
		}
		branchAdds, branchRemoves := diffIngestBranches(appliedBranches, desiredIngestBranches(topology, desired))
		for _, deploymentID := range branchRemoves {
			if err := encoder.Encode(ingestControlOp{Op: "remove_branch", DeploymentID: deploymentID}); err != nil {
				return fmt.Errorf("write remove_branch: %w", err)
			}
			delete(appliedBranches, deploymentID)
			m.dropBranch(deploymentID)
		}
		for _, op := range branchAdds {
			if err := encoder.Encode(op); err != nil {
				return fmt.Errorf("write add_branch: %w", err)
			}
			appliedBranches[op.DeploymentID] = op.Cameras
		}
		if len(adds)+len(removes)+len(branchAdds)+len(branchRemoves) > 0 {
			m.publish()
		}
		return nil
	}

	if err := syncErr(); err != nil {
		return err
	}
	for {
		select {
		case <-procCtx.Done():
			<-readerDone
			return wait()
		case <-readerDone:
			// stdout closed: the process is gone (or dying) — wait and restart.
			return wait()
		case <-ticker.C:
			if err := syncErr(); err != nil {
				// stdin write failed; the process is unusable. Kill and restart.
				cancel()
				<-readerDone
				return fmt.Errorf("control write failed: %w", err)
			}
		}
	}
}

func (m *IngestManager) applyStatus(line ingestStatusLine) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if line.Type == "branch_state" {
		if line.State == "removed" {
			delete(m.branches, line.DeploymentID)
		} else {
			m.branches[line.DeploymentID] = IngestBranchStatus{
				DeploymentID: line.DeploymentID, State: line.State, Cameras: line.Cameras}
		}
		return
	}
	status := m.statuses[line.CameraKey]
	status.CameraKey = line.CameraKey
	status.SourceID = line.SourceID
	status.State = line.State
	if line.Codec != "" {
		status.Codec = line.Codec
	}
	if line.Type == "ingest_stats" {
		status.FPS = line.FPS
		status.KBps = line.KBps
		if line.LastFrameAgeMS >= 0 {
			at := time.Now().Add(-time.Duration(line.LastFrameAgeMS) * time.Millisecond)
			status.LastFrameAt = &at
		}
	}
	status.Reconnects = line.Reconnects
	if line.LastError != "" {
		status.LastError = scrubRTSP(line.LastError)
	}
	if line.Reason != "" {
		status.LastError = scrubRTSP(line.Reason)
	}
	m.statuses[line.CameraKey] = status
}

// noteUnbound records topology cameras that have no local RTSP binding so the
// misconfiguration is visible in heartbeat instead of silently dropped.
func (m *IngestManager) noteUnbound(keys []string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	seen := map[string]bool{}
	for _, key := range keys {
		seen[key] = true
		status := m.statuses[key]
		status.CameraKey = key
		status.State = "unbound"
		status.LastError = "camera_key is not configured on this Edge"
		m.statuses[key] = status
	}
	// Unbound entries whose key vanished from the topology (or became bound)
	// are cleaned up by dropStatus/applyStatus paths; clear stale unbound ones.
	for key, status := range m.statuses {
		if status.State == "unbound" && !seen[key] {
			delete(m.statuses, key)
		}
	}
}

func (m *IngestManager) dropStatus(key string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	delete(m.statuses, key)
}

func (m *IngestManager) dropBranch(deploymentID string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	delete(m.branches, deploymentID)
}

func (m *IngestManager) markAllDown() {
	for key, status := range m.statuses {
		if status.State != "unbound" {
			status.State = "down"
			status.FPS = 0
			status.KBps = 0
			m.statuses[key] = status
		}
	}
}

// Snapshot returns operator-visible ingest health, sorted for stable output.
func (m *IngestManager) Snapshot() (cameras []IngestCameraStatus, up bool, restarts int) {
	m.mu.Lock()
	defer m.mu.Unlock()
	cameras = make([]IngestCameraStatus, 0, len(m.statuses))
	for _, status := range m.statuses {
		cameras = append(cameras, status)
	}
	sort.Slice(cameras, func(i, j int) bool { return cameras[i].CameraKey < cameras[j].CameraKey })
	return cameras, m.up, m.restarts
}

// BranchSnapshot returns operator-visible branch state, sorted for stable output.
func (m *IngestManager) BranchSnapshot() []IngestBranchStatus {
	m.mu.Lock()
	defer m.mu.Unlock()
	branches := make([]IngestBranchStatus, 0, len(m.branches))
	for _, branch := range m.branches {
		branches = append(branches, branch)
	}
	sort.Slice(branches, func(i, j int) bool { return branches[i].DeploymentID < branches[j].DeploymentID })
	return branches
}

func (m *IngestManager) publish() {
	cameras, _, _ := m.Snapshot()
	gState.SetIngestCameras(cameras)
}

// withoutProxyEnv strips proxy variables from a child environment so LAN
// RTSP connects can never be rerouted through a host-level HTTP proxy.
func withoutProxyEnv(environ []string) []string {
	filtered := make([]string, 0, len(environ))
	for _, entry := range environ {
		name, _, _ := strings.Cut(entry, "=")
		switch strings.ToLower(name) {
		case "http_proxy", "https_proxy", "all_proxy":
			continue
		}
		filtered = append(filtered, entry)
	}
	return filtered
}

// scrubRTSP is a defensive second layer over the native side's redaction:
// nothing after "rtsp://" survives into state, heartbeat, or logs.
func scrubRTSP(text string) string {
	lower := strings.ToLower(text)
	if idx := strings.Index(lower, "rtsp://"); idx >= 0 {
		return text[:idx] + "rtsp://<redacted>"
	}
	return text
}
