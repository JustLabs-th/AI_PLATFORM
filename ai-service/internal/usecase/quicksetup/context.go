package quicksetup

import (
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"unicode/utf8"
)

// LogicContext is everything main(event) can rely on for one Workflow, derived
// from its Node Setup and the model versions the Edge will actually run. It is
// the single source for the generation prompt, the contract check, the dry-run
// and the editor's "what the generator sees" panel, so they cannot disagree.
// It never carries secrets: no RTSP URLs, HTTP base URLs, headers or
// credentials are copied out of node config.
type LogicContext struct {
	EventKinds []EventKind         `json:"event_kinds"`
	Cameras    []CameraCapability  `json:"cameras"`
	Models     []ModelCapability   `json:"models"`
	Measures   []MeasureCapability `json:"measures"`
	Events     []EventCapability   `json:"events"`
	Tools      []ToolCapability    `json:"tools"`
	Warnings   []string            `json:"warnings"`
}

type EventKind struct {
	Name        string   `json:"name"`
	Description string   `json:"description"`
	Fields      []string `json:"fields"`
}

type CameraCapability struct {
	NodeKey   string           `json:"node_key"`
	CameraKey string           `json:"camera_key,omitempty"`
	Zones     []ZoneCapability `json:"zones"`
}

type ZoneCapability struct {
	ID          string  `json:"id"`
	Name        string  `json:"name"`
	TriggerMode string  `json:"trigger_mode"`
	MinDwellSec float64 `json:"min_dwell_sec"`
}

type ModelCapability struct {
	NodeKey        string   `json:"node_key"`
	Stage          string   `json:"stage"`
	Task           string   `json:"task"`
	Tracking       bool     `json:"tracking"`
	TriggerModel   string   `json:"trigger_model,omitempty"`
	TriggerClasses []string `json:"trigger_classes,omitempty"`
	ModelName      string   `json:"model_name,omitempty"`
	ModelVersion   int      `json:"model_version,omitempty"`
	Pinned         bool     `json:"pinned"`
	Resolved       bool     `json:"resolved"`
	ClassNames     []string `json:"class_names"`
	KeypointCount  int      `json:"keypoint_count,omitempty"`
}

// MeasureCapability is one Image Measure node (ADR 009). Its result reaches
// main(event) as event.measurements["<node_key>"] on the frame events of its
// reference model.
type MeasureCapability struct {
	NodeKey        string `json:"node_key"`
	Operation      string `json:"operation"`
	ReferenceModel string `json:"reference_model"`
	CenterMode     string `json:"center_mode"`
	GroupCount     int    `json:"group_count,omitempty"`
	ScaleMethod    string `json:"scale_method"`
	// ScaleEntered is false while the selected scale input is still empty,
	// so distance_mm is always null until someone measures the line.
	ScaleEntered bool `json:"scale_entered"`
	EveryNFrames int  `json:"every_n_frames"`
}

type EventCapability struct {
	NodeKey       string         `json:"node_key"`
	EventType     string         `json:"event_type"`
	PayloadFields []PayloadField `json:"payload_fields"`
}

type PayloadField struct {
	Name     string `json:"name"`
	Type     string `json:"type,omitempty"`
	Required bool   `json:"required"`
}

type ToolCapability struct {
	NodeKey   string   `json:"node_key"`
	ToolType  string   `json:"tool_type"`
	Functions []string `json:"functions"`
}

// Event kinds and their fields mirror the Edge native runtime exactly
// (edge-agent/deepstream-runtime inference_pose.ipp: emit_primary_metadata,
// emit_pose_metadata, emit_zone_event); occurred_at is added by the agent.
const (
	eventKindFrame = "frame"
	eventKindPose  = "pose_frame"
	eventKindZone  = "zone_transition"
)

