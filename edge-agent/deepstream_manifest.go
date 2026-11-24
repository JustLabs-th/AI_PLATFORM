package main

import (
	"encoding/json"
	"fmt"
	"path/filepath"
	"strings"
)

const deepStreamManifestVersion = 1

// DeepStreamManifest is the non-secret, immutable launch contract consumed by
// the native Jetson runtime. Camera credentials are deliberately absent: the
// supervisor resolves camera_key locally and supplies the RTSP URL only to the
// child process at launch time.
type DeepStreamManifest struct {
	SchemaVersion int                  `json:"schema_version"`
	Deployment    DeepStreamDeployment `json:"deployment"`
	Sources       []DeepStreamSource   `json:"sources"`
	Inference     DeepStreamInference  `json:"inference"`
	Models        []DeepStreamModel    `json:"models,omitempty"`
	Measures      []DeepStreamMeasure  `json:"measures,omitempty"`
	Tracker       DeepStreamTracker    `json:"tracker"`
	Event         DeepStreamEvent      `json:"event"`
	WebRTC        DeepStreamWebRTC     `json:"webrtc"`
}

type DeepStreamDeployment struct {
	ProjectID         string `json:"project_id"`
	WorkflowVersionID string `json:"workflow_version_id"`
	DeploymentID      string `json:"deployment_id"`
	EdgeID            string `json:"edge_id"`
}

type DeepStreamSource struct {
	SourceID  int              `json:"source_id"`
	ToolKey   string           `json:"tool_key"`
	CameraKey string           `json:"camera_key"`
	LatencyMS int              `json:"latency_ms"`
	Zones     []DeepStreamZone `json:"zones"`
}

type DeepStreamInference struct {
	ToolKey    string   `json:"tool_key"`
	ModelPath  string   `json:"model_path"`
	EnginePath string   `json:"engine_path"`
	Precision  string   `json:"precision"`
	Confidence float64  `json:"confidence"`
	IoU        float64  `json:"iou"`
	MaxObjects int      `json:"max_objects"`
	ClassNames []string `json:"class_names,omitempty"`
	// Interval is nvinfer's `interval`: how many consecutive batches to skip between two
	// inferences (0 = every frame). Authors set "every_n_frames"; Interval is N-1.
	Interval int `json:"interval,omitempty"`
}

// deepStreamInterval converts the Model node's "every_n_frames" (run inference on 1 of N
// frames, default 1) into nvinfer's skip count, clamped to 0..29.
func deepStreamInterval(value any) int {
	n := intValue(value, 1)
	if n < 1 {
		n = 1
	}
	if n > 30 {
		n = 30
	}
	return n - 1
}

type DeepStreamModel struct {
	DeepStreamInference
	Task           string   `json:"task"`
	Stage          string   `json:"stage"`
	OperateOn      string   `json:"operate_on,omitempty"`
	TriggerModel   string   `json:"trigger_model,omitempty"`
	TriggerClasses []string `json:"trigger_classes,omitempty"`
	ActivationMS   int      `json:"activation_ms,omitempty"`
}

// DeepStreamMeasure is one Image Measure node (ADR 009): a fixed operation the
// native runtime runs on the frames it already owns, publishing the result as
// payload.measurements[ToolKey] on the reference model's frame events. Scale
// inputs are pointers because "not entered yet" must reach the runtime as an
// absent value, not as 0.
type DeepStreamMeasure struct {
	ToolKey           string      `json:"tool_key"`
	Operation         string      `json:"operation"`
	CameraKey         string      `json:"camera_key"`
	ROI               [][]float64 `json:"roi"`
	LineOrientation   string      `json:"line_orientation"`
	LineColor         string      `json:"line_color"`
	SaturationMax     int         `json:"saturation_max"`
	MaxTiltDeg        float64     `json:"max_tilt_deg"`
	ReferenceModel    string      `json:"reference_model"`
	ReferenceClasses  []string    `json:"reference_classes,omitempty"`
	CenterMode        string      `json:"center_mode"`
	GroupCount        int         `json:"group_count,omitempty"`
	ScaleMethod       string      `json:"scale_method"`
	ReferenceHeightMM *float64    `json:"reference_height_mm,omitempty"`
	MMPerPx           *float64    `json:"mm_per_px,omitempty"`
	CameraDistanceMM  *float64    `json:"camera_distance_mm,omitempty"`
	PixelSizeUM       *float64    `json:"pixel_size_um,omitempty"`
	FocalLengthMM     *float64    `json:"focal_length_mm,omitempty"`
	EveryNFrames      int         `json:"every_n_frames"`
	BudgetMS          int         `json:"budget_ms"`
}

