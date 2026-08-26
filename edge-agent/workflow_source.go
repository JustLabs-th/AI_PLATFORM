package main

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
)

// wfDefinition/wfNode mirror ai-service's canonical graphDef shape
// (workflow_handler.go) — the same shape python_tools.configure_workflow()
// already expects as its definition["nodes"] argument (data.tool_key,
// data.config, and for the python_main node, data.blocks).
type wfDefinition struct {
	SchemaVersion int      `json:"schema_version"`
	MainNodeID    string   `json:"main_node_id"`
	Nodes         []wfNode `json:"nodes"`
}

func workflowExecutionBackend(definitionJSON []byte) (string, error) {
	var definition struct {
		Runtime struct {
			Backend string `json:"backend"`
		} `json:"runtime"`
	}
	if err := json.Unmarshal(definitionJSON, &definition); err != nil {
		return "", fmt.Errorf("parse workflow definition: %w", err)
	}
	if definition.Runtime.Backend == "" {
		return "python", nil
	}
	if definition.Runtime.Backend != "python" && definition.Runtime.Backend != "deepstream" {
		return "", fmt.Errorf("unsupported workflow runtime backend %q", definition.Runtime.Backend)
	}
	return definition.Runtime.Backend, nil
}

type wfNode struct {
	ID   string `json:"id"`
	Type string `json:"type"`
	Data struct {
		ToolKey string         `json:"tool_key"`
		Config  map[string]any `json:"config"`
		Blocks  []wfCodeBlock  `json:"blocks"`
	} `json:"data"`
}

type wfCodeBlock struct {
	ID      string `json:"id"`
	Order   int    `json:"order"`
	Enabled bool   `json:"enabled"`
	Code    string `json:"code"`
}

// assembleWorkflowSource concatenates the enabled code blocks of the
// python_main node, ordered by Order, into one runnable Python source
// string. Returns an error if no python_main node exists.
func assembleWorkflowSource(definitionJSON []byte) (string, error) {
	var def wfDefinition
	if err := json.Unmarshal(definitionJSON, &def); err != nil {
		return "", fmt.Errorf("parse workflow definition: %w", err)
	}
	var main *wfNode
	for i := range def.Nodes {
		if def.Nodes[i].Type == "python_main" {
			main = &def.Nodes[i]
			break
		}
	}
	if main == nil {
		return "", fmt.Errorf("workflow definition has no python_main node")
	}
	blocks := make([]wfCodeBlock, 0, len(main.Data.Blocks))
	for _, b := range main.Data.Blocks {
		if b.Enabled {
			blocks = append(blocks, b)
		}
	}
	sort.SliceStable(blocks, func(i, j int) bool { return blocks[i].Order < blocks[j].Order })

	src := ""
	for i, b := range blocks {
		if i > 0 {
			src += "\n\n"
		}
		src += b.Code
	}
	return src, nil
}

// mergeConfigOverrides shallow-merges a deployment's per-node config
// overrides into a workflow definition's node.data.config maps, keyed by
// node ID: {"<node_id>": {"<field>": <value>, ...}}. Returns the definition
// unchanged (not re-marshaled) if overridesJSON is empty/absent — this
// operates on the generic JSON tree (not the typed wfDefinition) so fields
// outside the typed subset survive round-tripping intact, since the merged
// result is what actually gets shipped to configure_workflow(), not the
// typed struct.
func mergeConfigOverrides(definitionJSON, overridesJSON []byte) ([]byte, error) {
	if len(overridesJSON) == 0 {
		return definitionJSON, nil
	}
	var overrides map[string]map[string]any
	if err := json.Unmarshal(overridesJSON, &overrides); err != nil {
		return nil, fmt.Errorf("parse config overrides: %w", err)
	}
	if len(overrides) == 0 {
		return definitionJSON, nil
	}

	var generic map[string]any
	if err := json.Unmarshal(definitionJSON, &generic); err != nil {
		return nil, fmt.Errorf("parse workflow definition: %w", err)
	}
	nodes, _ := generic["nodes"].([]any)
	for _, n := range nodes {
		node, ok := n.(map[string]any)
		if !ok {
			continue
		}
		id, _ := node["id"].(string)
		override, ok := overrides[id]
		if !ok || len(override) == 0 {
			continue
		}
		data, _ := node["data"].(map[string]any)
		if data == nil {
			data = map[string]any{}
			node["data"] = data
		}
		config, _ := data["config"].(map[string]any)
		if config == nil {
			config = map[string]any{}
			data["config"] = config
		}
		immutable := map[string]bool{}
		if graphNodeRuntimeType(node, data) == "event" {
			// These fields define the server-validated, published Event
			// contract. A deployment may tune runtime parameters, but cannot
			// change the identity or persistence contract after publication.
			for _, key := range []string{"event_type", "schema_version", "output_schema", "persistence_mode", "retention_days"} {
				immutable[key] = true
			}
		}
		for k, v := range override {
			if immutable[k] {
				continue
			}
			config[k] = v
		}
	}
	return json.Marshal(generic)
}

