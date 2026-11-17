package http

import (
	"encoding/json"
	"testing"
)

func TestNormalizeVisionWorkflowRuntimeMigratesStalePythonBackend(t *testing.T) {
	definition := []byte(`{
		"runtime":{"backend":"python","packages":[{"name":"opencv-python-headless","version":"4.10.0"}]},
		"nodes":[
			{"id":"camera1","type":"tool","data":{"toolType":"camera"}},
			{"id":"model1","type":"tool","data":{"toolType":"model"}}
		]
	}`)
	var normalized fullGraphDef
	if err := json.Unmarshal(normalizeVisionWorkflowRuntime(definition), &normalized); err != nil {
		t.Fatal(err)
	}
	if normalized.Runtime.Backend != "deepstream" {
		t.Fatalf("expected deepstream migration, got %q", normalized.Runtime.Backend)
	}
	var raw map[string]any
	if err := json.Unmarshal(normalizeVisionWorkflowRuntime(definition), &raw); err != nil {
		t.Fatal(err)
	}
	nodes := raw["nodes"].([]any)
	modelData := nodes[1].(map[string]any)["data"].(map[string]any)
	modelConfig := modelData["config"].(map[string]any)
	if track, _ := modelConfig["track"].(bool); track {
		t.Fatalf("expected legacy primary model tracking to default off, got %#v", modelConfig)
	}
	result := ResolveRuntime(definition, testAllowlist())
	if !result.Valid || len(result.Packages) != 0 {
		t.Fatalf("expected no Python packages after migration, got %#v", result)
	}
}

func TestNormalizeVisionWorkflowRuntimePreservesTrackingPolicy(t *testing.T) {
	definition := []byte(`{
		"runtime":{"backend":"deepstream"},
		"nodes":[
			{"id":"camera1","type":"tool","data":{"toolType":"camera"}},
			{"id":"primary","type":"tool","data":{"toolType":"model","config":{"stage":"primary","track":false}}},
			{"id":"secondary","type":"tool","data":{"toolType":"model","config":{"stage":"secondary","task":"pose","track":false}}}
		]
	}`)
	var raw map[string]any
	if err := json.Unmarshal(normalizeVisionWorkflowRuntime(definition), &raw); err != nil {
		t.Fatal(err)
	}
	nodes := raw["nodes"].([]any)
	primary := nodes[1].(map[string]any)["data"].(map[string]any)["config"].(map[string]any)
	secondary := nodes[2].(map[string]any)["data"].(map[string]any)["config"].(map[string]any)
	if primary["track"] != false {
		t.Fatalf("expected explicit primary tracking policy to be preserved, got %#v", primary)
	}
	if secondary["track"] != false || secondary["task"] != "pose" {
		t.Fatalf("expected secondary config to remain unchanged, got %#v", secondary)
	}
}

func TestNormalizeVisionWorkflowRuntimeKeepsPrimaryPoseTask(t *testing.T) {
	definition := []byte(`{
		"runtime":{"backend":"deepstream"},
		"nodes":[
			{"id":"camera1","type":"tool","data":{"toolType":"camera"}},
			{"id":"pose","type":"tool","data":{"toolType":"model","config":{"stage":"primary","task":"pose"}}},
			{"id":"legacy","type":"tool","data":{"toolType":"model","config":{"stage":"primary"}}}
		]
	}`)
	var raw map[string]any
	if err := json.Unmarshal(normalizeVisionWorkflowRuntime(definition), &raw); err != nil {
		t.Fatal(err)
	}
	nodes := raw["nodes"].([]any)
	pose := nodes[1].(map[string]any)["data"].(map[string]any)["config"].(map[string]any)
	legacy := nodes[2].(map[string]any)["data"].(map[string]any)["config"].(map[string]any)
	if pose["task"] != "pose" {
		t.Fatalf("a primary pose task must survive normalization, got %#v", pose)
	}
	if legacy["task"] != "detect" {
		t.Fatalf("a primary model with no task must still default to detect, got %#v", legacy)
	}
}