type DeepStreamTracker struct {
	Enabled          bool `json:"enabled"`
	MinTrackFrames   int  `json:"min_track_frames"`
	StaleTrackFrames int  `json:"stale_track_frames"`
}

type DeepStreamZone struct {
	ID          string      `json:"id"`
	Name        string      `json:"name"`
	Polygon     [][]float64 `json:"polygon"`
	TriggerMode string      `json:"trigger_mode,omitempty"`
}

type DeepStreamEvent struct {
	NodeID          string   `json:"node_id"`
	ToolKey         string   `json:"tool_key"`
	EventType       string   `json:"event_type"`
	SchemaVersion   int      `json:"schema_version"`
	PersistenceMode string   `json:"persistence_mode"`
	Classes         []string `json:"classes"`
}

type DeepStreamWebRTC struct {
	Enabled     bool   `json:"enabled"`
	Codec       string `json:"codec"`
	Width       int    `json:"width"`
	Height      int    `json:"height"`
	FPS         int    `json:"fps"`
	BitrateKbps int    `json:"bitrate_kbps"`
}

func compileDeepStreamManifest(definitionJSON []byte, deployment DeploymentDTO, modelPaths map[string]string) (DeepStreamManifest, error) {
	var raw map[string]any
	if err := json.Unmarshal(definitionJSON, &raw); err != nil {
		return DeepStreamManifest{}, fmt.Errorf("parse workflow definition: %w", err)
	}
	nodes, _ := raw["nodes"].([]any)
	var cameraNodes []map[string]any
	var modelNodes []map[string]any
	var measureNodes []map[string]any
	var eventNode map[string]any
	for _, item := range nodes {
		node, _ := item.(map[string]any)
		data, _ := node["data"].(map[string]any)
		switch graphNodeRuntimeType(node, data) {
		case "camera":
			cameraNodes = append(cameraNodes, node)
		case "model":
			modelNodes = append(modelNodes, node)
		case "measure":
			measureNodes = append(measureNodes, node)
		case "event":
			if eventNode != nil {
				return DeepStreamManifest{}, fmt.Errorf("DeepStream workflow requires exactly one event node")
			}
			eventNode = node
		}
	}
	if len(cameraNodes) == 0 || len(modelNodes) == 0 || eventNode == nil {
		return DeepStreamManifest{}, fmt.Errorf("DeepStream workflow requires at least one camera, one model, and one event node")
	}

	eventData, eventCfg := nodeDataConfig(eventNode)
	sources := make([]DeepStreamSource, 0, len(cameraNodes))
	seenCameraKeys := make(map[string]bool, len(cameraNodes))
	cameraKeysByNode := make(map[string]string, len(cameraNodes))
	for sourceID, cameraNode := range cameraNodes {
		cameraData, cameraCfg := nodeDataConfig(cameraNode)
		cameraKey := stringValue(cameraCfg["camera_key"])
		cameraKeysByNode[nodeToolKey(cameraData)] = cameraKey
		if cameraKey == "" {
			return DeepStreamManifest{}, fmt.Errorf("DeepStream camera %d has no camera_key", sourceID+1)
		}
		if seenCameraKeys[cameraKey] {
			return DeepStreamManifest{}, fmt.Errorf("DeepStream camera_key %q is configured more than once", cameraKey)
		}
		seenCameraKeys[cameraKey] = true
		zones, err := parseDeepStreamZones(cameraCfg["zones"])
		if err != nil {
			return DeepStreamManifest{}, fmt.Errorf("camera %q: %w", cameraKey, err)
		}
		sources = append(sources, DeepStreamSource{SourceID: sourceID, ToolKey: nodeToolKey(cameraData), CameraKey: cameraKey, LatencyMS: intValue(cameraCfg["latency_ms"], 200), Zones: zones})
	}
	models := make([]DeepStreamModel, 0, len(modelNodes))
	var primary DeepStreamInference
	primaryCount := 0
	primaryMinTrackFrames := 3
	primaryTracking := false
	for _, modelNode := range modelNodes {
		modelData, modelCfg := nodeDataConfig(modelNode)
		toolKey := nodeToolKey(modelData)
		modelPath := modelPaths[toolKey]
		if strings.ToLower(filepath.Ext(modelPath)) != ".pt" {
			return DeepStreamManifest{}, fmt.Errorf("DeepStream model %q requires resolved PyTorch weights", toolKey)
		}
		stage := stringValue(modelCfg["stage"])
		if stage == "" {
			stage = "primary"
		}
		task := stringValue(modelCfg["task"])
		if task == "" {
			task = "detect"
		}
		if stage == "primary" {
			primaryCount++
			primaryMinTrackFrames = maxInt(3, intValue(modelCfg["min_track_frames"], 3))
			// The native runtime attaches no objects to pose frames, so a pose primary
			// has nothing for the tracker to follow.
			primaryTracking = boolValue(modelCfg["track"]) && task == "detect"
		}
		classNames := stringSliceValue(modelCfg["class_names"])
		if task == "detect" && len(classNames) == 0 {
			classNames = []string{"object"}
		}
		inference := DeepStreamInference{ToolKey: toolKey, ModelPath: modelPath,
			EnginePath: strings.TrimSuffix(modelPath, filepath.Ext(modelPath)) + fmt.Sprintf(".batch%d.fp16.engine", len(sources)),
			Precision:  "fp16", Confidence: floatValue(modelCfg["confidence"], .5), IoU: floatValue(modelCfg["iou"], .45), MaxObjects: intValue(modelCfg["max_det"], 300), ClassNames: classNames,
			Interval: deepStreamInterval(modelCfg["every_n_frames"])}
		model := DeepStreamModel{DeepStreamInference: inference, Task: task, Stage: stage,
			OperateOn: stringValue(modelCfg["operate_on"]), TriggerModel: stringValue(modelCfg["trigger_model"]),
			TriggerClasses: stringSliceValue(modelCfg["trigger_classes"]), ActivationMS: intValue(modelCfg["activation_ms"], 5000)}
		models = append(models, model)
		if stage == "primary" {
			primary = inference
		}
	}
	if primaryCount != 1 {
		return DeepStreamManifest{}, fmt.Errorf("DeepStream workflow requires exactly one primary model")
	}
	measures, err := compileDeepStreamMeasures(measureNodes, models, cameraKeysByNode)
	if err != nil {
		return DeepStreamManifest{}, err
	}

	eventType := stringValue(eventCfg["event_type"])
	if eventType == "" {
		return DeepStreamManifest{}, fmt.Errorf("DeepStream event has no event_type")
	}
	persistence := stringValue(eventCfg["persistence_mode"])
	if persistence == "" {
		persistence = "full_payload"
	}

	return DeepStreamManifest{
		SchemaVersion: deepStreamManifestVersion,
		Deployment:    DeepStreamDeployment{ProjectID: deployment.ProjectID, WorkflowVersionID: deployment.WorkflowVersionID, DeploymentID: deployment.ID, EdgeID: deployment.EdgeID},
		Sources:       sources,
		Inference:     primary,
		Models:        models,
		Measures:      measures,
		Tracker:       DeepStreamTracker{Enabled: primaryTracking, MinTrackFrames: primaryMinTrackFrames, StaleTrackFrames: 90},
		Event:         DeepStreamEvent{NodeID: stringValue(eventNode["id"]), ToolKey: nodeToolKey(eventData), EventType: eventType, SchemaVersion: intValue(eventCfg["schema_version"], 1), PersistenceMode: persistence, Classes: append([]string(nil), primary.ClassNames...)},
		WebRTC:        DeepStreamWebRTC{Enabled: true, Codec: "h264", Width: 1280, Height: 720, FPS: 15, BitrateKbps: 2000},
	}, nil
}

