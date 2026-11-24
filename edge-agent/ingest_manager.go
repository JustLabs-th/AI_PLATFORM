package main

import (
	"bufio"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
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
	CameraKey  string
	SourceKind string
	GigE       GigECameraConfig
	URI        string // secret — stdin-only, excluded from every status struct
	LatencyMS  int
	SourceID   int
	// EvidenceDir is where the native side should record this camera's
	// rolling evidence buffer; empty means no recording. Deterministic from
	// CameraKey (see evidenceDirName), so it never causes a spurious rebind.
	EvidenceDir      string
	EvidenceMaxFiles int
}

// IngestCameraStatus is the operator-visible health of one ingest source.
// It deliberately has no URI field: everything here flows into heartbeat.
type IngestCameraStatus struct {
	CameraKey   string     `json:"camera_key"`
	SourceID    int        `json:"source_id"`
	State       string     `json:"state"` // connecting|streaming|stalled|reconnecting|unbound|down
	Codec       string     `json:"codec,omitempty"`
	FPS         float64    `json:"fps"`
	KBps        float64    `json:"kbps"`
	Reconnects  int        `json:"reconnects"`
	LastFrameAt *time.Time `json:"last_frame_at,omitempty"`
	LastError   string     `json:"last_error,omitempty"`
}

