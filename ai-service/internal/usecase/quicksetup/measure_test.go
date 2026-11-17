package quicksetup

import (
	"context"
	"strings"
	"testing"
)

// measureDraft is the sizemark Workflow plus Image Measure nodes (ADR 009):
// measure-1 in groups mode with no scale entered yet, measure-2 in row mode
// with a scale, skipping frames.
var measureDraft = strings.Replace(sizemarkDraft, `    {"id": "n-event",`, `    {"id": "n-measure", "type": "tool", "data": {"kind": "tool", "toolType": "measure", "nodeKey": "measure-1",
      "config": {"operation": "line_distance", "camera_node": "camera-1", "roi": [[0,0.35],[1,0.35],[1,0.62],[0,0.62]],
                 "reference_model": "model-1", "center_mode": "groups", "group_count": 3,
                 "scale_method": "reference_height_mm", "reference_height_mm": null}}},
    {"id": "n-measure-2", "type": "tool", "data": {"kind": "tool", "toolType": "measure", "nodeKey": "measure-2",
      "config": {"operation": "line_distance", "reference_model": "model-1", "center_mode": "row",
                 "scale_method": "mm_per_px", "mm_per_px": 0.17, "every_n_frames": 5}}},
    {"id": "n-event",`, 1)

func TestLogicContextDescribesMeasureNodes(t *testing.T) {
	if measureDraft == sizemarkDraft {
		t.Fatal("measure nodes were not inserted into the draft")
	}
	lc := buildContext(t, measureDraft, sizemarkResolver(t))
	if len(lc.Measures) != 2 {
		t.Fatalf("measures = %+v", lc.Measures)
	}
	first, second := lc.Measures[0], lc.Measures[1]
	if first.NodeKey != "measure-1" || first.CenterMode != "groups" || first.GroupCount != 3 || first.ScaleEntered ||
		second.ScaleEntered != true || second.EveryNFrames != 5 || second.CenterMode != "row" {
		t.Fatalf("measure capabilities wrong: %+v", lc.Measures)
	}
	if !lc.hasEventKind(eventKindFrame) || !strings.Contains(strings.Join(lc.EventKinds[0].Fields, ","), "measurements") {
		t.Fatalf("frame events must list measurements: %+v", lc.EventKinds)
	}
	plain := buildContext(t, sizemarkDraft, sizemarkResolver(t))
	if strings.Contains(strings.Join(plain.EventKinds[0].Fields, ","), "measurements") {
		t.Fatal("a Workflow without Measure nodes must not list measurements")
	}

	orphan := buildContext(t, strings.Replace(measureDraft, `"reference_model": "model-1", "center_mode": "row"`, `"reference_model": "model-9", "center_mode": "row"`, 1), sizemarkResolver(t))
	if !strings.Contains(strings.Join(orphan.Warnings, " "), `"measure-2" references "model-9"`) {
		t.Fatalf("expected a warning for a measure on an unknown model: %v", orphan.Warnings)
	}
}

func TestPromptDescribesMeasurements(t *testing.T) {
	prompt := logicPrompt(buildContext(t, measureDraft, sizemarkResolver(t)), PackageContext{}, outputJSON)
	for _, want := range []string{
		"## Image Measure results", "event.measurements", `"measure-1"`, `"measure-2"`, "Check m.found first",
		"groups is a list of 3 entries", "scale is not entered yet, so distance_mm is always None",
		"every 5 frame events", "Pass or fail belongs in this logic", `measurements {"<measure node key>"`,
	} {
		if !strings.Contains(prompt, want) {
			t.Errorf("prompt is missing %q", want)
		}
	}
	plain := logicPrompt(buildContext(t, sizemarkDraft, sizemarkResolver(t)), PackageContext{}, outputJSON)
	if strings.Contains(plain, "measurements") {
		t.Fatal("a Workflow without Measure nodes must not mention measurements")
	}
}

// correctMeasureCode reads both nodes the way the prompt tells it to.
const correctMeasureCode = `def main(event):
    measurements = event.measurements or {}
    row = measurements.get("measure-1")
    if row is None or not row.found:
        return None
    worst = 0
    for group in row.groups:
        if group.distance_mm is not None and abs(group.distance_mm - 7.5) > worst:
            worst = abs(group.distance_mm - 7.5)
    fixed = event.measurements.get("measure-2")
    mm = fixed.distance_mm if fixed is not None and fixed.found else None
    return EventLog(payload={"px": row.distance_px, "worst": worst, "mm": mm})`

