package main

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

// Image Measure node (ADR 009) contract between the Workflow definition, the
// native add_branch op, the native frame NDJSON and Python main(event).

func measureDefinition(measureConfig string) []byte {
	return []byte(`{"schema_version":2,"runtime":{"backend":"deepstream"},"nodes":[
		{"id":"camera-node","type":"tool","data":{"toolType":"camera","tool_key":"camera-1","config":{"camera_key":"cam1","zones":[{"id":"z","name":"Z","polygon":[[0,0],[1,0],[1,1]]}]}}},
		{"id":"model-node","type":"tool","data":{"toolType":"model","tool_key":"model-1","config":{"stage":"primary","task":"detect","class_names":["5","D","1"]}}},
		{"id":"pose-node","type":"tool","data":{"toolType":"model","tool_key":"pose-1","config":{"stage":"secondary","task":"pose","operate_on":"full_frame","trigger_model":"model-1","trigger_classes":["5"]}}},
		{"id":"detect-2-node","type":"tool","data":{"toolType":"model","tool_key":"detect-2","config":{"stage":"secondary","task":"detect","trigger_model":"model-1","trigger_classes":["5"]}}},
		{"id":"measure-node","type":"tool","data":{"toolType":"measure","tool_key":"measure-1","config":` + measureConfig + `}},
		{"id":"event-node","type":"tool","data":{"toolType":"event","tool_key":"event-1","config":{"event_type":"sizemark.center_line","schema_version":1}}}
	]}`)
}

var measureModelPaths = map[string]string{"model-1": "/m/a.pt", "pose-1": "/m/b.pt", "detect-2": "/m/c.pt"}

const validMeasureConfig = `{"operation":"line_distance","camera_node":"camera-1","roi":[[0,0.35],[1,0.35],[1,0.62],[0,0.62]],
	"line_orientation":"horizontal","line_color":"white","max_tilt_deg":3,"reference_model":"model-1","reference_classes":["5","D"],
	"center_mode":"groups","group_count":3,"scale_method":"reference_height_mm","reference_height_mm":null,"every_n_frames":2,"budget_ms":15}`

func TestCompileDeepStreamManifestCompilesMeasureNodes(t *testing.T) {
	manifest, err := compileDeepStreamManifest(measureDefinition(validMeasureConfig), DeploymentDTO{}, measureModelPaths)
	if err != nil {
		t.Fatal(err)
	}
	if len(manifest.Measures) != 1 {
		t.Fatalf("measures = %+v", manifest.Measures)
	}
	m := manifest.Measures[0]
	if m.ToolKey != "measure-1" || m.CameraKey != "cam1" || m.ReferenceModel != "model-1" || m.CenterMode != "groups" ||
		m.GroupCount != 3 || m.EveryNFrames != 2 || m.BudgetMS != 15 || m.MaxTiltDeg != 3 || len(m.ROI) != 4 ||
		!slices.Equal(m.ReferenceClasses, []string{"5", "D"}) {
		t.Fatalf("measure contract was lost: %+v", m)
	}
	// An empty scale stays absent on the wire: the runtime must see "not
	// entered yet" (distance_mm null), never a zero that would scale to 0 mm.
	if m.ReferenceHeightMM != nil {
		t.Fatalf("empty reference_height_mm became %v", *m.ReferenceHeightMM)
	}
	raw, err := json.Marshal(manifest)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(raw), `"reference_height_mm":`) || !strings.Contains(string(raw), `"measures":[{"tool_key":"measure-1"`) {
		t.Fatalf("unexpected measure encoding: %s", raw)
	}

	withScale := strings.Replace(validMeasureConfig, `"reference_height_mm":null`, `"reference_height_mm":5.2`, 1)
	manifest, err = compileDeepStreamManifest(measureDefinition(withScale), DeploymentDTO{}, measureModelPaths)
	if err != nil || manifest.Measures[0].ReferenceHeightMM == nil || *manifest.Measures[0].ReferenceHeightMM != 5.2 {
		t.Fatalf("reference_height_mm was not carried: %+v err=%v", manifest.Measures, err)
	}

	pose := strings.Replace(validMeasureConfig, `"reference_model":"model-1"`, `"reference_model":"pose-1"`, 1)
	if _, err := compileDeepStreamManifest(measureDefinition(pose), DeploymentDTO{}, measureModelPaths); err != nil {
		t.Fatalf("a secondary pose reference must be accepted: %v", err)
	}
}