var (
	frameEventFields = []string{"camera_key", "frame_num", "frame_pts_ns", "occurred_at", "models"}
	zoneEventFields  = []string{"camera_key", "track_id", "class_id", "class_name", "confidence",
		"zone_id", "zone_name", "inside", "transition", "bbox", "occurred_at"}
	objectFields   = []string{"track_id", "class_id", "class_name", "confidence", "bbox"}
	personFields   = []string{"confidence", "bbox", "zones", "keypoints"}
	keypointFields = []string{"index", "x", "y", "confidence"}
	// measurementFields mirror add_measurements_json in the Edge runtime
	// (deepstream-runtime measure_node.ipp).
	measurementFields = []string{"op", "found", "reason", "distance_mm", "distance_px", "line_x", "line_y",
		"line_angle_deg", "reference_x", "reference_y", "object_count", "confidence", "elapsed_ms", "groups"}
	measureGroupFields = []string{"index", "distance_mm", "distance_px", "reference_x", "reference_y", "object_count"}
	transitions        = []string{"entered", "exited"}
)

// metadataToolFunctions lists the tool APIs main(event) may call, keyed by
// tool type, with signatures matching edge-agent/python_tools/tools.py.
// Camera/model/event tools are absent on purpose: DeepStream already did that
// work, and the Event node is written by returning EventLog.
var metadataToolFunctions = map[string][]string{
	"variables": {
		`tools.variables.get("%s", name, default=None)`,
		`tools.variables.set("%s", name, value)`,
		`tools.variables.exists("%s", name)`,
	},
	"http": {
		`tools.http.get("%s", "/path")`,
		`tools.http.post("%s", "/path", json={...})`,
	},
	"mqtt": {
		`tools.mqtt.publish("%s", "topic", payload)`,
	},
	"plc": {
		`tools.plc.read_words("%s", "D100", count)`,
		`tools.plc.write_words("%s", "D100", [int, ...])`,
		`tools.plc.read_bits("%s", "M100", count)`,
		`tools.plc.write_bits("%s", "M100", [bool, ...])`,
	},
}

var metadataToolFunctionNames = map[string][]string{
	"variables": {"get", "set", "exists"},
	"http":      {"get", "post"},
	"mqtt":      {"publish"},
	"plc":       {"read_words", "write_words", "read_bits", "write_bits"},
}

// logsFunctions need no node: tools.logs is always present on the Edge.
var logsFunctions = []string{"info", "warning", "error"}

var notCallableFromLogic = map[string]string{
	"database": "Database",
	"storage":  "Storage",
	"timer":    "Timer",
}

type draftNodes struct {
	Nodes []struct {
		ID   string `json:"id"`
		Type string `json:"type"`
		Data struct {
			Kind     string         `json:"kind"`
			ToolType string         `json:"toolType"`
			NodeKey  string         `json:"nodeKey"`
			ToolKey  string         `json:"tool_key"`
			Config   map[string]any `json:"config"`
		} `json:"data"`
	} `json:"nodes"`
}

