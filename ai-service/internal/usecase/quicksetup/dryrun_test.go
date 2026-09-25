package quicksetup

import (
	"context"
	"strings"
	"testing"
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
