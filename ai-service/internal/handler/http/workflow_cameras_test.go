package http

import (
	"context"
	"encoding/json"
	"reflect"
	"strings"
	"testing"

	"ai-service/internal/domain"
	quicksetupuc "ai-service/internal/usecase/quicksetup"
)

// The shape every Camera node has had so far (Curing-Unit 3 and 7 in production): one node per
// camera with its own settings and zones, each bound to main.
func zoneJSON(name string) string {
	return `{"id":"zone-` + name + `","name":"` + name + `","color":"#6d28d9","polygon":[[0.1,0.1],[0.1,0.7],[0.4,0.7]],"trigger_mode":"occupancy","min_dwell_sec":1}`
}

func plainCameraNode(id, key, cameraKey, edge string, zones ...string) string {
	return `{"id":"` + id + `","type":"tool","data":{"kind":"tool","label":"Camera","toolType":"camera","nodeKey":"` + key + `","tool_key":"` + key + `","configComplete":true,"config":{"edge_id":"` + edge + `","camera_key":"` + cameraKey + `","fps":10,"reconnect":true,"zones":[` + strings.Join(zones, ",") + `]}}}`
}

const mainNode = `{"id":"main","type":"python_main","data":{"blocks":[{"id":"b1","order":1,"enabled":true,"code":"x = 1"}]}}`
const modelNode = `{"id":"model","type":"tool","data":{"kind":"tool","label":"Model","toolType":"model","nodeKey":"model-1","tool_key":"model-1","config":{"confidence":0.5}}}`

func bindingTo(id string) string {
	return `{"id":"edge-` + id + `-main","type":"tool_binding","source":"` + id + `","target":"main","animated":false}`
}

func definition(nodes []string, edges []string) json.RawMessage {
	return json.RawMessage(`{"schema_version":1,"main_node_id":"main","runtime":{"backend":"python","packages":[],"python_version":"3.12"},"nodes":[` +
		strings.Join(nodes, ",") + `],"edges":[` + strings.Join(edges, ",") + `]}`)
}

func groupNode(id, config string) string {
	return `{"id":"` + id + `","type":"tool","data":{"kind":"tool","label":"Cameras","toolType":"cameras","nodeKey":"cameras-1","tool_key":"cameras-1","config":` + config + `}}`
}

func parse(t *testing.T, raw json.RawMessage) (nodes []map[string]any, edges []map[string]any) {
	t.Helper()
	var graph struct {
		Nodes []map[string]any `json:"nodes"`
		Edges []map[string]any `json:"edges"`
	}
	if err := json.Unmarshal(raw, &graph); err != nil {
		t.Fatalf("not JSON: %v\n%s", err, raw)
	}
	return graph.Nodes, graph.Edges
}

func nodeData(n map[string]any) map[string]any { d, _ := n["data"].(map[string]any); return d }
func nodeConfig(n map[string]any) map[string]any {
	c, _ := nodeData(n)["config"].(map[string]any)
	return c
}