func TestNormalizeVisionWorkflowRuntimePreservesNonVisionPythonWorkflow(t *testing.T) {
	definition := []byte(`{
		"runtime":{"backend":"python"},
		"nodes":[{"id":"http1","type":"tool","data":{"toolType":"http"}}]
	}`)
	var normalized fullGraphDef
	if err := json.Unmarshal(normalizeVisionWorkflowRuntime(definition), &normalized); err != nil {
		t.Fatal(err)
	}
	if normalized.Runtime.Backend != "python" {
		t.Fatalf("expected non-vision workflow to remain python, got %q", normalized.Runtime.Backend)
	}
}

func testAllowlist() map[string]bool {
	return map[string]bool{
		"opencv_python_headless": true,
		"pillow":                 true,
		"shapely":                true,
		"ultralytics":            true,
	}
}

func TestResolveRuntime_DeepStreamSkipsPythonPackages(t *testing.T) {
	definition := []byte(`{
		"schema_version": 1,
		"runtime": {"backend": "deepstream", "packages": [{"name": "ultralytics", "version": "8.3.0"}]},
		"nodes": [{"id": "model1", "type": "model", "data": {"tool_key": "model-1"}}]
	}`)
	result := ResolveRuntime(definition, testAllowlist())
	if !result.Valid {
		t.Fatalf("expected DeepStream runtime resolution to be valid: %#v", result.Conflicts)
	}
	if len(result.Packages) != 0 {
		t.Fatalf("expected DeepStream to skip Python packages, got: %#v", result.Packages)
	}
}

func TestResolveRuntime_ModelNodeNeedsNoPythonVisionPackages(t *testing.T) {
	definition := []byte(`{
		"schema_version": 1,
		"main_node_id": "main1",
		"nodes": [
			{"id": "main1", "type": "python_main", "data": {"kind": "main", "blocks": [{"id": "b1", "order": 1, "enabled": true, "code": "pass"}]}},
			{"id": "n2", "type": "tool", "data": {"kind": "tool", "toolType": "model", "nodeKey": "model-1", "config": {"confidence": 0.5}}}
		],
		"edges": []
	}`)
	result := ResolveRuntime(definition, testAllowlist())
	if !result.Valid {
		encoded, _ := json.Marshal(result.Conflicts)
		t.Fatalf("expected a valid resolution, got conflicts: %s", encoded)
	}
	if len(result.Packages) != 0 {
		t.Fatalf("expected native DeepStream model inference to require no Python packages, got: %#v", result.Packages)
	}
}

func TestResolveRuntime_HandAuthoredModelNeedsNoPythonVisionPackages(t *testing.T) {
	definition := []byte(`{
		"schema_version": 1,
		"main_node_id": "main1",
		"nodes": [
			{"id": "main1", "type": "python_main", "data": {"kind": "main", "blocks": [{"id": "b1", "order": 1, "enabled": true, "code": "pass"}]}},
			{"id": "n2", "type": "model", "data": {"tool_key": "model-1", "config": {"confidence": 0.5}}}
		],
		"edges": []
	}`)
	result := ResolveRuntime(definition, testAllowlist())
	if !result.Valid {
		encoded, _ := json.Marshal(result.Conflicts)
		t.Fatalf("expected a valid resolution, got conflicts: %s", encoded)
	}
	if len(result.Packages) != 0 {
		t.Fatalf("expected native DeepStream model inference to require no Python packages, got: %#v", result.Packages)
	}
}

func TestResolveRuntime_SkipsMainNodeItself(t *testing.T) {
	// The main node must never be treated as a tool node needing package
	// resolution, regardless of which detection path (id match or
	// type=="python_main") catches it.
	definition := []byte(`{
		"schema_version": 1,
		"main_node_id": "main1",
		"nodes": [
			{"id": "main1", "type": "python_main", "data": {"kind": "main", "blocks": [{"id": "b1", "order": 1, "enabled": true, "code": "pass"}]}}
		],
		"edges": []
	}`)
	result := ResolveRuntime(definition, testAllowlist())
	if !result.Valid {
		encoded, _ := json.Marshal(result.Conflicts)
		t.Fatalf("expected a valid resolution, got conflicts: %s", encoded)
	}
	if len(result.Packages) != 0 {
		encoded, _ := json.Marshal(result.Packages)
		t.Fatalf("expected no packages for a workflow with only a main node, got: %s", encoded)
	}
}