func TestCompileDeepStreamManifestRejectsInvalidMeasures(t *testing.T) {
	cases := map[string][2]string{
		"unknown reference":    {`"reference_model":"model-1"`, `"reference_model":"model-9"`},
		"secondary detect":     {`"reference_model":"model-1"`, `"reference_model":"detect-2"`},
		"two-point roi":        {`"roi":[[0,0.35],[1,0.35],[1,0.62],[0,0.62]]`, `"roi":[[0,0.35],[1,0.35]]`},
		"roi outside frame":    {`[0,0.62]]`, `[0,1.62]]`},
		"groups without count": {`"group_count":3`, `"group_count":1`},
		"unknown camera node":  {`"camera_node":"camera-1"`, `"camera_node":"camera-9"`},
		"unknown operation":    {`"operation":"line_distance"`, `"operation":"opencv_code"`},
	}
	for name, change := range cases {
		config := strings.Replace(validMeasureConfig, change[0], change[1], 1)
		if config == validMeasureConfig {
			t.Fatalf("%s: replacement did not apply", name)
		}
		if _, err := compileDeepStreamManifest(measureDefinition(config), DeploymentDTO{}, measureModelPaths); err == nil {
			t.Errorf("%s: expected compile error", name)
		}
	}
}

// The add_branch op is what the native parse_branch_measures reads, so the
// test asserts on its encoded bytes, field by field.
func TestDesiredIngestBranchesSendsMeasuresToNative(t *testing.T) {
	dir := t.TempDir()
	engine := filepath.Join(dir, "primary.engine")
	if err := os.WriteFile(engine, []byte("engine"), 0o600); err != nil {
		t.Fatal(err)
	}
	height := 5.2
	measure := DeepStreamMeasure{ToolKey: "measure-1", Operation: "line_distance", CameraKey: "cam1",
		ROI: [][]float64{{0, 0.3}, {1, 0.3}, {1, 0.6}}, LineOrientation: "horizontal", LineColor: "white",
		SaturationMax: 60, MaxTiltDeg: 5, ReferenceModel: "model-1", CenterMode: "row", ScaleMethod: "reference_height_mm",
		ReferenceHeightMM: &height, EveryNFrames: 1, BudgetMS: 20}
	branch := EdgeWorkflowBranch{
		Deployment: DeepStreamDeployment{DeploymentID: "dep"},
		Sources:    []DeepStreamSource{{CameraKey: "cam1"}},
		Models:     []DeepStreamModel{{DeepStreamInference: DeepStreamInference{ToolKey: "model-1", EnginePath: engine}, Task: "detect", Stage: "primary"}},
		Measures:   []DeepStreamMeasure{measure},
	}
	bound := map[string]ingestCameraBinding{"cam1": {CameraKey: "cam1", SourceID: 0}}
	desired := desiredIngestBranches(testTopology(branch), bound)
	adds, _ := diffIngestBranches(nil, desired)
	if len(adds) != 1 {
		t.Fatalf("adds = %+v", adds)
	}
	raw, err := json.Marshal(adds[0])
	if err != nil {
		t.Fatal(err)
	}
	for _, field := range []string{`"measures":[{`, `"tool_key":"measure-1"`, `"camera_key":"cam1"`, `"reference_model":"model-1"`,
		`"roi":[[0,0.3],[1,0.3],[1,0.6]]`, `"scale_method":"reference_height_mm"`, `"reference_height_mm":5.2`, `"every_n_frames":1`, `"budget_ms":20`} {
		if !strings.Contains(string(raw), field) {
			t.Fatalf("add_branch is missing %s: %s", field, raw)
		}
	}

	// Entering the scale later must re-send the branch: the token covers measures.
	changed := branch
	newHeight := 5.5
	changedMeasure := measure
	changedMeasure.ReferenceHeightMM = &newHeight
	changed.Measures = []DeepStreamMeasure{changedMeasure}
	again, _ := diffIngestBranches(desired, desiredIngestBranches(testTopology(changed), bound))
	if len(again) != 1 || desired["dep"].BranchToken == again[0].BranchToken {
		t.Fatalf("a measure change must re-add the branch with a new token: %+v", again)
	}
}

