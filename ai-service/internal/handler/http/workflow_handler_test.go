package http

import (
	"context"
	"encoding/json"
	"reflect"
	"testing"

	"github.com/danielgtaylor/huma/v2"
	"github.com/danielgtaylor/huma/v2/humatest"
)

func TestWorkflowResponseSchemasHaveUniqueNames(t *testing.T) {
	registry := huma.NewMapRegistry("#/components/schemas/", huma.DefaultSchemaNamer)
	outputs := []any{
		SaveDraftOutput{},
		GenerateQuickSetupCodeOutput{},
	}
	for _, output := range outputs {
		registry.Schema(reflect.TypeOf(output), true, "")
	}
}

// Regression (2026-09-24): frontend-v2 stopped sending the unused `zones`
// field and every generate request failed huma's body validation (422
// "validation failed") before reaching the handler. Both shapes must pass.
func TestGenerateQuickSetupCodeBodyAcceptsWithAndWithoutZones(t *testing.T) {
	_, api := humatest.New(t)
	huma.Register(api, huma.Operation{
		OperationID: "generate-quick-setup-code",
		Method:      "POST",
		Path:        "/v1/projects/{project_key}/workflows/{workflow_key}/quick-setup/generate-code",
	}, func(_ context.Context, _ *GenerateQuickSetupCodeInput) (*GenerateQuickSetupCodeOutput, error) {
		return &GenerateQuickSetupCodeOutput{}, nil
	})
	for name, body := range map[string]map[string]any{
		"frontend-v2 (no zones)":  {"extra_logic": "read the size mark"},
		"legacy frontend (zones)": {"extra_logic": "read the size mark", "zones": []map[string]string{{"name": "Zone 1"}}},
	} {
		resp := api.Post("/v1/projects/p/workflows/w/quick-setup/generate-code", body)
		if resp.Code != 200 {
			t.Fatalf("%s: status %d, body %s", name, resp.Code, resp.Body.String())
		}
	}
}

// frontend-v2 stores each tool's config_schema defaults on a node
// (lib/workflowEditor/configDefaults.ts). An Event node built that way plus
// the one field the author must type — event_type — has to publish.
func TestEventSchemaDefaultsSatisfyEventValidation(t *testing.T) {
	var schema struct {
		Properties map[string]struct {
			Default any `json:"default"`
		} `json:"properties"`
	}
	if err := json.Unmarshal(toolRegistry["event"].ConfigSchema, &schema); err != nil {
		t.Fatal(err)
	}
	config := map[string]any{"event_type": "sizemark.read"}
	for key, property := range schema.Properties {
		if property.Default != nil {
			config[key] = property.Default
		}
	}
	if errs := validateEventToolConfig("event-node", config); len(errs) != 0 {
		t.Fatalf("schema defaults do not satisfy the Event validator: %+v", errs)
	}
	// Negative control: the reported production failure — defaults never stored.
	if errs := validateEventToolConfig("event-node", map[string]any{"event_type": "sizemark.read"}); len(errs) != 3 {
		t.Fatalf("expected the three reported errors without defaults, got %+v", errs)
	}
}

func TestValidateDeploymentCameraTarget(t *testing.T) {
	definition := json.RawMessage(`{"nodes":[{"id":"camera-node","type":"tool","data":{"toolType":"camera","tool_key":"camera-1","config":{"connection_mode":"edge_camera","edge_id":"edge-1","camera_key":"cam1"}}}]}`)
	if err := validateDeploymentCameraTarget(definition, "edge-1"); err != nil {
		t.Fatalf("expected matching Edge camera to pass: %v", err)
	}
	if err := validateDeploymentCameraTarget(definition, "edge-2"); err == nil {
		t.Fatal("expected cross-Edge camera deployment to fail")
	}
	direct := json.RawMessage(`{"nodes":[{"id":"camera-node","type":"tool","data":{"toolType":"camera","tool_key":"camera-1","config":{"connection_mode":"direct_rtsp","rtsp_url":"rtsp://camera/stream"}}}]}`)
	if err := validateDeploymentCameraTarget(direct, "edge-1"); err == nil {
		t.Fatal("expected direct RTSP to be rejected for an Edge Workflow")
	}
}

