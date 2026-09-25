package quicksetup

import (
	"context"
	"encoding/json"
	"errors"
	"os/exec"
	"testing"

	"ai-service/internal/domain"
)

// sizemarkDraft reconstructs Workflow "sizemark ocr tl5" (project Size Mark
// Detection) from the editor screenshot of 2026-09-24: Camera camera-1, a
// primary detection Model model-1 (ocr-sizemark, 36 single-character classes,
// tracking off, latest version) and Event Output event-1. No zones are
// configured. Secret-bearing values are planted to prove they never leak.
const sizemarkDraft = `{
  "schema_version": 1,
  "main_node_id": "main",
  "nodes": [
    {"id": "main", "type": "main", "data": {"kind": "main"}},
    {"id": "n-camera", "type": "tool", "data": {"kind": "tool", "toolType": "camera", "nodeKey": "camera-1",
      "config": {"connection_mode": "edge_camera", "edge_id": "edge-1", "camera_key": "tl5-cam",
                 "rtsp_url": "rtsp://admin:hunter2@10.0.0.5/stream", "zones": []}}},
    {"id": "n-model", "type": "tool", "data": {"kind": "tool", "toolType": "model", "nodeKey": "model-1",
      "config": {"stage": "primary", "task": "detect", "model_key": "", "confidence": 0.5, "iou": 0.45, "max_det": 300, "track": false}}},
    {"id": "n-event", "type": "tool", "data": {"kind": "tool", "toolType": "event", "nodeKey": "event-1",
      "config": {"event_type": "sizemark.read", "schema_version": 1, "persistence_mode": "full_payload",
                 "output_schema": {"type": "object", "properties": {}}}}}
  ],
  "edges": []
}`

// zoneDraft is a tracked detection Workflow with one zone and Variables +
// HTTP nodes, used for the zone/tool paths the OCR Workflow does not have.
const zoneDraft = `{
  "nodes": [
    {"id": "n-camera", "type": "tool", "data": {"toolType": "camera", "nodeKey": "camera-1",
      "config": {"camera_key": "dock-cam", "zones": [{"id": "z1", "name": "Loading Bay", "polygon": [[0,0],[1,0],[1,1]], "trigger_mode": "entry", "min_dwell_sec": 1}]}}},
    {"id": "n-model", "type": "tool", "data": {"toolType": "model", "nodeKey": "detector",
      "config": {"stage": "primary", "task": "detect", "model_key": "11111111-1111-1111-1111-111111111111", "track": true}}},
    {"id": "n-pose", "type": "tool", "data": {"toolType": "model", "nodeKey": "pose-1",
      "config": {"stage": "secondary", "task": "pose", "trigger_model": "detector", "trigger_classes": ["person"]}}},
    {"id": "n-vars", "type": "tool", "data": {"toolType": "variables", "nodeKey": "variables-1", "config": {}}},
    {"id": "n-http", "type": "tool", "data": {"toolType": "http", "nodeKey": "http-1",
      "config": {"base_url": "https://plc-gateway.internal", "headers": {"Authorization": "Bearer s3cr3t-token"}}}},
    {"id": "n-event", "type": "tool", "data": {"toolType": "event", "nodeKey": "event-1",
      "config": {"event_type": "bay.occupancy", "output_schema": {"type": "object", "required": ["count"], "properties": {"count": {"type": "integer"}, "camera": {"type": "string"}}}}}}
  ]
}`

