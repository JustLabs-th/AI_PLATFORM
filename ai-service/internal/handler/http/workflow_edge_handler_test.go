package http

import (
	"encoding/json"
	"net/http"
	"testing"

	"github.com/danielgtaylor/huma/v2/humatest"
)

func TestLockCameraEdge(t *testing.T) {
	const edge = "edge-1"
	configOf := func(t *testing.T, definition json.RawMessage, node int) map[string]any {
		t.Helper()
		var graph struct {
			Nodes []struct {
				Data struct {
					Config map[string]any `json:"config"`
				} `json:"data"`
			} `json:"nodes"`
		}
		if err := json.Unmarshal(definition, &graph); err != nil {
			t.Fatal(err)
		}
		return graph.Nodes[node].Data.Config
	}
	definition := json.RawMessage(`{"nodes":[
	  {"id":"a","type":"tool","data":{"toolType":"camera","config":{"connection_mode":"edge_camera"}}},
	  {"id":"b","type":"tool","data":{"toolType":"camera","config":{"edge_id":"other","camera_key":"cam9","zones":[1]}}},
	  {"id":"c","type":"tool","data":{"toolType":"camera","config":{"edge_id":"edge-1","camera_key":"cam1"}}},
	  {"id":"d","type":"tool","data":{"toolType":"camera","config":{"connection_mode":"direct_rtsp","rtsp_url":"rtsp://x/${CAM}"}}},
	  {"id":"e","type":"tool","data":{"toolType":"model","config":{"edge_id":"untouched"}}}
	]}`)
	got := lockCameraEdge(definition, edge)

	if cfg := configOf(t, got, 0); cfg["edge_id"] != edge {
		t.Errorf("an unset camera node must be pinned to the Edge: %v", cfg)
	}
	cfg := configOf(t, got, 1)
	if cfg["edge_id"] != edge {
		t.Errorf("a node on another Edge must be moved to this one: %v", cfg)
	}
	if _, kept := cfg["camera_key"]; kept {
		t.Errorf("the camera_key named a camera of the other Edge and must be cleared: %v", cfg)
	}
	if cfg["zones"] == nil {
		t.Errorf("other settings such as zones are not this function's business: %v", cfg)
	}
	if cfg := configOf(t, got, 2); cfg["edge_id"] != edge || cfg["camera_key"] != "cam1" {
		t.Errorf("a node already on this Edge keeps its camera: %v", cfg)
	}
	if cfg := configOf(t, got, 3); cfg["edge_id"] != nil || cfg["rtsp_url"] == nil {
		t.Errorf("direct RTSP nodes are left alone: %v", cfg)
	}
	if cfg := configOf(t, got, 4); cfg["edge_id"] != "untouched" {
		t.Errorf("non-camera nodes are left alone: %v", cfg)
	}
}

func TestLockCameraEdgeLeavesOddInputAlone(t *testing.T) {
	for name, in := range map[string]json.RawMessage{
		"not json":      json.RawMessage(`{`),
		"no nodes":      json.RawMessage(`{"schema_version":2}`),
		"no cameras":    json.RawMessage(`{"nodes":[{"id":"m","data":{"toolType":"model"}}]}`),
		"node not json": json.RawMessage(`{"nodes":["x",1,null]}`),
	} {
		if got := lockCameraEdge(in, "edge-1"); string(got) != string(in) {
			t.Errorf("%s: changed %s into %s", name, in, got)
		}
	}
	same := json.RawMessage(`{"nodes":[{"data":{"toolType":"camera","config":{"edge_id":"e"}}}]}`)
	if got := lockCameraEdge(same, ""); string(got) != string(same) {
		t.Errorf("a workflow without an Edge must not rewrite the draft: %s", got)
	}
}

func TestResolveDeploymentEdge(t *testing.T) {
	own, other := "edge-1", "edge-2"
	empty := ""
	cases := []struct {
		name      string
		workflow  *string
		requested string
		want      string
		wantErr   bool
	}{
		{"uses the workflow's Edge when none is sent", &own, "", "edge-1", false},
		{"accepts the same Edge sent by an old client", &own, "edge-1", "edge-1", false},
		{"rejects another Edge", &own, other, "", true},
		{"workflow without an Edge cannot deploy", nil, "edge-1", "", true},
		{"empty Edge id counts as none", &empty, "", "", true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := resolveDeploymentEdge(tc.workflow, tc.requested)
			if (err != nil) != tc.wantErr || got != tc.want {
				t.Fatalf("got (%q, %v), want (%q, error=%v)", got, err, tc.want, tc.wantErr)
			}
		})
	}
}

func TestRetargetCameraEdge(t *testing.T) {
	definition := json.RawMessage(`{"nodes":[
	  {"id":"a","data":{"toolType":"camera","config":{"edge_id":"old","camera_key":"cam1","zones":[1],"fps":5}}},
	  {"id":"b","data":{"toolType":"camera","config":{"connection_mode":"direct_rtsp","rtsp_url":"rtsp://x/${C}","edge_id":"keep"}}},
	  {"id":"m","data":{"toolType":"model","config":{"edge_id":"untouched"}}}
	]}`)
	read := func(t *testing.T, got json.RawMessage, i int) map[string]any {
		t.Helper()
		var g struct {
			Nodes []struct {
				Data struct {
					Config map[string]any `json:"config"`
				} `json:"data"`
			} `json:"nodes"`
		}
		if err := json.Unmarshal(got, &g); err != nil {
			t.Fatal(err)
		}
		return g.Nodes[i].Data.Config
	}

	moved := retargetCameraEdge(definition, "new")
	if cfg := read(t, moved, 0); cfg["edge_id"] != "new" || cfg["camera_key"] != nil || cfg["zones"] != nil || cfg["fps"] != float64(5) {
		t.Errorf("moving: the node points at the new Edge, loses camera and zones, keeps the rest: %v", cfg)
	}
	cleared := retargetCameraEdge(definition, "")
	if cfg := read(t, cleared, 0); cfg["edge_id"] != nil || cfg["camera_key"] != nil || cfg["zones"] != nil {
		t.Errorf("clearing: no Edge, camera or zones left: %v", cfg)
	}
	for name, got := range map[string]json.RawMessage{"moved": moved, "cleared": cleared} {
		if cfg := read(t, got, 1); cfg["edge_id"] != "keep" || cfg["rtsp_url"] == nil {
			t.Errorf("%s: a direct RTSP node is not tied to an Edge: %v", name, cfg)
		}
		if cfg := read(t, got, 2); cfg["edge_id"] != "untouched" {
			t.Errorf("%s: a non-camera node is left alone: %v", name, cfg)
		}
	}
	for _, odd := range []json.RawMessage{json.RawMessage(`{`), json.RawMessage(`{"nodes":[{"data":{"toolType":"model"}}]}`)} {
		if got := retargetCameraEdge(odd, "new"); string(got) != string(odd) {
			t.Errorf("odd input must come back unchanged: %s -> %s", odd, got)
		}
	}
}

func TestSetWorkflowEdgeRejectsAnonymous(t *testing.T) {
	_, api := humatest.New(t)
	(&WorkflowHandler{}).registerSetWorkflowEdge(api)

	resp := api.Put("/v1/projects/p/workflows/w/edge", map[string]any{"edge_id": "e"})
	if resp.Code != http.StatusUnauthorized {
		t.Fatalf("anonymous PUT = %d, want 401; body %s", resp.Code, resp.Body.String())
	}
}