// Regression: the real Workflow editor UI (frontend/components/workflow/)
// only ever writes data.nodeKey on a tool node, never data.tool_key — every
// runtime binding mechanism (configure_workflow() in edge-agent's
// tools.py, validateWorkflowGraph's own tool_key-required check just below)
// keys off tool_key. Without this backfill, publishing any real UI-authored
// workflow with a tool node always 422's with "tool_key is required", and
// even a workflow that somehow got published unfixed would silently never
// bind any node's config at runtime.
func TestBackfillNodeToolKeys_CopiesNodeKeyWhenToolKeyMissing(t *testing.T) {
	definition := []byte(`{"nodes":[{"id":"n1","type":"tool","data":{"kind":"tool","toolType":"event","nodeKey":"event-1","config":{}}}]}`)
	out := backfillNodeToolKeys(definition)

	var parsed struct {
		Nodes []struct {
			Data struct {
				ToolKey string `json:"tool_key"`
				NodeKey string `json:"nodeKey"`
			} `json:"data"`
		} `json:"nodes"`
	}
	if err := json.Unmarshal(out, &parsed); err != nil {
		t.Fatalf("failed to parse backfilled definition: %v", err)
	}
	if len(parsed.Nodes) != 1 || parsed.Nodes[0].Data.ToolKey != "event-1" {
		t.Fatalf("expected tool_key backfilled from nodeKey, got %+v", parsed.Nodes)
	}
}

func TestBackfillNodeToolKeys_NeverOverwritesExplicitToolKey(t *testing.T) {
	definition := []byte(`{"nodes":[{"id":"n1","type":"tool","data":{"kind":"tool","toolType":"event","nodeKey":"event-1","tool_key":"event-original","config":{}}}]}`)
	out := backfillNodeToolKeys(definition)

	var parsed struct {
		Nodes []struct {
			Data struct {
				ToolKey string `json:"tool_key"`
			} `json:"data"`
		} `json:"nodes"`
	}
	if err := json.Unmarshal(out, &parsed); err != nil {
		t.Fatalf("failed to parse backfilled definition: %v", err)
	}
	if parsed.Nodes[0].Data.ToolKey != "event-original" {
		t.Fatalf("expected explicit tool_key preserved, got %+v", parsed.Nodes[0].Data)
	}
}

func TestBackfillNodeToolKeys_MalformedJSONReturnsInputUnchanged(t *testing.T) {
	definition := []byte(`{not valid json`)
	out := backfillNodeToolKeys(definition)
	if string(out) != string(definition) {
		t.Fatalf("expected malformed input returned unchanged, got %q", out)
	}
}

// Regression: the Workflow editor's deploy dialog sends camera bindings (and
// any other node-scoped deploy-time parameter) as a flat
// {"<nodeKey>.<field>": <value>} map (WorkflowTab.tsx's createDeployment),
// but edge-agent's mergeConfigOverrides (workflow_source.go) requires the
// nested {"<nodeKey>": {"<field>": <value>}} shape and hard-fails the
// deployment ("invalid_config_overrides") on anything else. nestParameterValues
// is the bridge — must run before ConfigOverrides is ever persisted.
func TestNestParameterValues_ConvertsFlatDottedKeysToNestedShape(t *testing.T) {
	flat := json.RawMessage(`{"camera-1.camera_key":"camA","camera-1.zone":"dock"}`)
	out := nestParameterValues(flat)

	var nested map[string]map[string]any
	if err := json.Unmarshal(out, &nested); err != nil {
		t.Fatalf("expected valid nested JSON, got %q: %v", out, err)
	}
	if nested["camera-1"]["camera_key"] != "camA" {
		t.Fatalf("expected camera-1.camera_key=camA, got %v", nested["camera-1"])
	}
	if nested["camera-1"]["zone"] != "dock" {
		t.Fatalf("expected camera-1.zone=dock, got %v", nested["camera-1"])
	}
}

func TestNestParameterValues_HandlesMultipleNodes(t *testing.T) {
	flat := json.RawMessage(`{"camera-1.camera_key":"camA","camera-2.camera_key":"camB"}`)
	out := nestParameterValues(flat)

	var nested map[string]map[string]any
	if err := json.Unmarshal(out, &nested); err != nil {
		t.Fatalf("expected valid nested JSON, got %q: %v", out, err)
	}
	if len(nested) != 2 || nested["camera-1"]["camera_key"] != "camA" || nested["camera-2"]["camera_key"] != "camB" {
		t.Fatalf("expected two separate nodes, got %v", nested)
	}
}

func TestNestParameterValues_EmptyInputReturnsEmptyObject(t *testing.T) {
	if out := nestParameterValues(nil); string(out) != "{}" {
		t.Fatalf("expected {} for nil input, got %q", out)
	}
	if out := nestParameterValues(json.RawMessage(``)); string(out) != "{}" {
		t.Fatalf("expected {} for empty input, got %q", out)
	}
}

