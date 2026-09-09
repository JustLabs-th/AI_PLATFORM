package main

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"strings"
	"testing"
)

func testDefinitionJSON(blocks string) []byte {
	return []byte(`{
		"schema_version": 1,
		"main_node_id": "main1",
		"nodes": [
			{"id": "main1", "type": "python_main", "data": {"blocks": [` + blocks + `]}},
			{"id": "cam1", "type": "camera", "data": {"tool_key": "camera_1", "config": {"camera_key": "cam1"}}}
		]
	}`)
}

func TestAssembleWorkflowSource_OrdersAndFiltersEnabled(t *testing.T) {
	def := testDefinitionJSON(`
		{"id":"b2","order":2,"enabled":true,"code":"print(2)"},
		{"id":"b1","order":1,"enabled":true,"code":"print(1)"},
		{"id":"b3","order":3,"enabled":false,"code":"print('skip')"}
	`)
	src, err := assembleWorkflowSource(def)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	want := "print(1)\n\nprint(2)"
	if src != want {
		t.Fatalf("got %q, want %q", src, want)
	}
}

func TestAssembleWorkflowSource_MissingPythonMain(t *testing.T) {
	def := []byte(`{"schema_version":1,"nodes":[{"id":"cam1","type":"camera","data":{}}]}`)
	if _, err := assembleWorkflowSource(def); err == nil {
		t.Fatal("expected an error when no python_main node exists")
	}
}

func TestMergeConfigOverrides_MergesByNodeID(t *testing.T) {
	def := testDefinitionJSON(`{"id":"b1","order":1,"enabled":true,"code":"pass"}`)
	overrides := []byte(`{"cam1": {"camera_key": "cam2", "extra": true}}`)

	merged, err := mergeConfigOverrides(def, overrides)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	var generic map[string]any
	if err := json.Unmarshal(merged, &generic); err != nil {
		t.Fatalf("merged output is not valid JSON: %v", err)
	}
	nodes := generic["nodes"].([]any)
	var camConfig map[string]any
	for _, n := range nodes {
		node := n.(map[string]any)
		if node["id"] == "cam1" {
			camConfig = node["data"].(map[string]any)["config"].(map[string]any)
		}
	}
	if camConfig["camera_key"] != "cam2" {
		t.Fatalf("expected camera_key to be overridden, got %v", camConfig["camera_key"])
	}
	if camConfig["extra"] != true {
		t.Fatalf("expected new override field to be added, got %v", camConfig)
	}
}

func TestMergeConfigOverrides_EmptyIsNoop(t *testing.T) {
	def := testDefinitionJSON(`{"id":"b1","order":1,"enabled":true,"code":"pass"}`)
	got, err := mergeConfigOverrides(def, nil)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if string(got) != string(def) {
		t.Fatalf("expected the definition to be returned unchanged for empty overrides")
	}
}

func TestMergeConfigOverrides_PreservesPublishedEventContract(t *testing.T) {
	def := []byte(`{"nodes":[{"id":"event-1","type":"event","data":{"tool_key":"event-output-1","config":{"event_type":"traffic.detection","schema_version":1,"persistence_mode":"full_payload","retention_days":30}}}]}`)
	overrides := []byte(`{"event-1":{"event_type":"motortruck_entered_zone","schema_version":9,"persistence_mode":"none","retention_days":1,"runtime_note":"allowed"}}`)
	merged, err := mergeConfigOverrides(def, overrides)
	if err != nil {
		t.Fatal(err)
	}
	var generic map[string]any
	if err := json.Unmarshal(merged, &generic); err != nil {
		t.Fatal(err)
	}
	node := generic["nodes"].([]any)[0].(map[string]any)
	config := node["data"].(map[string]any)["config"].(map[string]any)
	if config["event_type"] != "traffic.detection" || config["schema_version"] != float64(1) || config["persistence_mode"] != "full_payload" || config["retention_days"] != float64(30) {
		t.Fatalf("published Event contract was overridden: %#v", config)
	}
	if config["runtime_note"] != "allowed" {
		t.Fatalf("runtime override was lost: %#v", config)
	}
}