// compileDeepStreamMeasures turns Image Measure nodes into manifest entries.
// ai-service validates the same rules at publish; they are re-checked here so
// the Edge never hands the runtime a measure it cannot evaluate.
func compileDeepStreamMeasures(nodes []map[string]any, models []DeepStreamModel, cameraKeysByNode map[string]string) ([]DeepStreamMeasure, error) {
	measures := make([]DeepStreamMeasure, 0, len(nodes))
	for _, node := range nodes {
		data, cfg := nodeDataConfig(node)
		toolKey := nodeToolKey(data)
		operation := stringDefault(cfg["operation"], "line_distance")
		if operation != "line_distance" {
			return nil, fmt.Errorf("measure %q: unsupported operation %q", toolKey, operation)
		}
		cameraNode := stringValue(cfg["camera_node"])
		cameraKey, ok := cameraKeysByNode[cameraNode]
		if cameraNode == "" && len(cameraKeysByNode) == 1 {
			for _, only := range cameraKeysByNode {
				cameraKey, ok = only, true
			}
		}
		if !ok || cameraKey == "" {
			return nil, fmt.Errorf("measure %q: camera_node %q is not a camera node of this Workflow", toolKey, cameraNode)
		}
		reference := stringValue(cfg["reference_model"])
		var referenceModel *DeepStreamModel
		for i := range models {
			if models[i].ToolKey == reference {
				referenceModel = &models[i]
			}
		}
		if referenceModel == nil {
			return nil, fmt.Errorf("measure %q: reference_model %q is not a model node of this Workflow", toolKey, reference)
		}
		// Only these two emit frame metadata the measurement can ride on.
		if (referenceModel.Stage == "primary") != (referenceModel.Task == "detect") {
			return nil, fmt.Errorf("measure %q: reference_model must be the primary detect model or a secondary pose model", toolKey)
		}
		roi, err := parseNormalizedPolygon(cfg["roi"])
		if err != nil {
			return nil, fmt.Errorf("measure %q: roi %w", toolKey, err)
		}
		measure := DeepStreamMeasure{
			ToolKey: toolKey, Operation: operation, CameraKey: cameraKey, ROI: roi,
			LineOrientation:   stringDefault(cfg["line_orientation"], "horizontal"),
			LineColor:         stringDefault(cfg["line_color"], "white"),
			SaturationMax:     intValue(cfg["saturation_max"], 60),
			MaxTiltDeg:        floatValue(cfg["max_tilt_deg"], 5),
			ReferenceModel:    reference,
			ReferenceClasses:  stringSliceValue(cfg["reference_classes"]),
			CenterMode:        stringDefault(cfg["center_mode"], "row"),
			GroupCount:        intValue(cfg["group_count"], 0),
			ScaleMethod:       stringDefault(cfg["scale_method"], "reference_height_mm"),
			ReferenceHeightMM: positiveFloat(cfg["reference_height_mm"]),
			MMPerPx:           positiveFloat(cfg["mm_per_px"]),
			CameraDistanceMM:  positiveFloat(cfg["camera_distance_mm"]),
			PixelSizeUM:       positiveFloat(cfg["pixel_size_um"]),
			FocalLengthMM:     positiveFloat(cfg["focal_length_mm"]),
			EveryNFrames:      maxInt(1, intValue(cfg["every_n_frames"], 1)),
			BudgetMS:          intValue(cfg["budget_ms"], 20),
		}
		if measure.CenterMode == "groups" && measure.GroupCount < 2 {
			return nil, fmt.Errorf("measure %q: center_mode groups requires group_count of at least 2", toolKey)
		}
		measures = append(measures, measure)
	}
	return measures, nil
}