func TestNestParameterValues_DropsKeysWithoutADot(t *testing.T) {
	flat := json.RawMessage(`{"malformed_key_no_dot":"x","camera-1.camera_key":"camA"}`)
	out := nestParameterValues(flat)

	var nested map[string]map[string]any
	if err := json.Unmarshal(out, &nested); err != nil {
		t.Fatalf("expected valid nested JSON, got %q: %v", out, err)
	}
	if len(nested) != 1 || nested["camera-1"]["camera_key"] != "camA" {
		t.Fatalf("expected only camera-1 to survive, got %v", nested)
	}
}

func TestNestParameterValues_MalformedJSONReturnsInputUnchanged(t *testing.T) {
	flat := json.RawMessage(`{not valid json`)
	out := nestParameterValues(flat)
	if string(out) != string(flat) {
		t.Fatalf("expected malformed input returned unchanged, got %q", out)
	}
}

// Regression: the real Workflow editor UI always sets the top-level node
// "type" to the generic React Flow wrapper "tool" (one component renders
// every tool type) and puts the real type in data.toolType — never the
// other way around. validateWorkflowGraph's registry lookup and
// event/camera dispatch must prefer data.toolType, or every real
// UI-authored tool node fails "unknown tool type: tool" and its
// event/camera-specific validation never runs at all.
func TestValidateWorkflowGraph_AcceptsRealFrontendNodeShape(t *testing.T) {
	definition := []byte(`{
		"schema_version": 1,
		"main_node_id": "main1",
		"nodes": [
			{"id": "main1", "type": "python_main", "data": {"blocks": [{"id": "b1", "order": 1, "enabled": true, "code": "pass"}]}},
			{"id": "n2", "type": "tool", "data": {
				"kind": "tool", "toolType": "event", "nodeKey": "event-1", "tool_key": "event-1",
				"config": {
					"event_type": "safety.person_detected", "schema_version": 1,
					"output_schema": {"type": "object", "properties": {}},
					"persistence_mode": "full_payload", "retention_days": 30
				}
			}}
		],
		"edges": [{"id": "e1", "source": "n2", "target": "main1", "type": "tool_binding"}]
	}`)
	result := validateWorkflowGraph(definition)
	if !result.Valid {
		encoded, _ := json.Marshal(result.Errors)
		t.Fatalf("expected the real UI's node shape (type:\"tool\" + data.toolType) to validate, got errors: %s", encoded)
	}
}

func TestValidateWorkflowGraph_StillAcceptsHandAuthoredTypeShape(t *testing.T) {
	// Regression guard for the fallback direction: definitions that set the
	// specific type directly at the top level (no data.toolType) — used by
	// this codebase's own hand-authored test/API fixtures all session —
	// must keep working.
	definition := []byte(`{
		"schema_version": 1,
		"main_node_id": "main1",
		"nodes": [
			{"id": "main1", "type": "python_main", "data": {"blocks": [{"id": "b1", "order": 1, "enabled": true, "code": "pass"}]}},
			{"id": "n2", "type": "event", "data": {
				"tool_key": "event-1",
				"config": {
					"event_type": "safety.person_detected", "schema_version": 1,
					"output_schema": {"type": "object", "properties": {}},
					"persistence_mode": "full_payload", "retention_days": 30
				}
			}}
		],
		"edges": [{"id": "e1", "source": "n2", "target": "main1", "type": "tool_binding"}]
	}`)
	result := validateWorkflowGraph(definition)
	if !result.Valid {
		encoded, _ := json.Marshal(result.Errors)
		t.Fatalf("expected the hand-authored node shape (type set directly) to still validate, got errors: %s", encoded)
	}
}

