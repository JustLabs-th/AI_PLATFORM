package http

import (
	"ai-service/internal/domain"
	"ai-service/internal/hub"
	"ai-service/internal/rtspsafe"
	edgeuc "ai-service/internal/usecase/edge"
	modeluc "ai-service/internal/usecase/model"
	packageuc "ai-service/internal/usecase/packages"
	projectuc "ai-service/internal/usecase/project"
	quicksetupuc "ai-service/internal/usecase/quicksetup"
	workflowuc "ai-service/internal/usecase/workflow"
	"ai-service/pkg/middleware"
	"ai-service/pkg/storage"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"log"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/danielgtaylor/huma/v2"
	"github.com/go-chi/chi/v5"
	"github.com/gorilla/websocket"
)

// ── Tool Registry (static manifests) ─────────────────────────────────────────

var toolRegistry = map[string]domain.ToolManifest{
	"camera": {
		Type: "camera", Name: "Camera", Category: "Input", Version: 1, Icon: "camera",
		ConfigSchema: json.RawMessage(`{"type":"object","required":["rtsp_url"],"properties":{"rtsp_url":{"type":"string","secret_allowed":true},"fps":{"type":"integer","minimum":1,"maximum":60,"default":10},"reconnect":{"type":"boolean","default":true}}}`),
		Functions: []domain.ToolFunction{
			{Name: "capture", Label: "Capture Frame", Signature: "capture(tool_key: str) -> Image", Snippet: `frame = tools.camera.capture("{{tool_key}}")`},
			{Name: "read", Label: "Read Frame", Signature: "read(tool_key: str) -> Image", Snippet: `frame = tools.camera.read("{{tool_key}}")`},
			{Name: "get_zones", Label: "Get Camera Zones", Signature: "get_zones(tool_key: str) -> list[dict]", Snippet: `zones = tools.camera.get_zones("{{tool_key}}")`},
			{Name: "in_zone", Label: "Check Point in Camera Zone", Signature: "in_zone(tool_key: str, zone_name: str, x: float, y: float) -> bool", Snippet: `inside = tools.camera.in_zone("{{tool_key}}", "Zone 1", x, y)`},
			{Name: "filter_by_zone", Label: "Filter Detections by Zone", Signature: "filter_by_zone(tool_key: str, zone_name: str, detections: list) -> list", Snippet: `zone_matches = tools.camera.filter_by_zone("{{tool_key}}", "Zone 1", detections)`},
			{Name: "zone_entries", Label: "Vehicle Zone Entries", Signature: "zone_entries(tool_key: str, zone_name: str, detections: list, classes: list[str]) -> list", Snippet: `entries = tools.camera.zone_entries("{{tool_key}}", "Zone 1", detections, ["car"])`},
		},
		// Camera ingest, zones and tracking are native DeepStream facilities.
		// Metadata logic receives their output and needs no Python vision stack.
		Runtime: domain.ToolRuntime{},
	},
	// One node for all of an Edge's cameras (ADR 012). It exists in the draft only: validate and publish
	// expand it to one "camera" node per enabled camera (workflow_cameras.go). The logic therefore calls
	// tools.camera.* with each camera's own node_key ("camera-1"), shown in the node's camera table.
	"cameras": {
		Type: "cameras", Name: "Cameras", Category: "Input", Version: 1, Icon: "camera",
		ConfigSchema: json.RawMessage(`{"type":"object","properties":{"settings":{"type":"object","default":{"fps":10,"reconnect":true,"transport":"tcp","reconnect_delay_sec":3},"properties":{"fps":{"type":"integer","minimum":1,"maximum":60,"default":10},"reconnect":{"type":"boolean","default":true},"transport":{"type":"string","enum":["tcp","udp"],"default":"tcp"},"reconnect_delay_sec":{"type":"integer","minimum":0,"maximum":300,"default":3}}},"cameras":{"type":"array","default":[]}}}`),
		Functions: []domain.ToolFunction{
			{Name: "get_zones", Label: "Get Camera Zones", Signature: "get_zones(node_key: str) -> list[dict]", Snippet: `zones = tools.camera.get_zones("camera-1")`},
			{Name: "in_zone", Label: "Check Point in Camera Zone", Signature: "in_zone(node_key: str, zone_name: str, x: float, y: float) -> bool", Snippet: `inside = tools.camera.in_zone("camera-1", "Zone 1", x, y)`},
			{Name: "filter_by_zone", Label: "Filter Detections by Zone", Signature: "filter_by_zone(node_key: str, zone_name: str, detections: list) -> list", Snippet: `zone_matches = tools.camera.filter_by_zone("camera-1", "Zone 1", detections)`},
		},
		Runtime: domain.ToolRuntime{},
	},
	"http": {
		Type: "http", Name: "HTTP", Category: "Network", Version: 1, Icon: "globe",
		ConfigSchema: json.RawMessage(`{"type":"object","required":["base_url"],"properties":{"base_url":{"type":"string"},"timeout_seconds":{"type":"integer","default":30},"headers":{"type":"object"},"health_check_path":{"type":"string"},"health_check_interval_sec":{"type":"integer","minimum":5,"maximum":300,"default":30},"auth_type":{"type":"string","enum":["header","oauth2_client_credentials"],"description":"absent means header"},"auth_header":{"type":"string"},"oauth_token_url":{"type":"string"},"oauth_client_id":{"type":"string"},"oauth_client_secret":{"type":"string","description":"${KEY} secret binding only"},"oauth_audience":{"type":"string"}}}`),
		Functions: []domain.ToolFunction{
			{Name: "get", Label: "GET Request", Signature: "get(tool_key: str, path: str, **kwargs) -> Response", Snippet: `resp = tools.http.get("{{tool_key}}", "/path")`},
			{Name: "post", Label: "POST Request", Signature: "post(tool_key: str, path: str, json=None, **kwargs) -> Response", Snippet: `resp = tools.http.post("{{tool_key}}", "/path", json={"key": "value"})`},
		},
		Runtime: domain.ToolRuntime{Packages: []domain.RuntimePackageConstraint{
			{Name: "httpx", VersionConstraint: ">=0.24,<1"},
		}},
	},
	"logs": {
		Type: "logs", Name: "Logs", Category: "Utility", Version: 1, Icon: "file-text",
		ConfigSchema: json.RawMessage(`{"type":"object","properties":{}}`),
		Functions: []domain.ToolFunction{
			{Name: "info", Label: "Log Info", Signature: "info(message: str, **kwargs)", Snippet: `tools.logs.info("{{message}}")`},
			{Name: "warning", Label: "Log Warning", Signature: "warning(message: str, **kwargs)", Snippet: `tools.logs.warning("{{message}}")`},
			{Name: "error", Label: "Log Error", Signature: "error(message: str, **kwargs)", Snippet: `tools.logs.error("{{message}}")`},
		},
		Runtime: domain.ToolRuntime{}, // built-in, no extra packages
	},
	"model": {
		Type: "model", Name: "Model", Category: "AI", Version: 1, Icon: "cpu",
		ConfigSchema: json.RawMessage(`{"type":"object","properties":{"confidence":{"type":"number","minimum":0.1,"maximum":0.95,"default":0.5},"iou":{"type":"number","minimum":0.1,"maximum":0.95,"default":0.45},"max_det":{"type":"integer","minimum":1,"maximum":1000,"default":300},"track":{"type":"boolean","default":false},"min_track_frames":{"type":"integer","minimum":1,"maximum":30,"default":1},"confidence_smoothing_window":{"type":"integer","minimum":1,"maximum":10,"default":1},"every_n_frames":{"type":"integer","minimum":1,"maximum":30,"default":1,"description":"Run inference on 1 of every N frames; 3 cuts GPU load about 3x"}}}`),
		Functions: []domain.ToolFunction{
			{Name: "predict", Label: "Run Inference", Signature: "predict(tool_key: str, image: Image, confidence: float = None) -> DetectionResult", Snippet: `result = tools.model.predict("{{tool_key}}", frame)`},
		},
		// Inference is performed by DeepStream/TensorRT before Python metadata logic.
		Runtime: domain.ToolRuntime{},
	},
	"mqtt": {
		Type: "mqtt", Name: "MQTT", Category: "Network", Version: 1, Icon: "radio",
		ConfigSchema: json.RawMessage(`{"type":"object","required":["broker_url"],"properties":{"broker_url":{"type":"string"},"port":{"type":"integer","default":1883},"username":{"type":"string","secret_allowed":true},"password":{"type":"string","secret_allowed":true}}}`),
		Functions: []domain.ToolFunction{
			{Name: "publish", Label: "Publish Message", Signature: "publish(tool_key: str, topic: str, payload: any, qos: int = 0)", Snippet: `tools.mqtt.publish("{{tool_key}}", "{{topic}}", payload)`},
			{Name: "subscribe", Label: "Subscribe Topic", Signature: "subscribe(tool_key: str, topic: str) -> Message", Snippet: `msg = tools.mqtt.subscribe("{{tool_key}}", "{{topic}}")`},
		},
		Runtime: domain.ToolRuntime{Packages: []domain.RuntimePackageConstraint{
			{Name: "paho-mqtt", VersionConstraint: ">=2.1,<3"},
		}},
	},
	"plc": {
		Type: "plc", Name: "PLC", Category: "Industrial", Version: 1, Icon: "cpu",
		ConfigSchema: json.RawMessage(`{"type":"object","required":["host","allowed_read_ranges"],"properties":{"protocol":{"type":"string","enum":["mc_3e_binary"],"default":"mc_3e_binary"},"host":{"type":"string"},"port":{"type":"integer","minimum":1,"maximum":65535,"default":5000},"timeout_ms":{"type":"integer","minimum":100,"maximum":10000,"default":1000},"allowed_read_ranges":{"type":"string"},"allowed_write_ranges":{"type":"string"},"health_check_device":{"type":"string"},"health_check_interval_sec":{"type":"integer","minimum":5,"maximum":300,"default":30}}}`),
		Functions: []domain.ToolFunction{
			{Name: "read_words", Label: "Read Words", Signature: "read_words(tool_key: str, device: str, count: int = 1) -> list[int]", Snippet: `values = tools.plc.read_words("{{tool_key}}", "D100", 1)`},
			{Name: "write_words", Label: "Write Words", Signature: "write_words(tool_key: str, device: str, values: list[int])", Snippet: `tools.plc.write_words("{{tool_key}}", "D100", [value])`},
			{Name: "read_bits", Label: "Read Bits", Signature: "read_bits(tool_key: str, device: str, count: int = 1) -> list[bool]", Snippet: `bits = tools.plc.read_bits("{{tool_key}}", "M100", 1)`},
			{Name: "write_bits", Label: "Write Bits", Signature: "write_bits(tool_key: str, device: str, values: list[bool])", Snippet: `tools.plc.write_bits("{{tool_key}}", "M100", [True])`},
		},
		Runtime: domain.ToolRuntime{},
	},
	"database": {
		Type: "database", Name: "Database", Category: "Storage", Version: 1, Icon: "database",
		ConfigSchema: json.RawMessage(`{"type":"object","required":["connection_string"],"properties":{"connection_string":{"type":"string","secret_allowed":true},"pool_size":{"type":"integer","default":5}}}`),
		Functions: []domain.ToolFunction{
			{Name: "query", Label: "Execute Query", Signature: "query(tool_key: str, sql: str, params: list = None) -> list[dict]", Snippet: `rows = tools.database.query("{{tool_key}}", "SELECT * FROM table WHERE id = %s", [id])`},
			{Name: "execute", Label: "Execute Statement", Signature: "execute(tool_key: str, sql: str, params: list = None) -> int", Snippet: `count = tools.database.execute("{{tool_key}}", "INSERT INTO ...", [...])`},
		},
		Runtime: domain.ToolRuntime{Packages: []domain.RuntimePackageConstraint{
			{Name: "psycopg2-binary", VersionConstraint: ">=2.9"},
		}},
	},
	"storage": {
		Type: "storage", Name: "Storage", Category: "Storage", Version: 1, Icon: "hard-drive",
		ConfigSchema: json.RawMessage(`{"type":"object","properties":{"bucket":{"type":"string"}}}`),
		Functions: []domain.ToolFunction{
			{Name: "upload", Label: "Upload File", Signature: "upload(tool_key: str, key: str, data: bytes, content_type: str = None) -> str", Snippet: `url = tools.storage.upload("{{tool_key}}", "path/to/file.jpg", image_bytes)`},
			{Name: "download", Label: "Download File", Signature: "download(tool_key: str, key: str) -> bytes", Snippet: `data = tools.storage.download("{{tool_key}}", "path/to/file.jpg")`},
		},
		Runtime: domain.ToolRuntime{Packages: []domain.RuntimePackageConstraint{
			{Name: "boto3", VersionConstraint: ">=1.26"},
		}},
	},
	"timer": {
		Type: "timer", Name: "Timer", Category: "Utility", Version: 1, Icon: "clock",
		ConfigSchema: json.RawMessage(`{"type":"object","properties":{}}`),
		Functions: []domain.ToolFunction{
			{Name: "sleep", Label: "Sleep", Signature: "sleep(tool_key: str, seconds: float)", Snippet: `tools.timer.sleep("{{tool_key}}", 1.0)`},
			{Name: "now", Label: "Current Time", Signature: "now(tool_key: str) -> datetime", Snippet: `ts = tools.timer.now("{{tool_key}}")`},
		},
		Runtime: domain.ToolRuntime{},
	},
	"variables": {
		Type: "variables", Name: "Variables", Category: "Utility", Version: 1, Icon: "package",
		ConfigSchema: json.RawMessage(`{"type":"object","properties":{}}`),
		Functions: []domain.ToolFunction{
			{Name: "get", Label: "Get Variable", Signature: "get(tool_key: str, name: str, default=None) -> any", Snippet: `val = tools.variables.get("{{tool_key}}", "{{name}}")`},
			{Name: "set", Label: "Set Variable", Signature: "set(tool_key: str, name: str, value: any)", Snippet: `tools.variables.set("{{tool_key}}", "{{name}}", value)`},
		},
		Runtime: domain.ToolRuntime{},
	},
	// Image Measure (ADR 009): a fixed operation the Edge's native runtime runs
	// on the frames it already owns. It has no Python functions: its result
	// reaches main(event) as event.measurements["<tool_key>"].
	"measure": {
		Type: "measure", Name: "Image Measure", Category: "Vision", Version: 1, Icon: "ruler",
		ConfigSchema: json.RawMessage(`{"type":"object","required":["operation","roi","reference_model"],"properties":{` +
			`"operation":{"type":"string","enum":["line_distance"],"default":"line_distance"},` +
			`"camera_node":{"type":"string","description":"camera node key; optional when the Workflow has one camera"},` +
			`"roi":{"type":"array","description":"line search polygon, normalized [[x,y],...]; its bounding box is searched"},` +
			`"line_orientation":{"type":"string","enum":["horizontal","vertical"],"default":"horizontal"},` +
			`"line_color":{"type":"string","enum":["white"],"default":"white"},` +
			`"saturation_max":{"type":"integer","minimum":1,"maximum":255,"default":60},` +
			`"max_tilt_deg":{"type":"number","minimum":0.1,"maximum":45,"default":5},` +
			`"reference_model":{"type":"string","description":"primary detect or secondary pose model node key"},` +
			`"reference_classes":{"type":"array","items":{"type":"string"}},` +
			`"center_mode":{"type":"string","enum":["row","groups"],"default":"row"},` +
			`"group_count":{"type":"integer","minimum":2,"maximum":20},` +
			`"scale_method":{"type":"string","enum":["reference_height_mm","mm_per_px","camera","none"],"default":"reference_height_mm"},` +
			`"reference_height_mm":{"type":["number","null"],"exclusiveMinimum":0},` +
			`"mm_per_px":{"type":["number","null"],"exclusiveMinimum":0},` +
			`"camera_distance_mm":{"type":["number","null"],"exclusiveMinimum":0},` +
			`"pixel_size_um":{"type":["number","null"],"exclusiveMinimum":0},` +
			`"focal_length_mm":{"type":["number","null"],"exclusiveMinimum":0},` +
			`"every_n_frames":{"type":"integer","minimum":1,"maximum":1000,"default":1},` +
			`"budget_ms":{"type":"integer","minimum":1,"maximum":200,"default":20}}}`),
		Functions: []domain.ToolFunction{},
		Runtime:   domain.ToolRuntime{},
	},
	"event": {
		Type: "event", Name: "Event Output", Category: "Output", Version: 1, Icon: "send",
		ConfigSchema: json.RawMessage(`{"type":"object","required":["event_type","schema_version","output_schema","persistence_mode"],"properties":{"event_type":{"type":"string","pattern":"^[a-z][a-z0-9_.-]{2,127}$"},"schema_version":{"type":"integer","minimum":1,"default":1},"output_schema":{"type":"object","default":{"type":"object","properties":{}}},"persistence_mode":{"type":"string","enum":["none","full_payload","aggregate_only"],"default":"full_payload"},"retention_days":{"type":"integer","minimum":1,"maximum":3650,"default":30}}}`),
		Functions: []domain.ToolFunction{
			{Name: "emit", Label: "Emit Event", Signature: "emit(tool_key: str, payload: dict) -> str", Snippet: `event_id = tools.event.emit("{{tool_key}}", payload)`},
		},
		Runtime: domain.ToolRuntime{},
	},
}

// ── Graph validation ──────────────────────────────────────────────────────────

type ValidationError struct {
	NodeID  *string `json:"node_id"`
	BlockID *string `json:"block_id"`
	Field   string  `json:"field"`
	Code    string  `json:"code"`
	Message string  `json:"message"`
}

type ValidationResult struct {
	Valid    bool              `json:"valid"`
	Errors   []ValidationError `json:"errors"`
	Warnings []ValidationError `json:"warnings"`
}