// listModelNodeKeys returns the tool_key/nodeKey of every Model Tool node
// in a Workflow definition — used before launch to know which nodes need a
// model downloaded, and by injectModelKeysIfUnset after downloading to know
// where each resolved path goes.
func listModelNodeKeys(definitionJSON []byte) ([]string, error) {
	specs, err := listModelNodeSpecs(definitionJSON)
	if err != nil {
		return nil, err
	}
	keys := make([]string, 0, len(specs))
	for _, spec := range specs {
		keys = append(keys, spec.NodeKey)
	}
	return keys, nil
}

type modelNodeSpec struct {
	NodeKey string
	Task    string
}

func listModelNodeSpecs(definitionJSON []byte) ([]modelNodeSpec, error) {
	var generic map[string]any
	if err := json.Unmarshal(definitionJSON, &generic); err != nil {
		return nil, fmt.Errorf("parse workflow definition: %w", err)
	}
	nodes, _ := generic["nodes"].([]any)
	var specs []modelNodeSpec
	for _, n := range nodes {
		node, ok := n.(map[string]any)
		if !ok {
			continue
		}
		data, _ := node["data"].(map[string]any)
		if modelNodeType(node, data) != "model" {
			continue
		}
		if key := nodeToolKey(data); key != "" {
			config, _ := data["config"].(map[string]any)
			task, _ := config["task"].(string)
			if task == "" {
				task = "detect"
			}
			specs = append(specs, modelNodeSpec{NodeKey: key, Task: task})
		}
	}
	return specs, nil
}

// modelNodeType returns a node's specific tool type, preferring
// data.toolType over the top-level "type" — the real Workflow editor UI
// always sets the top-level type to the generic React Flow wrapper "tool"
// and puts the real type in data.toolType; only hand-authored definitions
// set the top-level type directly.
func modelNodeType(node, data map[string]any) string {
	if t, _ := data["toolType"].(string); t != "" {
		return t
	}
	t, _ := node["type"].(string)
	return t
}

// nodeToolKey returns a node's stable identifier, preferring data.tool_key
// (what configure_workflow()/generated snippets actually use at runtime)
// and falling back to data.nodeKey (what the real Workflow editor UI writes
// before ai-service's publish-time backfill — see backfillNodeToolKeys —
// has necessarily run, e.g. a draft, or defense in depth).
func nodeToolKey(data map[string]any) string {
	if tk, _ := data["tool_key"].(string); tk != "" {
		return tk
	}
	nk, _ := data["nodeKey"].(string)
	return nk
}

// injectModelKeysIfUnset points every Model Tool node at the local file
// path resolved (downloaded) for it, keyed by tool_key/nodeKey in
// modelPaths. Every Model node's model_key is either empty (meant "use this
// project's latest trained version") or a project model_version_id UUID at
// authoring time — neither is directly usable by tools.py, both need
// resolving to a real local path, so unlike the old single-model
// injectModelKeyIfUnset this always overwrites when a resolved path exists
// for that node, regardless of the node's original value. A node with no
// entry in modelPaths (ai-service's resolution 404'd — no trained model
// available, or the author typed a fixed non-project value like an
// Ultralytics built-in name "yolov8n.pt") is left completely untouched, so
// that built-in-name escape hatch keeps working via tools.py's own
// os.path.exists() fallback.
func injectModelKeysIfUnset(definitionJSON []byte, modelPaths map[string]string) ([]byte, error) {
	if len(modelPaths) == 0 {
		return definitionJSON, nil
	}
	var generic map[string]any
	if err := json.Unmarshal(definitionJSON, &generic); err != nil {
		return nil, fmt.Errorf("parse workflow definition: %w", err)
	}
	nodes, _ := generic["nodes"].([]any)
	for _, n := range nodes {
		node, ok := n.(map[string]any)
		if !ok {
			continue
		}
		data, _ := node["data"].(map[string]any)
		if modelNodeType(node, data) != "model" {
			continue
		}
		path, ok := modelPaths[nodeToolKey(data)]
		if !ok || path == "" {
			continue
		}
		if data == nil {
			data = map[string]any{}
			node["data"] = data
		}
		config, _ := data["config"].(map[string]any)
		if config == nil {
			config = map[string]any{}
			data["config"] = config
		}
		config["model_key"] = path
	}
	return json.Marshal(generic)
}