func TestValidateWorkflowGraph_DeepStreamAcceptsMultipleCameras(t *testing.T) {
	definition := []byte(`{
		"schema_version": 1, "main_node_id": "main1", "runtime": {"backend": "deepstream"},
		"nodes": [
			{"id":"main1","type":"python_main","data":{"blocks":[{"id":"b1","order":1,"enabled":true,"code":"pass"}]}},
			{"id":"cam1","type":"camera","data":{"tool_key":"camera-1","config":{"zones":[{"polygon":[[0,0],[1,0],[1,1]]}]}}},
			{"id":"cam2","type":"camera","data":{"tool_key":"camera-2","config":{"zones":[{"polygon":[[0,0],[1,0],[1,1]]}]}}},
			{"id":"model1","type":"model","data":{"tool_key":"model-1","config":{"track":true}}},
			{"id":"event1","type":"event","data":{"tool_key":"event-1","config":{"event_type":"traffic.vehicle_entered_zone","schema_version":1,"output_schema":{"type":"object","properties":{}},"persistence_mode":"full_payload","retention_days":30}}}
		],
		"edges": [
			{"id":"e1","source":"cam1","target":"main1","type":"tool_binding"},
			{"id":"e2","source":"cam2","target":"main1","type":"tool_binding"},
			{"id":"e3","source":"model1","target":"main1","type":"tool_binding"},
			{"id":"e4","source":"event1","target":"main1","type":"tool_binding"}
		]
	}`)
	result := validateWorkflowGraph(definition)
	if !result.Valid {
		encoded, _ := json.Marshal(result.Errors)
		t.Fatalf("expected multi-camera DeepStream graph to validate, got: %s", encoded)
	}
}

func TestValidateWorkflowGraph_DeepStreamRequiresZonesButAllowsTrackingDisabled(t *testing.T) {
	definition := []byte(`{
		"schema_version": 1, "main_node_id": "main1", "runtime": {"backend": "deepstream"},
		"nodes": [
			{"id":"main1","type":"python_main","data":{"blocks":[{"id":"b1","order":1,"enabled":true,"code":"pass"}]}},
			{"id":"cam1","type":"camera","data":{"tool_key":"camera-1","config":{}}},
			{"id":"model1","type":"model","data":{"tool_key":"model-1","config":{"track":false}}},
			{"id":"event1","type":"event","data":{"tool_key":"event-1","config":{"event_type":"traffic.vehicle_entered_zone","schema_version":1,"output_schema":{"type":"object","properties":{}},"persistence_mode":"full_payload","retention_days":30}}}
		], "edges": []
	}`)
	result := validateWorkflowGraph(definition)
	if result.Valid {
		t.Fatal("expected invalid DeepStream graph")
	}
	codes := map[string]bool{}
	for _, validationError := range result.Errors {
		codes[validationError.Code] = true
	}
	if !codes["required"] {
		t.Fatalf("expected required errors for missing zones/bindings, got: %#v", result.Errors)
	}
	for _, validationError := range result.Errors {
		if validationError.Field == "data.config.track" {
			t.Fatalf("tracking-disabled detection must not be rejected: %#v", result.Errors)
		}
	}
}

func TestValidateWorkflowGraph_DeepStreamAcceptsDetectToPoseCascade(t *testing.T) {
	definition := []byte(`{
		"schema_version":1,"main_node_id":"main1","runtime":{"backend":"deepstream"},
		"nodes":[
			{"id":"main1","type":"python_main","data":{"blocks":[{"id":"b1","order":1,"enabled":true,"code":"pass"}]}},
			{"id":"cam1","type":"camera","data":{"tool_key":"camera-1","config":{"zones":[{"polygon":[[0,0],[1,0],[1,1]]}]}}},
			{"id":"detector","type":"model","data":{"tool_key":"pallet-detector","config":{"stage":"primary","task":"detect","track":true}}},
			{"id":"pose","type":"model","data":{"tool_key":"person-pose","config":{"stage":"secondary","task":"pose","operate_on":"full_frame","trigger_model":"pallet-detector","trigger_classes":["stacked_pallet"]}}},
			{"id":"event1","type":"event","data":{"tool_key":"event-1","config":{"event_type":"safety.manual_pallet_move","schema_version":1,"output_schema":{"type":"object","properties":{}},"persistence_mode":"full_payload","retention_days":30}}}
		],"edges":[
			{"id":"e1","source":"cam1","target":"main1","type":"tool_binding"},
			{"id":"e2","source":"detector","target":"main1","type":"tool_binding"},
			{"id":"e3","source":"pose","target":"main1","type":"tool_binding"},
			{"id":"e4","source":"event1","target":"main1","type":"tool_binding"}
		]}`)
	result := validateWorkflowGraph(definition)
	if !result.Valid {
		encoded, _ := json.Marshal(result.Errors)
		t.Fatalf("expected detect-to-pose cascade to validate, got: %s", encoded)
	}
}

