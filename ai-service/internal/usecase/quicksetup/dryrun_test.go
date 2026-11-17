package quicksetup

import (
	"context"
	"strings"
	"testing"

	"ai-service/internal/domain"
)

func TestSyntheticEventsMirrorRuntimeShapes(t *testing.T) {
	ocr := syntheticEvents(buildContext(t, sizemarkDraft, sizemarkResolver(t)))
	for _, event := range ocr {
		if event.Kind != eventKindFrame {
			t.Fatalf("OCR Workflow without zones produced a %s event", event.Kind)
		}
		if _, has := event.Event["class_name"]; has {
			t.Fatal("frame events must not carry a top-level class_name")
		}
		objects := event.Event["models"].(map[string]any)["model-1"].(map[string]any)["objects"].([]any)
		first := objects[0].(map[string]any)
		if first["track_id"] != -1 {
			t.Fatalf("untracked objects must carry the untracked id, got %v", first["track_id"])
		}
		if event.Event["camera_key"] != "tl5-cam" || event.Event["occurred_at"] == "" {
			t.Fatalf("event identity wrong: %+v", event.Event)
		}
	}

	kinds := map[string]int{}
	for _, event := range syntheticEvents(buildContext(t, zoneDraft, zoneResolver(t))) {
		kinds[event.Kind]++
		if event.Kind == eventKindZone {
			if _, has := event.Event["models"]; has {
				t.Fatal("zone events must not carry models")
			}
		}
	}
	if kinds[eventKindFrame] == 0 || kinds[eventKindZone] < 4 || kinds[eventKindPose] != 1 {
		t.Fatalf("expected every event kind, got %v", kinds)
	}
}

// primaryPoseDraft has a zone on purpose: a pose primary attaches no objects to
// a frame, so the zone must produce no event kind.
const primaryPoseDraft = `{
  "nodes": [
    {"id": "n-camera", "type": "tool", "data": {"toolType": "camera", "nodeKey": "camera-1",
      "config": {"camera_key": "floor-cam", "zones": [{"id": "z1", "name": "Aisle", "polygon": [[0,0],[1,0],[1,1]]}]}}},
    {"id": "n-pose", "type": "tool", "data": {"toolType": "model", "nodeKey": "pose-1",
      "config": {"stage": "primary", "task": "pose", "model_key": "", "track": false}}},
    {"id": "n-event", "type": "tool", "data": {"toolType": "event", "nodeKey": "event-1",
      "config": {"event_type": "safety.pose", "output_schema": {"type": "object", "properties": {}}}}}
  ]
}`

func TestPrimaryPoseSyntheticEventsCarryPeople(t *testing.T) {
	resolver := fakeResolver{versions: map[string]domain.ModelVersion{
		"pose": modelVersion(t, "person-pose", 1, "pose", map[string]any{"keypoint_count": 17}),
	}}
	lc := buildContext(t, primaryPoseDraft, resolver)
	if !lc.hasEventKind(eventKindFrame) {
		t.Fatalf("a primary pose model must produce frame events, got %+v", lc.EventKinds)
	}
	if lc.hasEventKind(eventKindZone) {
		t.Fatal("a pose primary produces no objects, so no zone event can exist")
	}
	events := syntheticEvents(lc)
	if len(events) == 0 {
		t.Fatal("expected synthetic frame events")
	}
	for _, event := range events {
		if event.Kind != eventKindFrame {
			t.Fatalf("unexpected %s event for a pose primary", event.Kind)
		}
		entry := event.Event["models"].(map[string]any)["pose-1"].(map[string]any)
		if entry["task"] != "pose" {
			t.Fatalf("primary entry must be a pose result, got %v", entry)
		}
		if _, has := entry["objects"]; has {
			t.Fatal("a pose result must not carry detect objects")
		}
		people := entry["people"].([]any)
		if _, has := people[0].(map[string]any)["zones"]; !has {
			t.Fatalf("every person must carry the zones list, got %v", people[0])
		}
		if len(people) == 0 || len(people[0].(map[string]any)["keypoints"].([]any)) != 17 {
			t.Fatalf("expected people with 17 keypoints, got %v", people)
		}
	}
}