// BuildLogicContext derives the LogicContext for a Workflow draft. models may
// be nil, in which case class names are reported as unknown.
func BuildLogicContext(ctx context.Context, projectID string, draft json.RawMessage, models ModelResolver) (LogicContext, error) {
	var parsed draftNodes
	if err := json.Unmarshal(draft, &parsed); err != nil {
		return LogicContext{}, fmt.Errorf("parse workflow definition: %w", err)
	}
	lc := LogicContext{
		Cameras: []CameraCapability{}, Models: []ModelCapability{}, Measures: []MeasureCapability{}, Events: []EventCapability{},
		Tools: []ToolCapability{}, Warnings: []string{},
	}
	for _, node := range parsed.Nodes {
		toolType := node.Data.ToolType
		if toolType == "" && node.Type != "tool" && node.Type != "main" {
			toolType = node.Type
		}
		if toolType == "" || toolType == "main" || node.Data.Kind == "main" {
			continue
		}
		nodeKey := firstNonEmpty(node.Data.NodeKey, node.Data.ToolKey, node.ID)
		config := node.Data.Config
		switch toolType {
		case "camera":
			lc.Cameras = append(lc.Cameras, cameraCapability(nodeKey, config))
		case "model":
			lc.Models = append(lc.Models, modelCapability(ctx, projectID, nodeKey, config, models, &lc.Warnings))
		case "event":
			lc.Events = append(lc.Events, eventCapability(nodeKey, config))
		case "measure":
			lc.Measures = append(lc.Measures, measureCapability(nodeKey, config))
		default:
			if signatures, ok := metadataToolFunctions[toolType]; ok {
				functions := make([]string, len(signatures))
				for i, signature := range signatures {
					functions[i] = fmt.Sprintf(signature, nodeKey)
				}
				lc.Tools = append(lc.Tools, ToolCapability{NodeKey: nodeKey, ToolType: toolType, Functions: functions})
			} else if label, ok := notCallableFromLogic[toolType]; ok {
				lc.Warnings = append(lc.Warnings, fmt.Sprintf("%s node %q cannot be called from main(event); generated logic will not use it.", label, nodeKey))
			}
		}
	}
	for _, measure := range lc.Measures {
		if model := lc.model(measure.ReferenceModel); model == nil || !measurable(*model) {
			lc.Warnings = append(lc.Warnings, fmt.Sprintf("Image Measure %q references %q, which is not the primary detect model or a secondary pose model, so it never produces measurements.", measure.NodeKey, measure.ReferenceModel))
		}
	}
	lc.EventKinds = eventKinds(lc)
	if len(lc.EventKinds) == 0 {
		lc.Warnings = append(lc.Warnings, "No primary detection model and no camera zone are configured, so main(event) will never receive an event.")
	}
	if len(lc.Events) == 0 {
		lc.Warnings = append(lc.Warnings, "No Event Output node is configured, so returned EventLogs cannot be recorded.")
	}
	return lc, nil
}

func cameraCapability(nodeKey string, config map[string]any) CameraCapability {
	camera := CameraCapability{NodeKey: nodeKey, CameraKey: stringValue(config["camera_key"]), Zones: []ZoneCapability{}}
	rawZones, _ := config["zones"].([]any)
	for _, raw := range rawZones {
		zone, ok := raw.(map[string]any)
		if !ok {
			continue
		}
		name := strings.TrimSpace(stringValue(zone["name"]))
		id := strings.TrimSpace(stringValue(zone["id"]))
		if name == "" && id == "" {
			continue
		}
		trigger := stringValue(zone["trigger_mode"])
		if trigger == "" {
			trigger = "entry"
		}
		dwell, _ := zone["min_dwell_sec"].(float64)
		camera.Zones = append(camera.Zones, ZoneCapability{ID: firstNonEmpty(id, name), Name: firstNonEmpty(name, id), TriggerMode: trigger, MinDwellSec: dwell})
	}
	return camera
}

func modelCapability(ctx context.Context, projectID, nodeKey string, config map[string]any, models ModelResolver, warnings *[]string) ModelCapability {
	model := ModelCapability{
		NodeKey:        nodeKey,
		Stage:          firstNonEmpty(stringValue(config["stage"]), "primary"),
		Task:           firstNonEmpty(stringValue(config["task"]), "detect"),
		Tracking:       boolValue(config["track"]),
		TriggerModel:   stringValue(config["trigger_model"]),
		TriggerClasses: stringList(config["trigger_classes"]),
		ClassNames:     []string{},
	}
	modelKey := stringValue(config["model_key"])
	model.Pinned = modelKey != ""
	if models == nil {
		*warnings = append(*warnings, fmt.Sprintf("Model %q: model versions could not be looked up, so its class names are unknown.", nodeKey))
		return model
	}
	version, err := models.ResolveWorkflowModel(ctx, projectID, model.Task, modelKey)
	if err != nil || version == nil {
		*warnings = append(*warnings, fmt.Sprintf("Model %q: %s, so its class names are unknown.", nodeKey, resolveFailure(err)))
		return model
	}
	var metadata struct {
		ClassNames    []string `json:"class_names"`
		KeypointCount int      `json:"keypoint_count"`
	}
	if len(version.OutputMetadata) > 0 {
		_ = json.Unmarshal(version.OutputMetadata, &metadata)
	}
	model.Resolved = true
	model.ModelVersion = version.VersionNum
	if version.Name != nil {
		model.ModelName = *version.Name
	}
	for _, name := range metadata.ClassNames {
		if name = strings.TrimSpace(name); name != "" {
			model.ClassNames = append(model.ClassNames, name)
		}
	}
	model.KeypointCount = metadata.KeypointCount
	if model.Task == "detect" && len(model.ClassNames) == 0 {
		*warnings = append(*warnings, fmt.Sprintf("Model %q: version %d has no class metadata.", nodeKey, version.VersionNum))
	}
	return model
}

