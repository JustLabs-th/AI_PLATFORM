package http

import (
	"encoding/json"
	"testing"
)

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

// Regression: the real Workflow editor never creates a "tool_binding" edge
// from a tool node to the main node — nodes are referenced purely by
// tool_key inside the Python code text, with no graph-edge gating at
// runtime either (configure_workflow() binds any node with a non-empty
// tool_key). ResolveRuntime used to require exactly that edge shape to
// consider a node "connected", so it resolved zero packages for every real
// UI-authored workflow — meaning RuntimeManager never installed anything a
// real tool actually needed (e.g. ultralytics for a Model node).
func TestResolveRuntime_ResolvesPackagesWithoutToolBindingEdges(t *testing.T) {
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
	found := false
	for _, p := range result.Packages {
		if p.Name == "ultralytics" {
			found = true
		}
	}
	if !found {
		encoded, _ := json.Marshal(result.Packages)
		t.Fatalf("expected ultralytics to be resolved from the Model node's declared runtime packages, got: %s", encoded)
	}
}

// Regression guard for the other resolution direction: a hand-authored
// definition that sets the specific type directly at the top level (no
// data.toolType) must still resolve that type's packages.
func TestResolveRuntime_StillResolvesHandAuthoredTypeShape(t *testing.T) {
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
	found := false
	for _, p := range result.Packages {
		if p.Name == "ultralytics" {
			found = true
		}
	}
	if !found {
		t.Fatalf("expected ultralytics to be resolved for a hand-authored type-shape node")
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
