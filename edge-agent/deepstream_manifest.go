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
	ToolKey    string  `json:"tool_key"`
	ModelPath  string  `json:"model_path"`
	EnginePath string  `json:"engine_path"`
	Precision  string  `json:"precision"`
	Confidence float64 `json:"confidence"`
	IoU        float64 `json:"iou"`
	MaxObjects int     `json:"max_objects"`
}

type DeepStreamTracker struct {
	Enabled          bool `json:"enabled"`
	MinTrackFrames   int  `json:"min_track_frames"`
	StaleTrackFrames int  `json:"stale_track_frames"`
}

type DeepStreamZone struct {
	ID      string      `json:"id"`
	Name    string      `json:"name"`
	Polygon [][]float64 `json:"polygon"`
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
	var modelNode, eventNode map[string]any
	for _, item := range nodes {
		node, _ := item.(map[string]any)
		data, _ := node["data"].(map[string]any)
		switch graphNodeRuntimeType(node, data) {
		case "camera":
			cameraNodes = append(cameraNodes, node)
		case "model":
			if modelNode != nil {
				return DeepStreamManifest{}, fmt.Errorf("DeepStream workflow requires exactly one model node")
			}
			modelNode = node
		case "event":
			if eventNode != nil {
				return DeepStreamManifest{}, fmt.Errorf("DeepStream workflow requires exactly one event node")
			}
			eventNode = node
		}
	}
	if len(cameraNodes) == 0 || modelNode == nil || eventNode == nil {
		return DeepStreamManifest{}, fmt.Errorf("DeepStream workflow requires at least one camera, one model, and one event node")
	}

	modelData, modelCfg := nodeDataConfig(modelNode)
	eventData, eventCfg := nodeDataConfig(eventNode)
	sources := make([]DeepStreamSource, 0, len(cameraNodes))
	seenCameraKeys := make(map[string]bool, len(cameraNodes))
	for sourceID, cameraNode := range cameraNodes {
		cameraData, cameraCfg := nodeDataConfig(cameraNode)
		cameraKey := stringValue(cameraCfg["camera_key"])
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
	modelToolKey := nodeToolKey(modelData)
	modelPath := modelPaths[modelToolKey]
	if strings.ToLower(filepath.Ext(modelPath)) != ".pt" {
		return DeepStreamManifest{}, fmt.Errorf("DeepStream model %q requires resolved PyTorch weights", modelToolKey)
	}
	if !boolValue(modelCfg["track"]) {
		return DeepStreamManifest{}, fmt.Errorf("DeepStream vehicle zone-entry requires tracking enabled")
	}

	eventType := stringValue(eventCfg["event_type"])
	if eventType == "" {
		return DeepStreamManifest{}, fmt.Errorf("DeepStream event has no event_type")
	}
	persistence := stringValue(eventCfg["persistence_mode"])
	if persistence == "" {
		persistence = "full_payload"
	}

	enginePath := strings.TrimSuffix(modelPath, filepath.Ext(modelPath)) + fmt.Sprintf(".batch%d.fp16.engine", len(sources))
	return DeepStreamManifest{
		SchemaVersion: deepStreamManifestVersion,
		Deployment:    DeepStreamDeployment{ProjectID: deployment.ProjectID, WorkflowVersionID: deployment.WorkflowVersionID, DeploymentID: deployment.ID, EdgeID: deployment.EdgeID},
		Sources:       sources,
		Inference:     DeepStreamInference{ToolKey: modelToolKey, ModelPath: modelPath, EnginePath: enginePath, Precision: "fp16", Confidence: floatValue(modelCfg["confidence"], .5), IoU: floatValue(modelCfg["iou"], .45), MaxObjects: intValue(modelCfg["max_det"], 300)},
		Tracker:       DeepStreamTracker{Enabled: true, MinTrackFrames: maxInt(3, intValue(modelCfg["min_track_frames"], 3)), StaleTrackFrames: 90},
		Event:         DeepStreamEvent{NodeID: stringValue(eventNode["id"]), ToolKey: nodeToolKey(eventData), EventType: eventType, SchemaVersion: intValue(eventCfg["schema_version"], 1), PersistenceMode: persistence, Classes: []string{"motortruck"}},
		WebRTC:        DeepStreamWebRTC{Enabled: true, Codec: "h264", Width: 1280, Height: 720, FPS: 15, BitrateKbps: 2000},
	}, nil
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
		zones = append(zones, DeepStreamZone{ID: id, Name: name, Polygon: polygon})
	}
	return zones, nil
}

func stringValue(v any) string { s, _ := v.(string); return s }
func boolValue(v any) bool     { b, _ := v.(bool); return b }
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