func deepStreamPrimaryPoseDefinition(config string) []byte {
	return []byte(`{
		"schema_version":1,"main_node_id":"main1","runtime":{"backend":"deepstream"},
		"nodes":[
			{"id":"main1","type":"python_main","data":{"blocks":[{"id":"b1","order":1,"enabled":true,"code":"pass"}]}},
			{"id":"cam1","type":"camera","data":{"tool_key":"camera-1","config":{"zones":[{"polygon":[[0,0],[1,0],[1,1]]}]}}},
			{"id":"pose","type":"model","data":{"tool_key":"person-pose","config":` + config + `}},
			{"id":"event1","type":"event","data":{"tool_key":"event-1","config":{"event_type":"safety.pose","schema_version":1,"output_schema":{"type":"object","properties":{}},"persistence_mode":"full_payload","retention_days":30}}}
		],"edges":[
			{"id":"e1","source":"cam1","target":"main1","type":"tool_binding"},
			{"id":"e2","source":"pose","target":"main1","type":"tool_binding"},
			{"id":"e3","source":"event1","target":"main1","type":"tool_binding"}
		]}`)
}

func TestValidateWorkflowGraph_DeepStreamAcceptsPrimaryPose(t *testing.T) {
	result := validateWorkflowGraph(deepStreamPrimaryPoseDefinition(`{"stage":"primary","task":"pose","track":false}`))
	if !result.Valid {
		encoded, _ := json.Marshal(result.Errors)
		t.Fatalf("expected a primary pose model to validate, got: %s", encoded)
	}
}

func TestValidateWorkflowGraph_DeepStreamRejectsTrackedPose(t *testing.T) {
	// Deliberately breaks the invariant: a pose model that asks for tracking.
	result := validateWorkflowGraph(deepStreamPrimaryPoseDefinition(`{"stage":"primary","task":"pose","track":true}`))
	if result.Valid {
		t.Fatal("expected tracking on a pose model to fail validation")
	}
	found := false
	for _, validationError := range result.Errors {
		if validationError.Field == "data.config.track" && validationError.Code == "unsupported" {
			found = true
		}
	}
	if !found {
		t.Fatalf("expected an unsupported data.config.track error, got: %#v", result.Errors)
	}
}

func TestValidateWorkflowGraph_DeepStreamEveryNFrames(t *testing.T) {
	for _, tc := range []struct {
		config string
		valid  bool
	}{
		{`{"stage":"primary","task":"pose","every_n_frames":3}`, true},
		{`{"stage":"primary","task":"pose","every_n_frames":1}`, true},
		{`{"stage":"primary","task":"pose","every_n_frames":30}`, true},
		{`{"stage":"primary","task":"pose","every_n_frames":0}`, false},
		{`{"stage":"primary","task":"pose","every_n_frames":31}`, false},
		{`{"stage":"primary","task":"pose","every_n_frames":2.5}`, false},
		{`{"stage":"primary","task":"pose","every_n_frames":"3"}`, false},
	} {
		result := validateWorkflowGraph(deepStreamPrimaryPoseDefinition(tc.config))
		if result.Valid != tc.valid {
			t.Fatalf("config %s: valid = %v, want %v (%+v)", tc.config, result.Valid, tc.valid, result.Errors)
		}
	}
}

func TestValidateWorkflowGraph_DeepStreamRejectsUnboundSecondary(t *testing.T) {
	definition := []byte(`{
		"schema_version":1,"runtime":{"backend":"deepstream"},"nodes":[
			{"id":"cam1","type":"camera","data":{"tool_key":"camera-1","config":{"zones":[{"polygon":[[0,0],[1,0],[1,1]]}]}}},
			{"id":"detector","type":"model","data":{"tool_key":"pallet-detector","config":{"track":true}}},
			{"id":"pose","type":"model","data":{"tool_key":"person-pose","config":{"stage":"secondary","task":"pose","operate_on":"full_frame","trigger_model":"missing","trigger_classes":[]}}},
			{"id":"event1","type":"event","data":{"tool_key":"event-1","config":{"event_type":"safety.test","schema_version":1,"output_schema":{"type":"object","properties":{}},"persistence_mode":"full_payload","retention_days":30}}}
		],"edges":[]}`)
	result := validateWorkflowGraph(definition)
	if result.Valid {
		t.Fatal("expected an unbound secondary model to fail validation")
	}
	codes := map[string]bool{}
	for _, validationError := range result.Errors {
		codes[validationError.Code] = true
	}
	if !codes["invalid_reference"] || !codes["required"] {
		t.Fatalf("expected trigger reference and class errors, got: %#v", result.Errors)
	}
}

