package http

import (
	"ai-service/internal/domain"
	workflowuc "ai-service/internal/usecase/workflow"
	"encoding/json"
	"strings"
	"testing"
)

// measureGraph is the sizemark Workflow plus an Image Measure node, shaped as
// frontend-v2 saves it (type "tool" + data.toolType).
func measureGraph(measureConfig string) []byte {
	return []byte(`{
		"schema_version":2,"main_node_id":"main1","runtime":{"backend":"deepstream"},
		"nodes":[
			{"id":"main1","type":"python_main","data":{"blocks":[{"id":"b1","order":1,"enabled":true,"code":"def main(event):\n    return None\n"}]}},
			{"id":"cam1","type":"tool","data":{"toolType":"camera","tool_key":"camera-1","config":{"zones":[{"polygon":[[0,0],[1,0],[1,1]]}]}}},
			{"id":"m1","type":"tool","data":{"toolType":"model","tool_key":"model-1","config":{"stage":"primary","task":"detect","class_names":["5","D","1","Q","7"]}}},
			{"id":"m2","type":"tool","data":{"toolType":"model","tool_key":"pose-1","config":{"stage":"secondary","task":"pose","operate_on":"full_frame","trigger_model":"model-1","trigger_classes":["5"]}}},
			{"id":"m3","type":"tool","data":{"toolType":"model","tool_key":"detect-2","config":{"stage":"secondary","task":"detect","trigger_model":"model-1","trigger_classes":["5"]}}},
			{"id":"meas1","type":"tool","data":{"toolType":"measure","tool_key":"measure-1","config":` + measureConfig + `}},
			{"id":"event1","type":"tool","data":{"toolType":"event","tool_key":"event-1","config":{"event_type":"sizemark.center_line","schema_version":1,"output_schema":{"type":"object","properties":{}},"persistence_mode":"full_payload","retention_days":30}}}
		],"edges":[
			{"id":"e1","source":"cam1","target":"main1","type":"tool_binding"},
			{"id":"e2","source":"m1","target":"main1","type":"tool_binding"},
			{"id":"e3","source":"m2","target":"main1","type":"tool_binding"},
			{"id":"e4","source":"m3","target":"main1","type":"tool_binding"},
			{"id":"e5","source":"meas1","target":"main1","type":"tool_binding"},
			{"id":"e6","source":"event1","target":"main1","type":"tool_binding"}
		]}`)
}

const validMeasureNodeConfig = `{"operation":"line_distance","camera_node":"camera-1","roi":[[0,0.35],[1,0.35],[1,0.62],[0,0.62]],
	"line_orientation":"horizontal","line_color":"white","max_tilt_deg":5,"reference_model":"model-1","reference_classes":["5","D"],
	"center_mode":"groups","group_count":3,"scale_method":"reference_height_mm","reference_height_mm":null,"every_n_frames":1,"budget_ms":20}`

func measureErrors(t *testing.T, config string) []ValidationError {
	t.Helper()
	var out []ValidationError
	for _, e := range validateWorkflowGraph(measureGraph(config)).Errors {
		if e.NodeID != nil && *e.NodeID == "meas1" {
			out = append(out, e)
		}
	}
	return out
}

func TestValidateWorkflowGraph_AcceptsMeasureNodeWithEmptyScale(t *testing.T) {
	result := validateWorkflowGraph(measureGraph(validMeasureNodeConfig))
	if !result.Valid {
		encoded, _ := json.Marshal(result.Errors)
		t.Fatalf("a Measure node with no scale entered yet must publish: %s", encoded)
	}
	for _, variant := range []string{
		strings.Replace(validMeasureNodeConfig, `"reference_height_mm":null`, `"reference_height_mm":5.2`, 1),
		strings.Replace(validMeasureNodeConfig, `"reference_height_mm":null`, `"reference_height_mm":""`, 1),
		strings.Replace(validMeasureNodeConfig, `"reference_model":"model-1","reference_classes":["5","D"]`, `"reference_model":"pose-1"`, 1),
		strings.Replace(validMeasureNodeConfig, `"camera_node":"camera-1",`, ``, 1), // one camera: implied
	} {
		if errs := measureErrors(t, variant); len(errs) != 0 {
			t.Errorf("valid variant rejected: %+v\n%s", errs, variant)
		}
	}
}

