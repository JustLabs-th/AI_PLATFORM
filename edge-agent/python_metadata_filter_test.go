package main

import (
	"context"
	"encoding/json"
	"os"
	"os/exec"
	"testing"
)

func TestPythonMetadataFilterEmitsAndDrops(t *testing.T) {
	python, err := exec.LookPath("python")
	if err != nil {
		t.Skip("python is not installed")
	}
	source := `def main(event):
    if event.get("class_name") != "motortruck":
        return None
    return {"event_type": "truck.entered", "payload": event}
`
	filter, err := startPythonMetadataFilter(context.Background(), python, t.TempDir(), t.TempDir(), source)
	if err != nil {
		t.Fatal(err)
	}
	defer filter.close()

	payload, eventType, _, emit, err := filter.apply(json.RawMessage(`{"class_name":"motortruck","track_id":7}`), "default")
	if err != nil || !emit || eventType != "default" || !json.Valid(payload) {
		t.Fatalf("unexpected emit result: payload=%s type=%q emit=%v err=%v", payload, eventType, emit, err)
	}
	_, _, _, emit, err = filter.apply(json.RawMessage(`{"class_name":"person"}`), "default")
	if err != nil || emit {
		t.Fatalf("expected event to be dropped: emit=%v err=%v", emit, err)
	}
}

// The no-python_main fallback must pass real zone transitions through
// unchanged but drop per-frame detector/pose metadata frames, so a
// model-only deepstream workflow does not flood the spool with events that
// fail the published output schema.
func TestNoPythonMainFallbackDropsMetadataFrames(t *testing.T) {
	python, err := exec.LookPath("python")
	if err != nil {
		t.Skip("python is not installed")
	}
	filter, err := startPythonMetadataFilter(context.Background(), python, t.TempDir(), t.TempDir(), noPythonMainFallbackSource)
	if err != nil {
		t.Fatal(err)
	}
	defer filter.close()

	// A real zone transition — passes through.
	payload, _, _, emit, err := filter.apply(json.RawMessage(`{"camera_key":"cam1","zone_id":"z1","track_id":3,"transition":"entered","inside":true}`), "zone.entered")
	if err != nil || !emit || !json.Valid(payload) {
		t.Fatalf("zone transition should pass through: emit=%v err=%v payload=%s", emit, err, payload)
	}

	// A per-frame primary-detector metadata frame — dropped.
	_, _, _, emit, err = filter.apply(json.RawMessage(`{"camera_key":"cam1","frame_num":42,"models":{"det":{"task":"detect","objects":[{"track_id":1,"class_id":0}]}}}`), "zone.entered")
	if err != nil || emit {
		t.Fatalf("metadata frame should be dropped: emit=%v err=%v", emit, err)
	}
}

func TestPalletManualMoveExampleEmitsAfterConsecutiveContact(t *testing.T) {
	python, err := exec.LookPath("python")
	if err != nil {
		t.Skip("python is not installed")
	}
	source, err := os.ReadFile("examples/pallet_manual_move.py")
	if err != nil {
		t.Fatal(err)
	}
	filter, err := startPythonMetadataFilter(context.Background(), python, t.TempDir(), t.TempDir(), string(source))
	if err != nil {
		t.Fatal(err)
	}
	defer filter.close()
	event := json.RawMessage(`{
		"camera_key":"cam1",
		"models":{
			"pallet_detector":{"objects":[{"track_id":7,"class_name":"stacked_pallet","bbox":[0.4,0.4,0.2,0.2]}]},
			"person_pose":{"people":[{"keypoints":[{},{},{},{},{},{},{},{},{},{"x":0.45,"y":0.45,"confidence":0.9},{"x":0.9,"y":0.9,"confidence":0.9}]}]}
		}
	}`)
	for sample := 1; sample <= 3; sample++ {
		payload, _, evidence, emit, err := filter.apply(event, "traffic.detection")
		if err != nil {
			t.Fatal(err)
		}
		if sample < 3 && emit {
			t.Fatalf("sample %d emitted before debounce", sample)
		}
		if sample == 3 && (!emit || evidence == nil || !evidence.Snapshot || evidence.VideoBeforeSec != 5 || !json.Valid(payload)) {
			t.Fatalf("third sample did not emit production evidence: emit=%v evidence=%+v payload=%s", emit, evidence, payload)
		}
	}
}

func TestPythonMetadataFilterSupportsRecursiveModelAttributeAccess(t *testing.T) {
	python, err := exec.LookPath("python")
	if err != nil {
		t.Skip("python is not installed")
	}
	source := `def main(event):
    wrist = event.models.person_pose.people[0].keypoints[0]
    payload = event.to_dict()
    payload["wrist_x"] = wrist.x
    return {"payload": payload}
`
	filter, err := startPythonMetadataFilter(context.Background(), python, t.TempDir(), t.TempDir(), source)
	if err != nil {
		t.Fatal(err)
	}
	defer filter.close()
	payload, _, _, emit, err := filter.apply(json.RawMessage(`{"models":{"person_pose":{"people":[{"keypoints":[{"x":0.25,"y":0.5,"confidence":0.9}]}]}}}`), "default")
	if err != nil || !emit {
		t.Fatalf("nested model metadata failed: payload=%s emit=%v err=%v", payload, emit, err)
	}
	var decoded map[string]any
	if err := json.Unmarshal(payload, &decoded); err != nil || decoded["wrist_x"] != 0.25 {
		t.Fatalf("unexpected recursive metadata payload: %s err=%v", payload, err)
	}
}

func TestPythonMetadataFilterRejectsMissingMain(t *testing.T) {
	python, err := exec.LookPath("python")
	if err != nil {
		t.Skip("python is not installed")
	}
	if filter, err := startPythonMetadataFilter(context.Background(), python, t.TempDir(), t.TempDir(), "value = 1\n"); err == nil {
		filter.close()
		t.Fatal("expected missing main to fail startup")
	}
}

func TestPythonMetadataFilterCanImportEmbeddedTools(t *testing.T) {
	python, err := exec.LookPath("python")
	if err != nil {
		t.Skip("python is not installed")
	}
	toolsDir, err := extractPythonTools(t.TempDir())
	if err != nil {
		t.Fatalf("extract tools: %v", err)
	}
	previous := gPythonToolsDir
	gPythonToolsDir = toolsDir
	t.Cleanup(func() { gPythonToolsDir = previous })

	filter, err := startPythonMetadataFilter(
		context.Background(), python, t.TempDir(), t.TempDir(),
		"from tools import configure_workflow\n\ndef main(event):\n    return None\n",
	)
	if err != nil {
		t.Fatalf("metadata filter could not import embedded tools: %v", err)
	}
	filter.close()
}

func TestPythonMetadataFilterAcceptsLegacyRuntimeTypeImport(t *testing.T) {
	python, err := exec.LookPath("python")
	if err != nil {
		t.Skip("python is not installed")
	}
	source := `from python_tools import EventLog, Evidence

def main(event):
    return EventLog(payload=event.to_dict(), evidence=Evidence(snapshot=True))
`
	filter, err := startPythonMetadataFilter(context.Background(), python, t.TempDir(), t.TempDir(), source)
	if err != nil {
		t.Fatalf("legacy runtime type import prevented startup: %v", err)
	}
	defer filter.close()
	_, _, evidence, emit, err := filter.apply(json.RawMessage(`{"track_id":7}`), "default")
	if err != nil || !emit || evidence == nil || !evidence.Snapshot {
		t.Fatalf("legacy import did not emit evidence: emit=%v evidence=%+v err=%v", emit, evidence, err)
	}
}