func TestModelKeyForNode_ResolvesRealFrontendNodeShape(t *testing.T) {
	definition := []byte(`{
		"schema_version": 1,
		"nodes": [
			{"id": "n1", "type": "tool", "data": {"toolType": "model", "nodeKey": "model-1", "tool_key": "model-1", "config": {"model_key": "mv-123"}}}
		]
	}`)
	modelKey, found := modelKeyForNode(definition, "model-1")
	if !found {
		t.Fatal("expected the Model node to be found")
	}
	if modelKey != "mv-123" {
		t.Fatalf("expected model_key %q, got %q", "mv-123", modelKey)
	}
}

func TestModelKeyForNode_EmptyModelKeyMeansLatest(t *testing.T) {
	definition := []byte(`{
		"schema_version": 1,
		"nodes": [
			{"id": "n1", "type": "tool", "data": {"toolType": "model", "nodeKey": "model-1", "tool_key": "model-1", "config": {}}}
		]
	}`)
	modelKey, found := modelKeyForNode(definition, "model-1")
	if !found {
		t.Fatal("expected the Model node to be found")
	}
	if modelKey != "" {
		t.Fatalf("expected an empty model_key (means latest), got %q", modelKey)
	}
}

func TestModelContractForNode_DefaultsDetectAndPreservesPose(t *testing.T) {
	definition := []byte(`{"nodes":[
		{"type":"tool","data":{"toolType":"model","tool_key":"legacy","config":{}}},
		{"type":"tool","data":{"toolType":"model","tool_key":"pose","config":{"model_key":"mv-pose","task":"pose"}}}
	]}`)
	key, task, found := modelContractForNode(definition, "legacy")
	if !found || key != "" || task != "detect" {
		t.Fatalf("legacy contract = key %q task %q found %v", key, task, found)
	}
	key, task, found = modelContractForNode(definition, "pose")
	if !found || key != "mv-pose" || task != "pose" {
		t.Fatalf("pose contract = key %q task %q found %v", key, task, found)
	}
}

func TestModelKeyForNode_MissingNodeKeyIsNotFound(t *testing.T) {
	definition := []byte(`{"schema_version": 1, "nodes": []}`)
	if _, found := modelKeyForNode(definition, "model-1"); found {
		t.Fatal("expected no Model node to be found in an empty definition")
	}
}

func TestValidateEventToolConfig(t *testing.T) {
	valid := map[string]any{
		"event_type":       "safety.person_detected",
		"schema_version":   float64(1),
		"output_schema":    map[string]any{"type": "object", "properties": map[string]any{}},
		"persistence_mode": "full_payload",
		"retention_days":   float64(30),
	}
	if errors := validateEventToolConfig("event-1", valid); len(errors) != 0 {
		t.Fatalf("expected valid config, got %#v", errors)
	}

	invalid := map[string]any{
		"event_type":       "Bad Event",
		"schema_version":   float64(0),
		"output_schema":    map[string]any{"type": "array"},
		"persistence_mode": "forever",
	}
	if errors := validateEventToolConfig("event-1", invalid); len(errors) != 4 {
		encoded, _ := json.Marshal(errors)
		t.Fatalf("expected 4 validation errors, got %d: %s", len(errors), encoded)
	}
}

func TestValidateCameraToolConfigRejectsPlaintextCredentials(t *testing.T) {
	errors := validateCameraToolConfig("camera-1", map[string]any{
		"connection_mode": "direct_rtsp",
		"rtsp_url":        "rtsp://admin:password@camera.local/stream",
	})
	if len(errors) != 1 || errors[0].Code != "plaintext_secret" {
		t.Fatalf("expected plaintext_secret error, got %#v", errors)
	}

	errors = validateCameraToolConfig("camera-1", map[string]any{
		"connection_mode": "direct_rtsp",
		"rtsp_url":        "rtsp://${CAMERA_USER}:${CAMERA_PASSWORD}@camera.local/stream",
	})
	if len(errors) != 0 {
		t.Fatalf("secret bindings must be allowed, got %#v", errors)
	}
}

func TestValidateDraftSecretsRecognizesReactFlowToolNodes(t *testing.T) {
	definition := []byte(`{"nodes":[{"id":"camera-node","type":"tool","data":{"kind":"tool","toolType":"camera","config":{"connection_mode":"direct_rtsp","rtsp_url":"rtsp://admin:password@camera.local/stream"}}}]}`)
	errors := validateDraftSecrets(definition)
	if len(errors) != 1 || errors[0].Code != "plaintext_secret" {
		t.Fatalf("expected plaintext secret rejection, got %#v", errors)
	}
}
