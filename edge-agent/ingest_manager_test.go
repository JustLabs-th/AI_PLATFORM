package main

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

func testTopology(branches ...EdgeWorkflowBranch) EdgeIngestTopology {
	manifests := make([]DeepStreamManifest, 0, len(branches))
	for _, branch := range branches {
		manifests = append(manifests, DeepStreamManifest{
			Deployment: branch.Deployment, Sources: branch.Sources,
			Inference: branch.Inference, Models: branch.Models, Measures: branch.Measures, Tracker: branch.Tracker, Event: branch.Event,
		})
	}
	topology, err := buildEdgeIngestTopology(manifests)
	if err != nil {
		panic(err)
	}
	return topology
}

func TestDesiredIngestCamerasResolvesBindingsAndLatency(t *testing.T) {
	cfg := &Config{FileConfig: FileConfig{Cameras: []CameraConfig{
		{Key: "cam1", RtspURL: "rtsp://user:secret@10.0.0.1/stream"},
		{Key: "cam2", RtspURL: "rtsp://user:secret@10.0.0.2/stream"},
	}}}
	topology := testTopology(
		EdgeWorkflowBranch{
			Deployment: DeepStreamDeployment{DeploymentID: "dep-a"},
			Sources: []DeepStreamSource{
				{SourceID: 0, CameraKey: "cam1", LatencyMS: 100},
				{SourceID: 1, CameraKey: "cam2", LatencyMS: 300},
			},
		},
		EdgeWorkflowBranch{
			Deployment: DeepStreamDeployment{DeploymentID: "dep-b"},
			Sources:    []DeepStreamSource{{SourceID: 0, CameraKey: "cam1", LatencyMS: 250}},
		},
	)

	desired, unbound := desiredIngestCameras(cfg, topology)
	if len(unbound) != 0 {
		t.Fatalf("unexpected unbound cameras: %v", unbound)
	}
	if len(desired) != 2 {
		t.Fatalf("expected 2 desired cameras, got %d", len(desired))
	}
	// Two branches share cam1 with different latency needs — the single
	// upstream session must satisfy the strictest consumer.
	if got := desired["cam1"].LatencyMS; got != 250 {
		t.Fatalf("cam1 latency = %d, want max across branches 250", got)
	}
	if got := desired["cam2"].LatencyMS; got != 300 {
		t.Fatalf("cam2 latency = %d, want 300", got)
	}
	if desired["cam1"].URI != "rtsp://user:secret@10.0.0.1/stream" {
		t.Fatalf("cam1 URI not resolved from local config")
	}
}

func TestDesiredIngestCamerasReportsUnboundKeys(t *testing.T) {
	cfg := &Config{FileConfig: FileConfig{Cameras: []CameraConfig{
		{Key: "cam1", RtspURL: "rtsp://user:secret@10.0.0.1/stream"},
	}}}
	topology := testTopology(EdgeWorkflowBranch{
		Deployment: DeepStreamDeployment{DeploymentID: "dep-a"},
		Sources: []DeepStreamSource{
			{SourceID: 0, CameraKey: "cam1"},
			{SourceID: 1, CameraKey: "ghost-cam"},
		},
	})
	desired, unbound := desiredIngestCameras(cfg, topology)
	if _, ok := desired["ghost-cam"]; ok {
		t.Fatalf("unbound camera must not appear in desired set")
	}
	if len(unbound) != 1 || unbound[0] != "ghost-cam" {
		t.Fatalf("unbound = %v, want [ghost-cam]", unbound)
	}
}

func TestDiffIngestCameras(t *testing.T) {
	applied := map[string]ingestCameraBinding{
		"cam1": {CameraKey: "cam1", URI: "rtsp://a", LatencyMS: 200, SourceID: 0},
		"cam2": {CameraKey: "cam2", URI: "rtsp://b", LatencyMS: 200, SourceID: 1},
	}
	desired := map[string]ingestCameraBinding{
		"cam1": {CameraKey: "cam1", URI: "rtsp://a-changed", LatencyMS: 200, SourceID: 0},
		"cam3": {CameraKey: "cam3", URI: "rtsp://c", LatencyMS: 200, SourceID: 2},
	}
	adds, removes := diffIngestCameras(applied, desired)
	if len(adds) != 2 || adds[0].CameraKey != "cam1" || adds[1].CameraKey != "cam3" {
		t.Fatalf("adds = %v, want changed cam1 + new cam3", adds)
	}
	if len(removes) != 1 || removes[0] != "cam2" {
		t.Fatalf("removes = %v, want [cam2]", removes)
	}

	// Identical sets produce no ops — a healthy camera is never touched.
	adds, removes = diffIngestCameras(desired, desired)
	if len(adds) != 0 || len(removes) != 0 {
		t.Fatalf("no-op diff produced adds=%v removes=%v", adds, removes)
	}
}

func TestWriteIngestOpsShapesAndOrder(t *testing.T) {
	var buffer strings.Builder
	adds := []ingestCameraBinding{{CameraKey: "cam1", URI: "rtsp://user:secret@host/x", LatencyMS: 250, SourceID: 0}}
	removes := []string{"cam9"}
	if err := writeIngestOps(&buffer, adds, removes); err != nil {
		t.Fatalf("writeIngestOps: %v", err)
	}
	lines := strings.Split(strings.TrimSpace(buffer.String()), "\n")
	if len(lines) != 2 {
		t.Fatalf("expected 2 NDJSON lines, got %d", len(lines))
	}
	// Removes are written first so a rebind of the same camera key can never
	// race its own removal.
	var remove, add map[string]any
	if err := json.Unmarshal([]byte(lines[0]), &remove); err != nil {
		t.Fatalf("remove line: %v", err)
	}
	if err := json.Unmarshal([]byte(lines[1]), &add); err != nil {
		t.Fatalf("add line: %v", err)
	}
	if remove["op"] != "remove_camera" || remove["camera_key"] != "cam9" {
		t.Fatalf("unexpected remove op: %v", remove)
	}
	if _, hasURI := remove["uri"]; hasURI {
		t.Fatalf("remove op must not carry a URI")
	}
	if add["op"] != "add_camera" || add["camera_key"] != "cam1" || add["uri"] != "rtsp://user:secret@host/x" {
		t.Fatalf("unexpected add op: %v", add)
	}
	if add["latency_ms"] != float64(250) {
		t.Fatalf("latency_ms = %v, want 250", add["latency_ms"])
	}
	// source_id 0 is the first camera, not "unset". Omitting it leaves the
	// native side on its -1 default, which is the nvstreammux pad index a
	// branch links this camera into.
	sourceID, present := add["source_id"]
	if !present || sourceID != float64(0) {
		t.Fatalf("source_id must be sent even when 0, got %v (present=%v)", sourceID, present)
	}
}