func resolveFailure(err error) string {
	if err == nil {
		return "no model version was found"
	}
	// The model usecase's sentinel messages are safe to show; anything else is
	// an infrastructure error that must not leak into the prompt.
	if msg := err.Error(); strings.HasPrefix(msg, "model") || strings.HasPrefix(msg, "no ") {
		return msg
	}
	return "the model version could not be resolved"
}

func eventCapability(nodeKey string, config map[string]any) EventCapability {
	event := EventCapability{NodeKey: nodeKey, EventType: stringValue(config["event_type"]), PayloadFields: []PayloadField{}}
	schema, _ := config["output_schema"].(map[string]any)
	properties, _ := schema["properties"].(map[string]any)
	required := map[string]bool{}
	for _, name := range stringList(schema["required"]) {
		required[name] = true
	}
	names := make([]string, 0, len(properties))
	for name := range properties {
		names = append(names, name)
	}
	sort.Strings(names)
	for _, name := range names {
		property, _ := properties[name].(map[string]any)
		event.PayloadFields = append(event.PayloadFields, PayloadField{Name: name, Type: stringValue(property["type"]), Required: required[name]})
	}
	return event
}

func measureCapability(nodeKey string, config map[string]any) MeasureCapability {
	measure := MeasureCapability{
		NodeKey:        nodeKey,
		Operation:      firstNonEmpty(stringValue(config["operation"]), "line_distance"),
		ReferenceModel: stringValue(config["reference_model"]),
		CenterMode:     firstNonEmpty(stringValue(config["center_mode"]), "row"),
		ScaleMethod:    firstNonEmpty(stringValue(config["scale_method"]), "reference_height_mm"),
		EveryNFrames:   1,
	}
	if count, ok := config["group_count"].(float64); ok && measure.CenterMode == "groups" {
		measure.GroupCount = int(count)
	}
	if every, ok := config["every_n_frames"].(float64); ok && every >= 1 {
		measure.EveryNFrames = int(every)
	}
	positive := func(field string) bool {
		value, ok := config[field].(float64)
		return ok && value > 0
	}
	switch measure.ScaleMethod {
	case "reference_height_mm":
		measure.ScaleEntered = positive("reference_height_mm")
	case "mm_per_px":
		measure.ScaleEntered = positive("mm_per_px")
	case "camera":
		measure.ScaleEntered = positive("camera_distance_mm") && positive("pixel_size_um") && positive("focal_length_mm")
	}
	return measure
}

// measurable reports whether a model's results reach a frame event that a
// measurement can ride on: the primary detect model or a secondary pose model.
func measurable(model ModelCapability) bool {
	if model.Stage == "secondary" {
		return model.Task == "pose"
	}
	return model.Task == "detect"
}

// measuresOn returns the Measure nodes whose results ride on modelKey's events.
func (lc LogicContext) measuresOn(modelKey string) []MeasureCapability {
	var out []MeasureCapability
	for _, measure := range lc.Measures {
		if measure.ReferenceModel == modelKey {
			out = append(out, measure)
		}
	}
	return out
}

func (lc LogicContext) measure(nodeKey string) *MeasureCapability {
	for i := range lc.Measures {
		if lc.Measures[i].NodeKey == nodeKey {
			return &lc.Measures[i]
		}
	}
	return nil
}

// frameFields adds measurements to a frame kind's fields when a Measure node
// rides on that kind's model.
func frameFields(withMeasurements bool) []string {
	fields := append([]string(nil), frameEventFields...)
	if withMeasurements {
		fields = append(fields, "measurements")
	}
	return fields
}

