package http

import (
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"strings"
	"testing"
)

// Checks the conversion of real workflows without keeping any of their data in the repository. Set
// CAMERAS_REAL_DIR to a folder of "<name>.orig.json" and "<name>.grouped.json" pairs, each
// {"edge_id": "...", "definition": {...}}: the first is a workflow as the editor serializes it today, the second
// the same workflow after the editor converted its Camera nodes to one Cameras node. Expanding the second must
// give what the runtime already runs: the same cameras (names, camera, zones, settings) in the same order, the
// same other nodes, a binding to main for each, and the same validation result.
func TestRealWorkflowsConvertToTheSameRuntimeDefinition(t *testing.T) {
	dir := os.Getenv("CAMERAS_REAL_DIR")
	if dir == "" {
		t.Skip("set CAMERAS_REAL_DIR to a folder of real <name>.orig.json / <name>.grouped.json pairs")
	}
	origs, _ := filepath.Glob(filepath.Join(dir, "*.orig.json"))
	if len(origs) == 0 {
		t.Fatalf("no *.orig.json files in %s", dir)
	}
	load := func(path string) (string, json.RawMessage) {
		raw, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		var doc struct {
			EdgeID     string          `json:"edge_id"`
			Definition json.RawMessage `json:"definition"`
		}
		if err := json.Unmarshal(raw, &doc); err != nil {
			t.Fatalf("%s: %v", path, err)
		}
		return doc.EdgeID, doc.Definition
	}
	// Settings the runtime reads from a Camera node; connection_mode and binding_key carry no behaviour here.
	compared := []string{"camera_key", "edge_id", "zones", "fps", "transport", "reconnect", "reconnect_delay_sec", "latency_ms"}
	ignored := map[string]bool{"connection_mode": true, "binding_key": true}

	for _, origPath := range origs {
		name := strings.TrimSuffix(filepath.Base(origPath), ".orig.json")
		t.Run(name, func(t *testing.T) {
			edge, orig := load(origPath)
			_, grouped := load(strings.TrimSuffix(origPath, ".orig.json") + ".grouped.json")
			expanded, errs := expandCameraGroups(grouped, edge)
			if len(errs) != 0 {
				t.Fatalf("expansion problems: %+v", errs)
			}
			oNodes, oEdges := parse(t, orig)
			xNodes, xEdges := parse(t, expanded)

			cameras := func(nodes []map[string]any) (out []map[string]any) {
				for _, n := range nodes {
					if nodeData(n)["toolType"] == "camera" {
						out = append(out, n)
					}
				}
				return out
			}
			others := func(nodes []map[string]any) (out []map[string]any) {
				for _, n := range nodes {
					if nodeData(n)["toolType"] != "camera" {
						out = append(out, n)
					}
				}
				return out
			}
			oc, xc := cameras(oNodes), cameras(xNodes)
			if len(oc) != len(xc) || len(oc) == 0 {
				t.Fatalf("camera count %d, want %d", len(xc), len(oc))
			}
			for i := range oc {
				if nodeData(oc[i])["tool_key"] != nodeData(xc[i])["tool_key"] || nodeData(oc[i])["nodeKey"] != nodeData(xc[i])["nodeKey"] {
					t.Errorf("camera %d is named %v/%v, want %v/%v", i, nodeData(xc[i])["tool_key"], nodeData(xc[i])["nodeKey"], nodeData(oc[i])["tool_key"], nodeData(oc[i])["nodeKey"])
				}
				for _, key := range compared {
					want, got := nodeConfig(oc[i])[key], nodeConfig(xc[i])[key]
					if want == nil && (key == "transport" || key == "reconnect_delay_sec" || key == "latency_ms") {
						continue // the editor's default, written explicitly by the conversion
					}
					if !reflect.DeepEqual(want, got) {
						t.Errorf("camera %v: %s differs:\n got  %v\n want %v", nodeData(oc[i])["tool_key"], key, got, want)
					}
				}
				for key := range nodeConfig(oc[i]) {
					if _, ok := nodeConfig(xc[i])[key]; !ok && !ignored[key] {
						t.Errorf("camera %v: %q is lost by the conversion", nodeData(oc[i])["tool_key"], key)
					}
				}
			}
			if !reflect.DeepEqual(others(oNodes), others(xNodes)) {
				t.Errorf("the other nodes must be untouched")
			}
			sources := func(nodes, edges []map[string]any) []string {
				key := map[string]string{}
				for _, n := range nodes {
					name, _ := nodeData(n)["tool_key"].(string)
					if name == "" {
						name, _ = n["id"].(string) // the main node has no tool_key
					}
					key[n["id"].(string)] = name
				}
				var out []string
				for _, e := range edges {
					out = append(out, key[e["source"].(string)]+"|"+e["target"].(string))
				}
				sort.Strings(out)
				return out
			}
			if o, x := sources(oNodes, oEdges), sources(xNodes, xEdges); !reflect.DeepEqual(o, x) {
				t.Errorf("edges differ:\n got  %v\n want %v", x, o)
			}
			oResult, xResult := validateWorkflowGraph([]byte(orig)), validateWorkflowGraph([]byte(expanded))
			code := func(r ValidationResult) (out []string) {
				for _, e := range r.Errors {
					out = append(out, e.Code+":"+e.Field)
				}
				sort.Strings(out)
				return out
			}
			if oResult.Valid != xResult.Valid || !reflect.DeepEqual(code(oResult), code(xResult)) {
				t.Errorf("validation differs: original %v, converted %v", code(oResult), code(xResult))
			}
			t.Logf("%d cameras, %d nodes, valid=%v: identical for the runtime", len(oc), len(oNodes), oResult.Valid)
		})
	}
}