func TestParseIngestStatusLine(t *testing.T) {
	stats, ok := parseIngestStatusLine([]byte(`{"type":"ingest_stats","camera_key":"cam1","source_id":0,"state":"streaming","codec":"h264","fps":25.1,"kbps":4100,"reconnects":2,"last_frame_age_ms":40}`))
	if !ok || stats.CameraKey != "cam1" || stats.FPS != 25.1 || stats.Reconnects != 2 {
		t.Fatalf("stats line parsed wrong: %+v ok=%v", stats, ok)
	}
	if _, ok := parseIngestStatusLine([]byte(`{"type":"unknown_thing"}`)); ok {
		t.Fatalf("unknown type must be rejected")
	}
	if _, ok := parseIngestStatusLine([]byte(`not json`)); ok {
		t.Fatalf("malformed line must be rejected")
	}
	if ready, ok := parseIngestStatusLine([]byte(`{"type":"ready"}`)); !ok || ready.Type != "ready" {
		t.Fatalf("ready line must parse")
	}
	branch, ok := parseIngestStatusLine([]byte(`{"type":"branch_stats","deployment_id":"dep","cameras":["cam1","cam2"],"infer_fps":20,"models":[{"tool_key":"detector","task":"detect","stage":"primary","gie_id":4,"fps":20,"inferred_total":100,"active":true,"state":"running"},{"tool_key":"pose","task":"pose","stage":"secondary","gie_id":5,"fps":4.5,"inferred_total":20,"duty_cycle_percent":22.5,"engine_bytes":123456,"active":false,"state":"running"}]}`))
	if !ok || len(branch.Cameras) != 2 || branch.Cameras[1] != "cam2" || len(branch.Models) != 2 || branch.Models[1].ToolKey != "pose" || branch.Models[1].FPS != 4.5 || branch.Models[1].DutyCyclePct != 22.5 || branch.Models[1].EngineBytes != 123456 {
		t.Fatalf("per-model stats did not parse: %+v", branch)
	}
}

func TestIngestCameraStatusNeverSerializesURI(t *testing.T) {
	// The status struct is what reaches heartbeat and the local status API.
	// Compile-time it has no URI field; this guards against one being added.
	encoded, err := json.Marshal(IngestCameraStatus{CameraKey: "cam1", State: "streaming", Codec: "h264"})
	if err != nil {
		t.Fatal(err)
	}
	for _, banned := range []string{"uri", "rtsp", "url"} {
		if strings.Contains(strings.ToLower(string(encoded)), banned) {
			t.Fatalf("IngestCameraStatus JSON contains %q: %s", banned, encoded)
		}
	}
}

func TestDesiredAndDiffIngestBranches(t *testing.T) {
	topology := testTopology(
		EdgeWorkflowBranch{
			Deployment: DeepStreamDeployment{DeploymentID: "dep-a"},
			Sources: []DeepStreamSource{
				{SourceID: 0, CameraKey: "cam1"},
				{SourceID: 1, CameraKey: "ghost-cam"}, // not bound locally
			},
		},
		EdgeWorkflowBranch{
			Deployment: DeepStreamDeployment{DeploymentID: "dep-b"},
			Sources:    []DeepStreamSource{{SourceID: 0, CameraKey: "cam1"}},
		},
	)
	bound := map[string]ingestCameraBinding{"cam1": {CameraKey: "cam1"}}
	desired := desiredIngestBranches(topology, bound)
	if len(desired) != 2 || len(desired["dep-a"].Cameras) != 1 || desired["dep-a"].Cameras[0] != "cam1" {
		t.Fatalf("desired branches = %v, want dep-a and dep-b on [cam1] only", desired)
	}

	applied := map[string]ingestBranchSpec{
		"dep-a":    desired["dep-a"],
		"dep-gone": {Cameras: []string{"cam1"}},
	}
	adds, removes := diffIngestBranches(applied, desired)
	if len(adds) != 1 || adds[0].Op != "add_branch" || adds[0].DeploymentID != "dep-b" {
		t.Fatalf("adds = %v, want only new dep-b", adds)
	}
	if len(removes) != 1 || removes[0] != "dep-gone" {
		t.Fatalf("removes = %v, want [dep-gone]", removes)
	}

	// A changed camera set re-adds the branch.
	applied = map[string]ingestBranchSpec{
		"dep-a": func() ingestBranchSpec {
			value := desired["dep-a"]
			value.Cameras = []string{"cam1", "cam2"}
			return value
		}(),
		"dep-b": desired["dep-b"],
	}
	adds, removes = diffIngestBranches(applied, desired)
	if len(adds) != 1 || adds[0].DeploymentID != "dep-a" || len(removes) != 0 {
		t.Fatalf("changed-set diff: adds=%v removes=%v, want re-add dep-a only", adds, removes)
	}
}