func TestValidateWorkflowGraph_RejectsInvalidMeasureNodes(t *testing.T) {
	cases := []struct {
		name, from, to, field, code string
	}{
		{"unknown reference model", `"reference_model":"model-1"`, `"reference_model":"model-9"`, "data.config.reference_model", "invalid_reference"},
		{"secondary detect reference", `"reference_model":"model-1","reference_classes":["5","D"]`, `"reference_model":"detect-2"`, "data.config.reference_model", "unsupported_reference"},
		{"missing reference", `"reference_model":"model-1",`, ``, "data.config.reference_model", "required"},
		{"class outside model", `["5","D"]`, `["5","Z"]`, "data.config.reference_classes", "unknown_class"},
		{"empty ROI", `"roi":[[0,0.35],[1,0.35],[1,0.62],[0,0.62]]`, `"roi":[]`, "data.config.roi", "invalid_roi"},
		{"zero-area ROI", `"roi":[[0,0.35],[1,0.35],[1,0.62],[0,0.62]]`, `"roi":[[0.5,0.5],[0.5,0.5],[0.5,0.5]]`, "data.config.roi", "invalid_roi"},
		{"ROI outside frame", `[0,0.62]]`, `[0,1.62]]`, "data.config.roi", "invalid_roi"},
		{"negative scale", `"reference_height_mm":null`, `"reference_height_mm":-5`, "data.config.reference_height_mm", "invalid_scale"},
		{"zero scale", `"reference_height_mm":null`, `"reference_height_mm":0`, "data.config.reference_height_mm", "invalid_scale"},
		{"text scale", `"reference_height_mm":null`, `"reference_height_mm":"5mm"`, "data.config.reference_height_mm", "invalid_scale"},
		{"bad scale method", `"scale_method":"reference_height_mm"`, `"scale_method":"guess"`, "data.config.scale_method", "unsupported"},
		{"groups without count", `"group_count":3`, `"group_count":1`, "data.config.group_count", "out_of_range"},
		{"unknown camera", `"camera_node":"camera-1"`, `"camera_node":"camera-9"`, "data.config.camera_node", "invalid_reference"},
		{"unknown operation", `"operation":"line_distance"`, `"operation":"opencv_code"`, "data.config.operation", "unsupported"},
		{"budget out of range", `"budget_ms":20`, `"budget_ms":5000`, "data.config.budget_ms", "out_of_range"},
		{"fractional every_n", `"every_n_frames":1`, `"every_n_frames":1.5`, "data.config.every_n_frames", "out_of_range"},
	}
	for _, tc := range cases {
		config := strings.Replace(validMeasureNodeConfig, tc.from, tc.to, 1)
		if config == validMeasureNodeConfig {
			t.Fatalf("%s: replacement did not apply", tc.name)
		}
		found := false
		for _, e := range measureErrors(t, config) {
			if e.Field == tc.field && e.Code == tc.code {
				found = true
			}
		}
		if !found {
			t.Errorf("%s: expected %s/%s, got %+v", tc.name, tc.field, tc.code, measureErrors(t, config))
		}
	}
}

func TestValidateWorkflowGraph_MeasureRequiresDeepStream(t *testing.T) {
	graph := strings.Replace(string(measureGraph(validMeasureNodeConfig)), `"backend":"deepstream"`, `"backend":"python"`, 1)
	result := validateWorkflowGraph([]byte(graph))
	for _, e := range result.Errors {
		if e.Code == "requires_deepstream" {
			return
		}
	}
	t.Fatalf("a Measure node outside the native runtime must be rejected: %+v", result.Errors)
}

func TestMeasureSchemaDefaultsDoNotInventScale(t *testing.T) {
	var schema struct {
		Properties map[string]struct {
			Default any `json:"default"`
		} `json:"properties"`
	}
	if err := json.Unmarshal(toolRegistry["measure"].ConfigSchema, &schema); err != nil {
		t.Fatal(err)
	}
	for _, field := range []string{"reference_height_mm", "mm_per_px", "camera_distance_mm", "pixel_size_um", "focal_length_mm"} {
		if _, ok := schema.Properties[field]; !ok || schema.Properties[field].Default != nil {
			t.Errorf("%s must exist with no default (nothing is measured yet), got %#v", field, schema.Properties[field])
		}
	}
	// The editor seeds new nodes from these defaults; with the ROI and the
	// reference model filled in by the author, that node must publish.
	config := map[string]any{}
	for key, property := range schema.Properties {
		if property.Default != nil {
			config[key] = property.Default
		}
	}
	config["roi"] = []any{[]any{0.0, 0.3}, []any{1.0, 0.3}, []any{1.0, 0.6}}
	config["reference_model"] = "model-1"
	encoded, _ := json.Marshal(config)
	if errs := measureErrors(t, string(encoded)); len(errs) != 0 {
		t.Fatalf("defaults + ROI + reference must validate: %+v", errs)
	}
}

func TestDeploymentFeatureProblemGatesImageMeasure(t *testing.T) {
	edge := func(features ...string) *domain.Edge {
		raw, _ := json.Marshal(map[string]any{"capabilities": map[string]any{"features": features}})
		return &domain.Edge{Name: "edge-8gb-tl5", LastHeartbeatMeta: &raw}
	}
	withMeasure := measureGraph(validMeasureNodeConfig)
	withoutMeasure := []byte(strings.Replace(string(withMeasure), `"toolType":"measure"`, `"toolType":"variables"`, 1))

	old := edge(workflowuc.EdgeFeatureSecretBindings)
	if problem := deploymentFeatureProblem(old, withMeasure, nil); !strings.Contains(problem, workflowuc.EdgeFeatureImageMeasure) {
		t.Fatalf("an Edge without %s must be refused, got %q", workflowuc.EdgeFeatureImageMeasure, problem)
	}
	if problem := deploymentFeatureProblem(nil, withMeasure, nil); problem == "" {
		t.Fatal("an Edge that never sent a heartbeat must be refused")
	}
	if problem := deploymentFeatureProblem(old, withoutMeasure, nil); problem != "" {
		t.Fatalf("a Workflow without a Measure node must deploy to old Edges: %q", problem)
	}
	upgraded := edge(workflowuc.EdgeFeatureSecretBindings, workflowuc.EdgeFeatureImageMeasure)
	if problem := deploymentFeatureProblem(upgraded, withMeasure, nil); problem != "" {
		t.Fatalf("an Edge reporting the capability must be accepted: %q", problem)
	}
	// The secret-binding gate keeps working alongside it.
	if problem := deploymentFeatureProblem(edge(workflowuc.EdgeFeatureImageMeasure), withMeasure, []string{"API_KEY"}); !strings.Contains(problem, workflowuc.EdgeFeatureSecretBindings) {
		t.Fatalf("secret bindings must still be gated: %q", problem)
	}
}