// What production has today must be what the expansion produces, so the Edge, the Python tools and
// published versions notice nothing.
func TestExpandCameraGroupsMatchesTheCameraNodesTheRuntimeAlreadyKnows(t *testing.T) {
	const edge = "edge-1"
	old := definition(
		[]string{mainNode, plainCameraNode("c1", "camera-1", "cam01", edge, zoneJSON("MC01"), zoneJSON("MC02")),
			plainCameraNode("c2", "camera-2", "cam02", edge, zoneJSON("MC03")), modelNode},
		[]string{bindingTo("c1"), bindingTo("c2"), bindingTo("model")})
	grouped := definition(
		[]string{mainNode, groupNode("g", `{"settings":{"fps":10,"reconnect":true},"cameras":[
			{"camera_key":"cam01","enabled":true,"node_key":"camera-1","zones":[`+zoneJSON("MC01")+`,`+zoneJSON("MC02")+`]},
			{"camera_key":"cam02","enabled":true,"node_key":"camera-2","zones":[`+zoneJSON("MC03")+`]},
			{"camera_key":"cam03","enabled":false,"zones":[]}]}`), modelNode},
		[]string{bindingTo("g"), bindingTo("model")})

	expanded, errs := expandCameraGroups(grouped, edge)
	if len(errs) != 0 {
		t.Fatalf("unexpected errors: %+v", errs)
	}
	oldNodes, oldEdges := parse(t, old)
	newNodes, newEdges := parse(t, expanded)

	if len(newNodes) != len(oldNodes) {
		t.Fatalf("node count %d, want %d", len(newNodes), len(oldNodes))
	}
	for i := range oldNodes {
		if i == 1 || i == 2 { // the two Camera nodes: ids are derived, everything else is equal
			if nodeData(newNodes[i])["tool_key"] != nodeData(oldNodes[i])["tool_key"] ||
				nodeData(newNodes[i])["nodeKey"] != nodeData(oldNodes[i])["nodeKey"] ||
				nodeData(newNodes[i])["toolType"] != "camera" || newNodes[i]["type"] != "tool" {
				t.Errorf("camera node %d identity differs: %v vs %v", i, nodeData(newNodes[i]), nodeData(oldNodes[i]))
			}
			if !reflect.DeepEqual(nodeConfig(newNodes[i]), nodeConfig(oldNodes[i])) {
				t.Errorf("camera node %d config differs:\n got  %v\n want %v", i, nodeConfig(newNodes[i]), nodeConfig(oldNodes[i]))
			}
			continue
		}
		if !reflect.DeepEqual(newNodes[i], oldNodes[i]) {
			t.Errorf("node %d must be untouched: %v vs %v", i, newNodes[i], oldNodes[i])
		}
	}
	if len(newEdges) != len(oldEdges) {
		t.Fatalf("edge count %d, want %d: %v", len(newEdges), len(oldEdges), newEdges)
	}
	sources := map[string]bool{}
	for _, e := range newEdges {
		if e["type"] != "tool_binding" || e["target"] != "main" {
			t.Errorf("every edge binds a tool to main: %v", e)
		}
		sources[e["source"].(string)] = true
	}
	for _, n := range newNodes[1:3] {
		if !sources[n["id"].(string)] {
			t.Errorf("camera node %v has no edge to main", n["id"])
		}
	}
	if sources["g"] {
		t.Error("the Cameras node itself must be gone, with its edge")
	}
	if result := validateWorkflowGraph([]byte(expanded)); !result.Valid {
		t.Errorf("the expanded definition must pass the existing graph validation: %+v", result.Errors)
	}
}

func TestExpandCameraGroupsIsDeterministicAndOnlyForGroups(t *testing.T) {
	grouped := definition([]string{mainNode, groupNode("g", `{"cameras":[{"camera_key":"a","enabled":true,"node_key":"camera-1","zones":[]}]}`)}, []string{bindingTo("g")})
	one, _ := expandCameraGroups(grouped, "e")
	two, _ := expandCameraGroups(grouped, "e")
	if string(one) != string(two) {
		t.Error("the same draft must expand to the same bytes (the version hash depends on it)")
	}
	plain := definition([]string{mainNode, plainCameraNode("c1", "camera-1", "cam01", "e")}, []string{bindingTo("c1")})
	if got, errs := expandCameraGroups(plain, "e"); string(got) != string(plain) || errs != nil {
		t.Errorf("a definition without a Cameras node must come back byte for byte: %s %v", got, errs)
	}
}

func TestExpandCameraGroupsSettingsAndEdge(t *testing.T) {
	grouped := definition([]string{mainNode, groupNode("g", `{"settings":{"fps":15,"reconnect":false,"transport":"udp","reconnect_delay_sec":5,"latency_ms":300},
		"cameras":[{"camera_key":"a","enabled":true,"node_key":"camera-1"}]}`)}, nil)
	expanded, errs := expandCameraGroups(grouped, "edge-9")
	if len(errs) != 0 {
		t.Fatal(errs)
	}
	nodes, edges := parse(t, expanded)
	cfg := nodeConfig(nodes[1])
	want := map[string]any{"camera_key": "a", "edge_id": "edge-9", "fps": float64(15), "reconnect": false,
		"transport": "udp", "reconnect_delay_sec": float64(5), "latency_ms": float64(300), "zones": []any{}}
	if !reflect.DeepEqual(cfg, want) {
		t.Errorf("settings are shared by every camera:\n got  %v\n want %v", cfg, want)
	}
	if len(edges) != 1 || edges[0]["target"] != "main" {
		t.Errorf("a group with no edge of its own still gets its cameras bound to main: %v", edges)
	}
	// Defaults match what the editor has always written, and no Edge means no edge_id.
	bare := definition([]string{mainNode, groupNode("g", `{"cameras":[{"camera_key":"a","enabled":true,"node_key":"camera-1"}]}`)}, nil)
	expanded, _ = expandCameraGroups(bare, "")
	nodes, _ = parse(t, expanded)
	cfg = nodeConfig(nodes[1])
	if cfg["fps"] != float64(10) || cfg["reconnect"] != true || cfg["edge_id"] != nil || cfg["transport"] != nil {
		t.Errorf("defaults: %v", cfg)
	}
}