func TestBuildBootstrapScript_EmbedsBase64DefinitionAndContext(t *testing.T) {
	def := testDefinitionJSON(`{"id":"b1","order":1,"enabled":true,"code":"print('hello')"}`)
	ctx := map[string]string{
		"project_id": "p1", "workflow_version_id": "v1",
		"deployment_id": "d1", "edge_id": "e1",
	}
	script, err := buildBootstrapScript(def, ctx)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !strings.Contains(script, "configure_workflow(_definition, _context)") {
		t.Fatalf("expected the configure_workflow() call in the script, got:\n%s", script)
	}
	if !strings.Contains(script, "print('hello')") {
		t.Fatalf("expected the assembled user code appended, got:\n%s", script)
	}

	// The definition must be recoverable byte-for-byte via the embedded base64.
	start := strings.Index(script, `base64.b64decode("`) + len(`base64.b64decode("`)
	end := strings.Index(script[start:], `"`) + start
	decoded, err := base64.StdEncoding.DecodeString(script[start:end])
	if err != nil {
		t.Fatalf("embedded definition is not valid base64: %v", err)
	}
	var got, want map[string]any
	json.Unmarshal(decoded, &got)
	json.Unmarshal(def, &want)
	if got["schema_version"] != want["schema_version"] {
		t.Fatalf("decoded definition does not match original")
	}
}

func TestBuildBootstrapScript_PropagatesMissingPythonMainError(t *testing.T) {
	def := []byte(`{"schema_version":1,"nodes":[]}`)
	if _, err := buildBootstrapScript(def, map[string]string{}); err == nil {
		t.Fatal("expected an error when the definition has no python_main node")
	}
}

func modelNodeDefinition(config string) []byte {
	return []byte(`{
		"schema_version": 1,
		"nodes": [
			{"id": "model1", "type": "model", "data": {"tool_key": "model_1", "config": ` + config + `}}
		]
	}`)
}

func TestListModelNodeKeys_FindsAllModelNodes(t *testing.T) {
	def := []byte(`{
		"schema_version": 1,
		"nodes": [
			{"id": "n1", "type": "model", "data": {"tool_key": "detector", "config": {}}},
			{"id": "n2", "type": "tool", "data": {"toolType": "model", "nodeKey": "classifier", "tool_key": "classifier", "config": {}}},
			{"id": "n3", "type": "event", "data": {"tool_key": "event-1", "config": {}}}
		]
	}`)
	keys, err := listModelNodeKeys(def)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	want := map[string]bool{"detector": true, "classifier": true}
	if len(keys) != len(want) {
		t.Fatalf("expected %d model node keys, got %v", len(want), keys)
	}
	for _, k := range keys {
		if !want[k] {
			t.Fatalf("unexpected key %q in %v", k, keys)
		}
	}
}

func TestListModelNodeKeys_EmptyForNoModelNodes(t *testing.T) {
	def := []byte(`{"schema_version": 1, "nodes": [{"id": "n1", "type": "event", "data": {"tool_key": "event-1", "config": {}}}]}`)
	keys, err := listModelNodeKeys(def)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if len(keys) != 0 {
		t.Fatalf("expected no model node keys, got %v", keys)
	}
}

func TestListModelNodeSpecsDefaultsDetectAndPreservesPose(t *testing.T) {
	def := []byte(`{"nodes":[
		{"type":"tool","data":{"toolType":"model","tool_key":"detector","config":{}}},
		{"type":"tool","data":{"toolType":"model","tool_key":"pose","config":{"task":"pose"}}}
	]}`)
	specs, err := listModelNodeSpecs(def)
	if err != nil {
		t.Fatal(err)
	}
	if len(specs) != 2 || specs[0].Task != "detect" || specs[1].Task != "pose" {
		t.Fatalf("unexpected specs: %#v", specs)
	}
}

func TestInjectModelKeysIfUnset_SetsResolvedPath(t *testing.T) {
	def := modelNodeDefinition(`{"confidence": 0.5}`)
	merged, err := injectModelKeysIfUnset(def, map[string]string{"model_1": "/runtime/deployments/dep-1/model/model_1/model_v1.pt"})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	var generic map[string]any
	json.Unmarshal(merged, &generic)
	node := generic["nodes"].([]any)[0].(map[string]any)
	config := node["data"].(map[string]any)["config"].(map[string]any)
	if config["model_key"] != "/runtime/deployments/dep-1/model/model_1/model_v1.pt" {
		t.Fatalf("expected model_key to be injected, got %+v", config)
	}
	if config["confidence"] != 0.5 {
		t.Fatalf("expected existing fields to survive, got %+v", config)
	}
}