// The payload below is assembled from testdata/measure_payload_sample.json,
// which is the native encoder's own output (`ai-edge-ingest-manager
// --measure-payload-sample`, add_measurements_json), not a hand-written
// fixture. It crosses parseIngestStatusLine, the event sink and Python
// main(event) exactly as a live frame event would.
func TestMeasurementsRoundTripFromNativeEncoderToPython(t *testing.T) {
	python, err := exec.LookPath("python")
	if err != nil {
		t.Skip("python is not installed")
	}
	sample, err := os.ReadFile(filepath.Join("testdata", "measure_payload_sample.json"))
	if err != nil {
		t.Fatal(err)
	}
	var native struct {
		Measurements json.RawMessage `json:"measurements"`
	}
	if err := json.Unmarshal(sample, &native); err != nil || len(native.Measurements) == 0 {
		t.Fatalf("native sample has no measurements: %s err=%v", sample, err)
	}
	line := []byte(`{"type":"event","deployment_id":"dep-a","source_id":7,"payload":{"camera_key":"cam-north","frame_num":3,"frame_pts_ns":120000000,"measurements":` +
		string(native.Measurements) + `,"models":{"model-1":{"task":"detect","objects":[]}}}}`)
	status, ok := parseIngestStatusLine(line)
	if !ok {
		t.Fatalf("event line was rejected: %s", line)
	}

	source := `def main(event):
    row = event.measurements["measure-1"]
    failed = event.measurements.get("measure-2")
    return {"payload": {
        "found": row.found, "distance_mm": row.distance_mm, "group0_mm": row.groups[0].distance_mm,
        "group0_count": row.groups[0].object_count, "failed_found": failed.found,
        "failed_reason": failed.reason, "failed_mm": failed.distance_mm,
        "absent": event.measurements.get("measure-3"),
    }}
`
	filter, err := startPythonMetadataFilter(context.Background(), python, t.TempDir(), t.TempDir(), source)
	if err != nil {
		t.Fatal(err)
	}
	defer filter.close()
	spoolDir := t.TempDir()
	cfg := &Config{EventSpoolDir: spoolDir}
	manager := &IngestManager{loadConfig: func() *Config { return cfg },
		statuses: map[string]IngestCameraStatus{}, branches: map[string]IngestBranchStatus{}}
	manager.RegisterEventSink(DeploymentDTO{ID: "dep-a"},
		DeepStreamManifest{Sources: []DeepStreamSource{{SourceID: 7, CameraKey: "cam-north"}},
			Event: DeepStreamEvent{EventType: "sizemark.center_line", SchemaVersion: 1, PersistenceMode: "full_payload"}}, filter)
	manager.applyStatus(status)

	entries, err := os.ReadDir(spoolDir)
	if err != nil || len(entries) != 1 {
		t.Fatalf("expected one spooled event, got %v err=%v", entries, err)
	}
	raw, err := os.ReadFile(filepath.Join(spoolDir, entries[0].Name()))
	if err != nil {
		t.Fatal(err)
	}
	var record EventSpoolRecord
	if err := json.Unmarshal(raw, &record); err != nil {
		t.Fatal(err)
	}
	var got map[string]any
	if err := json.Unmarshal(record.Envelope.Payload, &got); err != nil {
		t.Fatal(err)
	}
	want := map[string]any{"found": true, "distance_mm": 7.5, "group0_mm": 7.5, "group0_count": 3.0,
		"failed_found": false, "failed_reason": "no_line", "failed_mm": nil, "absent": nil}
	for key, value := range want {
		if got[key] != value {
			t.Fatalf("%s = %#v, want %#v (payload %s)", key, got[key], value, record.Envelope.Payload)
		}
	}
}