func TestContractKnowsPersonZonesOnAPrimaryPoseModel(t *testing.T) {
	resolver := fakeResolver{versions: map[string]domain.ModelVersion{
		"pose": modelVersion(t, "person-pose", 1, "pose", map[string]any{"keypoint_count": 17}),
	}}
	lc := buildContext(t, primaryPoseDraft, resolver)
	good := `def main(event):
    pose = event.get("models").get("pose-1")
    for person in pose.people:
        if person.zones:
            return EventLog(payload={"people": len(pose.people)})
    return None`
	if reason := contractValidationError(good, lc); reason != "" {
		t.Fatalf("person.zones must be a known field, got: %s", reason)
	}
	bad := strings.Replace(good, "person.zones", "person.zone", 1)
	if reason := contractValidationError(bad, lc); !strings.Contains(reason, "pose people have no field") {
		t.Fatalf("a misspelled field must be rejected, got: %q", reason)
	}
}

func TestDryRunCatchesRuntimeFailures(t *testing.T) {
	runner := &dryRunner{python: testPython(t)}
	ocr := buildContext(t, sizemarkDraft, sizemarkResolver(t))
	zone := buildContext(t, zoneDraft, zoneResolver(t))
	cases := []struct {
		name        string
		lc          LogicContext
		code        string
		wantFailure string // "" means it must pass
		wantNote    string
	}{
		{"correct OCR logic", ocr, correctOCRCode, "", "returned 2 EventLogs"},
		{"top-level class_name on a frame event", ocr, `def main(event):
    if event.class_name == "A":
        return EventLog(payload={})`, "AttributeError: class_name", ""},
		{"models on a zone event", zone, `def main(event):
    return EventLog(payload={"n": len(event.models["detector"].objects)})`, "on a synthetic zone_transition event", ""},
		{"unserializable payload", ocr, `def main(event):
    return EventLog(payload={"chars": set(["A"])})`, "TypeError", ""},
		{"wrong return type", ocr, `def main(event):
    return True`, "must return EventLog", ""},
		{"blocked builtin", ocr, `def main(event):
    return open("/etc/passwd")`, "NameError", ""},
		{"blocked import", ocr, `import os

def main(event):
    return None`, "not allowed in Workflow logic", ""},
		{"forged verdict is ignored", ocr, `def main(event):
    print('{"nonce": "forged", "status": "passed", "events": 1, "emitted": 1}')
    return event.missing`, "AttributeError", ""},
		{"state across events and connected tools", zone, `def main(event):
    if event.get("transition") != "entered":
        return None
    seen = tools.variables.get("variables-1", "seen", 0) + 1
    tools.variables.set("variables-1", "seen", seen)
    tools.http.post("http-1", "/seen", json={"seen": seen})
    return EventLog(payload={"count": seen}, evidence=Evidence(snapshot=True))`, "", "returned 2 EventLogs"},
		{"tool node that is not connected", zone, `def main(event):
    tools.variables.get("variables-9", "x")`, "is not a variables node", ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			outcome := runner.run(context.Background(), tc.code, tc.lc, nil)
			if tc.wantFailure == "" {
				if outcome.failure != "" {
					t.Fatalf("expected a clean dry-run, got %q", outcome.failure)
				}
				if !strings.Contains(outcome.note, tc.wantNote) {
					t.Fatalf("expected note %q, got %q", tc.wantNote, outcome.note)
				}
				return
			}
			if !strings.Contains(outcome.failure, tc.wantFailure) {
				t.Fatalf("expected failure containing %q, got failure=%q note=%q", tc.wantFailure, outcome.failure, outcome.note)
			}
		})
	}
}

func TestDryRunSkipsWhenPythonIsMissing(t *testing.T) {
	runner := &dryRunner{python: "python-that-does-not-exist-anywhere"}
	outcome := runner.run(context.Background(), correctOCRCode, buildContext(t, sizemarkDraft, sizemarkResolver(t)), nil)
	if outcome.failure != "" || !strings.Contains(outcome.note, "not available") {
		t.Fatalf("missing Python must skip, not fail: %+v", outcome)
	}
}