// Even a node whose author configured a UUID (a pinned project model
// version) gets overwritten with the resolved local path — the UUID isn't
// directly usable by tools.py, it must always be resolved before launch.
func TestInjectModelKeysIfUnset_OverwritesResolvedUUID(t *testing.T) {
	def := modelNodeDefinition(`{"model_key": "8f6f8711-9251-3fb4-56c1-16f57f48b070"}`)
	merged, err := injectModelKeysIfUnset(def, map[string]string{"model_1": "/runtime/deployments/dep-1/model/model_1/model_v2.pt"})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	var generic map[string]any
	json.Unmarshal(merged, &generic)
	node := generic["nodes"].([]any)[0].(map[string]any)
	config := node["data"].(map[string]any)["config"].(map[string]any)
	if config["model_key"] != "/runtime/deployments/dep-1/model/model_1/model_v2.pt" {
		t.Fatalf("expected the resolved path to overwrite the pinned UUID, got %+v", config)
	}
}

// A node with no entry in modelPaths (ai-service's resolution 404'd — no
// trained model available, or the author typed a fixed non-project value
// like an Ultralytics built-in name) is left completely untouched, so
// tools.py's own os.path.exists() built-in-name fallback keeps working.
func TestInjectModelKeysIfUnset_NeverTouchesUnresolvedNode(t *testing.T) {
	def := modelNodeDefinition(`{"model_key": "yolov8n.pt"}`)
	merged, err := injectModelKeysIfUnset(def, map[string]string{"some-other-node": "/runtime/deployments/dep-1/model/some-other-node/model_v1.pt"})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	var generic map[string]any
	json.Unmarshal(merged, &generic)
	node := generic["nodes"].([]any)[0].(map[string]any)
	config := node["data"].(map[string]any)["config"].(map[string]any)
	if config["model_key"] != "yolov8n.pt" {
		t.Fatalf("expected the unresolved node's model_key to survive untouched, got %+v", config)
	}
}

// Regression: the real Workflow editor UI always sets a tool node's
// top-level "type" to the generic React Flow wrapper "tool" (one component
// renders every tool type) and puts the real type in data.toolType — never
// the other way around. Without preferring data.toolType, no real
// UI-authored Model node was ever recognized here at all, so its model_key
// was never injected regardless of what the deployment downloaded.
func TestInjectModelKeysIfUnset_RecognizesRealFrontendNodeShape(t *testing.T) {
	def := []byte(`{
		"schema_version": 1,
		"nodes": [
			{"id": "n1", "type": "tool", "data": {"kind": "tool", "toolType": "model", "nodeKey": "model-1", "tool_key": "model-1", "config": {"confidence": 0.5}}}
		]
	}`)
	merged, err := injectModelKeysIfUnset(def, map[string]string{"model-1": "/runtime/deployments/dep-1/model/model-1/model_v1.pt"})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	var generic map[string]any
	json.Unmarshal(merged, &generic)
	node := generic["nodes"].([]any)[0].(map[string]any)
	config := node["data"].(map[string]any)["config"].(map[string]any)
	if config["model_key"] != "/runtime/deployments/dep-1/model/model-1/model_v1.pt" {
		t.Fatalf("expected model_key to be injected for the real UI's node shape, got %+v", config)
	}
}

func TestInjectModelKeysIfUnset_EmptyMapIsNoop(t *testing.T) {
	def := modelNodeDefinition(`{}`)
	got, err := injectModelKeysIfUnset(def, nil)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if string(got) != string(def) {
		t.Fatal("expected the definition to be returned unchanged when modelPath is empty")
	}
}

func TestInjectModelClassNamesFromArtifactMetadata(t *testing.T) {
	def := modelNodeDefinition(`{"confidence": 0.5}`)
	got, err := injectModelClassNames(def, map[string]*ModelDownloadInfo{
		"model_1": {OutputMetadata: json.RawMessage(`{"class_names":["chemical","chemical-powder","powder"]}`)},
	})
	if err != nil {
		t.Fatal(err)
	}
	var parsed map[string]any
	if err := json.Unmarshal(got, &parsed); err != nil {
		t.Fatal(err)
	}
	cfg := parsed["nodes"].([]any)[0].(map[string]any)["data"].(map[string]any)["config"].(map[string]any)
	names := cfg["class_names"].([]any)
	if len(names) != 3 || names[2] != "powder" {
		t.Fatalf("unexpected class names: %+v", names)
	}
}