// graphDef mirrors the workflow definition JSON enough to validate structure.
type graphDef struct {
	SchemaVersion int    `json:"schema_version"`
	MainNodeID    string `json:"main_node_id"`
	Runtime       struct {
		Backend string `json:"backend"`
	} `json:"runtime"`
	Nodes []struct {
		ID   string `json:"id"`
		Type string `json:"type"`
		Data struct {
			ToolType string         `json:"toolType"`
			ToolKey  string         `json:"tool_key"`
			Config   map[string]any `json:"config"`
			Blocks   []struct {
				ID      string `json:"id"`
				Order   int    `json:"order"`
				Enabled bool   `json:"enabled"`
				Code    string `json:"code"`
			} `json:"blocks"`
		} `json:"data"`
	} `json:"nodes"`
	Edges []struct {
		ID     string `json:"id"`
		Source string `json:"source"`
		Target string `json:"target"`
		Type   string `json:"type"`
	} `json:"edges"`
}

var hybridMainPattern = regexp.MustCompile(`(?m)^\s*def\s+main\s*\(\s*event\s*(?::\s*[^,)]+)?\s*\)\s*(?:->\s*[^:]+)?\s*:`)

func validateHybridPython(nodeID string, blocks []struct {
	ID      string `json:"id"`
	Order   int    `json:"order"`
	Enabled bool   `json:"enabled"`
	Code    string `json:"code"`
}) []ValidationError {
	var enabled []struct {
		ID      string `json:"id"`
		Order   int    `json:"order"`
		Enabled bool   `json:"enabled"`
		Code    string `json:"code"`
	}
	for _, block := range blocks {
		if block.Enabled {
			enabled = append(enabled, block)
		}
	}
	if len(enabled) != 1 {
		return []ValidationError{{NodeID: ptr(nodeID), Field: "data.blocks", Code: "single_python_file_required", Message: "Hybrid runtime requires exactly one enabled main.py source"}}
	}
	block := enabled[0]
	if !hybridMainPattern.MatchString(block.Code) {
		return []ValidationError{{NodeID: ptr(nodeID), BlockID: ptr(block.ID), Field: "data.blocks.code", Code: "missing_main_function", Message: "main.py must define def main(event):"}}
	}
	for _, forbidden := range []string{"import subprocess", "from subprocess", "import socket", "from socket", "import threading", "from threading", "import multiprocessing", "from multiprocessing", "eval(", "exec("} {
		if strings.Contains(block.Code, forbidden) {
			return []ValidationError{{NodeID: ptr(nodeID), BlockID: ptr(block.ID), Field: "data.blocks.code", Code: "unsafe_python", Message: "main.py contains unsupported operation: " + forbidden}}
		}
	}
	return nil
}

// graphNodeType returns a node's *specific* tool type (e.g. "camera",
// "event") — never the React Flow wrapper type. The real Workflow editor UI
// always sets the top-level node.type to the generic "tool" (one React
// component renders every tool type) and puts the real type in
// data.toolType; only hand-authored test/API definitions set node.type
// directly to the specific type. Preferring data.toolType, falling back to
// the top-level type, makes both shapes work. Without this, every real
// UI-authored tool node fails "unknown tool type: tool" and its
// event/camera-specific validation never runs.
func graphNodeType(topLevelType, dataToolType string) string {
	if dataToolType != "" {
		return dataToolType
	}
	return topLevelType
}

// backfillNodeToolKeys copies data.nodeKey into data.tool_key for any tool
// node that has the former but not the latter. The frontend Workflow editor
// (frontend/components/workflow/) only ever writes data.nodeKey — every
// runtime binding mechanism (configure_workflow() in
// edge-agent/python_tools/tools.py, event/camera contract lookups in this
// package) keys off data.tool_key. Best-effort: on any parse error, returns
// input unchanged so the caller's own JSON validation reports the real
// error rather than this silently swallowing it.
func backfillNodeToolKeys(definitionJSON json.RawMessage) json.RawMessage {
	var generic map[string]any
	if json.Unmarshal(definitionJSON, &generic) != nil {
		return definitionJSON
	}
	nodes, _ := generic["nodes"].([]any)
	changed := false
	for _, n := range nodes {
		node, ok := n.(map[string]any)
		if !ok {
			continue
		}
		data, ok := node["data"].(map[string]any)
		if !ok {
			continue
		}
		if tk, _ := data["tool_key"].(string); tk != "" {
			continue
		}
		if nk, _ := data["nodeKey"].(string); nk != "" {
			data["tool_key"] = nk
			changed = true
		}
	}
	if !changed {
		return definitionJSON
	}
	out, err := json.Marshal(generic)
	if err != nil {
		return definitionJSON
	}
	return out
}

// normalizeVisionWorkflowRuntime migrates definitions created while the UI
// still exposed a Python/DeepStream selector. Camera + Model workflows now
// always use the hybrid contract: DeepStream owns media/inference and Python
// receives metadata in main(event). Keeping a stale "python" value would make
// every Edge reinstall OpenCV/Ultralytics and bypass the native pipeline.
func normalizeVisionWorkflowRuntime(definitionJSON json.RawMessage) json.RawMessage {
	var generic map[string]any
	if json.Unmarshal(definitionJSON, &generic) != nil {
		return definitionJSON
	}
	nodes, _ := generic["nodes"].([]any)
	hasCamera, hasModel := false, false
	for _, raw := range nodes {
		node, _ := raw.(map[string]any)
		data, _ := node["data"].(map[string]any)
		topLevelType, _ := node["type"].(string)
		toolType, _ := data["toolType"].(string)
		switch graphNodeType(topLevelType, toolType) {
		case "camera", camerasToolType:
			// A Cameras node (ADR 012) is the cameras of an Edge; it is expanded to Camera nodes at publish.
			hasCamera = true
		case "model":
			hasModel = true
			// Tracking is opt-in. OCR/detection-only workflows do not need stable
			// object IDs, and forcing nvtracker here made the published definition
			// disagree with the editor while also exposing every such workflow to
			// tracker GPU failures. Preserve an explicit value and default legacy
			// definitions to the safer detection-only path.
			config, _ := data["config"].(map[string]any)
			if config == nil {
				config = map[string]any{}
				data["config"] = config
			}
			stage, _ := config["stage"].(string)
			if stage == "" || stage == "primary" {
				config["stage"] = "primary"
				// A primary model may be any supported task; only legacy definitions
				// that never recorded one default to detect.
				if task, _ := config["task"].(string); task == "" {
					config["task"] = "detect"
				}
				if _, exists := config["track"]; !exists {
					config["track"] = false
				}
			}
		}
	}
	if !hasCamera || !hasModel {
		return definitionJSON
	}
	runtimeConfig, _ := generic["runtime"].(map[string]any)
	if runtimeConfig == nil {
		runtimeConfig = map[string]any{}
		generic["runtime"] = runtimeConfig
	}
	runtimeConfig["backend"] = "deepstream"
	runtimeConfig["packages"] = []any{}
	if _, ok := runtimeConfig["python_version"]; !ok {
		runtimeConfig["python_version"] = "3.12"
	}
	out, err := json.Marshal(generic)
	if err != nil {
		return definitionJSON
	}
	return out
}

// nestParameterValues converts a deployment's flat parameter_values map
// ({"<nodeKey>.<field>": <value>, ...}, the shape the Workflow editor's
// deploy dialog sends — see frontend WorkflowTab.tsx's createDeployment)
// into the nested per-node shape edge-agent's mergeConfigOverrides expects
// ({"<nodeKey>": {"<field>": <value>, ...}, ...}, workflow_source.go). A
// nodeKey never contains a "." (frontend's keyFromName replaces every
// non-alphanumeric run with "-"), so splitting each flat key on its first
// "." unambiguously recovers (nodeKey, field). Keys with no "." are dropped
// (malformed — nothing in the platform produces them). Returns "{}" for
// empty/absent input; on malformed JSON, returns the input unchanged so the
// caller's own error handling surfaces the real problem.
func nestParameterValues(flat json.RawMessage) json.RawMessage {
	if len(flat) == 0 {
		return json.RawMessage("{}")
	}
	var values map[string]any
	if json.Unmarshal(flat, &values) != nil {
		return flat
	}
	nested := map[string]map[string]any{}
	for key, val := range values {
		nodeKey, field, ok := strings.Cut(key, ".")
		if !ok || nodeKey == "" || field == "" {
			continue
		}
		if nested[nodeKey] == nil {
			nested[nodeKey] = map[string]any{}
		}
		nested[nodeKey][field] = val
	}
	out, err := json.Marshal(nested)
	if err != nil {
		return flat
	}
	return out
}

func validateWorkflowGraph(defJSON []byte) ValidationResult {
	res := ValidationResult{
		Errors:   []ValidationError{},
		Warnings: []ValidationError{},
	}

	var def graphDef
	if err := json.Unmarshal(defJSON, &def); err != nil {
		res.Errors = append(res.Errors, ValidationError{
			Field: "definition_json", Code: "invalid_json", Message: "definition must be valid JSON",
		})
		return res
	}
	if def.SchemaVersion == 0 {
		res.Errors = append(res.Errors, ValidationError{
			Field: "schema_version", Code: "required", Message: "schema_version is required",
		})
	}

	// Exactly one python_main node.
	mainCount := 0
	nodeIDs := map[string]bool{}
	toolNodeIDs := map[string]bool{}
	toolKeys := map[string]string{} // tool_key → node_id

	for _, n := range def.Nodes {
		if nodeIDs[n.ID] {
			nodeIDs[n.ID] = true // still mark
			res.Errors = append(res.Errors, ValidationError{
				Field: "nodes", Code: "duplicate_id",
				Message: "duplicate node id: " + n.ID,
			})
		}
		nodeIDs[n.ID] = true

		if n.Type == "python_main" {
			mainCount++
			// Validate blocks.
			blockIDs := map[string]bool{}
			blockOrders := map[int]bool{}
			for _, b := range n.Data.Blocks {
				if blockIDs[b.ID] {
					bid := b.ID
					res.Errors = append(res.Errors, ValidationError{
						NodeID: ptr(n.ID), BlockID: &bid,
						Field: "data.blocks", Code: "duplicate_block_id",
						Message: "duplicate block id: " + b.ID,
					})
				}
				blockIDs[b.ID] = true
				if blockOrders[b.Order] {
					bid := b.ID
					res.Errors = append(res.Errors, ValidationError{
						NodeID: ptr(n.ID), BlockID: &bid,
						Field: "data.blocks.order", Code: "duplicate_order",
						Message: "duplicate block order: " + strconv.Itoa(b.Order),
					})
				}
				blockOrders[b.Order] = true
				if b.Enabled && b.Code == "" {
					bid := b.ID
					res.Errors = append(res.Errors, ValidationError{
						NodeID: ptr(n.ID), BlockID: &bid,
						Field: "data.blocks.code", Code: "required",
						Message: "code is required for enabled block",
					})
				}
			}
			if def.SchemaVersion >= 2 && def.Runtime.Backend == "deepstream" {
				res.Errors = append(res.Errors, validateHybridPython(n.ID, n.Data.Blocks)...)
			}
		} else {
			// Tool node — check tool_key unique and type in registry.
			toolNodeIDs[n.ID] = true
			if n.Data.ToolKey == "" {
				res.Errors = append(res.Errors, ValidationError{
					NodeID: ptr(n.ID), Field: "data.tool_key", Code: "required",
					Message: "tool_key is required",
				})
			} else if existing, dup := toolKeys[n.Data.ToolKey]; dup {
				res.Errors = append(res.Errors, ValidationError{
					NodeID: ptr(n.ID), Field: "data.tool_key", Code: "duplicate_tool_key",
					Message: "tool_key '" + n.Data.ToolKey + "' already used by node " + existing,
				})
			} else {
				toolKeys[n.Data.ToolKey] = n.ID
			}
			nodeType := graphNodeType(n.Type, n.Data.ToolType)
			if _, ok := toolRegistry[nodeType]; !ok {
				res.Errors = append(res.Errors, ValidationError{
					NodeID: ptr(n.ID), Field: "type", Code: "unknown_tool_type",
					Message: "unknown tool type: " + nodeType,
				})
			} else if nodeType == "event" {
				res.Errors = append(res.Errors, validateEventToolConfig(n.ID, n.Data.Config)...)
			} else if nodeType == "camera" {
				res.Errors = append(res.Errors, validateCameraToolConfig(n.ID, n.Data.Config)...)
			} else if nodeType == "http" {
				res.Errors = append(res.Errors, validateHTTPToolConfig(n.ID, n.Data.Config)...)
			}
		}
	}

	if mainCount == 0 {
		res.Errors = append(res.Errors, ValidationError{
			Field: "nodes", Code: "missing_main_node",
			Message: "workflow must have exactly one python_main node",
		})
	} else if mainCount > 1 {
		res.Errors = append(res.Errors, ValidationError{
			Field: "nodes", Code: "multiple_main_nodes",
			Message: "workflow must have exactly one python_main node",
		})
	}
	if mainCount == 1 && !nodeIDs[def.MainNodeID] {
		res.Errors = append(res.Errors, ValidationError{
			Field: "main_node_id", Code: "invalid_ref",
			Message: "main_node_id does not match any node",
		})
	}

	// Validate edges.
	bindings := map[string]bool{} // "source→target"
	for _, e := range def.Edges {
		if e.Type != "tool_binding" {
			res.Errors = append(res.Errors, ValidationError{
				Field: "edges", Code: "unsupported_edge_type",
				Message: "only tool_binding edges are supported in MVP",
			})
			continue
		}
		if e.Source == e.Target {
			res.Errors = append(res.Errors, ValidationError{
				Field: "edges", Code: "self_loop",
				Message: "self-loop not allowed",
			})
			continue
		}
		if !toolNodeIDs[e.Source] {
			res.Errors = append(res.Errors, ValidationError{
				Field: "edges", Code: "invalid_source",
				Message: "edge source must be a tool node",
			})
		}
		if e.Target != def.MainNodeID {
			res.Errors = append(res.Errors, ValidationError{
				Field: "edges", Code: "invalid_target",
				Message: "edge target must be the main node",
			})
		}
		key := e.Source + "→" + e.Target
		if bindings[key] {
			res.Errors = append(res.Errors, ValidationError{
				Field: "edges", Code: "duplicate_binding",
				Message: "duplicate tool binding from " + e.Source,
			})
		}
		bindings[key] = true
	}

	// Every DeepStream tool participates in the runtime contract. Publishing an
	// unconnected graph used to report running even though routing was undefined.
	connectedSources := map[string]bool{}
	for _, e := range def.Edges {
		connectedSources[e.Source] = true
	}
	for id := range toolNodeIDs {
		if !connectedSources[id] {
			validationError := ValidationError{
				NodeID: ptr(id), Field: "edges", Code: "unconnected_tool",
				Message: "tool node is not connected to the main node and will not be injected into runtime",
			}
			if def.Runtime.Backend == "deepstream" {
				res.Errors = append(res.Errors, validationError)
			} else {
				res.Warnings = append(res.Warnings, validationError)
			}
		}
	}

	res.Errors = append(res.Errors, validateMeasureNodes(def)...)
	if def.Runtime.Backend == "deepstream" {
		res.Errors = append(res.Errors, validateDeepStreamGraph(def)...)
	} else if def.Runtime.Backend != "" && def.Runtime.Backend != "python" {
		res.Errors = append(res.Errors, ValidationError{
			Field: "runtime.backend", Code: "unsupported_backend",
			Message: "runtime.backend must be python or deepstream",
		})
	}

	res.Valid = len(res.Errors) == 0
	return res
}

func validateDeepStreamGraph(def graphDef) []ValidationError {
	errors := []ValidationError{}
	cameraCount, modelCount, eventCount := 0, 0, 0
	modelKeys := map[string]bool{}
	primaryCount := 0
	for _, n := range def.Nodes {
		nodeType := graphNodeType(n.Type, n.Data.ToolType)
		switch nodeType {
		case "camera":
			cameraCount++
			zones, _ := n.Data.Config["zones"].([]any)
			if len(zones) == 0 {
				errors = append(errors, ValidationError{NodeID: ptr(n.ID), Field: "data.config.zones", Code: "required", Message: "DeepStream camera requires at least one detection zone"})
			}
		case "model":
			modelCount++
			modelKeys[n.Data.ToolKey] = true
			stage, _ := n.Data.Config["stage"].(string)
			if stage == "" {
				stage = "primary"
			}
			task, _ := n.Data.Config["task"].(string)
			if task == "" {
				task = "detect"
			}
			if stage != "primary" && stage != "secondary" {
				errors = append(errors, ValidationError{NodeID: ptr(n.ID), Field: "data.config.stage", Code: "unsupported", Message: "model stage must be primary or secondary"})
			}
			if task != "detect" && task != "pose" {
				errors = append(errors, ValidationError{NodeID: ptr(n.ID), Field: "data.config.task", Code: "unsupported", Message: "DeepStream multi-model currently supports detect and pose tasks"})
			}
			if value, present := n.Data.Config["every_n_frames"]; present && value != nil {
				if every, isNumber := value.(float64); !isNumber || every != float64(int(every)) || every < 1 || every > 30 {
					errors = append(errors, ValidationError{NodeID: ptr(n.ID), Field: "data.config.every_n_frames", Code: "invalid", Message: "every_n_frames must be a whole number from 1 to 30"})
				}
			}
			if task == "pose" {
				// The native runtime attaches no objects to pose frames, so there is
				// nothing for the tracker to follow.
				if track, _ := n.Data.Config["track"].(bool); track {
					errors = append(errors, ValidationError{NodeID: ptr(n.ID), Field: "data.config.track", Code: "unsupported", Message: "tracking is not supported for pose models"})
				}
			}
			if stage == "primary" {
				primaryCount++
			} else if task == "pose" {
				// Pose runs on the full frame during an activation window; cropping
				// to the pallet would exclude the person this use case needs.
				if mode, _ := n.Data.Config["operate_on"].(string); mode != "full_frame" {
					errors = append(errors, ValidationError{NodeID: ptr(n.ID), Field: "data.config.operate_on", Code: "required", Message: "secondary pose currently requires operate_on=full_frame"})
				}
			}
		case "event":
			eventCount++
		}
	}
	if cameraCount == 0 {
		errors = append(errors, ValidationError{Field: "nodes", Code: "missing_camera", Message: "DeepStream workflow requires at least one camera node"})
	}
	if modelCount < 1 || modelCount > 4 {
		errors = append(errors, ValidationError{Field: "nodes", Code: "invalid_model_count", Message: "DeepStream workflow requires between one and four model nodes"})
	} else if primaryCount != 1 {
		errors = append(errors, ValidationError{Field: "nodes", Code: "invalid_primary_model_count", Message: "DeepStream workflow requires exactly one primary model"})
	}
	if modelCount > 1 {
		for _, n := range def.Nodes {
			if graphNodeType(n.Type, n.Data.ToolType) != "model" {
				continue
			}
			stage, _ := n.Data.Config["stage"].(string)
			if stage != "secondary" {
				continue
			}
			trigger, _ := n.Data.Config["trigger_model"].(string)
			if trigger == "" || !modelKeys[trigger] {
				errors = append(errors, ValidationError{NodeID: ptr(n.ID), Field: "data.config.trigger_model", Code: "invalid_reference", Message: "secondary model must reference an existing trigger_model tool key"})
			}
			classes, _ := n.Data.Config["trigger_classes"].([]any)
			if len(classes) == 0 {
				errors = append(errors, ValidationError{NodeID: ptr(n.ID), Field: "data.config.trigger_classes", Code: "required", Message: "secondary model requires at least one trigger class"})
			}
		}
	}
	if eventCount != 1 {
		errors = append(errors, ValidationError{Field: "nodes", Code: "invalid_event_count", Message: "DeepStream workflow requires exactly one event node"})
	}
	return errors
}

