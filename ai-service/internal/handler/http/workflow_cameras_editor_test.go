package http

import (
	"os"
	"path/filepath"
	"testing"
)

// testdata/cameras_editor_definition.json was produced by the frontend's own serializer
// (toApiWorkflowDefinition) for a Cameras node with cameras a and c switched on (b off) plus a Model and
// an Event node. Regenerate it with the editor code if the draft format changes: this test is what keeps
// the two sides agreeing on the Cameras node.
func TestEditorSerializedCamerasNodeExpandsAndValidates(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("testdata", "cameras_editor_definition.json"))
	if err != nil {
		t.Fatal(err)
	}
	expanded, result := validateWithCameraGroups(raw, "edge-1")
	if !result.Valid {
		t.Fatalf("what the editor sends must validate once expanded: %+v", result.Errors)
	}
	nodes, edges := parse(t, expanded)

	var cameraKeys, toolKeys []string
	for _, n := range nodes {
		if nodeData(n)["toolType"] == "camera" {
			cameraKeys = append(cameraKeys, nodeConfig(n)["camera_key"].(string))
			toolKeys = append(toolKeys, nodeData(n)["tool_key"].(string))
			if nodeConfig(n)["edge_id"] != "edge-1" {
				t.Errorf("each camera is pinned to the workflow's Edge: %v", nodeConfig(n))
			}
		}
		if nodeData(n)["toolType"] == "cameras" {
			t.Error("the Cameras node must not survive into the published definition")
		}
	}
	if len(cameraKeys) != 2 || cameraKeys[0] != "a" || cameraKeys[1] != "c" || toolKeys[0] != "camera-1" || toolKeys[1] != "camera-2" {
		t.Errorf("cameras a and c (not the switched-off b), keys camera-1 and camera-2: %v %v", cameraKeys, toolKeys)
	}
	bound := map[string]bool{}
	for _, e := range edges {
		bound[e["source"].(string)] = true
	}
	for _, n := range nodes {
		if id := n["id"].(string); id != "main" && !bound[id] {
			t.Errorf("node %s is not bound to main", id)
		}
	}
	if zones, _ := nodeConfig(nodes[1])["zones"].([]any); len(zones) != 1 {
		t.Errorf("the zone drawn on camera a must survive: %v", nodeConfig(nodes[1])["zones"])
	}
}