func TestInjectModelClassNamesReplacesAuthorOverride(t *testing.T) {
	def := modelNodeDefinition(`{"class_names":["custom"]}`)
	got, err := injectModelClassNames(def, map[string]*ModelDownloadInfo{
		"model_1": {OutputMetadata: json.RawMessage(`{"class_names":["artifact"]}`)},
	})
	if err != nil {
		t.Fatal(err)
	}
	var parsed map[string]any
	if err := json.Unmarshal(got, &parsed); err != nil {
		t.Fatal(err)
	}
	cfg := parsed["nodes"].([]any)[0].(map[string]any)["data"].(map[string]any)["config"].(map[string]any)
	names := cfg["class_names"].([]any)
	if len(names) != 1 || names[0] != "artifact" {
		t.Fatalf("artifact class names must replace workflow override: %+v", names)
	}
}

func TestInjectEdgeCameraURLs_ResolvesLocalCameraWithoutPersistingItInWorkflow(t *testing.T) {
	def := []byte(`{"nodes":[{"id":"camera-node","type":"tool","data":{"toolType":"camera","tool_key":"camera-1","config":{"connection_mode":"edge_camera","edge_id":"edge-1","camera_key":"cam1"}}}]}`)
	got, err := injectEdgeCameraURLs(def, "edge-1", []CameraConfig{{Key: "cam1", RtspURL: "rtsp://user:pass@camera.local/stream"}})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	var parsed map[string]any
	if err := json.Unmarshal(got, &parsed); err != nil {
		t.Fatal(err)
	}
	config := parsed["nodes"].([]any)[0].(map[string]any)["data"].(map[string]any)["config"].(map[string]any)
	if config["rtsp_url"] != "rtsp://user:pass@camera.local/stream" {
		t.Fatalf("expected local RTSP URL injection, got %#v", config)
	}
	if bytes.Contains(def, []byte("user:pass")) {
		t.Fatal("credential must not be present in the stored workflow definition")
	}
}

func TestInjectEdgeCameraURLs_RejectsWrongEdgeAndUnknownCamera(t *testing.T) {
	wrongEdge := []byte(`{"nodes":[{"id":"camera-node","type":"tool","data":{"toolType":"camera","tool_key":"camera-1","config":{"edge_id":"edge-2","camera_key":"cam1"}}}]}`)
	if _, err := injectEdgeCameraURLs(wrongEdge, "edge-1", []CameraConfig{{Key: "cam1", RtspURL: "rtsp://camera/stream"}}); err == nil {
		t.Fatal("expected a camera bound to another Edge to be rejected")
	}
	unknown := []byte(`{"nodes":[{"id":"camera-node","type":"tool","data":{"toolType":"camera","tool_key":"camera-1","config":{"edge_id":"edge-1","camera_key":"missing"}}}]}`)
	if _, err := injectEdgeCameraURLs(unknown, "edge-1", []CameraConfig{{Key: "cam1", RtspURL: "rtsp://camera/stream"}}); err == nil {
		t.Fatal("expected unknown camera_key to be rejected")
	}
}

func TestWorkflowExecutionBackendIsExplicitAndBackwardCompatible(t *testing.T) {
	backend, err := workflowExecutionBackend([]byte(`{"runtime":{"backend":"deepstream"}}`))
	if err != nil || backend != "deepstream" {
		t.Fatalf("expected deepstream, got %q: %v", backend, err)
	}
	backend, err = workflowExecutionBackend([]byte(`{"runtime":{"python_version":"3.12"}}`))
	if err != nil || backend != "python" {
		t.Fatalf("expected legacy workflow to remain python, got %q: %v", backend, err)
	}
	if _, err := workflowExecutionBackend([]byte(`{"runtime":{"backend":"unknown"}}`)); err == nil {
		t.Fatal("expected unsupported backend to fail")
	}
}