func validateCameraToolConfig(nodeID string, config map[string]any) []ValidationError {
	if mode, _ := config["connection_mode"].(string); mode != "direct_rtsp" {
		return nil
	}
	rtspURL, _ := config["rtsp_url"].(string)
	if !rtspsafe.HasPlaintextCredentials(rtspURL) {
		return nil
	}
	return []ValidationError{{
		NodeID: ptr(nodeID), Field: "data.config.rtsp_url", Code: "plaintext_secret",
		Message: "embedded RTSP credentials must use ${SECRET_KEY} bindings",
	}}
}

func validateDraftSecrets(definition []byte) []ValidationError {
	var graph struct {
		Nodes []struct {
			ID   string `json:"id"`
			Type string `json:"type"`
			Data struct {
				ToolType string         `json:"toolType"`
				Config   map[string]any `json:"config"`
			} `json:"data"`
		} `json:"nodes"`
	}
	if json.Unmarshal(definition, &graph) != nil {
		return nil
	}
	var result []ValidationError
	for _, node := range graph.Nodes {
		if node.Type == "camera" || node.Data.ToolType == "camera" {
			result = append(result, validateCameraToolConfig(node.ID, node.Data.Config)...)
		}
		if node.Type == "http" || node.Data.ToolType == "http" {
			result = append(result, validateHTTPToolAuthConfig(node.ID, node.Data.Config)...)
		}
	}
	return result
}

// secretBindingOnlyPattern matches a value that is exactly one ${KEY}
// reference — the only accepted form for a field that holds a secret.
var secretBindingOnlyPattern = regexp.MustCompile(`^\$\{[A-Z0-9_]{1,128}\}$`)

// validateHTTPToolAuthConfig runs at draft save and publish, so it enforces
// only what must never be persisted; completeness of the OAuth fields is the
// editor's validation and the Edge's runtime error.
func validateHTTPToolAuthConfig(nodeID string, config map[string]any) []ValidationError {
	var errs []ValidationError
	switch authType, _ := config["auth_type"].(string); authType {
	case "", "header", "oauth2_client_credentials":
	default:
		errs = append(errs, ValidationError{NodeID: ptr(nodeID), Field: "data.config.auth_type", Code: "invalid_auth_type",
			Message: "auth_type must be header or oauth2_client_credentials"})
	}
	if secret, _ := config["oauth_client_secret"].(string); secret != "" && !secretBindingOnlyPattern.MatchString(secret) {
		errs = append(errs, ValidationError{NodeID: ptr(nodeID), Field: "data.config.oauth_client_secret", Code: "plaintext_secret",
			Message: "oauth_client_secret must be a ${SECRET_KEY} binding; plaintext secrets cannot be saved"})
	}
	return errs
}

// validateHTTPToolConfig is the publish/validate-time check: the draft-save
// security rules plus completeness of the selected auth mode.
func validateHTTPToolConfig(nodeID string, config map[string]any) []ValidationError {
	errs := validateHTTPToolAuthConfig(nodeID, config)
	if authType, _ := config["auth_type"].(string); authType != "oauth2_client_credentials" {
		return errs
	}
	for _, field := range []string{"oauth_token_url", "oauth_client_id", "oauth_client_secret"} {
		if value, _ := config[field].(string); strings.TrimSpace(value) == "" {
			errs = append(errs, ValidationError{NodeID: ptr(nodeID), Field: "data.config." + field, Code: "required",
				Message: field + " is required for oauth2_client_credentials"})
		}
	}
	if tokenURL, _ := config["oauth_token_url"].(string); tokenURL != "" && !secretBindingOnlyPattern.MatchString(tokenURL) &&
		!strings.HasPrefix(tokenURL, "http://") && !strings.HasPrefix(tokenURL, "https://") {
		errs = append(errs, ValidationError{NodeID: ptr(nodeID), Field: "data.config.oauth_token_url", Code: "invalid_url",
			Message: "oauth_token_url must start with http:// or https://"})
	}
	return errs
}

func validateEventToolConfig(nodeID string, config map[string]any) []ValidationError {
	errors := []ValidationError{}
	add := func(field, code, message string) {
		errors = append(errors, ValidationError{
			NodeID: ptr(nodeID), Field: "data.config." + field, Code: code, Message: message,
		})
	}

	eventType, _ := config["event_type"].(string)
	eventType = strings.TrimSpace(eventType)
	if len(eventType) < 3 || len(eventType) > 128 {
		add("event_type", "invalid_event_type", "event_type must be 3 to 128 characters")
	} else {
		for i, char := range eventType {
			valid := char >= 'a' && char <= 'z' || char >= '0' && char <= '9' || char == '_' || char == '-' || char == '.'
			if !valid || i == 0 && !(char >= 'a' && char <= 'z') {
				add("event_type", "invalid_event_type", "event_type must start with a lowercase letter and contain only lowercase letters, numbers, dot, underscore, or dash")
				break
			}
		}
	}

	schemaVersion, ok := config["schema_version"].(float64)
	if !ok || schemaVersion < 1 || schemaVersion != float64(int(schemaVersion)) {
		add("schema_version", "invalid_schema_version", "schema_version must be a positive integer")
	}

	outputSchema, ok := config["output_schema"].(map[string]any)
	if !ok {
		add("output_schema", "invalid_output_schema", "output_schema must be a JSON object")
	} else if schemaType, _ := outputSchema["type"].(string); schemaType != "object" {
		add("output_schema", "invalid_output_schema", "output_schema.type must be object")
	}

	mode, _ := config["persistence_mode"].(string)
	switch mode {
	case "none", "full_payload":
	case "aggregate_only":
		add("persistence_mode", "unsupported_persistence_mode", "aggregate_only is reserved but not available in the first Event ingestion slice")
	default:
		add("persistence_mode", "invalid_persistence_mode", "persistence_mode must be none or full_payload")
	}

	if mode == "full_payload" {
		retention, ok := config["retention_days"].(float64)
		if !ok || retention < 1 || retention > 3650 || retention != float64(int(retention)) {
			add("retention_days", "invalid_retention_days", "retention_days must be an integer between 1 and 3650")
		}
	}

	return errors
}

func ptr(s string) *string { return &s }

// ── DTOs ──────────────────────────────────────────────────────────────────────

// Tool registry

type ListToolsOutput struct {
	Body struct {
		Data []domain.ToolManifest `json:"data"`
	}
}

type GetToolInput struct {
	ToolType string `path:"tool_type"`
}

type GetToolOutput struct {
	Body struct {
		Data domain.ToolManifest `json:"data"`
	}
}

// Workflows

type WorkflowProjectInput struct {
	ProjectKey string `path:"project_key"`
}

type WorkflowKeyInput struct {
	ProjectKey  string `path:"project_key"`
	WorkflowKey string `path:"workflow_key"`
}

type ListWorkflowsOutput struct {
	Body struct {
		Data []domain.Workflow `json:"data"`
	}
}

type WorkflowOutput struct {
	Body struct {
		Data *domain.Workflow `json:"data"`
	}
}

type CreateWorkflowInput struct {
	ProjectKey string `path:"project_key"`
	Body       struct {
		WorkflowKey string `json:"workflow_key"`
		Name        string `json:"name"`
		Description string `json:"description,omitempty"`
		// EdgeID is the Edge this workflow runs on (one Edge, one workflow); required.
		EdgeID string `json:"edge_id"`
	}
}

type SaveDraftInput struct {
	ProjectKey  string `path:"project_key"`
	WorkflowKey string `path:"workflow_key"`
	Body        struct {
		DraftJSON json.RawMessage `json:"draft_json"`
		UpdatedAt time.Time       `json:"updated_at"`
	}
}

type SaveDraftOutput struct {
	Body struct {
		Data SaveDraftData `json:"data"`
	}
}

type SaveDraftData struct {
	UpdatedAt time.Time `json:"updated_at"`
}

type ValidateInput struct {
	ProjectKey  string `path:"project_key"`
	WorkflowKey string `path:"workflow_key"`
	Body        struct {
		DefinitionJSON json.RawMessage `json:"definition_json"`
	}
}

type ValidateOutput struct {
	Body struct {
		Data ValidationResult `json:"data"`
	}
}

type GenerateQuickSetupCodeInput struct {
	ProjectKey  string `path:"project_key"`
	WorkflowKey string `path:"workflow_key"`
	Body        struct {
		// Ignored: zones come from the saved draft's Camera nodes. Still
		// accepted so the legacy frontend, which sends it, keeps working.
		Zones []struct {
			Name string `json:"name"`
		} `json:"zones,omitempty"`
		ExtraLogic string `json:"extra_logic"`
	}
}

type GenerateQuickSetupCodeOutput struct {
	Body struct {
		Data GenerateQuickSetupCodeData `json:"data"`
	}
}

type GenerateQuickSetupCodeData struct {
	Code        string   `json:"code"`
	Explanation string   `json:"explanation,omitempty"`
	Warnings    []string `json:"warnings"`
}

// logicPackageContext lists the packages generated logic may import (installed
// in this draft) and may only recommend (allowed in the registry with files).
func (h *WorkflowHandler) logicPackageContext(ctx context.Context, draftJSON []byte) (quicksetupuc.PackageContext, error) {
	installed := parseDraftPackages(draftJSON)
	packageContext := quicksetupuc.PackageContext{
		Installed: make([]quicksetupuc.LogicPackage, 0, len(installed)),
		Available: []quicksetupuc.LogicPackage{},
	}
	for _, pkg := range installed {
		packageContext.Installed = append(packageContext.Installed, quicksetupuc.LogicPackage{Name: pkg.Name, Version: pkg.Version})
	}
	registryPackages, listErr := h.packageUC.ListPackages(ctx)
	packageFiles, filesErr := h.packageUC.ListPackagesWithFiles(ctx)
	if listErr != nil || filesErr != nil {
		return quicksetupuc.PackageContext{}, huma.Error500InternalServerError("failed to load Python Package Registry capabilities")
	}
	withFiles := make(map[string]bool, len(packageFiles))
	for _, name := range packageFiles {
		withFiles[normName(name)] = true
	}
	for _, pkg := range registryPackages {
		if pkg.Allowed && withFiles[normName(pkg.Name)] {
			packageContext.Available = append(packageContext.Available, quicksetupuc.LogicPackage{
				Name: pkg.Name, Version: pkg.VersionConstraint,
			})
		}
	}
	return packageContext, nil
}

type GetLogicContextInput struct {
	ProjectKey  string `path:"project_key"`
	WorkflowKey string `path:"workflow_key"`
}

type GetLogicContextOutput struct {
	Body struct {
		Data quicksetupuc.LogicDescription `json:"data"`
	}
}

// getLogicContext returns what logic generation will rely on for the saved
// draft, so the editor can show it (and flag what is missing) before
// generating, and the AI-coding-guide prompt matches the server's contract.
func (h *WorkflowHandler) getLogicContext(ctx context.Context, input *GetLogicContextInput) (*GetLogicContextOutput, error) {
	_, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	project, workflow, err := h.resolveWorkflow(ctx, input.ProjectKey, input.WorkflowKey, caller)
	if err != nil {
		return nil, err
	}
	logicDraft := draftForLogic(workflow)
	packageContext, err := h.logicPackageContext(ctx, logicDraft)
	if err != nil {
		return nil, err
	}
	description, err := h.quicksetupUC.DescribeLogic(ctx, project.ID, logicDraft, packageContext)
	if err != nil {
		return nil, huma.Error422UnprocessableEntity("workflow draft is not a valid definition")
	}
	out := &GetLogicContextOutput{}
	out.Body.Data = description
	return out, nil
}

func (h *WorkflowHandler) generateQuickSetupCode(ctx context.Context, input *GenerateQuickSetupCodeInput) (*GenerateQuickSetupCodeOutput, error) {
	_, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	project, workflow, err := h.resolveWorkflow(ctx, input.ProjectKey, input.WorkflowKey, caller)
	if err != nil {
		return nil, err
	}
	logicDraft := draftForLogic(workflow)
	packageContext, err := h.logicPackageContext(ctx, logicDraft)
	if err != nil {
		return nil, err
	}

	generated, err := h.quicksetupUC.GenerateLogicCode(ctx, project.ID, logicDraft, packageContext, input.Body.ExtraLogic)
	if err != nil {
		if errors.Is(err, quicksetupuc.ErrNotConfigured) {
			return nil, huma.Error503ServiceUnavailable("logic code generation is not configured")
		}
		if errors.Is(err, quicksetupuc.ErrInvalidGeneration) {
			return nil, huma.Error422UnprocessableEntity(err.Error())
		}
		// The error names the gateway host/path and the failure (DNS, TLS, status); it never carries the key.
		log.Printf("logic generation failed: %v", err)
		return nil, huma.Error502BadGateway("failed to reach generation service")
	}

	out := &GenerateQuickSetupCodeOutput{}
	out.Body.Data.Code = generated.Code
	out.Body.Data.Explanation = generated.Explanation
	out.Body.Data.Warnings = generated.Warnings
	return out, nil
}

// Versions

type PublishVersionInput struct {
	ProjectKey  string `path:"project_key"`
	WorkflowKey string `path:"workflow_key"`
	Body        struct {
		DefinitionJSON json.RawMessage `json:"definition_json"`
		ChangeNote     string          `json:"change_note,omitempty"`
	}
}

type WorkflowVersionOutput struct {
	Body struct {
		Data *domain.WorkflowVersion `json:"data"`
	}
}

type ListVersionsOutput struct {
	Body struct {
		Data []domain.WorkflowVersion `json:"data"`
	}
}

type GetVersionInput struct {
	ProjectKey  string `path:"project_key"`
	WorkflowKey string `path:"workflow_key"`
	VersionNum  int    `path:"version_num"`
}

// Sessions

type CreateSessionInput struct {
	ProjectKey  string `path:"project_key"`
	WorkflowKey string `path:"workflow_key"`
	Body        struct {
		DefinitionJSON json.RawMessage `json:"definition_json,omitempty"`
	}
}

type SessionOutput struct {
	Body struct {
		Data *domain.WorkflowRuntimeSession `json:"data"`
	}
}

type SessionIDInput struct {
	SessionID string `path:"session_id"`
}

// Runtime

type ResolveRuntimeInput struct {
	ProjectKey  string `path:"project_key"`
	WorkflowKey string `path:"workflow_key"`
	Body        struct {
		DefinitionJSON json.RawMessage `json:"definition_json"`
	}
}

type ResolveRuntimeOutput struct {
	Body struct {
		Data domain.ResolveRuntimeResult `json:"data"`
	}
}

type VersionRuntimeOutput struct {
	Body struct {
		Data *domain.RuntimeLock `json:"data"`
	}
}

type PackageSearchInput struct {
	Search string `query:"search"`
}

type PackageSearchOutput struct {
	Body struct {
		Data []string `json:"data"`
	}
}

type DeploymentStatusInput struct {
	DeploymentID string `path:"deployment_id"`
	Body         struct {
		Status   string `json:"status"`
		Progress int    `json:"progress,omitempty"`
		Message  string `json:"message,omitempty"`
		Error    string `json:"error,omitempty"`
	}
}

// Executions

type ExecuteInput struct {
	SessionID string `path:"session_id"`
	Body      struct {
		ExecutionType string `json:"execution_type"` // block | run_all
		BlockID       string `json:"block_id,omitempty"`
		Code          string `json:"code,omitempty"`
	}
}

type ExecutionOutput struct {
	Body struct {
		Data *domain.WorkflowExecution `json:"data"`
	}
}

type ExecutionIDInput struct {
	ExecutionID string `path:"execution_id"`
}

// Deployments

type CreateDeploymentInput struct {
	ProjectKey string `path:"project_key"`
	Body       struct {
		WorkflowVersionID string          `json:"workflow_version_id"`
		// EdgeID is optional: a deployment always runs on its workflow's own Edge.
		EdgeID          string          `json:"edge_id,omitempty"`
		ModelVersionID    string          `json:"model_version_id,omitempty"`
		ParameterValues   json.RawMessage `json:"parameter_values,omitempty"`
		SecretBindings    json.RawMessage `json:"secret_bindings,omitempty"`
	}
}

type DeploymentOutput struct {
	Body struct {
		Data *domain.WorkflowDeployment `json:"data"`
	}
}