func parseNormalizedPolygon(value any) ([][]float64, error) {
	rawPoints, _ := value.([]any)
	if len(rawPoints) < 3 {
		return nil, fmt.Errorf("requires at least three points")
	}
	polygon := make([][]float64, 0, len(rawPoints))
	for _, rawPoint := range rawPoints {
		point, _ := rawPoint.([]any)
		if len(point) != 2 {
			return nil, fmt.Errorf("has an invalid point")
		}
		x, xOK := point[0].(float64)
		y, yOK := point[1].(float64)
		if !xOK || !yOK || x < 0 || x > 1 || y < 0 || y > 1 {
			return nil, fmt.Errorf("coordinates must be normalized")
		}
		polygon = append(polygon, []float64{x, y})
	}
	return polygon, nil
}

func stringDefault(v any, fallback string) string {
	if s := stringValue(v); s != "" {
		return s
	}
	return fallback
}

// positiveFloat returns nil for an absent, null, non-numeric or non-positive
// value: an empty scale input means "not measured yet", not zero.
func positiveFloat(v any) *float64 {
	if n, ok := v.(float64); ok && n > 0 {
		return &n
	}
	return nil
}

func nodeDataConfig(node map[string]any) (map[string]any, map[string]any) {
	data, _ := node["data"].(map[string]any)
	cfg, _ := data["config"].(map[string]any)
	return data, cfg
}