func TestEventMeasurementsIsNoneWhenAbsent(t *testing.T) {
	python, err := exec.LookPath("python")
	if err != nil {
		t.Skip("python is not installed")
	}
	source := `def main(event):
    return {"payload": {"attr": event.measurements is None, "get": event.get("measurements") is None,
                        "present": event.measurements is not None and "m" in event.measurements}}
`
	filter, err := startPythonMetadataFilter(context.Background(), python, t.TempDir(), t.TempDir(), source)
	if err != nil {
		t.Fatal(err)
	}
	defer filter.close()
	payload, _, _, emit, err := filter.apply(json.RawMessage(`{"camera_key":"c","models":{}}`), "x")
	if err != nil || !emit || string(payload) != `{"attr":true,"get":true,"present":false}` {
		t.Fatalf("absent measurements: payload=%s emit=%v err=%v", payload, emit, err)
	}
	payload, _, _, _, err = filter.apply(json.RawMessage(`{"camera_key":"c","measurements":{"m":{"found":false}}}`), "x")
	if err != nil || string(payload) != `{"attr":false,"get":false,"present":true}` {
		t.Fatalf("present measurements: payload=%s err=%v", payload, err)
	}
	// Other missing attributes still raise, so typos are not silently None.
	strict, err := startPythonMetadataFilter(context.Background(), python, t.TempDir(), t.TempDir(),
		"def main(event):\n    return {\"payload\": {\"x\": event.measurement}}\n")
	if err != nil {
		t.Fatal(err)
	}
	defer strict.close()
	if _, _, _, _, err := strict.apply(json.RawMessage(`{}`), "x"); err == nil {
		t.Fatal("a misspelt attribute must still raise")
	}
}

func TestEdgeFeaturesReportImageMeasureOnlyWhenNativeRuntimeHasIt(t *testing.T) {
	probe := func(output string, failure error) *nativeFeatureProbe {
		return &nativeFeatureProbe{run: func(context.Context, string) ([]byte, error) { return []byte(output), failure }}
	}
	v2 := &Config{SingleIngestV2: true, IngestManagerBinary: "/usr/local/bin/ai-edge-ingest-manager"}
	if got := edgeFeatures(v2, probe(`{"features":["image_measure_v1"]}`, nil)); !slices.Contains(got, featureImageMeasure) ||
		!slices.Contains(got, featureWorkflowSecretBindings) {
		t.Fatalf("supported runtime: features = %v", got)
	}
	// An older native binary exits non-zero on the unknown flag.
	if got := edgeFeatures(v2, probe("usage: ai-edge-ingest-manager", errors.New("exit status 2"))); slices.Contains(got, featureImageMeasure) {
		t.Fatalf("old runtime must not advertise %s: %v", featureImageMeasure, got)
	}
	if got := edgeFeatures(v2, probe(`{"features":[]}`, nil)); slices.Contains(got, featureImageMeasure) {
		t.Fatalf("runtime without the feature: %v", got)
	}
	v1 := &Config{SingleIngestV2: false, IngestManagerBinary: v2.IngestManagerBinary}
	if got := edgeFeatures(v1, probe(`{"features":["image_measure_v1"]}`, nil)); slices.Contains(got, featureImageMeasure) {
		t.Fatalf("the v1 runtime cannot run measures: %v", got)
	}

	// A failed probe is retried on the next heartbeat rather than cached.
	calls := 0
	retrying := &nativeFeatureProbe{run: func(context.Context, string) ([]byte, error) {
		calls++
		if calls == 1 {
			return nil, errors.New("not installed yet")
		}
		return []byte(`{"features":["image_measure_v1"]}`), nil
	}}
	_ = edgeFeatures(v2, retrying)
	if got := edgeFeatures(v2, retrying); !slices.Contains(got, featureImageMeasure) || calls != 2 {
		t.Fatalf("probe was not retried: calls=%d features=%v", calls, got)
	}
	_ = edgeFeatures(v2, retrying)
	if calls != 2 {
		t.Fatalf("a successful probe must be cached, calls=%d", calls)
	}
}

func TestPrepareDeepStreamLaunchRejectsMeasuresWithoutSingleIngest(t *testing.T) {
	cfg := &Config{RuntimeFingerprint: "fp"}
	_, err := prepareDeepStreamLaunch(context.Background(), cfg, DeploymentDTO{ID: "d"},
		measureDefinition(validMeasureConfig), measureModelPaths, nil)
	if err == nil || !strings.Contains(err.Error(), "SINGLE_INGEST_V2") {
		t.Fatalf("expected SINGLE_INGEST_V2 error, got %v", err)
	}
}