type ListDeploymentsOutput struct {
	Body struct {
		Data []domain.WorkflowDeployment `json:"data"`
	}
}

type DeploymentIDInput struct {
	ProjectKey   string `path:"project_key"`
	DeploymentID string `path:"deployment_id"`
}

// Package management

type AddPackageInput struct {
	ProjectKey  string `path:"project_key"`
	WorkflowKey string `path:"workflow_key"`
	Body        struct {
		Name              string `json:"name"`
		VersionConstraint string `json:"version_constraint"`
	}
}

type PackageListOutput struct {
	Body struct {
		Data []domain.RuntimePackage `json:"data"`
	}
}

type RemovePackageInput struct {
	ProjectKey  string `path:"project_key"`
	WorkflowKey string `path:"workflow_key"`
	PackageName string `path:"package_name"`
}

type ResolvePackagesInput struct {
	ProjectKey  string `path:"project_key"`
	WorkflowKey string `path:"workflow_key"`
}

// Runtime installations

type InstallRuntimeInput struct {
	ProjectKey string `path:"project_key"`
	RuntimeID  string `path:"runtime_id"`
	Body       struct {
		EdgeID string `json:"edge_id"`
	}
}

type InstallationOutput struct {
	Body struct {
		Data *domain.WorkflowRuntimeInstallation `json:"data"`
	}
}

type InstallationIDInput struct {
	InstallationID string `path:"installation_id"`
}

type RuntimeOutput struct {
	Body struct {
		Data *domain.WorkflowRuntime `json:"data"`
	}
}

// ── Handler ───────────────────────────────────────────────────────────────────

type WorkflowHandler struct {
	workflowUC      *workflowuc.UseCase
	projectUC       *projectuc.UseCase
	edgeUC          *edgeuc.UseCase
	packageUC       *packageuc.UseCase
	modelUC         *modeluc.UseCase
	quicksetupUC    *quicksetupuc.UseCase
	storage         *storage.S3
	bucket          string
	allowlistMu     sync.RWMutex
	allowlist       map[string]bool
	deployStatusHub *hub.JobHub
	wsUpgrader      websocket.Upgrader
}