func TestDesiredIngestBranchesRemapsSourcesAndCarriesZones(t *testing.T) {
	topology := testTopology(EdgeWorkflowBranch{
		Deployment: DeepStreamDeployment{DeploymentID: "dep-a"},
		Sources:    []DeepStreamSource{{SourceID: 0, CameraKey: "cam2", Zones: []DeepStreamZone{{ID: "entry", Polygon: [][]float64{{0, 0}, {1, 0}, {1, 1}}}}}},
		Tracker:    DeepStreamTracker{Enabled: true, MinTrackFrames: 4, StaleTrackFrames: 80},
		Event:      DeepStreamEvent{Classes: []string{"motortruck"}},
	})
	bound := map[string]ingestCameraBinding{"cam2": {CameraKey: "cam2", SourceID: 7}}
	spec := desiredIngestBranches(topology, bound)["dep-a"]
	if len(spec.Sources) != 1 || spec.Sources[0].SourceID != 7 || spec.Sources[0].CameraKey != "cam2" || len(spec.Sources[0].Zones) != 1 {
		t.Fatalf("source mapping or zones were lost: %+v", spec.Sources)
	}
	if spec.ZoneConfig == nil || spec.ZoneConfig.MinTrackFrames != 4 || spec.ZoneConfig.StaleTrackFrames != 80 || spec.ZoneConfig.ClassName != "motortruck" {
		t.Fatalf("zone config was lost: %+v", spec.ZoneConfig)
	}
	adds, _ := diffIngestBranches(nil, map[string]ingestBranchSpec{"dep-a": spec})
	encoded, err := json.Marshal(adds[0])
	if err != nil {
		t.Fatal(err)
	}
	for _, field := range []string{`"sources"`, `"zones"`, `"zone_config"`} {
		if !strings.Contains(string(encoded), field) {
			t.Fatalf("control op missing %s: %s", field, encoded)
		}
	}
}

// A model swap keeps the same cameras. If the diff compared camera keys alone
// the Edge would keep running the old engine with no op emitted at all, which
// is the failure this guards.
func TestDiffIngestBranchesDetectsModelChange(t *testing.T) {
	desired := map[string]ingestBranchSpec{
		"dep-a": {
			Cameras:   []string{"cam1"},
			Inference: &ingestInferenceSpec{EnginePath: "/models/new.engine", Confidence: 0.5},
			Tracker:   &ingestTrackerSpec{Enabled: true},
		},
	}
	applied := map[string]ingestBranchSpec{
		"dep-a": {
			Cameras:   []string{"cam1"},
			Inference: &ingestInferenceSpec{EnginePath: "/models/old.engine", Confidence: 0.5},
			Tracker:   &ingestTrackerSpec{Enabled: true},
		},
	}
	adds, removes := diffIngestBranches(applied, desired)
	if len(adds) != 1 || adds[0].DeploymentID != "dep-a" || len(removes) != 0 {
		t.Fatalf("model swap: adds=%v removes=%v, want re-add dep-a", adds, removes)
	}
	if adds[0].Inference == nil || adds[0].Inference.EnginePath != "/models/new.engine" {
		t.Fatalf("add op did not carry the new engine: %+v", adds[0].Inference)
	}

	// A threshold change alone must also re-add.
	applied["dep-a"] = desired["dep-a"]
	changed := desired["dep-a"]
	changed.Inference = &ingestInferenceSpec{EnginePath: "/models/new.engine", Confidence: 0.9}
	desired["dep-a"] = changed
	adds, _ = diffIngestBranches(applied, desired)
	if len(adds) != 1 {
		t.Fatalf("threshold change produced no add: %v", adds)
	}

	// Identical specs must produce nothing — a reconcile tick must not
	// rebuild a healthy branch and interrupt its inference.
	applied["dep-a"] = desired["dep-a"]
	adds, removes = diffIngestBranches(applied, desired)
	if len(adds) != 0 || len(removes) != 0 {
		t.Fatalf("stable spec churned: adds=%v removes=%v", adds, removes)
	}
}

// The engine is built asynchronously by the Agent; until the file exists the
// branch must attach model-free rather than be sent a spec the native side
// will reject.
func TestBranchInferenceSpecRequiresBuiltEngine(t *testing.T) {
	branch := EdgeWorkflowBranch{
		Deployment: DeepStreamDeployment{DeploymentID: "dep-a"},
		Inference:  DeepStreamInference{EnginePath: filepath.Join(t.TempDir(), "missing.engine")},
	}
	if spec := branchInferenceSpec(branch); spec != nil {
		t.Fatalf("missing engine produced a spec: %+v", spec)
	}

	built := filepath.Join(t.TempDir(), "built.engine")
	if err := os.WriteFile(built, []byte("engine"), 0o600); err != nil {
		t.Fatal(err)
	}
	branch.Inference = DeepStreamInference{EnginePath: built, Confidence: 0.4, IoU: 0.5, MaxObjects: 100}
	spec := branchInferenceSpec(branch)
	if spec == nil || spec.EnginePath != built || spec.Confidence != 0.4 || spec.MaxObjects != 100 {
		t.Fatalf("built engine produced %+v", spec)
	}

	// An empty engine file is a half-written build, not a usable model.
	empty := filepath.Join(t.TempDir(), "empty.engine")
	if err := os.WriteFile(empty, nil, 0o600); err != nil {
		t.Fatal(err)
	}
	branch.Inference.EnginePath = empty
	if spec := branchInferenceSpec(branch); spec != nil {
		t.Fatalf("empty engine produced a spec: %+v", spec)
	}
}

func TestBranchModelSpecsCarryTheInferenceInterval(t *testing.T) {
	engine := filepath.Join(t.TempDir(), "m.engine")
	if err := os.WriteFile(engine, []byte("engine"), 0o600); err != nil {
		t.Fatal(err)
	}
	branch := EdgeWorkflowBranch{Models: []DeepStreamModel{
		{DeepStreamInference: DeepStreamInference{ToolKey: "pose", EnginePath: engine, Interval: 2}, Task: "pose", Stage: "primary"},
	}}
	raw, err := json.Marshal(ingestControlOp{Op: "add_branch", DeploymentID: "dep", Models: branchModelSpecs(branch)})
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(raw), `"interval":2`) {
		t.Fatalf("the native control op must carry the interval: %s", raw)
	}
}