// userReportedCode is the exact code the generator returned for the OCR
// Workflow on 2026-09-24, before this fix.
const userReportedCode = `def main(event):
    # Check if models are available
    if not event.models:
        return None

    # Iterate through model results
    for model_key, model_result in event.models.items():
        # Check if objects exist in the model result
        if not model_result.objects:
            continue

        # Iterate through detected objects
        for obj in model_result.objects:
            # Check if the object is a character (class_name == 'character')
            if obj.class_name == 'character':
                # Create an EventLog for each character detected
                return EventLog(
                    payload={
                        'camera_key': event.camera_key,
                        'track_id': obj.track_id,
                        'class_name': obj.class_name,
                        'confidence': obj.confidence,
                        'bbox': obj.bbox,
                        'zone_id': obj.zone_id,
                        'zone_name': obj.zone_name,
                        'inside': obj.inside,
                        'transition': obj.transition,
                        'occurred_at': event.occurred_at
                    },
                    evidence=Evidence(
                        snapshot=True,
                        object_crop=True,
                        video_before_sec=2,
                        video_after_sec=2
                    )
                )

    return None`

// correctOCRCode reads the size mark the way the OCR model requires.
const correctOCRCode = `def main(event):
    models = event.get("models")
    if not models:
        return None
    result = models.get("model-1")
    if not result:
        return None
    characters = [obj for obj in result.objects if obj.confidence >= 0.5]
    characters.sort(key=lambda obj: obj.bbox[0])
    text = "".join(obj.class_name for obj in characters)
    if len(text) < 4:
        return None
    return EventLog(
        payload={"camera_key": event.camera_key, "text": text, "characters": len(characters)},
        evidence=Evidence(video_before_sec=2, video_after_sec=2),
    )`

var ocrClassNames = []string{
	"A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M", "N", "O", "P", "Q", "R",
	"S", "T", "U", "V", "W", "X", "Y", "Z", "1", "2", "3", "4", "5", "6", "7", "8", "9", "0",
}

type fakeResolver struct {
	versions map[string]domain.ModelVersion // keyed by task, "" model_key
	pinned   map[string]domain.ModelVersion
}

func (f fakeResolver) ResolveWorkflowModel(_ context.Context, _, task, modelKey string) (*domain.ModelVersion, error) {
	if modelKey != "" {
		if version, ok := f.pinned[modelKey]; ok {
			return &version, nil
		}
		return nil, errors.New("model not available")
	}
	if version, ok := f.versions[firstNonEmpty(task, "detect")]; ok {
		return &version, nil
	}
	return nil, errors.New("no model version matches the node task")
}

func modelVersion(t *testing.T, name string, num int, task string, metadata map[string]any) domain.ModelVersion {
	t.Helper()
	raw, err := json.Marshal(metadata)
	if err != nil {
		t.Fatal(err)
	}
	return domain.ModelVersion{Name: &name, VersionNum: num, TaskType: task, OutputMetadata: raw}
}

func sizemarkResolver(t *testing.T) fakeResolver {
	return fakeResolver{versions: map[string]domain.ModelVersion{
		"detect": modelVersion(t, "ocr-sizemark", 1, "detect", map[string]any{"class_names": ocrClassNames}),
	}}
}

func zoneResolver(t *testing.T) fakeResolver {
	return fakeResolver{
		pinned: map[string]domain.ModelVersion{
			"11111111-1111-1111-1111-111111111111": modelVersion(t, "dock-detector", 4, "detect", map[string]any{"class_names": []string{"person", "forklift", "pallet"}}),
		},
		versions: map[string]domain.ModelVersion{
			"pose": modelVersion(t, "pose", 2, "pose", map[string]any{"keypoint_count": 17}),
		},
	}
}

func buildContext(t *testing.T, draft string, resolver ModelResolver) LogicContext {
	t.Helper()
	lc, err := BuildLogicContext(context.Background(), "project-1", json.RawMessage(draft), resolver)
	if err != nil {
		t.Fatal(err)
	}
	return lc
}

// testPython finds a working interpreter for dry-run tests, or skips.
func testPython(t *testing.T) string {
	t.Helper()
	for _, candidate := range []string{"python3", "python"} {
		path, err := exec.LookPath(candidate)
		if err != nil {
			continue
		}
		// Windows ships a python3 alias stub that only opens the Store.
		if exec.Command(path, "-c", "print(1)").Run() == nil {
			return path
		}
	}
	t.Skip("python is not installed")
	return ""
}