func NewWorkflowHandler(api huma.API, router chi.Router, workflowUC *workflowuc.UseCase, projectUC *projectuc.UseCase, edgeUC *edgeuc.UseCase, pkgUC *packageuc.UseCase, modelUC *modeluc.UseCase, quicksetupUC *quicksetupuc.UseCase, s3 *storage.S3, bucket string, deployStatusHub *hub.JobHub, checkOrigin func(*http.Request) bool) {
	h := &WorkflowHandler{workflowUC: workflowUC, projectUC: projectUC, edgeUC: edgeUC, packageUC: pkgUC, modelUC: modelUC, quicksetupUC: quicksetupUC, storage: s3, bucket: bucket, deployStatusHub: deployStatusHub, wsUpgrader: websocket.Upgrader{CheckOrigin: checkOrigin}}

	// Load allowlist from DB; fall back to built-in defaults on error.
	if al, err := pkgUC.AllowlistMap(context.Background()); err == nil {
		h.allowlist = al
	} else {
		h.allowlist = defaultAllowlist
	}

	// ── Edge callbacks (per-device bearer token, not user JWT) ──────────────────
	router.Post("/v1/edge/deployments/{deployment_id}/status", h.edgeReportDeploymentStatus)
	router.Get("/v1/edge/runtime-installations/next", h.edgeNextInstallation)
	router.Post("/v1/edge/runtime-installations/{id}/progress", h.edgeInstallProgress)
	router.Post("/v1/edge/runtime-installations/{id}/complete", h.edgeInstallComplete)
	router.Post("/v1/edge/runtime-installations/{id}/failed", h.edgeInstallFailed)
	// ── Edge deployment discovery (process supervisor) ──────────────────────────
	router.Get("/v1/edge/deployments", h.edgePollDeployments)
	router.Get("/v1/edge/workflow-versions/{id}", h.edgeGetWorkflowVersion)
	router.Get("/v1/edge/deployments/{deployment_id}/model", h.edgeGetDeploymentModel)
	router.Get("/v1/edge/deployments/{deployment_id}/secrets", h.edgeGetDeploymentSecrets)

	// ── Browser-facing deployment status stream (raw chi: WebSocket upgrade) ────
	// Auth: the global Auth middleware already validates the JWT for any path
	// ending in "/stream" via a single-use ticket (see pkg/middleware/auth.go),
	// the same mechanism /v1/jobs/{id}/stream relies on — no separate token handling
	// needed here, just read claims from context like every other handler.
	router.Get("/v1/deployments/{deployment_id}/stream", h.streamDeployment)

	// ── Admin: internal package index upload (multipart, raw chi) ───────────────
	router.Post("/v1/admin/python-packages/{package_name}/files", h.adminUploadPackageFile)

	// ── Internal PEP 503 simple index (no auth — see pipSimpleIndex/
	// pipSimplePackage doc comments for why) ────────────────────────────────────
	router.Get("/v1/pip/simple/", h.pipSimpleIndex)
	router.Get("/v1/pip/simple/{package_name}/", h.pipSimplePackage)

	// ── Tool Registry (no auth) ───────────────────────────────────────────────
	huma.Register(api, huma.Operation{
		OperationID: "list-workflow-tools",
		Method:      http.MethodGet,
		Path:        "/v1/workflow-tools",
		Summary:     "List all tool types in the workflow tool registry",
		Tags:        []string{"Workflow Tools"},
	}, h.listTools)

	huma.Register(api, huma.Operation{
		OperationID: "get-workflow-tool",
		Method:      http.MethodGet,
		Path:        "/v1/workflow-tools/{tool_type}",
		Summary:     "Get a single tool type manifest",
		Tags:        []string{"Workflow Tools"},
	}, h.getTool)

	// ── Workflows ─────────────────────────────────────────────────────────────
	huma.Register(api, huma.Operation{
		OperationID: "list-workflows",
		Method:      http.MethodGet,
		Path:        "/v1/projects/{project_key}/workflows",
		Summary:     "List workflows in a project",
		Tags:        []string{"Workflows"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.listWorkflows)

	huma.Register(api, huma.Operation{
		OperationID: "create-workflow",
		Method:      http.MethodPost,
		Path:        "/v1/projects/{project_key}/workflows",
		Summary:     "Create a new workflow",
		Tags:        []string{"Workflows"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.createWorkflow)

	huma.Register(api, huma.Operation{
		OperationID: "get-workflow",
		Method:      http.MethodGet,
		Path:        "/v1/projects/{project_key}/workflows/{workflow_key}",
		Summary:     "Get a workflow with its current draft",
		Tags:        []string{"Workflows"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.getWorkflow)

	h.registerDeleteWorkflow(api)
	h.registerSetWorkflowEdge(api)

	huma.Register(api, huma.Operation{
		OperationID: "save-workflow-draft",
		Method:      http.MethodPut,
		Path:        "/v1/projects/{project_key}/workflows/{workflow_key}/draft",
		Summary:     "Save workflow draft (optimistic lock on updated_at)",
		Tags:        []string{"Workflows"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.saveDraft)

	huma.Register(api, huma.Operation{
		OperationID: "validate-workflow",
		Method:      http.MethodPost,
		Path:        "/v1/projects/{project_key}/workflows/{workflow_key}/validate",
		Summary:     "Validate a workflow definition",
		Tags:        []string{"Workflows"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.validateWorkflow)

	huma.Register(api, huma.Operation{
		OperationID: "generate-quick-setup-code",
		Method:      http.MethodPost,
		Path:        "/v1/projects/{project_key}/workflows/{workflow_key}/quick-setup/generate-code",
		Summary:     "Generate Quick Setup pipeline code via the internal LLM",
		Tags:        []string{"Workflows"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.generateQuickSetupCode)

	huma.Register(api, huma.Operation{
		OperationID: "get-workflow-logic-context",
		Method:      http.MethodGet,
		Path:        "/v1/projects/{project_key}/workflows/{workflow_key}/logic-context",
		Summary:     "Describe what main(event) logic generation relies on for the saved draft",
		Tags:        []string{"Workflows"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.getLogicContext)

	// ── Versions ─────────────────────────────────────────────────────────────
	huma.Register(api, huma.Operation{
		OperationID: "publish-workflow-version",
		Method:      http.MethodPost,
		Path:        "/v1/projects/{project_key}/workflows/{workflow_key}/versions",
		Summary:     "Publish an immutable workflow version",
		Tags:        []string{"Workflow Versions"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.publishVersion)

	huma.Register(api, huma.Operation{
		OperationID: "list-workflow-versions",
		Method:      http.MethodGet,
		Path:        "/v1/projects/{project_key}/workflows/{workflow_key}/versions",
		Summary:     "List all versions of a workflow",
		Tags:        []string{"Workflow Versions"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.listVersions)

	huma.Register(api, huma.Operation{
		OperationID: "get-workflow-version",
		Method:      http.MethodGet,
		Path:        "/v1/projects/{project_key}/workflows/{workflow_key}/versions/{version_num}",
		Summary:     "Get a specific workflow version",
		Tags:        []string{"Workflow Versions"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.getVersion)

	// ── Runtime resolution ───────────────────────────────────────────────────
	huma.Register(api, huma.Operation{
		OperationID: "resolve-workflow-runtime",
		Method:      http.MethodPost,
		Path:        "/v1/projects/{project_key}/workflows/{workflow_key}/resolve-runtime",
		Summary:     "Preview dependency resolution before publish",
		Tags:        []string{"Workflows"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.resolveRuntime)

	huma.Register(api, huma.Operation{
		OperationID: "get-version-runtime",
		Method:      http.MethodGet,
		Path:        "/v1/projects/{project_key}/workflows/{workflow_key}/versions/{version_num}/runtime",
		Summary:     "Get the runtime lock of a published version",
		Tags:        []string{"Workflow Versions"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.getVersionRuntime)

	// ── Sessions ─────────────────────────────────────────────────────────────
	huma.Register(api, huma.Operation{
		OperationID: "create-workflow-session",
		Method:      http.MethodPost,
		Path:        "/v1/projects/{project_key}/workflows/{workflow_key}/sessions",
		Summary:     "Start an interactive runtime session",
		Tags:        []string{"Workflow Sessions"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.createSession)

	huma.Register(api, huma.Operation{
		OperationID: "get-workflow-session",
		Method:      http.MethodGet,
		Path:        "/v1/workflow-sessions/{session_id}",
		Summary:     "Get runtime session status",
		Tags:        []string{"Workflow Sessions"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.getSession)

	huma.Register(api, huma.Operation{
		OperationID: "stop-workflow-session",
		Method:      http.MethodDelete,
		Path:        "/v1/workflow-sessions/{session_id}",
		Summary:     "Stop a runtime session",
		Tags:        []string{"Workflow Sessions"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.stopSession)

	huma.Register(api, huma.Operation{
		OperationID: "execute-workflow-block",
		Method:      http.MethodPost,
		Path:        "/v1/workflow-sessions/{session_id}/execute",
		Summary:     "Execute a block or run-all within a session",
		Tags:        []string{"Workflow Sessions"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.executeBlock)

	// ── Deployments ───────────────────────────────────────────────────────────
	huma.Register(api, huma.Operation{
		OperationID: "create-workflow-deployment",
		Method:      http.MethodPost,
		Path:        "/v1/projects/{project_key}/workflow-deployments",
		Summary:     "Deploy a workflow version to an edge device",
		Tags:        []string{"Workflow Deployments"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.createDeployment)

	huma.Register(api, huma.Operation{
		OperationID: "list-workflow-deployments",
		Method:      http.MethodGet,
		Path:        "/v1/projects/{project_key}/workflow-deployments",
		Summary:     "List workflow deployments in a project",
		Tags:        []string{"Workflow Deployments"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.listDeployments)

	huma.Register(api, huma.Operation{
		OperationID: "upgrade-workflow-deployment",
		Method:      http.MethodPost,
		Path:        "/v1/projects/{project_key}/workflow-deployments/{deployment_id}/upgrade",
		Summary:     "Bump desired_revision to trigger an upgrade on the edge",
		Tags:        []string{"Workflow Deployments"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.upgradeDeployment)

	huma.Register(api, huma.Operation{
		OperationID: "start-workflow-deployment",
		Method:      http.MethodPost,
		Path:        "/v1/projects/{project_key}/workflow-deployments/{deployment_id}/start",
		Summary:     "Re-queue a stopped deployment",
		Tags:        []string{"Workflow Deployments"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.startDeployment)

	huma.Register(api, huma.Operation{
		OperationID: "stop-workflow-deployment",
		Method:      http.MethodPost,
		Path:        "/v1/projects/{project_key}/workflow-deployments/{deployment_id}/stop",
		Summary:     "Stop a running deployment",
		Tags:        []string{"Workflow Deployments"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.stopDeployment)

	huma.Register(api, huma.Operation{
		OperationID: "remove-workflow-deployment",
		Method:      http.MethodDelete,
		Path:        "/v1/projects/{project_key}/workflow-deployments/{deployment_id}",
		Summary:     "Mark deployment for removal on the edge",
		Tags:        []string{"Workflow Deployments"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.removeDeployment)

	// ── Package management ────────────────────────────────────────────────────
	huma.Register(api, huma.Operation{
		OperationID: "search-python-packages",
		Method:      http.MethodGet,
		Path:        "/v1/python-packages",
		Summary:     "Search allowed Python packages",
		Tags:        []string{"Python Packages"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.searchPackages)

	huma.Register(api, huma.Operation{
		OperationID: "add-workflow-package",
		Method:      http.MethodPost,
		Path:        "/v1/projects/{project_key}/workflows/{workflow_key}/packages",
		Summary:     "Add a Python package to the workflow draft",
		Tags:        []string{"Python Packages"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.addPackage)

	huma.Register(api, huma.Operation{
		OperationID: "remove-workflow-package",
		Method:      http.MethodDelete,
		Path:        "/v1/projects/{project_key}/workflows/{workflow_key}/packages/{package_name}",
		Summary:     "Remove a Python package from the workflow draft",
		Tags:        []string{"Python Packages"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.removePackage)

	huma.Register(api, huma.Operation{
		OperationID: "resolve-workflow-packages",
		Method:      http.MethodPost,
		Path:        "/v1/projects/{project_key}/workflows/{workflow_key}/packages/resolve",
		Summary:     "Resolve current draft packages against tool dependencies",
		Tags:        []string{"Python Packages"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.resolvePackages)

	// ── Runtime installations ─────────────────────────────────────────────────
	huma.Register(api, huma.Operation{
		OperationID: "install-workflow-runtime",
		Method:      http.MethodPost,
		Path:        "/v1/projects/{project_key}/workflow-runtimes/{runtime_id}/install",
		Summary:     "Trigger pip-install of a runtime on an edge device",
		Tags:        []string{"Runtime Installations"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.installRuntime)

	huma.Register(api, huma.Operation{
		OperationID: "get-runtime-installation",
		Method:      http.MethodGet,
		Path:        "/v1/runtime-installations/{installation_id}",
		Summary:     "Get runtime installation status",
		Tags:        []string{"Runtime Installations"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.getInstallation)

	huma.Register(api, huma.Operation{
		OperationID: "retry-runtime-installation",
		Method:      http.MethodPost,
		Path:        "/v1/runtime-installations/{installation_id}/retry",
		Summary:     "Retry a failed runtime installation",
		Tags:        []string{"Runtime Installations"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.retryInstallation)

	// ── Admin: Package Registry ───────────────────────────────────────────────
	huma.Register(api, huma.Operation{
		OperationID: "admin-list-python-packages",
		Method:      http.MethodGet,
		Path:        "/v1/admin/python-packages",
		Summary:     "List all packages in the registry",
		Tags:        []string{"Admin: Packages"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.adminListPackages)

	huma.Register(api, huma.Operation{
		OperationID: "admin-add-python-package",
		Method:      http.MethodPost,
		Path:        "/v1/admin/python-packages",
		Summary:     "Add or update a package in the registry",
		Tags:        []string{"Admin: Packages"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.adminUpsertPackage)

	huma.Register(api, huma.Operation{
		OperationID: "admin-update-python-package",
		Method:      http.MethodPut,
		Path:        "/v1/admin/python-packages/{package_name}",
		Summary:     "Update a package in the registry",
		Tags:        []string{"Admin: Packages"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.adminUpsertPackageByName)

	huma.Register(api, huma.Operation{
		OperationID: "admin-delete-python-package",
		Method:      http.MethodDelete,
		Path:        "/v1/admin/python-packages/{package_name}",
		Summary:     "Remove a package from the registry",
		Tags:        []string{"Admin: Packages"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.adminDeletePackage)

	huma.Register(api, huma.Operation{
		OperationID: "admin-get-package-settings",
		Method:      http.MethodGet,
		Path:        "/v1/admin/package-settings",
		Summary:     "Get global package install settings",
		Tags:        []string{"Admin: Packages"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.adminGetSettings)

	huma.Register(api, huma.Operation{
		OperationID: "admin-update-package-settings",
		Method:      http.MethodPut,
		Path:        "/v1/admin/package-settings",
		Summary:     "Update global package install settings",
		Tags:        []string{"Admin: Packages"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.adminUpdateSettings)

	// ── Admin: Internal package index (admin-uploaded wheel files) ───────────
	// Upload itself is a raw chi multipart route (registered alongside the
	// other raw routes) since huma isn't used for file bodies in this
	// codebase (see worker_handler.go's uploadArtifact) — list/delete stay
	// on huma like the rest of admin package management.
	huma.Register(api, huma.Operation{
		OperationID: "admin-list-python-package-files",
		Method:      http.MethodGet,
		Path:        "/v1/admin/python-packages/{package_name}/files",
		Summary:     "List uploaded wheel files for a package",
		Tags:        []string{"Admin: Packages"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.adminListPackageFiles)

	huma.Register(api, huma.Operation{
		OperationID: "admin-delete-python-package-file",
		Method:      http.MethodDelete,
		Path:        "/v1/admin/python-packages/{package_name}/files/{file_id}",
		Summary:     "Delete an uploaded wheel file",
		Tags:        []string{"Admin: Packages"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.adminDeletePackageFile)

	huma.Register(api, huma.Operation{
		OperationID: "admin-fetch-python-package-from-pypi",
		Method:      http.MethodPost,
		Path:        "/v1/admin/python-packages/{package_name}/fetch",
		Summary:     "Fetch prebuilt wheel file(s) for a package directly from PyPI",
		Tags:        []string{"Admin: Packages"},
		Middlewares: huma.Middlewares{requireAuth},
	}, h.adminFetchPackageFromPyPI)
}

// allowlistSnapshot returns a copy of the live allowlist safe for concurrent reads.
func (h *WorkflowHandler) allowlistSnapshot() map[string]bool {
	h.allowlistMu.RLock()
	defer h.allowlistMu.RUnlock()
	return h.allowlist
}

func (h *WorkflowHandler) callerFromCtx(ctx context.Context) (*domain.TokenClaims, projectuc.Caller, error) {
	claims := middleware.ClaimsFrom(ctx)
	if claims == nil {
		return nil, projectuc.Caller{}, huma.Error401Unauthorized("unauthorized")
	}
	return claims, projectuc.Caller{UserID: claims.UserID, IsAdmin: claims.IsAdmin}, nil
}

// resolveWorkflow fetches the project then the workflow, authorizing the caller.
func (h *WorkflowHandler) resolveWorkflow(ctx context.Context, projectKey, workflowKey string, caller projectuc.Caller) (*domain.Project, *domain.Workflow, error) {
	p, err := h.projectUC.GetByKey(ctx, projectKey, caller)
	if err != nil {
		return nil, nil, projectErr(err)
	}
	w, err := h.workflowUC.GetWorkflowByKey(ctx, p.ID, workflowKey)
	if err != nil {
		if errors.Is(err, workflowuc.ErrNotFound) {
			return nil, nil, huma.Error404NotFound("workflow not found")
		}
		return nil, nil, huma.Error500InternalServerError("failed to load workflow")
	}
	return p, w, nil
}

// ── Tool Registry handlers ─────────────────────────────────────────────────────

func (h *WorkflowHandler) listTools(_ context.Context, _ *struct{}) (*ListToolsOutput, error) {
	out := &ListToolsOutput{}
	out.Body.Data = make([]domain.ToolManifest, 0, len(toolRegistry))
	for _, m := range toolRegistry {
		out.Body.Data = append(out.Body.Data, m)
	}
	return out, nil
}

func (h *WorkflowHandler) getTool(_ context.Context, input *GetToolInput) (*GetToolOutput, error) {
	m, ok := toolRegistry[input.ToolType]
	if !ok {
		return nil, huma.Error404NotFound("unknown tool type: " + input.ToolType)
	}
	out := &GetToolOutput{}
	out.Body.Data = m
	return out, nil
}

// ── Workflow handlers ─────────────────────────────────────────────────────────

func (h *WorkflowHandler) listWorkflows(ctx context.Context, input *WorkflowProjectInput) (*ListWorkflowsOutput, error) {
	_, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	p, err := h.projectUC.GetByKey(ctx, input.ProjectKey, caller)
	if err != nil {
		return nil, projectErr(err)
	}
	list, err := h.workflowUC.ListWorkflows(ctx, p.ID)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to list workflows")
	}
	if list == nil {
		list = []domain.Workflow{}
	}
	out := &ListWorkflowsOutput{}
	out.Body.Data = list
	return out, nil
}

func (h *WorkflowHandler) createWorkflow(ctx context.Context, input *CreateWorkflowInput) (*WorkflowOutput, error) {
	claims, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	p, err := h.projectUC.GetByKey(ctx, input.ProjectKey, caller)
	if err != nil {
		return nil, projectErr(err)
	}
	if err := h.projectUC.Authorize(ctx, p.ID, caller, domain.ProjectActionUpdate); err != nil {
		return nil, huma.Error403Forbidden("access denied")
	}
	if err := h.requireProjectEdge(ctx, p.ID, input.Body.EdgeID); err != nil {
		return nil, err
	}
	w, err := h.workflowUC.CreateWorkflow(ctx, workflowuc.CreateWorkflowParams{
		ProjectID:   p.ID,
		WorkflowKey: input.Body.WorkflowKey,
		Name:        input.Body.Name,
		Description: input.Body.Description,
		CreatedBy:   claims.UserID,
		EdgeID:      input.Body.EdgeID,
	})
	if err != nil {
		if errors.Is(err, workflowuc.ErrEdgeTaken) || errors.Is(err, workflowuc.ErrConflict) {
			return nil, workflowEdgeError(err)
		}
		return nil, huma.Error500InternalServerError("failed to create workflow")
	}
	out := &WorkflowOutput{}
	out.Body.Data = w
	return out, nil
}

func (h *WorkflowHandler) getWorkflow(ctx context.Context, input *WorkflowKeyInput) (*WorkflowOutput, error) {
	_, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	_, w, err := h.resolveWorkflow(ctx, input.ProjectKey, input.WorkflowKey, caller)
	if err != nil {
		return nil, err
	}
	out := &WorkflowOutput{}
	out.Body.Data = w
	return out, nil
}

func (h *WorkflowHandler) saveDraft(ctx context.Context, input *SaveDraftInput) (*SaveDraftOutput, error) {
	claims, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	p, w, err := h.resolveWorkflow(ctx, input.ProjectKey, input.WorkflowKey, caller)
	if err != nil {
		return nil, err
	}
	if err := h.projectUC.Authorize(ctx, p.ID, caller, domain.ProjectActionUpdate); err != nil {
		return nil, huma.Error403Forbidden("access denied")
	}
	input.Body.DraftJSON = normalizeVisionWorkflowRuntime(input.Body.DraftJSON)
	if w.EdgeID != nil {
		input.Body.DraftJSON = lockCameraEdge(input.Body.DraftJSON, *w.EdgeID)
	}
	input.Body.DraftJSON = assignCameraNodeKeys(input.Body.DraftJSON)
	if securityErrors := validateDraftSecrets([]byte(input.Body.DraftJSON)); len(securityErrors) > 0 {
		detail, _ := json.Marshal(securityErrors)
		return nil, huma.Error422UnprocessableEntity("workflow draft contains plaintext credentials: " + string(detail))
	}
	newUpdatedAt, err := h.workflowUC.SaveDraft(ctx, w.ID, []byte(input.Body.DraftJSON), claims.UserID, input.Body.UpdatedAt)
	if err != nil {
		if errors.Is(err, workflowuc.ErrConflict) {
			return nil, huma.Error409Conflict("workflow draft was changed by someone else — reload before saving")
		}
		return nil, huma.Error500InternalServerError("failed to save draft")
	}
	out := &SaveDraftOutput{}
	out.Body.Data.UpdatedAt = newUpdatedAt
	return out, nil
}

func (h *WorkflowHandler) validateWorkflow(ctx context.Context, input *ValidateInput) (*ValidateOutput, error) {
	_, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	_, w, err := h.resolveWorkflow(ctx, input.ProjectKey, input.WorkflowKey, caller)
	if err != nil {
		return nil, err
	}
	input.Body.DefinitionJSON = backfillNodeToolKeys(input.Body.DefinitionJSON)
	input.Body.DefinitionJSON = normalizeVisionWorkflowRuntime(input.Body.DefinitionJSON)
	if w.EdgeID != nil {
		input.Body.DefinitionJSON = lockCameraEdge(input.Body.DefinitionJSON, *w.EdgeID)
	}
	_, result := validateWithCameraGroups(input.Body.DefinitionJSON, workflowEdgeID(w))
	out := &ValidateOutput{}
	out.Body.Data = result
	return out, nil
}

// ── Version handlers ──────────────────────────────────────────────────────────

func (h *WorkflowHandler) publishVersion(ctx context.Context, input *PublishVersionInput) (*WorkflowVersionOutput, error) {
	claims, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	p, w, err := h.resolveWorkflow(ctx, input.ProjectKey, input.WorkflowKey, caller)
	if err != nil {
		return nil, err
	}
	if err := h.projectUC.Authorize(ctx, p.ID, caller, domain.ProjectActionUpdate); err != nil {
		return nil, huma.Error403Forbidden("access denied")
	}

	// 1. Validate graph structure.
	input.Body.DefinitionJSON = backfillNodeToolKeys(input.Body.DefinitionJSON)
	input.Body.DefinitionJSON = normalizeVisionWorkflowRuntime(input.Body.DefinitionJSON)
	if w.EdgeID != nil {
		input.Body.DefinitionJSON = lockCameraEdge(input.Body.DefinitionJSON, *w.EdgeID)
	}
	// A Cameras node is stored as the Camera nodes the runtime knows (see workflow_cameras.go).
	expandedDefinition, graphResult := validateWithCameraGroups(input.Body.DefinitionJSON, workflowEdgeID(w))
	if !graphResult.Valid {
		errDetail, _ := json.Marshal(graphResult.Errors)
		return nil, huma.Error422UnprocessableEntity("workflow definition is invalid: " + string(errDetail))
	}
	input.Body.DefinitionJSON = expandedDefinition

	// 2. Resolve and lock runtime packages.
	runtimeResult := ResolveRuntime([]byte(input.Body.DefinitionJSON), h.allowlistSnapshot())
	if !runtimeResult.Valid {
		errDetail, _ := json.Marshal(runtimeResult.Conflicts)
		return nil, huma.Error422UnprocessableEntity("runtime dependency conflicts: " + string(errDetail))
	}

	var pythonVersion string
	var raw struct {
		Runtime struct {
			PythonVersion string `json:"python_version"`
		} `json:"runtime"`
	}
	if json.Unmarshal([]byte(input.Body.DefinitionJSON), &raw) == nil && raw.Runtime.PythonVersion != "" {
		pythonVersion = raw.Runtime.PythonVersion
	}

	lock, lockErr := CreateRuntimeLock(runtimeResult, pythonVersion)
	var lockJSON []byte
	var lockHash string
	if lockErr == nil {
		lockJSON, _ = json.Marshal(lock)
		lockHash = lock.RuntimeHash
	}

	v, err := h.workflowUC.PublishVersion(ctx, workflowuc.PublishVersionParams{
		WorkflowID:      w.ID,
		DefinitionJSON:  []byte(input.Body.DefinitionJSON),
		ChangeNote:      input.Body.ChangeNote,
		CreatedBy:       claims.UserID,
		RuntimeLockJSON: lockJSON,
		RuntimeHash:     lockHash,
	})
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to publish version")
	}
	out := &WorkflowVersionOutput{}
	out.Body.Data = v
	return out, nil
}

func (h *WorkflowHandler) listVersions(ctx context.Context, input *WorkflowKeyInput) (*ListVersionsOutput, error) {
	_, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	_, w, err := h.resolveWorkflow(ctx, input.ProjectKey, input.WorkflowKey, caller)
	if err != nil {
		return nil, err
	}
	versions, err := h.workflowUC.ListWorkflowVersions(ctx, w.ID)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to list versions")
	}
	if versions == nil {
		versions = []domain.WorkflowVersion{}
	}
	out := &ListVersionsOutput{}
	out.Body.Data = versions
	return out, nil
}

func (h *WorkflowHandler) getVersion(ctx context.Context, input *GetVersionInput) (*WorkflowVersionOutput, error) {
	_, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	_, w, err := h.resolveWorkflow(ctx, input.ProjectKey, input.WorkflowKey, caller)
	if err != nil {
		return nil, err
	}
	v, err := h.workflowUC.GetWorkflowVersion(ctx, w.ID, input.VersionNum)
	if err != nil {
		if errors.Is(err, workflowuc.ErrNotFound) {
			return nil, huma.Error404NotFound("version not found")
		}
		return nil, huma.Error500InternalServerError("failed to get version")
	}
	out := &WorkflowVersionOutput{}
	out.Body.Data = v
	return out, nil
}

// ── Runtime handlers ──────────────────────────────────────────────────────────

func (h *WorkflowHandler) resolveRuntime(ctx context.Context, input *ResolveRuntimeInput) (*ResolveRuntimeOutput, error) {
	_, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	if _, _, err := h.resolveWorkflow(ctx, input.ProjectKey, input.WorkflowKey, caller); err != nil {
		return nil, err
	}
	result := ResolveRuntime([]byte(input.Body.DefinitionJSON), h.allowlistSnapshot())
	out := &ResolveRuntimeOutput{}
	out.Body.Data = result
	return out, nil
}

func (h *WorkflowHandler) getVersionRuntime(ctx context.Context, input *GetVersionInput) (*VersionRuntimeOutput, error) {
	_, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	_, w, err := h.resolveWorkflow(ctx, input.ProjectKey, input.WorkflowKey, caller)
	if err != nil {
		return nil, err
	}
	v, err := h.workflowUC.GetWorkflowVersion(ctx, w.ID, input.VersionNum)
	if err != nil {
		if errors.Is(err, workflowuc.ErrNotFound) {
			return nil, huma.Error404NotFound("version not found")
		}
		return nil, huma.Error500InternalServerError("failed to get version")
	}
	if len(v.RuntimeLockJSON) == 0 {
		return nil, huma.Error404NotFound("runtime lock not available for this version")
	}
	var lock domain.RuntimeLock
	if err := json.Unmarshal(v.RuntimeLockJSON, &lock); err != nil {
		return nil, huma.Error500InternalServerError("failed to parse runtime lock")
	}
	out := &VersionRuntimeOutput{}
	out.Body.Data = &lock
	return out, nil
}

func (h *WorkflowHandler) searchPackages(_ context.Context, input *PackageSearchInput) (*PackageSearchOutput, error) {
	search := strings.ToLower(input.Search)
	al := h.allowlistSnapshot()
	out := &PackageSearchOutput{}
	out.Body.Data = []string{}
	for n, allowed := range al {
		if !allowed {
			continue
		}
		if search == "" || strings.Contains(n, search) {
			out.Body.Data = append(out.Body.Data, n)
		}
	}
	sort.Strings(out.Body.Data)
	return out, nil
}

// edgeReportDeploymentStatus is a raw chi handler called by edge devices to
// report installation progress. Auth: the edge's own per-device bearer token.
func (h *WorkflowHandler) edgeReportDeploymentStatus(w http.ResponseWriter, r *http.Request) {
	token := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	if token == "" {
		jsonError(w, "missing authorization", http.StatusUnauthorized)
		return
	}
	edge, err := h.edgeUC.ValidateToken(r.Context(), token)
	if err != nil {
		jsonError(w, "unauthorized", http.StatusUnauthorized)
		return
	}

	deploymentID := chi.URLParam(r, "deployment_id")
	dep, err := h.workflowUC.GetDeployment(r.Context(), deploymentID)
	if err != nil || dep == nil || dep.EdgeID != edge.ID {
		jsonError(w, "not found", http.StatusNotFound)
		return
	}
	var body struct {
		Status           string `json:"status"`
		Progress         int    `json:"progress"`
		Message          string `json:"message"`
		Error            string `json:"error"`
		DeployedRevision *int   `json:"deployed_revision,omitempty"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		jsonError(w, "bad request", http.StatusBadRequest)
		return
	}
	if err := h.workflowUC.ReportDeploymentProgress(r.Context(), deploymentID,
		body.Status, body.Progress, body.Message, body.Error, body.DeployedRevision); err != nil {
		jsonError(w, "failed to update deployment status", http.StatusInternalServerError)
		return
	}
	eventType := "progress"
	if body.Status == domain.DeployStatusFailed {
		eventType = "failed"
	}
	h.deployStatusHub.Publish(deploymentID, hub.Event{
		Type: eventType, Status: body.Status, Progress: body.Progress, Message: body.Message, Error: body.Error, Timestamp: time.Now().UTC(),
	})
	jsonOK(w, map[string]bool{"ok": true})
}

// streamDeployment upgrades to WebSocket and streams hub.Events for a single
// deployment's status and (if it shares a runtime install with other
// deployments) that install's progress. The global Auth middleware consumes
// the path-bound stream ticket and populates the same claims context, so this reads claims exactly like
// every huma-registered handler does, no separate token handling needed.
func (h *WorkflowHandler) streamDeployment(w http.ResponseWriter, r *http.Request) {
	claims := middleware.ClaimsFrom(r.Context())
	if claims == nil {
		http.Error(w, `{"error":"missing token"}`, http.StatusUnauthorized)
		return
	}
	deploymentID := chi.URLParam(r, "deployment_id")
	dep, err := h.workflowUC.GetDeployment(r.Context(), deploymentID)
	if err != nil || dep == nil {
		http.Error(w, `{"error":"not found"}`, http.StatusNotFound)
		return
	}
	caller := projectuc.Caller{UserID: claims.UserID, IsAdmin: claims.IsAdmin}
	if err := h.projectUC.Authorize(r.Context(), dep.ProjectID, caller, domain.ProjectActionRead); err != nil {
		http.Error(w, `{"error":"forbidden"}`, http.StatusForbidden)
		return
	}

	conn, err := h.wsUpgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}
	defer conn.Close()

	ch := h.deployStatusHub.Subscribe(deploymentID)
	defer h.deployStatusHub.Unsubscribe(deploymentID, ch)

	// Replayed Edge events are queued by Subscribe. For a terminal deployment,
	// flush that history before the final DB snapshot so opening Deploy Status
	// after completion still renders the complete deploy transcript.
	switch dep.Status {
	case domain.DeployStatusFailed:
		for {
			select {
			case event := <-ch:
				if err := conn.WriteJSON(event); err != nil {
					return
				}
			default:
				goto failedSnapshot
			}
		}
	failedSnapshot:
		errMsg := ""
		if dep.LastError != nil {
			errMsg = *dep.LastError
		}
		_ = conn.WriteJSON(hub.Event{Type: "failed", Status: dep.Status, Error: errMsg})
		return
	case domain.DeployStatusRunning, domain.DeployStatusDeployed:
		for {
			select {
			case event := <-ch:
				if err := conn.WriteJSON(event); err != nil {
					return
				}
			default:
				goto completeSnapshot
			}
		}
	completeSnapshot:
		_ = conn.WriteJSON(hub.Event{Type: "complete", Status: dep.Status, Progress: 100})
		return
	default:
		msg := ""
		if dep.InstallMessage != nil {
			msg = *dep.InstallMessage
		}
		_ = conn.WriteJSON(hub.Event{Type: "progress", Status: dep.Status, Progress: dep.InstallProgress, Message: msg})
	}

	ping := time.NewTicker(30 * time.Second)
	defer ping.Stop()

	for {
		select {
		case event, ok := <-ch:
			if !ok {
				return
			}
			if err := conn.WriteJSON(event); err != nil {
				return
			}
			// A deployment reaching a running/ready state is this view's
			// finish line (the dialog's "Ready/Running" step) even though,
			// unlike a one-shot training job, the deployment itself keeps
			// living — reconnecting later shows whatever state it's in then.
			if event.Type == "failed" || (event.Type == "progress" && (event.Status == domain.DeployStatusRunning || event.Status == domain.DeployStatusDeployed)) {
				return
			}
		case <-ping.C:
			if err := conn.WriteMessage(websocket.PingMessage, nil); err != nil {
				return
			}
		case <-r.Context().Done():
			return
		}
	}
}

// edgePollDeployments is the Edge process supervisor's discovery endpoint:
// long-polls (~18s) for the authenticated Edge's current desired-deployment
// snapshot. Always returns 200 with (possibly empty) data — there is no
// 204/"nothing changed" case, since the supervisor's reconciliation is
// idempotent and a resend costs little.
func (h *WorkflowHandler) edgePollDeployments(w http.ResponseWriter, r *http.Request) {
	token := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	if token == "" {
		jsonError(w, "missing authorization", http.StatusUnauthorized)
		return
	}
	edge, err := h.edgeUC.ValidateToken(r.Context(), token)
	if err != nil {
		jsonError(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	since := r.URL.Query().Get("since")
	deployments, cursor, err := h.workflowUC.LongPollDeploymentsForEdge(r.Context(), edge.ID, since)
	if err != nil {
		jsonError(w, "failed to query deployments", http.StatusInternalServerError)
		return
	}
	if deployments == nil {
		deployments = []domain.WorkflowDeployment{}
	}
	jsonOK(w, map[string]any{"data": deployments, "cursor": cursor})
}

// edgeGetDeploymentSecrets serves a deployment's decrypted ${KEY} values to
// the Edge that owns it, for in-memory substitution at launch. Values are
// never logged, and the response is marked uncacheable.
func (h *WorkflowHandler) edgeGetDeploymentSecrets(w http.ResponseWriter, r *http.Request) {
	token := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	if token == "" {
		jsonError(w, "missing authorization", http.StatusUnauthorized)
		return
	}
	edge, err := h.edgeUC.ValidateToken(r.Context(), token)
	if err != nil {
		jsonError(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	deploymentID := chi.URLParam(r, "deployment_id")
	values, err := h.workflowUC.GetDeploymentSecretsForEdge(r.Context(), deploymentID, edge.ID)
	switch {
	case errors.Is(err, workflowuc.ErrNotFound):
		jsonError(w, "not found", http.StatusNotFound)
		return
	case errors.Is(err, workflowuc.ErrSecretsUnavailable):
		jsonError(w, "secret bindings are not enabled on this server", http.StatusServiceUnavailable)
		return
	case err != nil:
		// The error names the deployment only; it never carries values.
		log.Printf("edgeGetDeploymentSecrets: %v", err)
		jsonError(w, "failed to read secret bindings", http.StatusInternalServerError)
		return
	}
	jsonOK(w, map[string]any{"data": map[string]any{"bindings": values}})
}

// edgeGetWorkflowVersion returns a published version's definition + runtime
// lock to an authenticated Edge, scoped to versions the Edge actually has a
// (non-removed) deployment referencing — never an arbitrary version ID.
func (h *WorkflowHandler) edgeGetWorkflowVersion(w http.ResponseWriter, r *http.Request) {
	token := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	if token == "" {
		jsonError(w, "missing authorization", http.StatusUnauthorized)
		return
	}
	edge, err := h.edgeUC.ValidateToken(r.Context(), token)
	if err != nil {
		jsonError(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	versionID := chi.URLParam(r, "id")
	v, err := h.workflowUC.GetWorkflowVersionForEdge(r.Context(), versionID, edge.ID)
	if err != nil {
		if errors.Is(err, workflowuc.ErrNotFound) {
			jsonError(w, "not found", http.StatusNotFound)
			return
		}
		jsonError(w, "failed to get workflow version", http.StatusInternalServerError)
		return
	}
	jsonOK(w, map[string]any{"data": v})
}

// modelKeyForNode parses a published Workflow definition and returns the
// raw (pre-resolution) model_key configured on the Model node identified by
// nodeKey — "" if that node left it unset (meaning: use the project's
// latest trained model version). ok is false if no Model node with that
// nodeKey exists in the definition at all.
func modelKeyForNode(definitionJSON []byte, nodeKey string) (modelKey string, ok bool) {
	modelKey, _, ok = modelContractForNode(definitionJSON, nodeKey)
	return modelKey, ok
}

func modelContractForNode(definitionJSON []byte, nodeKey string) (modelKey, task string, ok bool) {
	var generic map[string]any
	if json.Unmarshal(definitionJSON, &generic) != nil {
		return "", "", false
	}
	nodes, _ := generic["nodes"].([]any)
	for _, n := range nodes {
		node, isMap := n.(map[string]any)
		if !isMap {
			continue
		}
		data, _ := node["data"].(map[string]any)
		nt := graphNodeType(stringField(node, "type"), stringField(data, "toolType"))
		if nt != "model" {
			continue
		}
		tk := stringField(data, "tool_key")
		nk := stringField(data, "nodeKey")
		if tk != nodeKey && nk != nodeKey {
			continue
		}
		config, _ := data["config"].(map[string]any)
		task = stringField(config, "task")
		if task == "" {
			task = "detect"
		}
		return stringField(config, "model_key"), task, true
	}
	return "", "", false
}

func stringField(m map[string]any, key string) string {
	if m == nil {
		return ""
	}
	v, _ := m[key].(string)
	return v
}

// edgeGetDeploymentModel returns a presigned download URL for one Model
// node's resolved model version, scoped to the deployment + node_key (as
// opposed to EdgeHandler.heartbeat's project-wide "latest model" mechanism,
// which this does not replace). Each Model node picks its own model
// version directly in its node config (published as part of the Workflow
// definition) — an empty model_key means "use this project's latest
// trained version" (resolved fresh on every call, so a newly trained model
// is picked up without republishing); a non-empty model_key is a pinned
// model_version_id. Authorization: a pinned model_version_id must belong to
// the deployment's own project — model_key is author-controlled data
// embedded in a published Workflow, so without this check a workflow author
// could reference (and exfiltrate) another project's private model by UUID.
func (h *WorkflowHandler) edgeGetDeploymentModel(w http.ResponseWriter, r *http.Request) {
	token := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	if token == "" {
		jsonError(w, "missing authorization", http.StatusUnauthorized)
		return
	}
	edge, err := h.edgeUC.ValidateToken(r.Context(), token)
	if err != nil {
		jsonError(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	deploymentID := chi.URLParam(r, "deployment_id")
	dep, err := h.workflowUC.GetDeployment(r.Context(), deploymentID)
	if err != nil || dep == nil || dep.EdgeID != edge.ID {
		jsonError(w, "not found", http.StatusNotFound)
		return
	}
	nodeKey := r.URL.Query().Get("node_key")
	if nodeKey == "" {
		jsonError(w, "node_key is required", http.StatusBadRequest)
		return
	}
	version, err := h.workflowUC.GetWorkflowVersionForEdge(r.Context(), dep.WorkflowVersionID, edge.ID)
	if err != nil || version == nil {
		jsonError(w, "workflow version not found", http.StatusNotFound)
		return
	}
	modelKey, nodeTask, found := modelContractForNode(version.DefinitionJSON, nodeKey)
	if !found {
		jsonError(w, "model node not found", http.StatusNotFound)
		return
	}

	mv, err := h.modelUC.ResolveWorkflowModel(r.Context(), dep.ProjectID, nodeTask, modelKey)
	switch {
	case errors.Is(err, modeluc.ErrBuiltinModelKey):
		// An author-typed fixed value like an Ultralytics built-in name
		// ("yolov8n.pt"). 404 tells edge-agent to leave the node's config
		// untouched so tools.py's own built-in-name fallback can use it as-is.
		jsonError(w, "model_key is not a project model reference", http.StatusNotFound)
		return
	case errors.Is(err, modeluc.ErrNoCompatibleModel):
		jsonError(w, "no model version matches node task "+nodeTask, http.StatusNotFound)
		return
	case err != nil && modelKey == "":
		jsonError(w, "no trained model versions in this project", http.StatusNotFound)
		return
	case err != nil:
		// Same 404 whether the model doesn't exist or belongs to another
		// project — never confirm existence of a UUID the caller isn't
		// authorized to see.
		jsonError(w, "model not available", http.StatusNotFound)
		return
	}
	if mv.StorageKey == nil {
		jsonError(w, "model not available", http.StatusNotFound)
		return
	}
	bucket := h.bucket
	if mv.StorageBucket != nil && *mv.StorageBucket != "" {
		bucket = *mv.StorageBucket
	}
	downloadURL, err := h.storage.PresignedGetURL(r.Context(), bucket, *mv.StorageKey, artifactURLTTL)
	if err != nil {
		jsonError(w, "cannot sign model download", http.StatusInternalServerError)
		return
	}
	onnxURL := ""
	if mv.OnnxKey != nil {
		onnxURL, err = h.storage.PresignedGetURL(r.Context(), bucket, *mv.OnnxKey, artifactURLTTL)
		if err != nil {
			jsonError(w, "cannot sign model download", http.StatusInternalServerError)
			return
		}
	}
	info := domain.ModelDownloadInfo{
		ModelVersionID: mv.ID,
		VersionNum:     mv.VersionNum,
		DownloadURL:    downloadURL,
		OnnxURL:        onnxURL,
		ExpiresAt:      time.Now().Add(time.Duration(artifactURLTTL) * time.Second).Format(time.RFC3339),
		DeviceType:     edge.DeviceType,
		TaskType:       mv.TaskType,
		OutputMetadata: mv.OutputMetadata,
	}
	jsonOK(w, map[string]any{"data": info})
}

// ── Package management handlers ───────────────────────────────────────────────

func (h *WorkflowHandler) addPackage(ctx context.Context, input *AddPackageInput) (*PackageListOutput, error) {
	claims, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	_, w, err := h.resolveWorkflow(ctx, input.ProjectKey, input.WorkflowKey, caller)
	if err != nil {
		return nil, err
	}

	name := strings.TrimSpace(input.Body.Name)
	ver := strings.TrimSpace(input.Body.VersionConstraint)

	if !pkgNameRe.MatchString(name) {
		return nil, huma.Error422UnprocessableEntity("invalid package name")
	}
	isExact := exactVerRe.MatchString(ver) || strings.HasPrefix(ver, "==")
	if !isExact && !constraintRe.MatchString(ver) {
		return nil, huma.Error422UnprocessableEntity("invalid version constraint")
	}
	if !h.allowlistSnapshot()[normName(name)] {
		return nil, huma.Error422UnprocessableEntity("package '" + name + "' is not on the allowed list")
	}

	pkg := domain.RuntimePackage{Name: name, Version: ver, Source: "user"}
	newDraft, err := setDraftPackage(w.DraftJSON, pkg)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to update draft")
	}
	if _, err := h.workflowUC.SaveDraft(ctx, w.ID, newDraft, claims.UserID, w.UpdatedAt); err != nil {
		if errors.Is(err, workflowuc.ErrConflict) {
			return nil, huma.Error409Conflict("draft was modified by another request — retry")
		}
		return nil, huma.Error500InternalServerError("failed to save draft")
	}
	out := &PackageListOutput{}
	out.Body.Data = parseDraftPackages(newDraft)
	return out, nil
}

func (h *WorkflowHandler) removePackage(ctx context.Context, input *RemovePackageInput) (*PackageListOutput, error) {
	claims, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	_, w, err := h.resolveWorkflow(ctx, input.ProjectKey, input.WorkflowKey, caller)
	if err != nil {
		return nil, err
	}
	newDraft, err := removeDraftPackage(w.DraftJSON, input.PackageName)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to update draft")
	}
	if _, err := h.workflowUC.SaveDraft(ctx, w.ID, newDraft, claims.UserID, w.UpdatedAt); err != nil {
		if errors.Is(err, workflowuc.ErrConflict) {
			return nil, huma.Error409Conflict("draft was modified by another request — retry")
		}
		return nil, huma.Error500InternalServerError("failed to save draft")
	}
	out := &PackageListOutput{}
	out.Body.Data = parseDraftPackages(newDraft)
	return out, nil
}

func (h *WorkflowHandler) resolvePackages(ctx context.Context, input *ResolvePackagesInput) (*ResolveRuntimeOutput, error) {
	_, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	_, w, err := h.resolveWorkflow(ctx, input.ProjectKey, input.WorkflowKey, caller)
	if err != nil {
		return nil, err
	}
	result := ResolveRuntime(w.DraftJSON, h.allowlistSnapshot())
	out := &ResolveRuntimeOutput{}
	out.Body.Data = result
	return out, nil
}

// ── Runtime installation handlers (user-facing) ───────────────────────────────

func (h *WorkflowHandler) installRuntime(ctx context.Context, input *InstallRuntimeInput) (*InstallationOutput, error) {
	_, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	p, err := h.projectUC.GetByKey(ctx, input.ProjectKey, caller)
	if err != nil {
		return nil, projectErr(err)
	}
	edge, err := h.edgeUC.GetByID(ctx, input.Body.EdgeID)
	if err != nil {
		return nil, huma.Error404NotFound("edge not found")
	}
	if edge.AssignedProjectID() != p.ID {
		return nil, huma.Error403Forbidden("edge does not belong to this project")
	}
	rt, err := h.workflowUC.GetRuntimeByID(ctx, input.RuntimeID)
	if err != nil {
		if errors.Is(err, workflowuc.ErrNotFound) {
			return nil, huma.Error404NotFound("runtime not found")
		}
		return nil, huma.Error500InternalServerError("failed to get runtime")
	}
	inst, err := h.workflowUC.InstallRuntime(ctx, rt.ID, edge.ID)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to create installation task")
	}
	out := &InstallationOutput{}
	out.Body.Data = inst
	return out, nil
}

func (h *WorkflowHandler) getInstallation(ctx context.Context, input *InstallationIDInput) (*InstallationOutput, error) {
	_, _, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	inst, err := h.workflowUC.GetInstallation(ctx, input.InstallationID)
	if err != nil {
		if errors.Is(err, workflowuc.ErrNotFound) {
			return nil, huma.Error404NotFound("installation not found")
		}
		return nil, huma.Error500InternalServerError("failed to get installation")
	}
	out := &InstallationOutput{}
	out.Body.Data = inst
	return out, nil
}

func (h *WorkflowHandler) retryInstallation(ctx context.Context, input *InstallationIDInput) (*struct{}, error) {
	_, _, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	if err := h.workflowUC.RetryInstallation(ctx, input.InstallationID); err != nil {
		if errors.Is(err, workflowuc.ErrNotFound) {
			return nil, huma.Error404NotFound("installation not found")
		}
		return nil, huma.Error422UnprocessableEntity(err.Error())
	}
	return nil, nil
}

// ── Edge internal installation callbacks (per-device bearer token) ────────────

func (h *WorkflowHandler) edgeAuthAndInstallation(r *http.Request, installationID string) (*domain.Edge, *domain.WorkflowRuntimeInstallation, error) {
	token := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	if token == "" {
		return nil, nil, fmt.Errorf("missing authorization")
	}
	edge, err := h.edgeUC.ValidateToken(r.Context(), token)
	if err != nil {
		return nil, nil, fmt.Errorf("unauthorized")
	}
	inst, err := h.workflowUC.GetInstallation(r.Context(), installationID)
	if err != nil || inst == nil {
		return nil, nil, fmt.Errorf("not found")
	}
	if inst.EdgeID != edge.ID {
		return nil, nil, fmt.Errorf("unauthorized")
	}
	return edge, inst, nil
}

func (h *WorkflowHandler) edgeNextInstallation(w http.ResponseWriter, r *http.Request) {
	token := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	if token == "" {
		jsonError(w, "missing authorization", http.StatusUnauthorized)
		return
	}
	edge, err := h.edgeUC.ValidateToken(r.Context(), token)
	if err != nil {
		jsonError(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	inst, err := h.workflowUC.ClaimNextInstallation(r.Context(), edge.ID)
	if err != nil {
		jsonError(w, "failed to query installation queue", http.StatusInternalServerError)
		return
	}
	if inst == nil {
		jsonOK(w, map[string]any{"installation": nil})
		return
	}
	rt, err := h.workflowUC.GetRuntimeByID(r.Context(), inst.RuntimeID)
	if err != nil {
		jsonError(w, "failed to get runtime", http.StatusInternalServerError)
		return
	}
	jsonOK(w, map[string]any{"installation": inst, "runtime": rt})
}

func (h *WorkflowHandler) edgeInstallProgress(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	_, inst, err := h.edgeAuthAndInstallation(r, id)
	if err != nil {
		switch err.Error() {
		case "missing authorization":
			jsonError(w, err.Error(), http.StatusUnauthorized)
		case "unauthorized":
			jsonError(w, err.Error(), http.StatusUnauthorized)
		default:
			jsonError(w, err.Error(), http.StatusNotFound)
		}
		return
	}
	_ = inst
	var body struct {
		Status   string `json:"status"`
		Progress int    `json:"progress"`
		Message  string `json:"message"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		jsonError(w, "bad request", http.StatusBadRequest)
		return
	}
	if err := h.workflowUC.EdgeUpdateInstallProgress(r.Context(), id, body.Status, body.Progress, body.Message, ""); err != nil {
		jsonError(w, "failed to update progress", http.StatusInternalServerError)
		return
	}
	h.publishInstallEvent(r.Context(), inst, hub.Event{Type: "progress", Status: body.Status, Progress: body.Progress, Message: body.Message})
	jsonOK(w, map[string]bool{"ok": true})
}

func (h *WorkflowHandler) edgeInstallComplete(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	_, inst, err := h.edgeAuthAndInstallation(r, id)
	if err != nil {
		jsonError(w, err.Error(), http.StatusUnauthorized)
		return
	}
	if err := h.workflowUC.EdgeUpdateInstallProgress(r.Context(), id, domain.InstallStatusReady, 100, "Installation complete", ""); err != nil {
		jsonError(w, "failed to update status", http.StatusInternalServerError)
		return
	}
	h.publishInstallEvent(r.Context(), inst, hub.Event{Type: "progress", Status: domain.InstallStatusReady, Progress: 100, Message: "Installation complete"})
	jsonOK(w, map[string]bool{"ok": true})
}

func (h *WorkflowHandler) edgeInstallFailed(w http.ResponseWriter, r *http.Request) {
	id := chi.URLParam(r, "id")
	_, inst, err := h.edgeAuthAndInstallation(r, id)
	if err != nil {
		jsonError(w, err.Error(), http.StatusUnauthorized)
		return
	}
	var body struct {
		Error string `json:"error"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		jsonError(w, "bad request", http.StatusBadRequest)
		return
	}
	if err := h.workflowUC.EdgeUpdateInstallProgress(r.Context(), id, domain.InstallStatusFailed, 0, "", body.Error); err != nil {
		jsonError(w, "failed to update status", http.StatusInternalServerError)
		return
	}
	h.publishInstallEvent(r.Context(), inst, hub.Event{Type: "failed", Status: domain.InstallStatusFailed, Error: body.Error})
	jsonOK(w, map[string]bool{"ok": true})
}

// publishInstallEvent fans a runtime install's progress out to every
// deployment on the same Edge waiting on that shared install — a runtime
// install is keyed by (runtime, edge), not by deployment, so one install can
// serve several deployments with identical locked packages at once.
func (h *WorkflowHandler) publishInstallEvent(ctx context.Context, inst *domain.WorkflowRuntimeInstallation, event hub.Event) {
	depIDs, err := h.workflowUC.ListDeploymentIDsByEdgeAndRuntime(ctx, inst.EdgeID, inst.RuntimeID)
	if err != nil {
		return
	}
	for _, depID := range depIDs {
		h.deployStatusHub.Publish(depID, event)
	}
}

// ── Admin: package registry handlers ─────────────────────────────────────────

type AdminPackageInput struct {
	Body struct {
		Name              string `json:"name"`
		DisplayName       string `json:"display_name,omitempty"`
		Description       string `json:"description,omitempty"`
		Allowed           *bool  `json:"allowed,omitempty"`
		VersionConstraint string `json:"version_constraint,omitempty"`
	}
}

type AdminPackageNameInput struct {
	PackageName string `path:"package_name"`
	Body        struct {
		DisplayName       string `json:"display_name,omitempty"`
		Description       string `json:"description,omitempty"`
		Allowed           *bool  `json:"allowed,omitempty"`
		VersionConstraint string `json:"version_constraint,omitempty"`
	}
}

type AdminPackageListOutput struct {
	Body struct {
		Data []domain.PythonPackage `json:"data"`
	}
}

type AdminPackageOutput struct {
	Body struct {
		Data *domain.PythonPackage `json:"data"`
	}
}

type AdminSettingsOutput struct {
	Body struct {
		Data *domain.PackageSettings `json:"data"`
	}
}

type AdminSettingsInput struct {
	Body domain.PackageSettings
}

func (h *WorkflowHandler) requireManagerClaims(claims *domain.TokenClaims) error {
	if !claims.IsAdmin {
		return huma.Error403Forbidden("requires admin role")
	}
	return nil
}

func (h *WorkflowHandler) adminListPackages(ctx context.Context, _ *struct{}) (*AdminPackageListOutput, error) {
	claims, _, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	if err := h.requireManagerClaims(claims); err != nil {
		return nil, err
	}
	pkgs, err := h.packageUC.ListPackages(ctx)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to list packages")
	}
	if pkgs == nil {
		pkgs = []domain.PythonPackage{}
	}
	out := &AdminPackageListOutput{}
	out.Body.Data = pkgs
	return out, nil
}

func (h *WorkflowHandler) adminUpsertPackage(ctx context.Context, input *AdminPackageInput) (*AdminPackageOutput, error) {
	claims, _, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	if err := h.requireManagerClaims(claims); err != nil {
		return nil, err
	}
	if input.Body.Name == "" {
		return nil, huma.Error422UnprocessableEntity("name is required")
	}
	allowed := true
	if input.Body.Allowed != nil {
		allowed = *input.Body.Allowed
	}
	pkg := &domain.PythonPackage{
		Name:              input.Body.Name,
		DisplayName:       input.Body.DisplayName,
		Description:       input.Body.Description,
		Allowed:           allowed,
		VersionConstraint: input.Body.VersionConstraint,
		AddedBy:           claims.UserID,
	}
	if err := h.packageUC.UpsertPackage(ctx, pkg); err != nil {
		return nil, huma.Error500InternalServerError("failed to save package")
	}
	h.refreshAllowlist(ctx)
	out := &AdminPackageOutput{}
	out.Body.Data = pkg
	return out, nil
}

func (h *WorkflowHandler) adminUpsertPackageByName(ctx context.Context, input *AdminPackageNameInput) (*AdminPackageOutput, error) {
	claims, _, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	if err := h.requireManagerClaims(claims); err != nil {
		return nil, err
	}
	existing, err := h.packageUC.GetPackage(ctx, input.PackageName)
	if err != nil && !errors.Is(err, packageuc.ErrNotFound) {
		return nil, huma.Error500InternalServerError("failed to get package")
	}
	pkg := &domain.PythonPackage{
		Name:    input.PackageName,
		AddedBy: claims.UserID,
		Allowed: true,
	}
	if existing != nil {
		pkg.DisplayName = existing.DisplayName
		pkg.Description = existing.Description
		pkg.Allowed = existing.Allowed
		pkg.VersionConstraint = existing.VersionConstraint
	}
	if input.Body.DisplayName != "" {
		pkg.DisplayName = input.Body.DisplayName
	}
	if input.Body.Description != "" {
		pkg.Description = input.Body.Description
	}
	if input.Body.Allowed != nil {
		pkg.Allowed = *input.Body.Allowed
	}
	if input.Body.VersionConstraint != "" {
		pkg.VersionConstraint = input.Body.VersionConstraint
	}
	if err := h.packageUC.UpsertPackage(ctx, pkg); err != nil {
		return nil, huma.Error500InternalServerError("failed to update package")
	}
	h.refreshAllowlist(ctx)
	out := &AdminPackageOutput{}
	out.Body.Data = pkg
	return out, nil
}

func (h *WorkflowHandler) adminDeletePackage(ctx context.Context, input *struct {
	PackageName string `path:"package_name"`
}) (*struct{}, error) {
	claims, _, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	if err := h.requireManagerClaims(claims); err != nil {
		return nil, err
	}
	if err := h.packageUC.DeletePackage(ctx, input.PackageName); err != nil {
		if errors.Is(err, packageuc.ErrNotFound) {
			return nil, huma.Error404NotFound("package not found")
		}
		return nil, huma.Error500InternalServerError("failed to delete package")
	}
	h.refreshAllowlist(ctx)
	return nil, nil
}

func (h *WorkflowHandler) adminGetSettings(ctx context.Context, _ *struct{}) (*AdminSettingsOutput, error) {
	claims, _, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	if err := h.requireManagerClaims(claims); err != nil {
		return nil, err
	}
	s, err := h.packageUC.GetSettings(ctx)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to get settings")
	}
	out := &AdminSettingsOutput{}
	out.Body.Data = s
	return out, nil
}

func (h *WorkflowHandler) adminUpdateSettings(ctx context.Context, input *AdminSettingsInput) (*AdminSettingsOutput, error) {
	claims, _, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	if err := h.requireManagerClaims(claims); err != nil {
		return nil, err
	}
	if err := h.packageUC.UpdateSettings(ctx, &input.Body, claims.UserID); err != nil {
		return nil, huma.Error500InternalServerError("failed to update settings")
	}
	s, _ := h.packageUC.GetSettings(ctx)
	out := &AdminSettingsOutput{}
	out.Body.Data = s
	return out, nil
}

// refreshAllowlist reloads the allowlist from DB into the in-memory cache.
func (h *WorkflowHandler) refreshAllowlist(ctx context.Context) {
	if al, err := h.packageUC.AllowlistMap(ctx); err == nil {
		h.allowlistMu.Lock()
		h.allowlist = al
		h.allowlistMu.Unlock()
	}
}

type AdminPackageFileListOutput struct {
	Body struct {
		Data []domain.PythonPackageFile `json:"data"`
	}
}

func (h *WorkflowHandler) adminListPackageFiles(ctx context.Context, input *struct {
	PackageName string `path:"package_name"`
}) (*AdminPackageFileListOutput, error) {
	claims, _, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	if err := h.requireManagerClaims(claims); err != nil {
		return nil, err
	}
	files, err := h.packageUC.ListPackageFiles(ctx, input.PackageName)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to list package files")
	}
	if files == nil {
		files = []domain.PythonPackageFile{}
	}
	out := &AdminPackageFileListOutput{}
	out.Body.Data = files
	return out, nil
}

func (h *WorkflowHandler) adminDeletePackageFile(ctx context.Context, input *struct {
	PackageName string `path:"package_name"`
	FileID      string `path:"file_id"`
}) (*struct{}, error) {
	claims, _, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	if err := h.requireManagerClaims(claims); err != nil {
		return nil, err
	}
	if err := h.packageUC.DeletePackageFile(ctx, input.FileID); err != nil {
		if errors.Is(err, packageuc.ErrNotFound) {
			return nil, huma.Error404NotFound("package file not found")
		}
		return nil, huma.Error500InternalServerError("failed to delete package file")
	}
	return nil, nil
}

type AdminFetchPackageInput struct {
	PackageName string `path:"package_name"`
	Body        struct {
		Version string `json:"version,omitempty"`
	}
}

func (h *WorkflowHandler) adminFetchPackageFromPyPI(ctx context.Context, input *AdminFetchPackageInput) (*AdminPackageFileListOutput, error) {
	claims, _, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	if err := h.requireManagerClaims(claims); err != nil {
		return nil, err
	}
	files, err := h.packageUC.FetchPackageFromPyPI(ctx, input.PackageName, input.Body.Version, claims.UserID)
	if err != nil {
		switch {
		case errors.Is(err, packageuc.ErrNotFound):
			return nil, huma.Error404NotFound("package not found")
		case errors.Is(err, packageuc.ErrPackageNotAllowed):
			return nil, huma.Error422UnprocessableEntity("package is not on the allowlist")
		case errors.Is(err, packageuc.ErrPyPIPackageNotFound):
			return nil, huma.Error404NotFound("package/version not found on PyPI")
		case errors.Is(err, packageuc.ErrNoWheelAvailable):
			return nil, huma.Error422UnprocessableEntity("no prebuilt wheel file available for this package/version — build/upload one manually")
		default:
			return nil, huma.Error502BadGateway("failed to fetch package from PyPI: " + err.Error())
		}
	}
	out := &AdminPackageFileListOutput{}
	for _, f := range files {
		out.Body.Data = append(out.Body.Data, *f)
	}
	return out, nil
}

// adminUploadPackageFile is a raw chi multipart route (huma isn't used for
// file bodies in this codebase — mirrors worker_handler.go's uploadArtifact)
// gated by the same global JWT-claims middleware every route shares
// (apimiddleware.Auth, applied via router.Use in cmd/api/main.go), so
// middleware.ClaimsFrom already has claims available here without a huma
// input struct to carry them.
func (h *WorkflowHandler) adminUploadPackageFile(w http.ResponseWriter, r *http.Request) {
	claims := middleware.ClaimsFrom(r.Context())
	if claims == nil {
		http.Error(w, `{"error":"unauthorized"}`, http.StatusUnauthorized)
		return
	}
	if !claims.IsAdmin {
		http.Error(w, `{"error":"requires admin role"}`, http.StatusForbidden)
		return
	}
	packageName := chi.URLParam(r, "package_name")

	cleanup, ok := parseLimitedMultipart(w, r, maxPackageUploadBytes)
	if !ok {
		return
	}
	defer cleanup()
	file, fh, err := r.FormFile("file")
	if err != nil {
		http.Error(w, `{"error":"no file"}`, http.StatusBadRequest)
		return
	}
	defer file.Close()

	data, err := io.ReadAll(file)
	if err != nil {
		http.Error(w, `{"error":"read failed"}`, http.StatusInternalServerError)
		return
	}

	f, err := h.packageUC.UploadPackageFile(r.Context(), packageName, fh.Filename, data, claims.UserID)
	if err != nil {
		switch {
		case errors.Is(err, packageuc.ErrNotFound):
			http.Error(w, `{"error":"package not found"}`, http.StatusNotFound)
		case errors.Is(err, packageuc.ErrPackageNotAllowed):
			http.Error(w, `{"error":"package is not on the allowlist"}`, http.StatusUnprocessableEntity)
		default:
			http.Error(w, `{"error":"upload failed"}`, http.StatusInternalServerError)
		}
		return
	}
	jsonOK(w, map[string]any{"data": f})
}

// pipSimpleIndex serves the PEP 503 simple-index root page: one link per
// package name that has at least one admin-uploaded file. Deliberately
// unauthenticated — see the plan this feature shipped from: packages are
// non-secret and admin-curated, and `pip install --index-url` has no
// mechanism to attach a bearer token (pip is a separate process edge-agent
// shells out to, not an HTTP call edge-agent's own Client makes). Only curated
// package records under packages/ may receive signed links. Model and evidence
// downloads retain their separate authorization checks. An Edge with no public
// internet still reaches ai-service over its local network for
// heartbeat/deployments — this is a new path on the same already-reachable
// host, not new exposure.
func (h *WorkflowHandler) pipSimpleIndex(w http.ResponseWriter, r *http.Request) {
	names, err := h.packageUC.ListPackagesWithFiles(r.Context())
	if err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	fmt.Fprint(w, "<!DOCTYPE html><html><body>\n")
	for _, name := range names {
		esc := html.EscapeString(name)
		fmt.Fprintf(w, `<a href="%s/">%s</a><br>`+"\n", esc, esc)
	}
	fmt.Fprint(w, "</body></html>\n")
}

// pipSimplePackage serves the PEP 503 per-package page: one link per
// uploaded file, pointing at a short-lived signed URL in the private bucket.
// The #sha256=... fragment is PEP 503's optional integrity hash, which pip
// verifies automatically when present.
func (h *WorkflowHandler) pipSimplePackage(w http.ResponseWriter, r *http.Request) {
	packageName := chi.URLParam(r, "package_name")
	files, err := h.packageUC.ListPackageFiles(r.Context(), packageName)
	if err != nil {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	var page strings.Builder
	fmt.Fprint(&page, "<!DOCTYPE html><html><body>\n")
	for _, f := range files {
		if !strings.HasPrefix(f.StorageKey, "packages/") {
			http.Error(w, "invalid package artifact", http.StatusInternalServerError)
			return
		}
		url, err := h.storage.PresignedGetURL(r.Context(), h.bucket, f.StorageKey, artifactURLTTL)
		if err != nil {
			http.Error(w, "cannot sign package download", http.StatusInternalServerError)
			return
		}
		fmt.Fprintf(&page, `<a href="%s#sha256=%s">%s</a><br>`+"\n",
			html.EscapeString(url), html.EscapeString(f.SHA256), html.EscapeString(f.Filename))
	}
	fmt.Fprint(&page, "</body></html>\n")
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	fmt.Fprint(w, page.String())
}

// ── Draft package helpers ─────────────────────────────────────────────────────

// parseDraftPackages extracts the packages array from a workflow draft JSON.
func parseDraftPackages(draftJSON []byte) []domain.RuntimePackage {
	if len(draftJSON) == 0 {
		return []domain.RuntimePackage{}
	}
	var def struct {
		Runtime struct {
			Packages []domain.RuntimePackage `json:"packages"`
		} `json:"runtime"`
	}
	if err := json.Unmarshal(draftJSON, &def); err != nil {
		return []domain.RuntimePackage{}
	}
	if def.Runtime.Packages == nil {
		return []domain.RuntimePackage{}
	}
	return def.Runtime.Packages
}

// setDraftPackage adds or replaces a package (matched by PEP-503 normalized name)
// in the draft JSON runtime.packages array.
func setDraftPackage(draftJSON []byte, pkg domain.RuntimePackage) ([]byte, error) {
	if len(draftJSON) == 0 {
		draftJSON = []byte("{}")
	}
	var draft map[string]json.RawMessage
	if err := json.Unmarshal(draftJSON, &draft); err != nil {
		return nil, err
	}
	var runtime map[string]json.RawMessage
	if rb, ok := draft["runtime"]; ok {
		json.Unmarshal(rb, &runtime)
	}
	if runtime == nil {
		runtime = map[string]json.RawMessage{}
	}
	var pkgs []domain.RuntimePackage
	if pb, ok := runtime["packages"]; ok {
		json.Unmarshal(pb, &pkgs)
	}
	target := normName(pkg.Name)
	found := false
	for i, p := range pkgs {
		if normName(p.Name) == target {
			pkgs[i] = pkg
			found = true
			break
		}
	}
	if !found {
		pkgs = append(pkgs, pkg)
	}
	pb, err := json.Marshal(pkgs)
	if err != nil {
		return nil, err
	}
	runtime["packages"] = pb
	rb, err := json.Marshal(runtime)
	if err != nil {
		return nil, err
	}
	draft["runtime"] = rb
	return json.Marshal(draft)
}

// removeDraftPackage removes a package (by normalized name) from the draft JSON.
func removeDraftPackage(draftJSON []byte, packageName string) ([]byte, error) {
	if len(draftJSON) == 0 {
		return []byte("{}"), nil
	}
	var draft map[string]json.RawMessage
	if err := json.Unmarshal(draftJSON, &draft); err != nil {
		return nil, err
	}
	var runtime map[string]json.RawMessage
	if rb, ok := draft["runtime"]; ok {
		json.Unmarshal(rb, &runtime)
	}
	if runtime == nil {
		return draftJSON, nil
	}
	var pkgs []domain.RuntimePackage
	if pb, ok := runtime["packages"]; ok {
		json.Unmarshal(pb, &pkgs)
	}
	target := normName(packageName)
	filtered := make([]domain.RuntimePackage, 0, len(pkgs))
	for _, p := range pkgs {
		if normName(p.Name) != target {
			filtered = append(filtered, p)
		}
	}
	pb, err := json.Marshal(filtered)
	if err != nil {
		return nil, err
	}
	runtime["packages"] = pb
	rb, err := json.Marshal(runtime)
	if err != nil {
		return nil, err
	}
	draft["runtime"] = rb
	return json.Marshal(draft)
}

// ── Session handlers ──────────────────────────────────────────────────────────

func (h *WorkflowHandler) createSession(ctx context.Context, input *CreateSessionInput) (*SessionOutput, error) {
	claims, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	p, w, err := h.resolveWorkflow(ctx, input.ProjectKey, input.WorkflowKey, caller)
	if err != nil {
		return nil, err
	}
	if err := h.projectUC.Authorize(ctx, p.ID, caller, domain.ProjectActionUpdate); err != nil {
		return nil, huma.Error403Forbidden("access denied")
	}
	definitionJSON := input.Body.DefinitionJSON
	if len(definitionJSON) == 0 {
		definitionJSON = w.DraftJSON
	}
	definitionJSON = backfillNodeToolKeys(definitionJSON)
	if securityErrors := validateDraftSecrets(definitionJSON); len(securityErrors) > 0 {
		return nil, huma.Error422UnprocessableEntity("session definition contains plaintext credentials")
	}
	validation := validateWorkflowGraph(definitionJSON)
	if !validation.Valid {
		detail, _ := json.Marshal(validation.Errors)
		return nil, huma.Error422UnprocessableEntity("session definition is invalid: " + string(detail))
	}
	s, err := h.workflowUC.CreateSession(ctx, w.ID, claims.UserID, definitionJSON)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to create session")
	}
	out := &SessionOutput{}
	out.Body.Data = s
	return out, nil
}

// authorizeRuntimeSession resolves the session through its Workflow before
// returning it. Session IDs are globally addressable UUIDs, so authentication
// alone is insufficient: every read or mutation must still enforce the owning
// project's permission boundary.
func (h *WorkflowHandler) authorizeRuntimeSession(ctx context.Context, sessionID string, caller projectuc.Caller, action string) (*domain.WorkflowRuntimeSession, error) {
	s, err := h.workflowUC.GetSession(ctx, sessionID)
	if err != nil {
		if errors.Is(err, workflowuc.ErrNotFound) {
			return nil, huma.Error404NotFound("session not found")
		}
		return nil, huma.Error500InternalServerError("failed to get session")
	}
	w, err := h.workflowUC.GetWorkflowByID(ctx, s.WorkflowID)
	if err != nil {
		return nil, huma.Error404NotFound("session not found")
	}
	if err := h.projectUC.Authorize(ctx, w.ProjectID, caller, action); err != nil {
		return nil, huma.Error403Forbidden("access denied")
	}
	return s, nil
}

func (h *WorkflowHandler) getSession(ctx context.Context, input *SessionIDInput) (*SessionOutput, error) {
	_, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	s, authErr := h.authorizeRuntimeSession(ctx, input.SessionID, caller, domain.ProjectActionRead)
	if authErr != nil {
		return nil, authErr
	}
	out := &SessionOutput{}
	out.Body.Data = s
	return out, nil
}

func (h *WorkflowHandler) stopSession(ctx context.Context, input *SessionIDInput) (*struct{}, error) {
	_, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	if _, authErr := h.authorizeRuntimeSession(ctx, input.SessionID, caller, domain.ProjectActionUpdate); authErr != nil {
		return nil, authErr
	}
	if err := h.workflowUC.StopSession(ctx, input.SessionID); err != nil {
		return nil, huma.Error500InternalServerError("failed to stop session")
	}
	return nil, nil
}

func (h *WorkflowHandler) executeBlock(ctx context.Context, input *ExecuteInput) (*ExecutionOutput, error) {
	claims, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	s, authErr := h.authorizeRuntimeSession(ctx, input.SessionID, caller, domain.ProjectActionUpdate)
	if authErr != nil {
		return nil, authErr
	}
	if s.Status == domain.SessionStatusStopped || s.Status == domain.SessionStatusStopping ||
		s.Status == domain.SessionStatusFailed || s.Status == domain.SessionStatusExpired {
		return nil, huma.Error409Conflict("session is not active")
	}
	if input.Body.ExecutionType != "block" && input.Body.ExecutionType != "run_all" {
		return nil, huma.Error422UnprocessableEntity("execution_type must be block or run_all")
	}
	if input.Body.ExecutionType == "block" && input.Body.BlockID == "" {
		return nil, huma.Error422UnprocessableEntity("block_id is required for block execution")
	}
	var blockID *string
	if input.Body.BlockID != "" {
		blockID = &input.Body.BlockID
	}
	e, err := h.workflowUC.CreateExecution(ctx, workflowuc.CreateExecutionParams{
		SessionID:     &input.SessionID,
		WorkflowID:    s.WorkflowID,
		ExecutionType: input.Body.ExecutionType,
		BlockID:       blockID,
		StartedBy:     claims.UserID,
	})
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to create execution")
	}
	out := &ExecutionOutput{}
	out.Body.Data = e
	return out, nil
}

// ── Deployment handlers ───────────────────────────────────────────────────────

func (h *WorkflowHandler) createDeployment(ctx context.Context, input *CreateDeploymentInput) (*DeploymentOutput, error) {
	claims, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	p, err := h.projectUC.GetByKey(ctx, input.ProjectKey, caller)
	if err != nil {
		return nil, projectErr(err)
	}
	if err := h.projectUC.Authorize(ctx, p.ID, caller, domain.ProjectActionUpdate); err != nil {
		return nil, huma.Error403Forbidden("access denied")
	}
	version, err := h.workflowUC.GetWorkflowVersionByID(ctx, input.Body.WorkflowVersionID)
	if err != nil {
		return nil, huma.Error404NotFound("workflow version not found")
	}
	workflow, err := h.workflowUC.GetWorkflowByID(ctx, version.WorkflowID)
	if err != nil || workflow.ProjectID != p.ID {
		return nil, huma.Error404NotFound("workflow version not found")
	}
	edgeID, err := resolveDeploymentEdge(workflow.EdgeID, input.Body.EdgeID)
	if err != nil {
		return nil, huma.Error422UnprocessableEntity(err.Error())
	}
	edge, err := h.edgeUC.GetByID(ctx, edgeID)
	if err != nil || edge == nil || edge.AssignedProjectID() != p.ID {
		return nil, huma.Error404NotFound("edge not found")
	}
	// The workflow version was already validated against the graph rules in
	// force when it was published, and published versions are immutable. Do
	// not re-gate a deployment on the *current* rule set — a rule promoted to
	// an error since publish (e.g. unconnected_tool for deepstream) would make
	// an existing, running version undeployable with no way to fix it. Log for
	// visibility only; the deploy-specific checks below still hard-fail.
	if graphResult := validateWorkflowGraph(version.DefinitionJSON); !graphResult.Valid {
		errDetail, _ := json.Marshal(graphResult.Errors)
		log.Printf("createDeployment: published workflow version %s no longer passes current graph validation (deploying anyway): %s",
			input.Body.WorkflowVersionID, string(errDetail))
	}
	if err := validateDeploymentCameraTarget(version.DefinitionJSON, edgeID); err != nil {
		return nil, huma.Error422UnprocessableEntity(err.Error())
	}
	if err := h.validateDeploymentModels(ctx, p.ID, version.DefinitionJSON); err != nil {
		return nil, huma.Error422UnprocessableEntity(err.Error())
	}
	secretValues, err := workflowuc.ParseSecretValues(input.Body.SecretBindings)
	if err != nil {
		return nil, huma.Error422UnprocessableEntity(err.Error())
	}
	secretRefs, err := workflowuc.SecretReferences(version.DefinitionJSON)
	if err != nil {
		return nil, huma.Error422UnprocessableEntity("workflow definition is invalid")
	}
	if err := workflowuc.ValidateSecretValues(secretRefs, secretValues); err != nil {
		return nil, huma.Error422UnprocessableEntity(err.Error())
	}
	if message := deploymentFeatureProblem(edge, version.DefinitionJSON, secretRefs); message != "" {
		return nil, huma.Error422UnprocessableEntity(message)
	}
	var modelVerID *string
	if input.Body.ModelVersionID != "" {
		modelVerID = &input.Body.ModelVersionID
	}
	d, err := h.workflowUC.CreateDeployment(ctx, workflowuc.CreateDeploymentParams{
		ProjectID:         p.ID,
		WorkflowVersionID: input.Body.WorkflowVersionID,
		EdgeID:            edgeID,
		ModelVersionID:    modelVerID,
		ConfigOverrides:   nestParameterValues(input.Body.ParameterValues),
		SecretValues:      secretValues,
		CreatedBy:         claims.UserID,
	})
	if errors.Is(err, workflowuc.ErrSecretsUnavailable) {
		return nil, huma.Error503ServiceUnavailable("secret bindings are not enabled on this server (WORKFLOW_SECRET_KEY is not configured)")
	}
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to create deployment")
	}
	out := &DeploymentOutput{}
	out.Body.Data = d
	return out, nil
}

func (h *WorkflowHandler) validateDeploymentModels(ctx context.Context, projectID string, definition json.RawMessage) error {
	var graph graphDef
	if err := json.Unmarshal(definition, &graph); err != nil {
		return errors.New("workflow definition is invalid")
	}
	for _, node := range graph.Nodes {
		if graphNodeType(node.Type, node.Data.ToolType) != "model" {
			continue
		}
		task, _ := node.Data.Config["task"].(string)
		if task == "" {
			task = "detect"
		}
		modelKey, _ := node.Data.Config["model_key"].(string)
		modelVersion, err := h.modelUC.ResolveWorkflowModel(ctx, projectID, task, modelKey)
		switch {
		case errors.Is(err, modeluc.ErrBuiltinModelKey):
			// Built-in model names are resolved by the Edge runtime.
			continue
		case errors.Is(err, modeluc.ErrNoProjectModels), errors.Is(err, modeluc.ErrNoCompatibleModel):
			return fmt.Errorf("model node %q has no compatible project model", node.Data.ToolKey)
		case err != nil && modelKey == "":
			return errors.New("failed to resolve project models")
		case err != nil:
			return fmt.Errorf("model node %q references an unavailable project model", node.Data.ToolKey)
		}
		if err := validateModelOutputMetadata(task, modelVersion.OutputMetadata, false); err != nil {
			if modelKey == "" {
				return fmt.Errorf("model node %q: latest model metadata is invalid: %w", node.Data.ToolKey, err)
			}
			return fmt.Errorf("model node %q: %w", node.Data.ToolKey, err)
		}
	}
	return nil
}

// deploymentFeatureProblem returns why the target Edge cannot run this
// Workflow version, or "" when it reports every capability the version needs.
// Old Edges must be refused here: they would run the version without the
// feature and never say so (docs/compatibility.md rule 4).
func deploymentFeatureProblem(edge *domain.Edge, definition []byte, secretRefs []string) string {
	name := ""
	if edge != nil {
		name = edge.Name
	}
	if len(secretRefs) > 0 && !edgeHasFeature(edge, workflowuc.EdgeFeatureSecretBindings) {
		return fmt.Sprintf("Edge %q does not report %s; upgrade its edge-agent before deploying a Workflow that uses secret bindings",
			name, workflowuc.EdgeFeatureSecretBindings)
	}
	usesMeasure, err := workflowuc.UsesImageMeasure(definition)
	if err != nil {
		return "workflow definition is invalid"
	}
	if usesMeasure && !edgeHasFeature(edge, workflowuc.EdgeFeatureImageMeasure) {
		return fmt.Sprintf("Edge %q does not report %s; upgrade its edge-agent and native runtime before deploying a Workflow with an Image Measure node",
			name, workflowuc.EdgeFeatureImageMeasure)
	}
	return ""
}

// edgeHasFeature reports whether the Edge's latest heartbeat listed feature
// under capabilities.features. Absence (including an older agent that sends
// no features) means unsupported — see docs/compatibility.md.
func edgeHasFeature(edge *domain.Edge, feature string) bool {
	if edge == nil || edge.LastHeartbeatMeta == nil {
		return false
	}
	var meta struct {
		Capabilities struct {
			Features []string `json:"features"`
		} `json:"capabilities"`
	}
	if json.Unmarshal(*edge.LastHeartbeatMeta, &meta) != nil {
		return false
	}
	for _, f := range meta.Capabilities.Features {
		if f == feature {
			return true
		}
	}
	return false
}

func validateDeploymentCameraTarget(definition json.RawMessage, edgeID string) error {
	var graph graphDef
	if err := json.Unmarshal(definition, &graph); err != nil {
		return errors.New("workflow definition is invalid")
	}
	for _, node := range graph.Nodes {
		if graphNodeType(node.Type, node.Data.ToolType) != "camera" {
			continue
		}
		mode, _ := node.Data.Config["connection_mode"].(string)
		if mode == "direct_rtsp" {
			return fmt.Errorf("camera node %q must use an Edge camera", node.Data.ToolKey)
		}
		configuredEdgeID, _ := node.Data.Config["edge_id"].(string)
		if configuredEdgeID == "" || configuredEdgeID != edgeID {
			return fmt.Errorf("camera node %q is assigned to a different Edge", node.Data.ToolKey)
		}
		cameraKey, _ := node.Data.Config["camera_key"].(string)
		if cameraKey == "" {
			return fmt.Errorf("camera node %q has no camera binding", node.Data.ToolKey)
		}
	}
	return nil
}

func (h *WorkflowHandler) listDeployments(ctx context.Context, input *WorkflowProjectInput) (*ListDeploymentsOutput, error) {
	_, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	p, err := h.projectUC.GetByKey(ctx, input.ProjectKey, caller)
	if err != nil {
		return nil, projectErr(err)
	}
	list, err := h.workflowUC.ListDeployments(ctx, p.ID)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to list deployments")
	}
	if list == nil {
		list = []domain.WorkflowDeployment{}
	}
	out := &ListDeploymentsOutput{}
	out.Body.Data = list
	return out, nil
}

func (h *WorkflowHandler) upgradeDeployment(ctx context.Context, input *DeploymentIDInput) (*DeploymentOutput, error) {
	_, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	p, err := h.projectUC.GetByKey(ctx, input.ProjectKey, caller)
	if err != nil {
		return nil, projectErr(err)
	}
	if err := h.projectUC.Authorize(ctx, p.ID, caller, domain.ProjectActionUpdate); err != nil {
		return nil, huma.Error403Forbidden("access denied")
	}
	d, err := h.workflowUC.GetDeployment(ctx, input.DeploymentID)
	if err != nil {
		if errors.Is(err, workflowuc.ErrNotFound) {
			return nil, huma.Error404NotFound("deployment not found")
		}
		return nil, huma.Error500InternalServerError("failed to get deployment")
	}
	newRev, err := h.workflowUC.UpgradeDeployment(ctx, d.ID)
	if err != nil {
		return nil, huma.Error500InternalServerError("failed to upgrade deployment")
	}
	d.DesiredRevision = newRev
	out := &DeploymentOutput{}
	out.Body.Data = d
	return out, nil
}

func (h *WorkflowHandler) startDeployment(ctx context.Context, input *DeploymentIDInput) (*struct{}, error) {
	return h.changeDeploymentStatus(ctx, input, domain.DeployStatusPending)
}

func (h *WorkflowHandler) stopDeployment(ctx context.Context, input *DeploymentIDInput) (*struct{}, error) {
	return h.changeDeploymentStatus(ctx, input, domain.DeployStatusStopped)
}

func (h *WorkflowHandler) removeDeployment(ctx context.Context, input *DeploymentIDInput) (*struct{}, error) {
	_, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	p, err := h.projectUC.GetByKey(ctx, input.ProjectKey, caller)
	if err != nil {
		return nil, projectErr(err)
	}
	if err := h.projectUC.Authorize(ctx, p.ID, caller, domain.ProjectActionUpdate); err != nil {
		return nil, huma.Error403Forbidden("access denied")
	}
	if err := h.workflowUC.RemoveDeployment(ctx, input.DeploymentID); err != nil {
		return nil, huma.Error500InternalServerError("failed to remove deployment")
	}
	return nil, nil
}

func (h *WorkflowHandler) changeDeploymentStatus(ctx context.Context, input *DeploymentIDInput, status string) (*struct{}, error) {
	_, caller, err := h.callerFromCtx(ctx)
	if err != nil {
		return nil, err
	}
	p, err := h.projectUC.GetByKey(ctx, input.ProjectKey, caller)
	if err != nil {
		return nil, projectErr(err)
	}
	if err := h.projectUC.Authorize(ctx, p.ID, caller, domain.ProjectActionUpdate); err != nil {
		return nil, huma.Error403Forbidden("access denied")
	}
	if err := h.workflowUC.UpdateDeploymentStatus(ctx, input.DeploymentID, status, nil, nil, nil); err != nil {
		return nil, huma.Error500InternalServerError("failed to update deployment status")
	}
	return nil, nil
}