// desiredIngestCameras resolves the coordinator topology against this Edge's
// local camera bindings. Cameras referenced by a Workflow but not configured
// locally come back as unbound keys — surfaced in health, never fatal.
func desiredIngestCameras(cfg *Config, topology EdgeIngestTopology) (map[string]ingestCameraBinding, []string) {
	cameras := make(map[string]CameraConfig, len(cfg.Cameras))
	for _, camera := range cfg.Cameras {
		cameras[camera.Key] = camera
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
		camera, configured := cameras[source.CameraKey]
		if !configured {
			unbound = append(unbound, source.CameraKey)
			continue
		}
		kind := camera.sourceType()
		if (kind == "rtsp" && camera.RtspURL == "") ||
			(kind == "gige_mvs" && (camera.GigE == nil || camera.GigE.SerialNumber == "" || camera.GigE.DeviceIP == "")) {
			unbound = append(unbound, source.CameraKey)
			continue
		}
		latencyMS := latency[source.CameraKey]
		if latencyMS <= 0 {
			latencyMS = 200
		}
		binding := ingestCameraBinding{CameraKey: source.CameraKey, URI: camera.RtspURL,
			SourceKind: kind, LatencyMS: latencyMS, SourceID: source.SourceID}
		if kind == "gige_mvs" {
			binding.GigE = *camera.GigE
		} else {
			binding.EvidenceDir = filepath.Join(cfg.EvidenceDir, "buffer", evidenceDirName(source.CameraKey))
			binding.EvidenceMaxFiles = cfg.EvidenceMaxFiles
		}
		desired[source.CameraKey] = binding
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
			if ok && (current.SourceKind != binding.SourceKind || current.GigE.SerialNumber != binding.GigE.SerialNumber || current.GigE.DeviceIP != binding.GigE.DeviceIP) {
				removes = append(removes, key)
			}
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

func (m *IngestManager) addPreviewCameras(cfg *Config, desired map[string]ingestCameraBinding) {
	m.mu.Lock()
	refs := make(map[string]int, len(m.previewCameras))
	for key, count := range m.previewCameras {
		refs[key] = count
	}
	m.mu.Unlock()
	used := map[int]bool{}
	for _, binding := range desired {
		used[binding.SourceID] = true
	}
	nextID := 0
	for _, camera := range cfg.Cameras {
		if refs[camera.Key] <= 0 {
			continue
		}
		if _, exists := desired[camera.Key]; exists {
			continue
		}
		for used[nextID] {
			nextID++
		}
		binding := ingestCameraBinding{CameraKey: camera.Key, URI: camera.RtspURL,
			SourceKind: camera.sourceType(), LatencyMS: 200, SourceID: nextID}
		if camera.GigE != nil {
			binding.GigE = *camera.GigE
		}
		desired[camera.Key] = binding
		used[nextID] = true
		nextID++
	}
}

// ingestInferenceSpec is one deployment's model, as the native side expects
// it. Either config_path (a ready-made nvinfer config) or engine_path plus the
// thresholds the manager generates a config from.
type ingestInferenceSpec struct {
	ConfigPath string   `json:"config_path,omitempty"`
	EnginePath string   `json:"engine_path,omitempty"`
	ParserLib  string   `json:"parser_lib,omitempty"`
	Confidence float64  `json:"confidence,omitempty"`
	IoU        float64  `json:"iou,omitempty"`
	MaxObjects int      `json:"max_objects,omitempty"`
	NumClasses int      `json:"num_classes,omitempty"`
	ClassNames []string `json:"class_names,omitempty"`
	Interval   int      `json:"interval,omitempty"` // nvinfer interval: batches skipped between inferences
}

type ingestModelSpec struct {
	ToolKey        string              `json:"tool_key"`
	Task           string              `json:"task"`
	Stage          string              `json:"stage"`
	OperateOn      string              `json:"operate_on,omitempty"`
	TriggerModel   string              `json:"trigger_model,omitempty"`
	TriggerClasses []string            `json:"trigger_classes,omitempty"`
	ActivationMS   int                 `json:"activation_ms,omitempty"`
	Inference      ingestInferenceSpec `json:"inference"`
}

// ingestTrackerSpec configures nvtracker itself. Note what is NOT here:
// DeepStreamTracker.MinTrackFrames and StaleTrackFrames are zone-logic
// parameters (how many consecutive frames confirm a zone state), not tracker
// settings, and belong with zones in Phase 3.
type ingestTrackerSpec struct {
	Enabled  bool   `json:"enabled"`
	LLLib    string `json:"ll_lib,omitempty"`
	LLConfig string `json:"ll_config,omitempty"`
	Width    int    `json:"width,omitempty"`
	Height   int    `json:"height,omitempty"`
}

// ingestMuxSpec sizes a branch's own nvstreammux. Left unset by the Agent so
// the native defaults (which match the v1 runtime) apply; it exists so the
// protocol can carry it and so the on-device verification scripts can vary it.
type ingestMuxSpec struct {
	Width                int `json:"width,omitempty"`
	Height               int `json:"height,omitempty"`
	BatchedPushTimeoutUS int `json:"batched_push_timeout_us,omitempty"`
}

type ingestZoneConfig struct {
	MinTrackFrames   int    `json:"min_track_frames"`
	StaleTrackFrames int    `json:"stale_track_frames"`
	ClassName        string `json:"class_name"`
}

type ingestControlOp struct {
	Op        string `json:"op"`
	CameraKey string `json:"camera_key,omitempty"`
	URI       string `json:"uri,omitempty"`
	LatencyMS int    `json:"latency_ms,omitempty"`
	// No omitempty: source_id 0 is the first camera, and omitting it leaves
	// the native side on its -1 default. That was cosmetically wrong before
	// (it showed up in stats and element names) and is load-bearing now —
	// source_id is the nvstreammux sink pad index a branch links its camera
	// into, and what downstream metadata uses to attribute a detection.
	SourceID     int                  `json:"source_id"`
	DeploymentID string               `json:"deployment_id,omitempty"`
	Cameras      []string             `json:"cameras,omitempty"`
	Inference    *ingestInferenceSpec `json:"inference,omitempty"`
	Models       []ingestModelSpec    `json:"models,omitempty"`
	Measures     []DeepStreamMeasure  `json:"measures,omitempty"`
	Tracker      *ingestTrackerSpec   `json:"tracker,omitempty"`
	Mux          *ingestMuxSpec       `json:"mux,omitempty"`
	Sources      []DeepStreamSource   `json:"sources,omitempty"`
	ZoneConfig   *ingestZoneConfig    `json:"zone_config,omitempty"`
	BranchToken  string               `json:"branch_token,omitempty"`
	SessionID    string               `json:"session_id,omitempty"`
	PreviewMode  string               `json:"preview_mode,omitempty"`
	SDP          string               `json:"sdp,omitempty"`
	Candidate    string               `json:"candidate,omitempty"`
	MLine        int                  `json:"mline,omitempty"`
	// GigE/MVS discovery (mvs_discover) and start_preview's camera identity.
	// The embedded pointer flattens the camera identity to the top level of
	// the op object, matching what ingest_manager.cpp's handle_mvs reads;
	// nil for every op that doesn't need it.
	RequestID string `json:"request_id,omitempty"`
	*GigECameraConfig
	// SourceKind == "mvs" on a start_preview op tells the runtime this camera
	// is a directly-attached GigE device, not an ingest-topology source.
	SourceKind string `json:"source_kind,omitempty"`
	// Evidence recording for this camera, on add_camera only. Empty
	// EvidenceDir means this camera does not buffer evidence.
	EvidenceDir      string `json:"evidence_dir,omitempty"`
	EvidenceMaxFiles int    `json:"evidence_max_files,omitempty"`
}

// ingestBranchSpec is the desired state of one Workflow branch. It carries the
// model, not just the camera set: a deployment that swaps models keeps the
// same cameras, so comparing camera keys alone would silently leave the old
// model running on the Edge.
type ingestBranchSpec struct {
	Cameras     []string
	Inference   *ingestInferenceSpec
	Models      []ingestModelSpec
	Measures    []DeepStreamMeasure
	Tracker     *ingestTrackerSpec
	Mux         *ingestMuxSpec
	Sources     []DeepStreamSource
	ZoneConfig  *ingestZoneConfig
	BranchToken string
}

func equalSpecPtr[T comparable](a, b *T) bool {
	if a == nil || b == nil {
		return a == b
	}
	return *a == *b
}

func (s ingestBranchSpec) equal(other ingestBranchSpec) bool {
	return reflect.DeepEqual(s, other)
}

func branchToken(spec ingestBranchSpec) string {
	spec.BranchToken = ""
	raw, _ := json.Marshal(spec)
	sum := sha256.Sum256(raw)
	return fmt.Sprintf("%x", sum[:8])
}

// branchInferenceSpec converts a branch's manifest inference block into the
// native contract, or returns nil when this deployment should run model-free.
//
// A missing engine file yields nil rather than a spec: the native side refuses
// to build an engine inline (it would block every camera and Workflow on the
// Edge for minutes), so sending a spec whose engine does not exist would just
// fail the branch. Running it model-free keeps ingest, preview and evidence
// working until the engine build completes and the next reconcile picks it up.
func branchInferenceSpec(branch EdgeWorkflowBranch) *ingestInferenceSpec {
	engine := strings.TrimSpace(branch.Inference.EnginePath)
	if engine == "" {
		return nil
	}
	if info, err := os.Stat(engine); err != nil || info.IsDir() || info.Size() == 0 {
		log.Printf("[single-ingest] deployment=%s engine not ready (%s) — attaching without a model",
			branch.Deployment.DeploymentID, engine)
		return nil
	}
	return &ingestInferenceSpec{
		EnginePath: engine,
		Confidence: branch.Inference.Confidence,
		IoU:        branch.Inference.IoU,
		MaxObjects: branch.Inference.MaxObjects,
		NumClasses: len(branch.Inference.ClassNames),
		ClassNames: append([]string(nil), branch.Inference.ClassNames...),
		Interval:   branch.Inference.Interval,
	}
}

func branchModelSpecs(branch EdgeWorkflowBranch) []ingestModelSpec {
	models := append([]DeepStreamModel(nil), branch.Models...)
	if len(models) == 0 && branch.Inference.ToolKey != "" {
		models = []DeepStreamModel{{DeepStreamInference: branch.Inference, Task: "detect", Stage: "primary"}}
	}
	// The native chain is ordered: primary must precede tracker and every
	// secondary. Preserve author order within each stage for deterministic IDs.
	sort.SliceStable(models, func(i, j int) bool {
		return models[i].Stage == "primary" && models[j].Stage != "primary"
	})
	result := make([]ingestModelSpec, 0, len(models))
	for _, model := range models {
		engine := strings.TrimSpace(model.EnginePath)
		if engine == "" {
			return nil
		}
		if info, err := os.Stat(engine); err != nil || info.IsDir() || info.Size() == 0 {
			log.Printf("[single-ingest] deployment=%s model=%s engine not ready (%s)", branch.Deployment.DeploymentID, model.ToolKey, engine)
			return nil
		}
		result = append(result, ingestModelSpec{ToolKey: model.ToolKey, Task: model.Task, Stage: model.Stage,
			OperateOn: model.OperateOn, TriggerModel: model.TriggerModel, TriggerClasses: append([]string(nil), model.TriggerClasses...), ActivationMS: model.ActivationMS,
			Inference: ingestInferenceSpec{EnginePath: engine, Confidence: model.Confidence, IoU: model.IoU, MaxObjects: model.MaxObjects,
				NumClasses: len(model.ClassNames), ClassNames: append([]string(nil), model.ClassNames...), Interval: model.Interval}})
	}
	return result
}

// desiredIngestBranches maps each active deployment to the branch spec the
// native process should run: the sorted camera keys it consumes (restricted to
// cameras actually bound on this Edge) plus its model and tracker settings.
func desiredIngestBranches(topology EdgeIngestTopology, bound map[string]ingestCameraBinding) map[string]ingestBranchSpec {
	desired := make(map[string]ingestBranchSpec, len(topology.Branches))
	for _, branch := range topology.Branches {
		var keys []string
		var sources []DeepStreamSource
		for _, source := range branch.Sources {
			if binding, ok := bound[source.CameraKey]; ok {
				keys = append(keys, source.CameraKey)
				source.SourceID = binding.SourceID
				sources = append(sources, source)
			}
		}
		if len(keys) == 0 {
			continue
		}
		sort.Strings(keys)
		sort.Slice(sources, func(i, j int) bool { return sources[i].SourceID < sources[j].SourceID })
		className := "object"
		if len(branch.Event.Classes) > 0 && strings.TrimSpace(branch.Event.Classes[0]) != "" {
			className = branch.Event.Classes[0]
		}
		modelSpecs := branchModelSpecs(branch)
		if len(branch.Models) > 0 && len(modelSpecs) != len(branch.Models) {
			log.Printf("[single-ingest] deployment=%s waiting for all %d model engines before materializing branch",
				branch.Deployment.DeploymentID, len(branch.Models))
			continue
		}
		var measures []DeepStreamMeasure
		if len(modelSpecs) > 0 {
			// A measure rides on its reference model's frame events, so it is
			// sent only with the models it references.
			measures = append(measures, branch.Measures...)
		}
		spec := ingestBranchSpec{Cameras: keys, Sources: sources, Inference: branchInferenceSpec(branch), Models: modelSpecs, Measures: measures,
			ZoneConfig: &ingestZoneConfig{MinTrackFrames: branch.Tracker.MinTrackFrames,
				StaleTrackFrames: branch.Tracker.StaleTrackFrames, ClassName: className}}
		if spec.Inference != nil || len(spec.Models) > 0 {
			// nvtracker only makes sense behind inference.
			spec.Tracker = &ingestTrackerSpec{Enabled: branch.Tracker.Enabled}
		}
		spec.BranchToken = branchToken(spec)
		desired[branch.Deployment.DeploymentID] = spec
	}
	return desired
}

// diffIngestBranches: any change to the spec — cameras, model, or tracker — is
// an add, and the native side replaces the branch atomically on re-add. Batch
// size is fixed when a branch's chain is built, so a changed camera set cannot
// be patched in place either way.
func diffIngestBranches(applied, desired map[string]ingestBranchSpec) (adds []ingestControlOp, removes []string) {
	for deploymentID, spec := range desired {
		if current, ok := applied[deploymentID]; ok && current.equal(spec) {
			continue
		}
		adds = append(adds, ingestControlOp{
			Op:           "add_branch",
			DeploymentID: deploymentID,
			Cameras:      spec.Cameras,
			Inference:    spec.Inference,
			Models:       spec.Models,
			Measures:     spec.Measures,
			Tracker:      spec.Tracker,
			Mux:          spec.Mux,
			Sources:      spec.Sources,
			ZoneConfig:   spec.ZoneConfig,
			BranchToken:  spec.BranchToken,
		})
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
	BranchToken  string   `json:"branch_token,omitempty"`
	// InferFPS is this Workflow's own inference rate. Compared against the
	// camera's FPS it separates "this Workflow cannot keep up" from an ingest
	// problem — the branch's leaky queue drops frames for that branch alone.
	InferFPS    float64             `json:"infer_fps,omitempty"`
	Models      []IngestModelStatus `json:"models,omitempty"`
	Zones       int                 `json:"zones,omitempty"`
	Tracked     int64               `json:"tracked,omitempty"`
	Armed       int64               `json:"armed,omitempty"`
	Inside      int64               `json:"inside,omitempty"`
	EventsTotal int64               `json:"events_total,omitempty"`
}

type IngestModelStatus struct {
	ToolKey       string  `json:"tool_key"`
	Task          string  `json:"task"`
	Stage         string  `json:"stage"`
	GIEID         int     `json:"gie_id"`
	FPS           float64 `json:"fps"`
	InferredTotal int64   `json:"inferred_total"`
	DutyCyclePct  float64 `json:"duty_cycle_percent"`
	EngineBytes   int64   `json:"engine_bytes"`
	Active        bool    `json:"active"`
	State         string  `json:"state"`
	LastError     string  `json:"last_error,omitempty"`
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
			LatencyMS: binding.LatencyMS, SourceID: binding.SourceID, SourceKind: binding.SourceKind,
			EvidenceDir: binding.EvidenceDir, EvidenceMaxFiles: binding.EvidenceMaxFiles}
		if binding.SourceKind == "gige_mvs" {
			gige := binding.GigE
			op.GigECameraConfig = &gige
		}
		if err := encoder.Encode(op); err != nil {
			return fmt.Errorf("write add_camera: %w", err)
		}
	}
	return nil
}

// ingestStatusLine is one NDJSON line from the native process's stdout.
type ingestStatusLine struct {
	Type           string              `json:"type"`
	CameraKey      string              `json:"camera_key"`
	SourceID       int                 `json:"source_id"`
	State          string              `json:"state"`
	Codec          string              `json:"codec"`
	FPS            float64             `json:"fps"`
	KBps           float64             `json:"kbps"`
	Reconnects     int                 `json:"reconnects"`
	LastFrameAgeMS int64               `json:"last_frame_age_ms"`
	LastError      string              `json:"last_error"`
	Reason         string              `json:"reason"`
	DeploymentID   string              `json:"deployment_id"`
	BranchToken    string              `json:"branch_token"`
	Cameras        []string            `json:"cameras"`
	InferFPS       float64             `json:"infer_fps"`
	Models         []IngestModelStatus `json:"models"`
	Zones          int                 `json:"zones"`
	Tracked        int64               `json:"tracked"`
	Armed          int64               `json:"armed"`
	Inside         int64               `json:"inside"`
	EventsTotal    int64               `json:"events_total"`
	// Present only on type:"event" lines — the detection payload, forwarded
	// to the deployment's sink verbatim so the v1 contract is preserved.
	Payload json.RawMessage `json:"payload"`
	// Also event-only: the exact frame this detection was made on, already
	// written to disk by the native side. Alongside Payload rather than inside
	// it, because it is transport between the two processes and must not reach
	// ai-service or user Python.
	SnapshotPath string          `json:"snapshot_path"`
	SessionID    string          `json:"session_id"`
	SDP          string          `json:"sdp"`
	Candidate    string          `json:"candidate"`
	MLine        int             `json:"mline"`
	Metadata     json.RawMessage `json:"metadata"`
	// mvs_result only: reply to one mvs_discover|mvs_read|mvs_apply, correlated
	// by RequestID.
	RequestID string          `json:"request_id"`
	OK        *bool           `json:"ok"`
	Error     string          `json:"error"`
	Data      json.RawMessage `json:"data"`
}

func parseIngestStatusLine(line []byte) (ingestStatusLine, bool) {
	var status ingestStatusLine
	if err := json.Unmarshal(line, &status); err != nil {
		return ingestStatusLine{}, false
	}
	switch status.Type {
	case "ready", "ingest_state", "ingest_stats", "branch_state", "branch_stats", "event",
		"preview_offer", "preview_ice", "preview_state", "preview_overlay", "mvs_result":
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
	// sinks routes an event line to the deployment that produced it. v1 had
	// one native process per deployment, so its stdout was already scoped;
	// here one process serves the whole Edge and the deployment_id on each
	// event is what identifies the owner.
	sinks                map[string]*deepStreamEventSink
	preview              map[string]chan ingestStatusLine
	previewCameras       map[string]int
	previewSessionCamera map[string]string
	// pendingMVS correlates one in-flight mvs_discover|mvs_read|mvs_apply to
	// the goroutine waiting on its mvs_result line, keyed by request id.
	pendingMVS map[string]chan ingestStatusLine
	mvsSeq     uint64
	controls   chan ingestControlOp
	restarts   int
	up         bool

	// procCancel cancels the currently-running native process's context,
	// which exec.CommandContext turns into a kill. Set at the start of each
	// runOnce, used by the stall watchdog to force a fresh process when a
	// camera's own in-process reconnect logic gets wedged (see forceRestart).
	procCancel context.CancelFunc
	// lastForcedRestart debounces the watchdog: a freshly-launched process
	// needs real time to reconnect before its cameras look healthy again, so
	// the watchdog must not immediately re-trigger on the same stall.
	lastForcedRestart time.Time
}

// RegisterEventSink attaches a deployment's envelope identity and Python logic
// to the ingest process's event stream. Called by the supervisor once the
// deployment's Python filter is running; replacing an existing registration is
// how a logic-only redeploy swaps main.py without the native side noticing.
func (m *IngestManager) RegisterEventSink(deployment DeploymentDTO, manifest DeepStreamManifest, filter *pythonMetadataFilter) {
	cfg := m.loadConfig()
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.sinks == nil {
		m.sinks = map[string]*deepStreamEventSink{}
	}
	m.sinks[deployment.ID] = newDeepStreamEventSink(cfg, deployment, manifest, filter)
}

func (m *IngestManager) UnregisterEventSink(deploymentID string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	delete(m.sinks, deploymentID)
}

func (m *IngestManager) StartPreview(ctx context.Context, sessionID, cameraKey string) (<-chan ingestStatusLine, error) {
	return m.StartPreviewMode(ctx, sessionID, cameraKey, "raw", "")
}

func (m *IngestManager) StartPreviewMode(ctx context.Context, sessionID, cameraKey, mode, deploymentID string) (<-chan ingestStatusLine, error) {
	bundleMaintenance.RLock()
	defer bundleMaintenance.RUnlock()
	if bundleInstalling.Load() {
		return nil, fmt.Errorf("device update is installing")
	}
	if sessionID == "" || cameraKey == "" {
		return nil, fmt.Errorf("preview session_id and camera_key are required")
	}
	if lookupCameraURL(m.loadConfig(), cameraKey) == "" {
		return nil, fmt.Errorf("camera %s is not configured on this Edge", cameraKey)
	}
	ch := make(chan ingestStatusLine, 128)
	m.mu.Lock()
	if !m.up {
		m.mu.Unlock()
		return nil, fmt.Errorf("single-ingest runtime is unavailable")
	}
	if m.preview == nil {
		m.preview = map[string]chan ingestStatusLine{}
	}
	if _, exists := m.preview[sessionID]; exists {
		m.mu.Unlock()
		return nil, fmt.Errorf("preview session %s already exists", sessionID)
	}
	m.preview[sessionID] = ch
	m.previewCameras[cameraKey]++
	m.previewSessionCamera[sessionID] = cameraKey
	m.mu.Unlock()
	ready := time.NewTimer(15 * time.Second)
	defer ready.Stop()
	tick := time.NewTicker(100 * time.Millisecond)
	defer tick.Stop()
	for {
		m.mu.Lock()
		status, ok := m.statuses[cameraKey]
		m.mu.Unlock()
		if ok && status.State == "streaming" && status.Codec != "" {
			break
		}
		select {
		case <-ctx.Done():
			m.releasePreview(sessionID, cameraKey)
			return nil, ctx.Err()
		case <-ready.C:
			m.releasePreview(sessionID, cameraKey)
			return nil, fmt.Errorf("camera %s did not become ready for preview", cameraKey)
		case <-tick.C:
		}
	}
	if mode == "" {
		mode = "raw"
	}
	if mode == "ai" && deploymentID == "" {
		m.releasePreview(sessionID, cameraKey)
		return nil, fmt.Errorf("AI preview requires deployment_id")
	}
	if err := m.sendControl(ctx, ingestControlOp{Op: "start_preview", SessionID: sessionID, CameraKey: cameraKey, PreviewMode: mode, DeploymentID: deploymentID}); err != nil {
		m.releasePreview(sessionID, cameraKey)
		return nil, err
	}
	return ch, nil
}

func mvsCameraKey(cfg *Config, cam GigECameraConfig) string {
	cameraKey := "mvs:" + cam.SerialNumber
	if cfg == nil {
		return cameraKey
	}
	for _, configured := range cfg.Cameras {
		if configured.sourceType() == "gige_mvs" && configured.GigE != nil &&
			configured.GigE.SerialNumber == cam.SerialNumber {
			return configured.Key
		}
	}
	return cameraKey
}

func (m *IngestManager) StartMVSPreviewMode(ctx context.Context, sessionID string, cam GigECameraConfig, mode, deploymentID string) (<-chan ingestStatusLine, error) {
	bundleMaintenance.RLock()
	defer bundleMaintenance.RUnlock()
	if bundleInstalling.Load() {
		return nil, fmt.Errorf("device update is installing")
	}
	if sessionID == "" {
		return nil, fmt.Errorf("preview session_id is required")
	}
	if mode == "" {
		mode = "raw"
	}
	if mode != "raw" && mode != "ai" && mode != "still" {
		return nil, fmt.Errorf("unsupported preview mode %q", mode)
	}
	if mode == "ai" && deploymentID == "" {
		return nil, fmt.Errorf("AI preview requires deployment_id")
	}
	ch := make(chan ingestStatusLine, 128)
	cameraKey := mvsCameraKey(gConfig.Load(), cam)
	// Prefer the configured Camera Node key so preview and Workflow inference
	// resolve to the same desired source. The synthetic key remains a fallback
	// for a discovered-but-not-yet-saved camera.
	m.mu.Lock()
	if !m.up {
		m.mu.Unlock()
		return nil, fmt.Errorf("GigE camera runtime is unavailable (SINGLE_INGEST_V2 must be enabled)")
	}
	if m.preview == nil {
		m.preview = map[string]chan ingestStatusLine{}
	}
	if _, exists := m.preview[sessionID]; exists {
		m.mu.Unlock()
		return nil, fmt.Errorf("preview session %s already exists", sessionID)
	}
	m.preview[sessionID] = ch
	m.previewSessionCamera[sessionID] = cameraKey
	m.previewCameras[cameraKey]++
	m.mu.Unlock()
	if !strings.HasPrefix(cameraKey, "mvs:") {
		deadline := time.NewTimer(12 * time.Second)
		tick := time.NewTicker(100 * time.Millisecond)
		defer deadline.Stop()
		defer tick.Stop()
		for {
			m.mu.Lock()
			status, ready := m.statuses[cameraKey]
			m.mu.Unlock()
			if ready && status.State == "streaming" && status.Codec == "raw" {
				break
			}
			select {
			case <-ctx.Done():
				m.releasePreview(sessionID, cameraKey)
				return nil, ctx.Err()
			case <-deadline.C:
				m.releasePreview(sessionID, cameraKey)
				return nil, fmt.Errorf("GigE camera %s did not enter shared ingest", cameraKey)
			case <-tick.C:
			}
		}
	}

	op := ingestControlOp{
		Op:               "start_preview",
		SessionID:        sessionID,
		CameraKey:        cameraKey,
		PreviewMode:      mode,
		DeploymentID:     deploymentID,
		SourceKind:       "mvs",
		GigECameraConfig: &cam,
	}
	if err := m.sendControl(ctx, op); err != nil {
		// Pass the real cameraKey: releasePreview only decrements
		// previewCameras[cameraKey] for a non-empty key, so "" here leaked the
		// increment taken above and pinned the camera in shared ingest.
		m.releasePreview(sessionID, cameraKey)
		return nil, err
	}
	return ch, nil
}

func (m *IngestManager) SendPreviewAnswer(ctx context.Context, sessionID, sdp string) error {
	return m.sendControl(ctx, ingestControlOp{Op: "preview_answer", SessionID: sessionID, SDP: sdp})
}

func (m *IngestManager) SendPreviewICE(ctx context.Context, sessionID, candidate string, mline int) error {
	return m.sendControl(ctx, ingestControlOp{Op: "preview_ice", SessionID: sessionID, Candidate: candidate, MLine: mline})
}

// StopPreview asks the native runtime to tear the viewer leg down. The
// returned error means the stop never reached it and the leg may still be
// streaming.
func (m *IngestManager) StopPreview(ctx context.Context, sessionID string) error {
	m.mu.Lock()
	cameraKey := m.previewSessionCamera[sessionID]
	m.mu.Unlock()
	err := m.sendControl(ctx, ingestControlOp{Op: "stop_preview", SessionID: sessionID})
	m.releasePreview(sessionID, cameraKey)
	return err
}

func (m *IngestManager) sendControl(ctx context.Context, op ingestControlOp) error {
	m.mu.Lock()
	up := m.up
	m.mu.Unlock()
	if !up {
		return fmt.Errorf("single-ingest runtime is unavailable")
	}
	select {
	case m.controls <- op:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func (m *IngestManager) releasePreview(sessionID, cameraKey string) {
	m.mu.Lock()
	delete(m.preview, sessionID)
	delete(m.previewSessionCamera, sessionID)
	if cameraKey != "" && m.previewCameras[cameraKey] > 0 {
		m.previewCameras[cameraKey]--
		if m.previewCameras[cameraKey] == 0 {
			delete(m.previewCameras, cameraKey)
		}
	}
	m.mu.Unlock()
}

func (m *IngestManager) routePreview(line ingestStatusLine) {
	m.mu.Lock()
	ch := m.preview[line.SessionID]
	m.mu.Unlock()
	if ch == nil {
		return
	}
	select {
	case ch <- line:
	default:
		log.Printf("[live-preview] signaling queue full for session=%s", line.SessionID)
	}
}

// --- GigE / MVS camera control ---------------------------------------------
//
// Discovery, read, and apply run in the native ai-edge-ingest-manager process:
// one owner of the camera handle, one serialising worker, so the exclusive-open
// race that produced MV_E_ACCESS_DENIED on Apply cannot happen. Each call sends
// one NDJSON op and blocks on the correlated mvs_result line.

func (m *IngestManager) mvsCall(ctx context.Context, op ingestControlOp) (json.RawMessage, error) {
	m.mu.Lock()
	if !m.up {
		m.mu.Unlock()
		return nil, fmt.Errorf("GigE camera runtime is unavailable (SINGLE_INGEST_V2 must be enabled)")
	}
	if m.pendingMVS == nil {
		m.pendingMVS = map[string]chan ingestStatusLine{}
	}
	m.mvsSeq++
	id := fmt.Sprintf("mvs-%d", m.mvsSeq)
	ch := make(chan ingestStatusLine, 1)
	m.pendingMVS[id] = ch
	m.mu.Unlock()
	defer func() {
		m.mu.Lock()
		delete(m.pendingMVS, id)
		m.mu.Unlock()
	}()

	op.RequestID = id
	if err := m.sendControl(ctx, op); err != nil {
		return nil, err
	}
	select {
	case <-ctx.Done():
		return nil, ctx.Err()
	case line := <-ch:
		if line.OK == nil || !*line.OK {
			if line.Error != "" {
				return nil, fmt.Errorf("%s", line.Error)
			}
			return nil, fmt.Errorf("MVS operation failed")
		}
		return line.Data, nil
	}
}

func (m *IngestManager) MVSDiscover(ctx context.Context) ([]GigEDevice, error) {
	data, err := m.mvsCall(ctx, ingestControlOp{Op: "mvs_discover"})
	if err != nil {
		return nil, err
	}
	var out struct {
		Devices []GigEDevice `json:"devices"`
	}
	if err := json.Unmarshal(data, &out); err != nil {
		return nil, fmt.Errorf("decode MVS discovery result: %w", err)
	}
	return out.Devices, nil
}

func (m *IngestManager) ExpectedBranchToken(deploymentID string) (string, error) {
	cfg := m.loadConfig()
	topology, _, err := m.snapshot()
	if err != nil {
		return "", fmt.Errorf("read single-ingest topology: %w", err)
	}
	if cfg == nil {
		return "", fmt.Errorf("single-ingest config is unavailable")
	}
	bound, _ := desiredIngestCameras(cfg, topology)
	spec, ok := desiredIngestBranches(topology, bound)[deploymentID]
	if !ok || spec.BranchToken == "" {
		return "", fmt.Errorf("single-ingest branch %s is not in desired topology", deploymentID)
	}
	return spec.BranchToken, nil
}

func (m *IngestManager) WaitForBranch(ctx context.Context, deploymentID, expectedToken string, timeout time.Duration) error {
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	ticker := time.NewTicker(100 * time.Millisecond)
	defer ticker.Stop()
	for {
		m.mu.Lock()
		branch, ok := m.branches[deploymentID]
		up := m.up
		m.mu.Unlock()
		if ok && (expectedToken == "" || branch.BranchToken == expectedToken) {
			switch branch.State {
			case "attached", "running":
				return nil
			case "failed", "replacement_failed":
				return fmt.Errorf("single-ingest branch failed to attach")
			}
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-timer.C:
			if !up {
				return fmt.Errorf("single-ingest runtime is unavailable")
			}
			return fmt.Errorf("timed out waiting for single-ingest branch")
		case <-ticker.C:
		}
	}
}

// routeEvent hands one detection to its deployment's sink. An event for a
// deployment with no sink is dropped rather than spooled: without the
// manifest there is no envelope identity to give it, and a mis-attributed
// event is worse than a missing one.
func (m *IngestManager) routeEvent(line ingestStatusLine) {
	m.mu.Lock()
	sink := m.sinks[line.DeploymentID]
	m.mu.Unlock()
	if sink == nil {
		log.Printf("[single-ingest] event for unregistered deployment=%s discarded", line.DeploymentID)
		return
	}
	detection := deepStreamDetection{SourceID: line.SourceID, Payload: line.Payload, SnapshotPath: line.SnapshotPath}
	if err := sink.handle(detection); err != nil {
		log.Printf("[single-ingest] deployment=%s event handling failed: %v", line.DeploymentID, err)
	}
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
			cmd.Stderr = os.Stderr
			if err := cmd.Start(); err != nil {
				return nil, nil, nil, err
			}
			return stdin, stdout, cmd.Wait, nil
		},
		statuses:             map[string]IngestCameraStatus{},
		branches:             map[string]IngestBranchStatus{},
		preview:              map[string]chan ingestStatusLine{},
		previewCameras:       map[string]int{},
		previewSessionCamera: map[string]string{},
		controls:             make(chan ingestControlOp, 256),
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

// stallWatchdogInterval is how often RunStallWatchdog checks camera health.
const stallWatchdogInterval = 30 * time.Second

// stallWatchdogThreshold is how long a camera that has streamed before may go
// without a new frame before the watchdog forces a fresh native process.
// It is well beyond the native side's own reconnect ceiling (backoff caps at
// 60s there) so this never fights a reconnect already in progress — it only
// fires once that in-process recovery has demonstrably not worked.
const stallWatchdogThreshold = 5 * time.Minute

// stallWatchdogCooldown debounces repeated restarts: a freshly-launched
// native process needs real time to reconnect every camera before the
// watchdog's next tick would otherwise see the same stale LastFrameAt and
// force another restart before the new process even had a chance.
const stallWatchdogCooldown = 3 * time.Minute

// RunStallWatchdog is a safety net Run() cannot provide on its own: Run only
// notices the native process exiting, but a camera can go silently stuck
// (state stops advancing, no more frames) while the process itself stays
// alive — e.g. schedule_reconnect's own retry_timeout_id guard becomes a
// permanent no-op if a reconnect attempt is ever left scheduled without
// firing. That leaves state_tick's own stall detection blind (it only checks
// sources currently in SourceState::Streaming), so the camera can sit dead
// for days with nothing to make it retry. Forcing the whole native process to
// restart is the same recovery an operator has always had to do by hand
// (`systemctl restart edge-agent`) — this makes it automatic.
func (m *IngestManager) RunStallWatchdog(ctx context.Context) {
	ticker := time.NewTicker(stallWatchdogInterval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			m.checkStalledCameras()
		}
	}
}

func (m *IngestManager) checkStalledCameras() {
	m.mu.Lock()
	if time.Since(m.lastForcedRestart) < stallWatchdogCooldown {
		m.mu.Unlock()
		return
	}
	cancel := m.procCancel
	var stalled []string
	now := time.Now()
	for key, status := range m.statuses {
		// Only cameras that have actually streamed before qualify: a camera
		// still connecting for the first time, or genuinely unbound from any
		// Workflow, must never trigger this — there is nothing wedged, it
		// simply has never had a frame to report yet.
		if status.LastFrameAt == nil {
			continue
		}
		if now.Sub(*status.LastFrameAt) >= stallWatchdogThreshold {
			stalled = append(stalled, fmt.Sprintf("%s (no frame for %s, state=%s, last_error=%q)",
				key, now.Sub(*status.LastFrameAt).Round(time.Second), status.State, status.LastError))
		}
	}
	if len(stalled) > 0 {
		m.lastForcedRestart = now
	}
	m.mu.Unlock()

	if len(stalled) == 0 || cancel == nil {
		return
	}
	log.Printf("[ingest] stall watchdog: forcing native process restart — %s", strings.Join(stalled, "; "))
	cancel()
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
	m.procCancel = cancel
	m.mu.Unlock()
	defer func() {
		m.mu.Lock()
		m.procCancel = nil
		m.mu.Unlock()
	}()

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
	appliedBranches := map[string]ingestBranchSpec{}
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
		m.addPreviewCameras(cfg, desired)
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
			appliedBranches[op.DeploymentID] = ingestBranchSpec{
				Cameras: op.Cameras, Inference: op.Inference, Models: op.Models, Measures: op.Measures, Tracker: op.Tracker, Mux: op.Mux,
				Sources: op.Sources, ZoneConfig: op.ZoneConfig, BranchToken: op.BranchToken,
			}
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
		case op := <-m.controls:
			if err := encoder.Encode(op); err != nil {
				cancel()
				<-readerDone
				return fmt.Errorf("preview control write failed: %w", err)
			}
		}
	}
}

func (m *IngestManager) applyStatus(line ingestStatusLine) {
	// Events are not status: they carry a payload to spool rather than state to
	// display, and routeEvent takes the lock itself.
	if line.Type == "event" {
		m.routeEvent(line)
		return
	}
	if line.Type == "preview_offer" || line.Type == "preview_ice" || line.Type == "preview_state" || line.Type == "preview_overlay" {
		m.routePreview(line)
		return
	}
	if line.Type == "mvs_result" {
		m.mu.Lock()
		ch := m.pendingMVS[line.RequestID]
		m.mu.Unlock()
		if ch != nil {
			select {
			case ch <- line:
			default:
			}
		}
		return
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	if line.Type == "branch_state" {
		if line.State == "removed" {
			delete(m.branches, line.DeploymentID)
		} else {
			// Preserve the last known rate: branch_state fires on attach and
			// failure, branch_stats carries the throughput.
			branch := m.branches[line.DeploymentID]
			branch.DeploymentID = line.DeploymentID
			branch.BranchToken = line.BranchToken
			branch.State = line.State
			branch.Cameras = line.Cameras
			m.branches[line.DeploymentID] = branch
		}
		return
	}
	if line.Type == "branch_stats" {
		branch, ok := m.branches[line.DeploymentID]
		if !ok {
			// Stats can arrive before the attach line is processed.
			branch.DeploymentID = line.DeploymentID
		}
		branch.InferFPS = line.InferFPS
		branch.Models = append([]IngestModelStatus(nil), line.Models...)
		branch.Zones = line.Zones
		branch.Tracked = line.Tracked
		branch.Armed = line.Armed
		branch.Inside = line.Inside
		branch.EventsTotal = line.EventsTotal
		if line.State != "" {
			branch.State = line.State
		}
		m.branches[line.DeploymentID] = branch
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