func TestContractChecksMeasurements(t *testing.T) {
	lc := buildContext(t, measureDraft, sizemarkResolver(t))
	plain := buildContext(t, sizemarkDraft, sizemarkResolver(t))
	cases := []struct {
		name string
		lc   LogicContext
		code string
		want string
	}{
		{"correct measurement logic", lc, correctMeasureCode, ""},
		{"measurements without a Measure node", plain, `def main(event):
    return event.measurements["measure-1"]`, "no Image Measure node"},
		{"unknown measure key", lc, `def main(event):
    return event.measurements["measure-9"].distance_mm`, `no key "measure-9"`},
		{"unknown measure key via get", lc, `def main(event):
    return event.measurements.get("line-1")`, `no key "line-1"`},
		{"unknown result field", lc, `def main(event):
    return event.measurements["measure-1"].distance`, `no field "distance"`},
		{"groups on a row measure", lc, `def main(event):
    return event.measurements["measure-2"].groups`, "has no groups"},
		{"unknown group field", lc, `def main(event):
    for group in event.measurements["measure-1"].groups:
        if group.text == "5D1":
            return EventLog(payload={})`, `group has no field "text"`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			reason := contractValidationError(tc.code, tc.lc)
			if tc.want == "" {
				if reason != "" {
					t.Fatalf("valid code rejected: %s", reason)
				}
				return
			}
			if !strings.Contains(reason, tc.want) {
				t.Fatalf("expected %q, got %q", tc.want, reason)
			}
		})
	}
}

func TestSyntheticEventsCarryMeasurements(t *testing.T) {
	events := syntheticEvents(buildContext(t, measureDraft, sizemarkResolver(t)))
	var found, failed, skipped int
	for _, event := range events {
		values, ok := event.Event["measurements"].(map[string]any)
		if !ok {
			t.Fatalf("frame event without measurements: %+v", event.Event)
		}
		first, has := values["measure-1"].(map[string]any)
		if !has {
			t.Fatal("measure-1 (every frame) must be present on every frame event")
		}
		if first["found"] == true {
			found++
			if first["distance_mm"] != nil {
				t.Fatal("measure-1 has no scale entered: distance_mm must be null")
			}
			if groups, _ := first["groups"].([]any); len(groups) != 3 {
				t.Fatalf("measure-1 must carry 3 groups: %+v", first)
			}
		} else {
			failed++
			if first["distance_px"] != nil || first["groups"] != nil || first["reason"] == "" {
				t.Fatalf("a failed measurement must carry nulls and a reason: %+v", first)
			}
		}
		if _, has := values["measure-2"]; !has {
			skipped++
		}
	}
	if found == 0 || failed == 0 || skipped == 0 {
		t.Fatalf("expected found, failed and skipped results; got %d/%d/%d", found, failed, skipped)
	}
}

func TestDryRunFeedsMeasurements(t *testing.T) {
	runner := &dryRunner{python: testPython(t)}
	lc := buildContext(t, measureDraft, sizemarkResolver(t))
	cases := []struct {
		name, code, wantFailure string
	}{
		{"correct measurement logic", correctMeasureCode, ""},
		{"ignores found", `def main(event):
    if event.measurements["measure-1"].distance_px > 40:
        return EventLog(payload={})`, "TypeError"},
		{"assumes a skipped node is present", `def main(event):
    m = event.measurements["measure-2"]
    return EventLog(payload={"found": m.found})`, "KeyError"},
		{"assumes mm before the scale is entered", `def main(event):
    m = event.measurements.get("measure-1")
    if m is not None and m.found and m.distance_mm < 8:
        return EventLog(payload={})`, "TypeError"},
	}
	// Zone events never carry measurements; event.measurements must read as
	// None there, exactly as on the Edge (python_metadata_filter.go).
	zoneWithMeasure := buildContext(t, strings.Replace(zoneDraft, `    {"id": "n-vars",`, `    {"id": "n-measure", "type": "tool", "data": {"toolType": "measure", "nodeKey": "measure-1",
      "config": {"reference_model": "detector", "scale_method": "none"}}},
    {"id": "n-vars",`, 1), zoneResolver(t))
	zoneCode := `def main(event):
    if event.measurements is None:
        return None
    m = event.measurements.get("measure-1")
    return EventLog(payload={"found": m.found if m is not None else None})`
	if outcome := runner.run(context.Background(), zoneCode, zoneWithMeasure, nil); outcome.failure != "" {
		t.Fatalf("event.measurements must be None on zone events: %q", outcome.failure)
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			outcome := runner.run(context.Background(), tc.code, lc, nil)
			if tc.wantFailure == "" {
				if outcome.failure != "" {
					t.Fatalf("expected a clean dry-run, got %q", outcome.failure)
				}
				return
			}
			if !strings.Contains(outcome.failure, tc.wantFailure) {
				t.Fatalf("expected failure containing %q, got failure=%q note=%q", tc.wantFailure, outcome.failure, outcome.note)
			}
		})
	}
}