func TestBranchModelSpecsOrdersPrimaryAndCarriesCascade(t *testing.T) {
	dir := t.TempDir()
	primaryEngine := filepath.Join(dir, "primary.engine")
	poseEngine := filepath.Join(dir, "pose.engine")
	if err := os.WriteFile(primaryEngine, []byte("primary"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(poseEngine, []byte("pose"), 0o600); err != nil {
		t.Fatal(err)
	}
	branch := EdgeWorkflowBranch{Models: []DeepStreamModel{
		{DeepStreamInference: DeepStreamInference{ToolKey: "pose", EnginePath: poseEngine}, Task: "pose", Stage: "secondary", OperateOn: "full_frame", TriggerModel: "detector", TriggerClasses: []string{"stacked_pallet"}, ActivationMS: 5000},
		{DeepStreamInference: DeepStreamInference{ToolKey: "detector", EnginePath: primaryEngine}, Task: "detect", Stage: "primary"},
	}}
	models := branchModelSpecs(branch)
	if len(models) != 2 || models[0].ToolKey != "detector" || models[1].ToolKey != "pose" {
		t.Fatalf("models were not ordered primary-first: %+v", models)
	}
	if models[1].OperateOn != "full_frame" || models[1].TriggerModel != "detector" ||
		len(models[1].TriggerClasses) != 1 || models[1].ActivationMS != 5000 {
		t.Fatalf("secondary cascade contract was lost: %+v", models[1])
	}
	raw, err := json.Marshal(ingestControlOp{Op: "add_branch", DeploymentID: "dep", Models: models})
	if err != nil {
		t.Fatal(err)
	}
	for _, field := range []string{`"models"`, `"task":"pose"`, `"trigger_model":"detector"`, `"activation_ms":5000`} {
		if !strings.Contains(string(raw), field) {
			t.Fatalf("control protocol missing %s: %s", field, raw)
		}
	}
}

func TestDesiredIngestBranchesDoesNotPartiallyMaterializeMultiModel(t *testing.T) {
	dir := t.TempDir()
	primary := filepath.Join(dir, "primary.engine")
	if err := os.WriteFile(primary, []byte("primary"), 0o600); err != nil {
		t.Fatal(err)
	}
	topology := testTopology(EdgeWorkflowBranch{
		Deployment: DeepStreamDeployment{DeploymentID: "dep"},
		Sources:    []DeepStreamSource{{CameraKey: "cam1"}},
		Models: []DeepStreamModel{
			{DeepStreamInference: DeepStreamInference{ToolKey: "detector", EnginePath: primary}, Task: "detect", Stage: "primary"},
			{DeepStreamInference: DeepStreamInference{ToolKey: "pose", EnginePath: filepath.Join(dir, "missing.engine")}, Task: "pose", Stage: "secondary"},
		},
	})
	desired := desiredIngestBranches(topology, map[string]ingestCameraBinding{"cam1": {CameraKey: "cam1"}})
	if _, exists := desired["dep"]; exists {
		t.Fatalf("multi-model branch must not materialize until every engine is ready: %+v", desired["dep"])
	}
}

func TestIngestManagerSendsBranchOpsAfterCameras(t *testing.T) {
	coordinator := newSingleIngestCoordinator()
	if _, err := coordinator.Upsert(DeepStreamManifest{
		Deployment: DeepStreamDeployment{DeploymentID: "dep-a"},
		Sources:    []DeepStreamSource{{SourceID: 0, CameraKey: "cam1"}},
	}); err != nil {
		t.Fatal(err)
	}
	cfg := &Config{FileConfig: FileConfig{Cameras: []CameraConfig{
		{Key: "cam1", RtspURL: "rtsp://user:secret@10.0.0.1/stream"},
	}}}
	process := newFakeIngestProcess()
	manager := &IngestManager{
		launch:     process.launch,
		loadConfig: func() *Config { return cfg },
		snapshot:   coordinator.Snapshot,
		statuses:   map[string]IngestCameraStatus{},
		branches:   map[string]IngestBranchStatus{},
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan struct{})
	go func() { defer close(done); manager.Run(ctx) }()

	waitFor(t, 2*time.Second, func() bool {
		ops := process.opsSnapshot()
		return len(ops) >= 2 && ops[len(ops)-1].Op == "add_branch"
	})
	ops := process.opsSnapshot()
	// Camera ops always precede branch ops so tees exist before legs attach.
	if ops[0].Op != "add_camera" || ops[0].CameraKey != "cam1" {
		t.Fatalf("first op = %+v, want add_camera cam1", ops[0])
	}
	last := ops[len(ops)-1]
	if last.DeploymentID != "dep-a" || len(last.Cameras) != 1 || last.Cameras[0] != "cam1" {
		t.Fatalf("branch op = %+v, want dep-a on [cam1]", last)
	}
	if last.URI != "" {
		t.Fatalf("branch op must not carry a URI")
	}

	// Retiring the deployment removes the branch (and then the camera).
	coordinator.Remove("dep-a")
	waitFor(t, 3*time.Second, func() bool {
		for _, op := range process.opsSnapshot() {
			if op.Op == "remove_branch" && op.DeploymentID == "dep-a" {
				return true
			}
		}
		return false
	})
	cancel()
	<-done
}

func TestWithoutProxyEnv(t *testing.T) {
	environ := []string{
		"PATH=/usr/bin",
		"http_proxy=http://proxy:8080",
		"HTTPS_PROXY=http://proxy:8080",
		"ALL_PROXY=socks5://proxy:1080",
		"no_proxy=localhost",
		"HOME=/home/edge",
	}
	filtered := withoutProxyEnv(environ)
	want := []string{"PATH=/usr/bin", "no_proxy=localhost", "HOME=/home/edge"}
	if len(filtered) != len(want) {
		t.Fatalf("filtered = %v, want %v", filtered, want)
	}
	for i := range want {
		if filtered[i] != want[i] {
			t.Fatalf("filtered[%d] = %q, want %q", i, filtered[i], want[i])
		}
	}
}

func TestScrubRTSP(t *testing.T) {
	scrubbed := scrubRTSP("Could not open resource RTSP://user:pass@10.0.0.1/stream for reading")
	if strings.Contains(scrubbed, "pass") || strings.Contains(scrubbed, "10.0.0.1") {
		t.Fatalf("credentials survived scrubbing: %q", scrubbed)
	}
	if scrubbed != "Could not open resource rtsp://<redacted>" {
		t.Fatalf("unexpected scrub result: %q", scrubbed)
	}
	if got := scrubRTSP("plain error"); got != "plain error" {
		t.Fatalf("non-URI text must pass through, got %q", got)
	}
}

// fakeIngestProcess emulates the native binary: it records control ops and
// lets the test feed status lines / terminate the process.
type fakeIngestProcess struct {
	mu       sync.Mutex
	ops      []ingestControlOp
	stdinW   *io.PipeWriter
	stdinR   *io.PipeReader
	stdoutW  *io.PipeWriter
	stdoutR  *io.PipeReader
	exited   chan struct{}
	exitOnce sync.Once
}

func newFakeIngestProcess() *fakeIngestProcess {
	process := &fakeIngestProcess{exited: make(chan struct{})}
	process.stdinR, process.stdinW = io.Pipe()
	process.stdoutR, process.stdoutW = io.Pipe()
	go func() {
		scanner := bufio.NewScanner(process.stdinR)
		for scanner.Scan() {
			var op ingestControlOp
			if json.Unmarshal(scanner.Bytes(), &op) == nil {
				process.mu.Lock()
				process.ops = append(process.ops, op)
				process.mu.Unlock()
			}
		}
	}()
	return process
}

func (p *fakeIngestProcess) launch(ctx context.Context) (io.WriteCloser, io.ReadCloser, func() error, error) {
	go func() {
		select {
		case <-ctx.Done():
			p.terminate()
		case <-p.exited:
		}
	}()
	return p.stdinW, p.stdoutR, func() error { <-p.exited; return nil }, nil
}

func (p *fakeIngestProcess) terminate() {
	p.exitOnce.Do(func() {
		close(p.exited)
		p.stdoutW.Close()
	})
}

func (p *fakeIngestProcess) opsSnapshot() []ingestControlOp {
	p.mu.Lock()
	defer p.mu.Unlock()
	return append([]ingestControlOp{}, p.ops...)
}

func (p *fakeIngestProcess) emit(line string) {
	_, _ = p.stdoutW.Write([]byte(line + "\n"))
}

func waitFor(t *testing.T, timeout time.Duration, condition func() bool) {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		if condition() {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("condition not reached within %s", timeout)
}

func TestIngestManagerReplaysCamerasAndTracksStatus(t *testing.T) {
	coordinator := newSingleIngestCoordinator()
	if _, err := coordinator.Upsert(DeepStreamManifest{
		Deployment: DeepStreamDeployment{DeploymentID: "dep-a"},
		Sources:    []DeepStreamSource{{SourceID: 0, CameraKey: "cam1", LatencyMS: 150}},
	}); err != nil {
		t.Fatal(err)
	}
	cfg := &Config{FileConfig: FileConfig{Cameras: []CameraConfig{
		{Key: "cam1", RtspURL: "rtsp://user:secret@10.0.0.1/stream"},
	}}}

	process := newFakeIngestProcess()
	manager := &IngestManager{
		launch:     process.launch,
		loadConfig: func() *Config { return cfg },
		snapshot:   coordinator.Snapshot,
		statuses:   map[string]IngestCameraStatus{},
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan struct{})
	go func() { defer close(done); manager.Run(ctx) }()

	// The fresh process receives the full camera set without waiting a tick.
	waitFor(t, 2*time.Second, func() bool { return len(process.opsSnapshot()) >= 1 })
	ops := process.opsSnapshot()
	if ops[0].Op != "add_camera" || ops[0].CameraKey != "cam1" || ops[0].URI == "" {
		t.Fatalf("first op = %+v, want add_camera cam1 with URI", ops[0])
	}

	// Native stats flow into operator-visible status.
	process.emit(`{"type":"ingest_stats","camera_key":"cam1","source_id":0,"state":"streaming","codec":"h264","fps":25,"kbps":4000,"reconnects":0,"last_frame_age_ms":50}`)
	waitFor(t, 2*time.Second, func() bool {
		cameras, up, _ := manager.Snapshot()
		return up && len(cameras) == 1 && cameras[0].State == "streaming" && cameras[0].Codec == "h264"
	})

	// Process death marks cameras down and increments the restart counter;
	// the relaunched process gets the full set replayed.
	process.terminate()
	waitFor(t, 2*time.Second, func() bool {
		_, _, restarts := manager.Snapshot()
		return restarts >= 1
	})
	cancel()
	<-done
}

func TestIngestManagerRemovesRetiredCameras(t *testing.T) {
	coordinator := newSingleIngestCoordinator()
	if _, err := coordinator.Upsert(DeepStreamManifest{
		Deployment: DeepStreamDeployment{DeploymentID: "dep-a"},
		Sources:    []DeepStreamSource{{SourceID: 0, CameraKey: "cam1"}},
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := coordinator.Upsert(DeepStreamManifest{
		Deployment: DeepStreamDeployment{DeploymentID: "dep-b"},
		Sources:    []DeepStreamSource{{SourceID: 0, CameraKey: "cam2"}},
	}); err != nil {
		t.Fatal(err)
	}
	cfg := &Config{FileConfig: FileConfig{Cameras: []CameraConfig{
		{Key: "cam1", RtspURL: "rtsp://user:secret@10.0.0.1/stream"},
		{Key: "cam2", RtspURL: "rtsp://user:secret@10.0.0.2/stream"},
	}}}

	process := newFakeIngestProcess()
	manager := &IngestManager{
		launch:     process.launch,
		loadConfig: func() *Config { return cfg },
		snapshot:   coordinator.Snapshot,
		statuses:   map[string]IngestCameraStatus{},
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan struct{})
	go func() { defer close(done); manager.Run(ctx) }()

	waitFor(t, 2*time.Second, func() bool { return len(process.opsSnapshot()) >= 2 })

	// Retiring dep-b's deployment must remove ONLY cam2 — cam1 (still used by
	// dep-a) never sees a control op, so its upstream session is untouched.
	coordinator.Remove("dep-b")
	waitFor(t, 3*time.Second, func() bool {
		for _, op := range process.opsSnapshot() {
			if op.Op == "remove_camera" && op.CameraKey == "cam2" {
				return true
			}
		}
		return false
	})
	for _, op := range process.opsSnapshot() {
		if op.Op == "remove_camera" && op.CameraKey == "cam1" {
			t.Fatalf("cam1 removed while still referenced by dep-a")
		}
	}
	cancel()
	<-done
}

// Under v2 one native process emits events for every deployment, so the
// routing layer is what gives an event its envelope identity. A mis-routed
// event would be attributed to the wrong Workflow, which is worse than a
// dropped one — hence the unregistered case is asserted too.
func TestIngestManagerRoutesEventsToTheOwningDeployment(t *testing.T) {
	spoolDir := t.TempDir()
	cfg := &Config{EventSpoolDir: spoolDir}
	manager := &IngestManager{
		loadConfig: func() *Config { return cfg },
		statuses:   map[string]IngestCameraStatus{},
		branches:   map[string]IngestBranchStatus{},
	}

	manager.RegisterEventSink(
		DeploymentDTO{ID: "dep-a", ProjectID: "proj-1", WorkflowVersionID: "wfv-1", EdgeID: "edge-1"},
		DeepStreamManifest{
			// source_id 7 deliberately: v2 assigns ids Edge-wide, so a
			// deployment's sources are not positions in this slice.
			Sources: []DeepStreamSource{{SourceID: 7, CameraKey: "cam-north"}},
			Event: DeepStreamEvent{
				NodeID: "node-9", ToolKey: "event.emit", EventType: "zone.entered",
				SchemaVersion: 3, PersistenceMode: "full_payload",
			},
		},
		nil, // no Python logic: the payload must pass through untouched
	)

	payload := json.RawMessage(`{"camera_key":"cam-north","track_id":42,"zone_id":"z1","transition":"entered"}`)
	manager.applyStatus(ingestStatusLine{
		Type: "event", DeploymentID: "dep-a", SourceID: 7, Payload: payload,
	})
	// An event whose deployment has no sink has no envelope identity available.
	manager.applyStatus(ingestStatusLine{
		Type: "event", DeploymentID: "dep-unknown", SourceID: 7, Payload: payload,
	})
	// A source this deployment does not own must not be attributed to it.
	manager.applyStatus(ingestStatusLine{
		Type: "event", DeploymentID: "dep-a", SourceID: 99, Payload: payload,
	})

	entries, err := os.ReadDir(spoolDir)
	if err != nil {
		t.Fatal(err)
	}
	var spooled []string
	for _, entry := range entries {
		if strings.HasSuffix(entry.Name(), eventSpoolSuffix) {
			spooled = append(spooled, entry.Name())
		}
	}
	if len(spooled) != 1 {
		t.Fatalf("expected exactly 1 spooled event, got %d (%v)", len(spooled), spooled)
	}

	raw, err := os.ReadFile(filepath.Join(spoolDir, spooled[0]))
	if err != nil {
		t.Fatal(err)
	}
	var record EventSpoolRecord
	if err := json.Unmarshal(raw, &record); err != nil {
		t.Fatal(err)
	}
	envelope := record.Envelope
	if envelope.DeploymentID != "dep-a" || envelope.ProjectID != "proj-1" ||
		envelope.WorkflowVersionID != "wfv-1" || envelope.EdgeID != "edge-1" {
		t.Fatalf("envelope identity wrong: %+v", envelope)
	}
	if envelope.EventType != "zone.entered" || envelope.SchemaVersion != 3 ||
		envelope.PersistenceMode != "full_payload" {
		t.Fatalf("envelope event contract wrong: %+v", envelope)
	}
	if envelope.Source.NodeID != "node-9" || envelope.Source.ToolKey != "event.emit" {
		t.Fatalf("envelope source wrong: %+v", envelope.Source)
	}
	// The payload is the v1 contract and must cross unchanged.
	if string(envelope.Payload) != string(payload) {
		t.Fatalf("payload was rewritten:\n got %s\nwant %s", envelope.Payload, payload)
	}
}

// Repeated "entered" for the same track and zone is the detector re-confirming
// one arrival, not a second one.
func TestEventSinkSuppressesRepeatedEntriesForOneTrack(t *testing.T) {
	spoolDir := t.TempDir()
	sink := newDeepStreamEventSink(
		&Config{EventSpoolDir: spoolDir},
		DeploymentDTO{ID: "dep-a"},
		DeepStreamManifest{Sources: []DeepStreamSource{{SourceID: 0, CameraKey: "cam1"}}},
		nil,
	)
	entry := json.RawMessage(`{"track_id":7,"zone_id":"z1","transition":"entered"}`)
	for i := 0; i < 3; i++ {
		if err := sink.handle(deepStreamDetection{SourceID: 0, Payload: entry}); err != nil {
			t.Fatal(err)
		}
	}
	// A different track in the same zone is a separate arrival.
	other := json.RawMessage(`{"track_id":8,"zone_id":"z1","transition":"entered"}`)
	if err := sink.handle(deepStreamDetection{SourceID: 0, Payload: other}); err != nil {
		t.Fatal(err)
	}
	entries, err := os.ReadDir(spoolDir)
	if err != nil {
		t.Fatal(err)
	}
	count := 0
	for _, e := range entries {
		if strings.HasSuffix(e.Name(), eventSpoolSuffix) {
			count++
		}
	}
	if count != 2 {
		t.Fatalf("expected 2 spooled events (one per track), got %d", count)
	}
}

// Phase 3 exit criterion: a logic-only deployment must not reconnect a camera,
// rebuild an engine, or interrupt inference. On the ingest side that reduces to
// a precise claim — changing only the Python logic changes neither the camera
// set nor the model, so the reconcile must emit no control ops at all. Any op
// here would tear the branch down and restart its inference.
func TestLogicOnlyRedeployEmitsNoIngestOps(t *testing.T) {
	engine := filepath.Join(t.TempDir(), "model.engine")
	if err := os.WriteFile(engine, []byte("engine"), 0o600); err != nil {
		t.Fatal(err)
	}
	branch := EdgeWorkflowBranch{
		Deployment: DeepStreamDeployment{DeploymentID: "dep-a"},
		Sources:    []DeepStreamSource{{SourceID: 0, CameraKey: "cam1"}},
		Inference:  DeepStreamInference{EnginePath: engine, Confidence: 0.5, IoU: 0.45, MaxObjects: 300},
		Tracker:    DeepStreamTracker{Enabled: true},
	}
	topology := testTopology(branch)
	bound := map[string]ingestCameraBinding{"cam1": {CameraKey: "cam1"}}

	applied := desiredIngestBranches(topology, bound)
	if len(applied) != 1 || applied["dep-a"].Inference == nil {
		t.Fatalf("expected one branch carrying a model, got %+v", applied)
	}

	// A logic-only redeploy: same cameras, same engine, same thresholds. The
	// Python source is not part of the ingest contract at all — it lives in
	// the Agent's own filter process — so the desired ingest state is
	// byte-identical.
	desired := desiredIngestBranches(testTopology(branch), bound)
	adds, removes := diffIngestBranches(applied, desired)
	if len(adds) != 0 || len(removes) != 0 {
		t.Fatalf("logic-only redeploy produced ingest ops: adds=%v removes=%v", adds, removes)
	}

	// Cameras must be equally untouched.
	cfg := &Config{FileConfig: FileConfig{Cameras: []CameraConfig{{Key: "cam1", RtspURL: "rtsp://host/1"}}}}
	before, _ := desiredIngestCameras(cfg, topology)
	after, _ := desiredIngestCameras(cfg, testTopology(branch))
	cameraAdds, cameraRemoves := diffIngestCameras(before, after)
	if len(cameraAdds) != 0 || len(cameraRemoves) != 0 {
		t.Fatalf("logic-only redeploy touched cameras: adds=%v removes=%v", cameraAdds, cameraRemoves)
	}

	// Guard the guard: a model change on the same cameras MUST produce an op,
	// otherwise this test would pass even if the diff ignored everything.
	changed := branch
	changed.Inference.Confidence = 0.9
	adds, _ = diffIngestBranches(applied, desiredIngestBranches(testTopology(changed), bound))
	if len(adds) != 1 {
		t.Fatalf("a model change must still re-add the branch, got %v", adds)
	}
}

func TestDesiredIngestCamerasSetsEvidenceFields(t *testing.T) {
	cfg := &Config{
		FileConfig:       FileConfig{Cameras: []CameraConfig{{Key: "cam1", RtspURL: "rtsp://user:secret@10.0.0.1/stream"}}},
		EvidenceDir:      "/var/lib/edge-agent/evidence",
		EvidenceMaxFiles: 90,
	}
	topology := testTopology(EdgeWorkflowBranch{
		Deployment: DeepStreamDeployment{DeploymentID: "dep-a"},
		Sources:    []DeepStreamSource{{SourceID: 0, CameraKey: "cam1"}},
	})
	desired, _ := desiredIngestCameras(cfg, topology)
	binding, ok := desired["cam1"]
	if !ok {
		t.Fatal("cam1 missing from desired set")
	}
	// Built with filepath.Join, not a hardcoded separator, so this test is not
	// coupled to which OS `go test` happens to run on — the Agent only ever
	// ships on Linux, but development and CI here run on Windows too.
	want := filepath.Join("/var/lib/edge-agent/evidence", "buffer", evidenceDirName("cam1"))
	if binding.EvidenceDir != want {
		t.Fatalf("EvidenceDir = %q, want %q", binding.EvidenceDir, want)
	}
	if binding.EvidenceMaxFiles != 90 {
		t.Fatalf("EvidenceMaxFiles = %d, want 90", binding.EvidenceMaxFiles)
	}

	// Deterministic from the camera key alone: recomputing must never differ,
	// or a stable camera would spuriously look "changed" to diffIngestCameras
	// on every reconcile tick and churn its evidence leg for no reason.
	again, _ := desiredIngestCameras(cfg, topology)
	if again["cam1"] != binding {
		t.Fatalf("EvidenceDir/EvidenceMaxFiles are not stable across calls: %+v vs %+v", again["cam1"], binding)
	}
}

func TestWriteIngestOpsCarriesEvidenceFields(t *testing.T) {
	var buffer strings.Builder
	adds := []ingestCameraBinding{{
		CameraKey: "cam1", URI: "rtsp://user:secret@host/x", LatencyMS: 250, SourceID: 0,
		EvidenceDir: "/var/lib/edge-agent/evidence/buffer/cam1-abcd1234", EvidenceMaxFiles: 90,
	}}
	if err := writeIngestOps(&buffer, adds, nil); err != nil {
		t.Fatalf("writeIngestOps: %v", err)
	}
	var add map[string]any
	if err := json.Unmarshal([]byte(strings.TrimSpace(buffer.String())), &add); err != nil {
		t.Fatalf("add line: %v", err)
	}
	if add["evidence_dir"] != "/var/lib/edge-agent/evidence/buffer/cam1-abcd1234" {
		t.Fatalf("evidence_dir = %v", add["evidence_dir"])
	}
	if add["evidence_max_files"] != float64(90) {
		t.Fatalf("evidence_max_files = %v", add["evidence_max_files"])
	}
}

func TestDesiredIngestCamerasBindsGigEWithoutRTSPOrEncodedEvidence(t *testing.T) {
	gige := &GigECameraConfig{SerialNumber: "DA5231116", DeviceIP: "10.10.10.12", Model: "MV-CA050"}
	cfg := &Config{FileConfig: FileConfig{Cameras: []CameraConfig{{Key: "line-camera", SourceType: "gige_mvs", GigE: gige}}},
		EvidenceDir: "/var/lib/edge-agent/evidence", EvidenceMaxFiles: 90}
	topology := testTopology(EdgeWorkflowBranch{Deployment: DeepStreamDeployment{DeploymentID: "dep-mvs"},
		Sources: []DeepStreamSource{{SourceID: 2, CameraKey: "line-camera"}}})

	desired, unbound := desiredIngestCameras(cfg, topology)
	if len(unbound) != 0 {
		t.Fatalf("GigE camera was reported unbound: %v", unbound)
	}
	binding := desired["line-camera"]
	if binding.SourceKind != "gige_mvs" || binding.URI != "" || binding.GigE.SerialNumber != "DA5231116" || binding.SourceID != 0 {
		t.Fatalf("unexpected GigE binding: %+v", binding)
	}
	if binding.EvidenceDir != "" || binding.EvidenceMaxFiles != 0 {
		t.Fatalf("raw GigE source must not request encoded evidence: %+v", binding)
	}

	var output strings.Builder
	if err := writeIngestOps(&output, []ingestCameraBinding{binding}, nil); err != nil {
		t.Fatal(err)
	}
	var op map[string]any
	if err := json.Unmarshal([]byte(strings.TrimSpace(output.String())), &op); err != nil {
		t.Fatal(err)
	}
	if op["source_kind"] != "gige_mvs" || op["serial_number"] != "DA5231116" || op["device_ip"] != "10.10.10.12" {
		t.Fatalf("native MVS identity missing from add_camera: %v", op)
	}
	if _, exists := op["uri"]; exists {
		t.Fatalf("MVS add_camera must not serialize an empty RTSP URI: %v", op)
	}
}

func TestDiffIngestCamerasReplacesChangedGigEIdentity(t *testing.T) {
	old := map[string]ingestCameraBinding{"cam": {CameraKey: "cam", SourceKind: "gige_mvs", GigE: GigECameraConfig{SerialNumber: "old", DeviceIP: "10.0.0.1"}}}
	next := map[string]ingestCameraBinding{"cam": {CameraKey: "cam", SourceKind: "gige_mvs", GigE: GigECameraConfig{SerialNumber: "new", DeviceIP: "10.0.0.2"}}}
	adds, removes := diffIngestCameras(old, next)
	if len(adds) != 1 || len(removes) != 1 || removes[0] != "cam" {
		t.Fatalf("identity change must remove then add: adds=%v removes=%v", adds, removes)
	}
}

func TestMVSCameraKeyUsesConfiguredCameraNodeIdentity(t *testing.T) {
	cam := GigECameraConfig{SerialNumber: "DA5231116", DeviceIP: "10.10.10.2"}
	cfg := &Config{FileConfig: FileConfig{Cameras: []CameraConfig{{Key: "ocr-line-1", SourceType: "gige_mvs", GigE: &cam}}}}
	if got := mvsCameraKey(cfg, cam); got != "ocr-line-1" {
		t.Fatalf("configured MVS key = %q", got)
	}
	if got := mvsCameraKey(cfg, GigECameraConfig{SerialNumber: "unsaved"}); got != "mvs:unsaved" {
		t.Fatalf("unsaved MVS key = %q", got)
	}
}

func TestBranchTokenChangesOnlyWithNativeContract(t *testing.T) {
	spec := ingestBranchSpec{
		Cameras:   []string{"cam1"},
		Sources:   []DeepStreamSource{{SourceID: 3, CameraKey: "cam1"}},
		Inference: &ingestInferenceSpec{EnginePath: "/models/a.engine", Confidence: 0.5},
	}
	first := branchToken(spec)
	if first == "" || first != branchToken(spec) {
		t.Fatalf("branch token must be stable, got %q", first)
	}
	changed := spec
	changed.Inference = &ingestInferenceSpec{EnginePath: "/models/b.engine", Confidence: 0.5}
	if first == branchToken(changed) {
		t.Fatal("model change must change the native branch token")
	}
}

func TestWaitForBranchRejectsStaleAttachedStatus(t *testing.T) {
	manager := &IngestManager{branches: map[string]IngestBranchStatus{
		"dep-a": {DeploymentID: "dep-a", BranchToken: "old", State: "attached"},
	}}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go func() {
		time.Sleep(20 * time.Millisecond)
		manager.applyStatus(ingestStatusLine{Type: "branch_state", DeploymentID: "dep-a", BranchToken: "new", State: "attached"})
	}()
	if err := manager.WaitForBranch(ctx, "dep-a", "new", time.Second); err != nil {
		t.Fatalf("WaitForBranch rejected matching replacement: %v", err)
	}
}

func TestPreviewStatusRoutesOnlyToOwningSession(t *testing.T) {
	wanted := make(chan ingestStatusLine, 2)
	other := make(chan ingestStatusLine, 1)
	manager := &IngestManager{preview: map[string]chan ingestStatusLine{
		"session-a": wanted,
		"session-b": other,
	}}
	manager.applyStatus(ingestStatusLine{Type: "preview_offer", SessionID: "session-a", SDP: "v=0"})
	select {
	case got := <-wanted:
		if got.SDP != "v=0" {
			t.Fatalf("SDP = %q", got.SDP)
		}
	default:
		t.Fatal("preview offer was not routed")
	}
	metadata := json.RawMessage(`{"objects":[{"class_id":7}]}`)
	manager.applyStatus(ingestStatusLine{Type: "preview_overlay", SessionID: "session-a", Metadata: metadata})
	select {
	case got := <-wanted:
		if got.Type != "preview_overlay" || string(got.Metadata) != string(metadata) {
			t.Fatalf("overlay = type %q metadata %s", got.Type, got.Metadata)
		}
	default:
		t.Fatal("preview overlay was not routed")
	}
	select {
	case <-other:
		t.Fatal("preview signal leaked into another session")
	default:
	}
}

func TestStartAndStopPreviewQueuesNativeControls(t *testing.T) {
	manager := &IngestManager{
		up: true, preview: map[string]chan ingestStatusLine{}, previewCameras: map[string]int{},
		previewSessionCamera: map[string]string{}, controls: make(chan ingestControlOp, 2),
		statuses: map[string]IngestCameraStatus{"cam-1": {CameraKey: "cam-1", State: "streaming", Codec: "h264"}},
		loadConfig: func() *Config {
			return &Config{FileConfig: FileConfig{Cameras: []CameraConfig{{Key: "cam-1", RtspURL: "rtsp://camera/stream"}}}}
		},
	}
	ctx := context.Background()
	if _, err := manager.StartPreview(ctx, "session-a", "cam-1"); err != nil {
		t.Fatalf("StartPreview: %v", err)
	}
	start := <-manager.controls
	if start.Op != "start_preview" || start.SessionID != "session-a" || start.CameraKey != "cam-1" {
		t.Fatalf("unexpected start control: %+v", start)
	}
	manager.StopPreview(ctx, "session-a")
	stop := <-manager.controls
	if stop.Op != "stop_preview" || stop.SessionID != "session-a" {
		t.Fatalf("unexpected stop control: %+v", stop)
	}
	if _, exists := manager.preview["session-a"]; exists {
		t.Fatal("stopped preview remained registered")
	}
}