func eventKinds(lc LogicContext) []EventKind {
	kinds := []EventKind{}
	if primary := lc.primaryModel(); primary != nil && (primary.Task == "detect" || primary.Task == "pose") {
		description := "About 5 per second per camera while the primary model detects at least one object."
		if primary.Task == "pose" {
			description = "About 5 per second per camera while the primary pose model sees at least one person, plus one with an empty people list once the scene has been empty for a second."
		}
		kinds = append(kinds, EventKind{
			Name:        eventKindFrame,
			Description: description,
			Fields:      frameFields(len(lc.measuresOn(primary.NodeKey)) > 0),
		})
		for _, model := range lc.Models {
			if model.Stage == "secondary" && model.Task == "pose" {
				kinds = append(kinds, EventKind{
					Name:        eventKindPose,
					Description: "One per frame while a secondary pose model is active; models also contains the pose model's people.",
					Fields:      frameFields(len(lc.measuresOn(model.NodeKey)) > 0),
				})
				break
			}
		}
	}
	// A pose model attaches no objects to a frame, so no object can enter a zone.
	primaryModel := lc.primaryModel()
	if lc.hasZones() && !(primaryModel != nil && primaryModel.Task == "pose") {
		kinds = append(kinds, EventKind{
			Name:        eventKindZone,
			Description: "One when a detected object enters or exits a configured camera zone.",
			Fields:      zoneEventFields,
		})
	}
	return kinds
}

func (lc LogicContext) primaryModel() *ModelCapability {
	for i := range lc.Models {
		if lc.Models[i].Stage != "secondary" {
			return &lc.Models[i]
		}
	}
	return nil
}

func (lc LogicContext) model(nodeKey string) *ModelCapability {
	for i := range lc.Models {
		if lc.Models[i].NodeKey == nodeKey {
			return &lc.Models[i]
		}
	}
	return nil
}

func (lc LogicContext) hasZones() bool {
	for _, camera := range lc.Cameras {
		if len(camera.Zones) > 0 {
			return true
		}
	}
	return false
}

func (lc LogicContext) hasEventKind(name string) bool {
	for _, kind := range lc.EventKinds {
		if kind.Name == name {
			return true
		}
	}
	return false
}

func (lc LogicContext) trackingEnabled() bool {
	primary := lc.primaryModel()
	return primary != nil && primary.Tracking
}

func (lc LogicContext) hasTool(toolType string) bool {
	for _, tool := range lc.Tools {
		if tool.ToolType == toolType {
			return true
		}
	}
	return false
}

func (lc LogicContext) toolNodeKeys(toolType string) []string {
	keys := []string{}
	for _, tool := range lc.Tools {
		if tool.ToolType == toolType {
			keys = append(keys, tool.NodeKey)
		}
	}
	return keys
}

func (lc LogicContext) zoneValues(field string) []string {
	values := []string{}
	for _, camera := range lc.Cameras {
		for _, zone := range camera.Zones {
			if field == "zone_id" {
				values = append(values, zone.ID)
			} else {
				values = append(values, zone.Name)
			}
		}
	}
	return values
}

// isCharacterModel reports whether every class of a detection model is a
// single character, i.e. an OCR model whose text must be assembled from its
// objects rather than read from one class name.
func (m ModelCapability) isCharacterModel() bool {
	if m.Task != "detect" || len(m.ClassNames) < 2 {
		return false
	}
	for _, name := range m.ClassNames {
		if utf8.RuneCountInString(name) != 1 {
			return false
		}
	}
	return true
}

func firstNonEmpty(values ...string) string {
	for _, value := range values {
		if strings.TrimSpace(value) != "" {
			return strings.TrimSpace(value)
		}
	}
	return ""
}

func stringValue(value any) string {
	text, _ := value.(string)
	return text
}

func boolValue(value any) bool {
	flag, _ := value.(bool)
	return flag
}

func stringList(value any) []string {
	items, _ := value.([]any)
	out := []string{}
	for _, item := range items {
		if text, ok := item.(string); ok && strings.TrimSpace(text) != "" {
			out = append(out, strings.TrimSpace(text))
		}
	}
	return out
}