func TestDisabledCamerasAreLeftOutAndKeysAreStable(t *testing.T) {
	grouped := definition([]string{mainNode, groupNode("g", `{"cameras":[
		{"camera_key":"a","enabled":true,"node_key":"camera-1"},
		{"camera_key":"b","enabled":false,"node_key":"camera-2"},
		{"camera_key":"c","enabled":true}]}`)}, nil)
	expanded, errs := expandCameraGroups(grouped, "e")
	if len(errs) != 0 {
		t.Fatal(errs)
	}
	nodes, _ := parse(t, expanded)
	var keys []string
	for _, n := range nodes[1:] {
		keys = append(keys, nodeData(n)["tool_key"].(string))
	}
	// camera-2 belongs to the switched-off camera b: it is not reused for c, so b can come back as camera-2.
	if !reflect.DeepEqual(keys, []string{"camera-1", "camera-3"}) {
		t.Errorf("keys %v, want [camera-1 camera-3]", keys)
	}
}

func TestAssignCameraNodeKeysPersistsIntoTheDraft(t *testing.T) {
	draft := definition([]string{mainNode, groupNode("g", `{"cameras":[
		{"camera_key":"a","enabled":true},{"camera_key":"b","enabled":false},{"camera_key":"c","enabled":true,"node_key":"camera-5"}]}`)}, nil)
	saved := assignCameraNodeKeys(draft)
	nodes, _ := parse(t, saved)
	cameras := nodeConfig(nodes[1])["cameras"].([]any)
	got := []any{cameras[0].(map[string]any)["node_key"], cameras[1].(map[string]any)["node_key"], cameras[2].(map[string]any)["node_key"]}
	if !reflect.DeepEqual(got, []any{"camera-1", nil, "camera-5"}) {
		t.Errorf("a newly enabled camera gets the smallest free key, a disabled one none, an existing one keeps its own: %v", got)
	}
	if again := assignCameraNodeKeys(saved); string(again) != string(saved) {
		t.Error("assigning twice must change nothing")
	}
	plain := definition([]string{mainNode}, nil)
	if got := assignCameraNodeKeys(plain); string(got) != string(plain) {
		t.Error("a draft without a Cameras node comes back untouched")
	}
}

func TestExpandCameraGroupsReportsWhatIsWrong(t *testing.T) {
	plainCam := plainCameraNode("c1", "camera-1", "cam-plain", "e")
	cases := []struct {
		name  string
		nodes []string
		code  string
	}{
		{"no camera switched on", []string{mainNode, groupNode("g", `{"cameras":[{"camera_key":"a","enabled":false}]}`)}, "no_enabled_camera"},
		{"an empty list", []string{mainNode, groupNode("g", `{"cameras":[]}`)}, "no_enabled_camera"},
		{"enabled without a camera_key", []string{mainNode, groupNode("g", `{"cameras":[{"enabled":true,"node_key":"camera-1"}]}`)}, "required"},
		{"the same camera twice", []string{mainNode, groupNode("g", `{"cameras":[{"camera_key":"a","enabled":true,"node_key":"camera-1"},{"camera_key":"a","enabled":true,"node_key":"camera-2"}]}`)}, "duplicate_camera_key"},
		{"the same node_key twice", []string{mainNode, groupNode("g", `{"cameras":[{"camera_key":"a","enabled":true,"node_key":"camera-1"},{"camera_key":"b","enabled":true,"node_key":"camera-1"}]}`)}, "duplicate_tool_key"},
		{"a node_key that is not a name", []string{mainNode, groupNode("g", `{"cameras":[{"camera_key":"a","enabled":true,"node_key":"1 bad"}]}`)}, "invalid_node_key"},
		{"two Cameras nodes", []string{mainNode, groupNode("g", `{"cameras":[{"camera_key":"a","enabled":true,"node_key":"camera-1"}]}`), groupNode("g2", `{"cameras":[]}`)}, "duplicate_cameras_node"},
		{"a camera already used by a plain Camera node", []string{mainNode, plainCam, groupNode("g", `{"cameras":[{"camera_key":"cam-plain","enabled":true,"node_key":"camera-2"}]}`)}, "duplicate_camera_key"},
		{"a node_key already used by a plain node", []string{mainNode, plainCam, groupNode("g", `{"cameras":[{"camera_key":"b","enabled":true,"node_key":"camera-1"}]}`)}, "duplicate_tool_key"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			in := definition(tc.nodes, nil)
			got, errs := expandCameraGroups(in, "e")
			if len(errs) == 0 || errs[0].Code != tc.code {
				t.Fatalf("want code %q, got %+v", tc.code, errs)
			}
			if string(got) != string(in) {
				t.Error("on a problem the definition must come back unchanged, not half expanded")
			}
			if errs[0].NodeID == nil || (*errs[0].NodeID != "g" && *errs[0].NodeID != "g2") {
				t.Errorf("the error belongs to the Cameras node: %+v", errs[0])
			}
		})
	}
}