// injectModelClassNames copies the immutable class contract stored with each
// model artifact into the runtime definition. An author-supplied class_names
// list wins, which keeps legacy artifacts usable while new artifacts remain
// self-describing.
func injectModelClassNames(definitionJSON []byte, modelInfos map[string]*ModelDownloadInfo) ([]byte, error) {
	if len(modelInfos) == 0 {
		return definitionJSON, nil
	}
	var root map[string]any
	if err := json.Unmarshal(definitionJSON, &root); err != nil {
		return nil, fmt.Errorf("parse workflow definition: %w", err)
	}
	nodes, _ := root["nodes"].([]any)
	changed := false
	for _, raw := range nodes {
		node, _ := raw.(map[string]any)
		data, _ := node["data"].(map[string]any)
		if graphNodeRuntimeType(node, data) != "model" {
			continue
		}
		cfg, _ := data["config"].(map[string]any)
		if len(stringSliceValue(cfg["class_names"])) > 0 {
			continue
		}
		info := modelInfos[nodeToolKey(data)]
		if info == nil || len(info.OutputMetadata) == 0 {
			continue
		}
		var metadata struct {
			ClassNames []string `json:"class_names"`
		}
		if err := json.Unmarshal(info.OutputMetadata, &metadata); err != nil || len(metadata.ClassNames) == 0 {
			continue
		}
		items := make([]any, 0, len(metadata.ClassNames))
		for _, name := range metadata.ClassNames {
			if name = strings.TrimSpace(name); name != "" {
				items = append(items, name)
			}
		}
		if len(items) > 0 {
			cfg["class_names"] = items
			changed = true
		}
	}
	if !changed {
		return definitionJSON, nil
	}
	return json.Marshal(root)
}

// injectEdgeCameraURLs resolves camera_key bindings exclusively from this
// Edge's local configuration. RTSP credentials therefore never need to
// traverse ai-service or be persisted in a Workflow definition.
func injectEdgeCameraURLs(definitionJSON []byte, edgeID string, cameras []CameraConfig) ([]byte, error) {
	byKey := make(map[string]string, len(cameras))
	for _, camera := range cameras {
		if camera.Key != "" && camera.RtspURL != "" {
			byKey[camera.Key] = camera.RtspURL
		}
	}
	var generic map[string]any
	if err := json.Unmarshal(definitionJSON, &generic); err != nil {
		return nil, fmt.Errorf("parse workflow definition: %w", err)
	}
	nodes, _ := generic["nodes"].([]any)
	for _, raw := range nodes {
		node, ok := raw.(map[string]any)
		if !ok {
			continue
		}
		data, _ := node["data"].(map[string]any)
		if graphNodeRuntimeType(node, data) != "camera" {
			continue
		}
		config, _ := data["config"].(map[string]any)
		if config == nil {
			return nil, fmt.Errorf("camera node %q has no config", nodeToolKey(data))
		}
		mode, _ := config["connection_mode"].(string)
		if mode == "direct_rtsp" {
			return nil, fmt.Errorf("camera node %q uses direct_rtsp; Edge Workflows require a registered Edge camera", nodeToolKey(data))
		}
		configuredEdgeID, _ := config["edge_id"].(string)
		if configuredEdgeID != "" && configuredEdgeID != edgeID {
			return nil, fmt.Errorf("camera node %q belongs to a different Edge", nodeToolKey(data))
		}
		cameraKey, _ := config["camera_key"].(string)
		if cameraKey == "" {
			return nil, fmt.Errorf("camera node %q has no camera_key", nodeToolKey(data))
		}
		rtspURL := byKey[cameraKey]
		if rtspURL == "" {
			return nil, fmt.Errorf("camera_key %q is not configured on this Edge", cameraKey)
		}
		config["rtsp_url"] = rtspURL
	}
	return json.Marshal(generic)
}

func graphNodeRuntimeType(node, data map[string]any) string {
	if t, _ := data["toolType"].(string); t != "" {
		return t
	}
	if t, _ := data["tool_type"].(string); t != "" {
		return t
	}
	t, _ := node["type"].(string)
	return t
}

// buildBootstrapScript renders the Python entrypoint written to disk before
// launching a deployment: bind deployment identity/config via
// configure_workflow(), then run the assembled python_main source. The
// definition and context are embedded as base64-encoded JSON (decoded by
// the header itself) rather than interpolated as Python literals, so
// arbitrary quotes/unicode/backslashes in authored config never risk
// corrupting the generated script.
func buildBootstrapScript(definitionJSON []byte, context map[string]string) (string, error) {
	src, err := assembleWorkflowSource(definitionJSON)
	if err != nil {
		return "", err
	}
	ctxJSON, err := json.Marshal(context)
	if err != nil {
		return "", err
	}
	defB64 := base64.StdEncoding.EncodeToString(definitionJSON)
	ctxB64 := base64.StdEncoding.EncodeToString(ctxJSON)

	// The container sets PYTHONPATH=/app/python_tools (Dockerfile), so the
	// importable top-level module is "tools" (tools.py itself), not
	// "python_tools" — matches python_tools/test_tools_event.py's own
	// `from tools import configure_workflow`. `import tools` is ALSO needed
	// here (not just the `from tools import configure_workflow` above)
	// because every generated/authored code block below calls bare
	// `tools.camera.capture(...)` etc. — `from X import Y` never binds the
	// name `X` itself. `time` is imported for the same reason: generated
	// pipelines loop with `time.sleep(...)` between frames (see
	// generateQuickSetupCode's frontend fallback and quicksetup.buildPrompt
	// on the ai-service side) and neither generated-code path re-imports it
	// itself, so it has to be available here.
	header := fmt.Sprintf(`import base64
import json
import time

from tools import configure_workflow
import tools

_definition = json.loads(base64.b64decode(%q))
_context = json.loads(base64.b64decode(%q))
configure_workflow(_definition, _context)

`, defB64, ctxB64)
	return header + src, nil
}