func parseDeepStreamZones(value any) ([]DeepStreamZone, error) {
	rawZones, _ := value.([]any)
	if len(rawZones) == 0 {
		return nil, fmt.Errorf("DeepStream workflow requires at least one camera zone")
	}
	zones := make([]DeepStreamZone, 0, len(rawZones))
	for i, rawZone := range rawZones {
		zone, _ := rawZone.(map[string]any)
		rawPolygon, _ := zone["polygon"].([]any)
		if len(rawPolygon) < 3 {
			return nil, fmt.Errorf("DeepStream zone %d requires at least three points", i+1)
		}
		polygon := make([][]float64, 0, len(rawPolygon))
		for _, rawPoint := range rawPolygon {
			point, _ := rawPoint.([]any)
			if len(point) != 2 {
				return nil, fmt.Errorf("DeepStream zone %d has an invalid point", i+1)
			}
			x, xOK := point[0].(float64)
			y, yOK := point[1].(float64)
			if !xOK || !yOK || x < 0 || x > 1 || y < 0 || y > 1 {
				return nil, fmt.Errorf("DeepStream zone %d coordinates must be normalized", i+1)
			}
			polygon = append(polygon, []float64{x, y})
		}
		name := stringValue(zone["name"])
		if name == "" {
			name = fmt.Sprintf("Zone %d", i+1)
		}
		id := stringValue(zone["id"])
		if id == "" {
			id = fmt.Sprintf("zone-%d", i+1)
		}
		triggerMode := stringValue(zone["trigger_mode"])
		if triggerMode == "" {
			triggerMode = "entry"
		}
		if triggerMode != "entry" && triggerMode != "occupancy" {
			return nil, fmt.Errorf("DeepStream zone %d has invalid trigger_mode %q", i+1, triggerMode)
		}
		zones = append(zones, DeepStreamZone{ID: id, Name: name, Polygon: polygon, TriggerMode: triggerMode})
	}
	return zones, nil
}

func stringValue(v any) string { s, _ := v.(string); return s }
func stringSliceValue(v any) []string {
	items, _ := v.([]any)
	out := make([]string, 0, len(items))
	for _, item := range items {
		if value, ok := item.(string); ok && strings.TrimSpace(value) != "" {
			out = append(out, value)
		}
	}
	return out
}
func boolValue(v any) bool { b, _ := v.(bool); return b }
func floatValue(v any, fallback float64) float64 {
	if n, ok := v.(float64); ok {
		return n
	}
	return fallback
}
func intValue(v any, fallback int) int {
	if n, ok := v.(float64); ok {
		return int(n)
	}
	return fallback
}
func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}