func TestPlainKeyCollisionDoesNotRenumberNewCameras(t *testing.T) {
	// camera-1 is taken by a plain node, so the group's first enabled camera becomes camera-2.
	in := definition([]string{mainNode, plainCameraNode("c1", "camera-1", "cam-plain", "e"),
		groupNode("g", `{"cameras":[{"camera_key":"a","enabled":true}]}`)}, nil)
	expanded, errs := expandCameraGroups(in, "e")
	if len(errs) != 0 {
		t.Fatal(errs)
	}
	nodes, _ := parse(t, expanded)
	if got := nodeData(nodes[2])["tool_key"]; got != "camera-2" {
		t.Errorf("tool_key %v, want camera-2", got)
	}
}

func TestValidateWithCameraGroups(t *testing.T) {
	good := definition([]string{mainNode, groupNode("g", `{"cameras":[{"camera_key":"a","enabled":true,"node_key":"camera-1"}]}`)}, []string{bindingTo("g")})
	expanded, result := validateWithCameraGroups(good, "e")
	if !result.Valid || strings.Contains(string(expanded), `"cameras"`) && strings.Contains(string(expanded), `"toolType":"cameras"`) {
		t.Fatalf("a good group must validate and be expanded: %+v", result)
	}
	bad := definition([]string{mainNode, groupNode("g", `{"cameras":[]}`)}, nil)
	if _, result = validateWithCameraGroups(bad, "e"); result.Valid || len(result.Errors) == 0 || result.Errors[len(result.Errors)-1].Code != "no_enabled_camera" {
		t.Fatalf("a group without a camera must be reported: %+v", result)
	}
}

func TestRetargetCameraEdgeEmptiesACamerasNode(t *testing.T) {
	in := definition([]string{mainNode, groupNode("g", `{"settings":{"fps":12},"cameras":[{"camera_key":"a","enabled":true,"node_key":"camera-1","zones":[]}]}`)}, nil)
	got := retargetCameraEdge(in, "new-edge")
	nodes, _ := parse(t, got)
	cfg := nodeConfig(nodes[1])
	if cams, _ := cfg["cameras"].([]any); len(cams) != 0 {
		t.Errorf("the cameras listed belong to the old Edge and must go: %v", cfg["cameras"])
	}
	if settings, _ := cfg["settings"].(map[string]any); settings["fps"] != float64(12) {
		t.Errorf("the shared settings stay: %v", cfg["settings"])
	}
}

// A Cameras node is the Edge's cameras, so Cameras plus Model is a vision workflow exactly as Camera plus
// Model is: the runtime becomes deepstream with no Python packages, and a primary model gets its defaults.
func TestVisionNormalizationCountsACamerasNode(t *testing.T) {
	grouped := json.RawMessage(`{"schema_version":2,"main_node_id":"main","runtime":{"backend":"python","python_version":"3.11","packages":[{"name":"numpy"}]},
	  "nodes":[` + mainNode + `,` + groupNode("g", `{"cameras":[{"camera_key":"a","enabled":true,"node_key":"camera-1","zones":[]}]}`) + `,
	  {"id":"model","type":"tool","data":{"kind":"tool","toolType":"model","nodeKey":"model-1","tool_key":"model-1","config":{}}}],"edges":[]}`)

	var got struct {
		Runtime struct {
			Backend       string `json:"backend"`
			PythonVersion string `json:"python_version"`
			Packages      []any  `json:"packages"`
		} `json:"runtime"`
		Nodes []map[string]any `json:"nodes"`
	}
	if err := json.Unmarshal(normalizeVisionWorkflowRuntime(grouped), &got); err != nil {
		t.Fatal(err)
	}
	if got.Runtime.Backend != "deepstream" || len(got.Runtime.Packages) != 0 || got.Runtime.PythonVersion != "3.11" {
		t.Errorf("Cameras + Model must run on deepstream, keep the Python version and drop packages: %+v", got.Runtime)
	}
	modelConfig := nodeConfig(got.Nodes[2])
	if modelConfig["stage"] != "primary" || modelConfig["task"] != "detect" || modelConfig["track"] != false {
		t.Errorf("the primary model gets its defaults: %v", modelConfig)
	}

	// The same holds after the node is expanded for publish.
	expanded, errs := expandCameraGroups(normalizeVisionWorkflowRuntime(grouped), "e")
	if len(errs) != 0 || !strings.Contains(string(expanded), `"backend":"deepstream"`) {
		t.Errorf("the expanded definition keeps the deepstream runtime: %v %s", errs, expanded)
	}

	// Cameras without a Model is not a vision workflow: the runtime is left as it is.
	noModel := definition([]string{mainNode, groupNode("g", `{"cameras":[]}`)}, nil)
	if out := normalizeVisionWorkflowRuntime(noModel); !strings.Contains(string(out), `"backend":"python"`) {
		t.Errorf("without a model nothing changes: %s", out)
	}
}

// The logic generator reads Camera nodes from the saved draft. A Cameras node must show up there as the
// cameras (and zones) the runtime will have, under the names the logic uses.
func TestDraftForLogicShowsTheCamerasOfACamerasNode(t *testing.T) {
	draft := definition([]string{mainNode, groupNode("g", `{"cameras":[
		{"camera_key":"a","enabled":true,"node_key":"camera-1","zones":[`+zoneJSON("MC01")+`]},
		{"camera_key":"b","enabled":false,"node_key":"camera-2","zones":[`+zoneJSON("MC02")+`]}]}`)}, []string{bindingTo("g")})
	edge := "edge-1"
	w := &domain.Workflow{DraftJSON: draft, EdgeID: &edge}

	lc, err := quicksetupuc.BuildLogicContext(context.Background(), "p", draftForLogic(w), nil)
	if err != nil {
		t.Fatal(err)
	}
	if len(lc.Cameras) != 1 || lc.Cameras[0].NodeKey != "camera-1" || lc.Cameras[0].CameraKey != "a" {
		t.Fatalf("only the switched-on camera, named camera-1: %+v", lc.Cameras)
	}
	if len(lc.Cameras[0].Zones) != 1 || lc.Cameras[0].Zones[0].Name != "MC01" {
		t.Errorf("its zone must reach the generator: %+v", lc.Cameras[0].Zones)
	}

	// Not expandable yet (nothing switched on): the draft is used as it is and no cameras are listed.
	empty := &domain.Workflow{DraftJSON: definition([]string{mainNode, groupNode("g", `{"cameras":[]}`)}, nil), EdgeID: &edge}
	if got := draftForLogic(empty); string(got) != string(empty.DraftJSON) {
		t.Errorf("an unexpandable draft is passed through: %s", got)
	}
	if lc, err = quicksetupuc.BuildLogicContext(context.Background(), "p", draftForLogic(empty), nil); err != nil || len(lc.Cameras) != 0 {
		t.Errorf("no cameras expected: %+v %v", lc.Cameras, err)
	}
}

// A Measure node names its camera by node key. With a Cameras node the key is the camera's node_key, and the
// existing validation (run on the expanded definition) accepts a switched-on camera and refuses a switched-off one.
func TestMeasureNodeCanUseACameraOfACamerasNode(t *testing.T) {
	plain := `{"id":"cam1","type":"tool","data":{"toolType":"camera","tool_key":"camera-1","config":{"zones":[{"polygon":[[0,0],[1,0],[1,1]]}]}}}`
	grouped := groupNode("cam1", `{"cameras":[
		{"camera_key":"a","enabled":true,"node_key":"camera-1","zones":[{"polygon":[[0,0],[1,0],[1,1]]}]},
		{"camera_key":"b","enabled":false,"node_key":"camera-2","zones":[]}]}`)
	build := func(measureConfig string) json.RawMessage {
		g := string(measureGraph(measureConfig))
		if !strings.Contains(g, plain) {
			t.Fatal("the shared fixture changed; update this test")
		}
		return json.RawMessage(strings.Replace(g, plain, grouped, 1))
	}
	measureProblems := func(raw json.RawMessage) []ValidationError {
		_, result := validateWithCameraGroups(raw, "e")
		var out []ValidationError
		for _, e := range result.Errors {
			if e.NodeID != nil && *e.NodeID == "meas1" {
				out = append(out, e)
			}
		}
		return out
	}

	if problems := measureProblems(build(validMeasureNodeConfig)); len(problems) != 0 {
		t.Fatalf("a switched-on camera's node key must be accepted: %+v", problems)
	}
	switchedOff := strings.Replace(validMeasureNodeConfig, `"camera_node":"camera-1"`, `"camera_node":"camera-2"`, 1)
	problems := measureProblems(build(switchedOff))
	if len(problems) != 1 || problems[0].Code != "invalid_reference" {
		t.Fatalf("a switched-off camera is not a camera of the runtime: %+v", problems)
	}
}
