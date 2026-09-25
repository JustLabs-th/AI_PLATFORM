package quicksetup

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestBuildLogicContextFromSizemarkWorkflow(t *testing.T) {
	lc := buildContext(t, sizemarkDraft, sizemarkResolver(t))

	if len(lc.Models) != 1 {
		t.Fatalf("models = %+v", lc.Models)
	}
	model := lc.Models[0]
	if model.NodeKey != "model-1" || !model.Resolved || model.ModelName != "ocr-sizemark" || model.ModelVersion != 1 {
		t.Fatalf("model not resolved from its version: %+v", model)
	}
	if strings.Join(model.ClassNames, "") != strings.Join(ocrClassNames, "") {
		t.Fatalf("class names = %v", model.ClassNames)
	}
	if model.Tracking || !model.isCharacterModel() {
		t.Fatalf("tracking/character detection wrong: %+v", model)
	}
	if lc.hasZones() || len(lc.EventKinds) != 1 || lc.EventKinds[0].Name != eventKindFrame {
		t.Fatalf("event kinds = %+v", lc.EventKinds)
	}
	if len(lc.Events) != 1 || lc.Events[0].EventType != "sizemark.read" || lc.Cameras[0].CameraKey != "tl5-cam" {
		t.Fatalf("camera/event capability wrong: %+v %+v", lc.Cameras, lc.Events)
	}
}

func TestLogicContextAndPromptNeverCarrySecrets(t *testing.T) {
	for name, draft := range map[string]string{"sizemark": sizemarkDraft, "zone": zoneDraft} {
		lc := buildContext(t, draft, zoneResolver(t))
		encoded, _ := json.Marshal(lc)
		prompts := string(encoded) + logicPrompt(lc, PackageContext{}, outputJSON) + logicPrompt(lc, PackageContext{}, outputPythonFile)
		for _, secret := range []string{"hunter2", "rtsp://", "s3cr3t-token", "plc-gateway.internal", "Authorization"} {
			if strings.Contains(prompts, secret) {
				t.Fatalf("%s: %q leaked into the logic context or prompt", name, secret)
			}
		}
	}
}

func TestPromptStatesTheSizemarkNodeSetup(t *testing.T) {
	lc := buildContext(t, sizemarkDraft, sizemarkResolver(t))
	prompt := logicPrompt(lc, PackageContext{}, outputJSON)
	classes, _ := json.Marshal(ocrClassNames)
	for _, want := range []string{
		string(classes),
		`event.models["model-1"].objects`,
		"No other field exists on an object",
		"Tracking is OFF",
		"single characters (OCR)",
		"sort them left to right by bbox[0]",
		"No camera zones are configured",
		`"sizemark.read"`,
		"snapshot is captured when the camera keeps exact frames (GigE cameras",
		"object_crop needs a single top-level bbox",
	} {
		if !strings.Contains(prompt, want) {
			t.Fatalf("prompt is missing %q:\n%s", want, prompt)
		}
	}
	if strings.Contains(prompt, "zone_transition —") {
		t.Fatal("prompt describes zone events for a Workflow without zones")
	}
}

func TestContractRejectsTheUserReportedCode(t *testing.T) {
	lc := buildContext(t, sizemarkDraft, sizemarkResolver(t))
	reason := contractValidationError(userReportedCode, lc)
	for _, want := range []string{`"character" is not a valid class_name`, `no field "zone_id"`, `no field "transition"`} {
		if !strings.Contains(reason, want) {
			t.Fatalf("expected %q in contract violations, got %q", want, reason)
		}
	}

	// Negative control: the class check is driven by the model's real class
	// list, not by the literal itself.
	lc.Models[0].ClassNames = append(lc.Models[0].ClassNames, "character")
	if reason := contractValidationError(userReportedCode, lc); strings.Contains(reason, `"character"`) {
		t.Fatalf("class check ignored the model's classes: %q", reason)
	}
}

func TestContractAcceptsCorrectOCRCode(t *testing.T) {
	lc := buildContext(t, sizemarkDraft, sizemarkResolver(t))
	if reason := contractValidationError(correctOCRCode, lc); reason != "" {
		t.Fatalf("correct OCR logic rejected: %s", reason)
	}
}

func TestContractChecksEachNodeSetupFact(t *testing.T) {
	sizemark := buildContext(t, sizemarkDraft, sizemarkResolver(t))
	zone := buildContext(t, zoneDraft, zoneResolver(t))
	cases := []struct {
		name string
		lc   LogicContext
		code string
		want string // "" means the code must pass
	}{
		{"unknown model key", sizemark, `def main(event):
    return event.models["model-2"].objects`, `no key "model-2"`},
		{"people on a detection model", sizemark, `def main(event):
    return event.models["model-1"].people`, "use .objects"},
		{"zone field without zones", sizemark, `def main(event):
    return event.get("zone_name")`, "no camera zones are configured"},
		{"unknown event field", sizemark, `def main(event):
    return event.text`, `event has no field "text"`},
		{"class literal via membership", sizemark, `def main(event):
    for obj in event.models["model-1"].objects:
        if obj.class_name in ("A", "size"):
            return EventLog(payload={})`, `"size" is not a valid class_name`},
		{"reversed class literal", sizemark, `def main(event):
    for obj in event.models["model-1"].objects:
        if "digit" == obj["class_name"]:
            return EventLog(payload={})`, `"digit" is not a valid class_name`},
		{"confidence used as a count", sizemark, `def main(event):
    for obj in event.models["model-1"].objects:
        if obj.confidence >= 1:
            return EventLog(payload={})`, "count distinct objects"},
		{"tool without a node", sizemark, `def main(event):
    tools.variables.set("variables-1", "n", 1)`, "none is connected"},
		{"camera tool in metadata logic", sizemark, `def main(event):
    return tools.camera.get_zones("camera-1")`, "cannot be used in main(event)"},
		{"unknown zone name", zone, `def main(event):
    if event.get("zone_name") == "Dock 9":
        return EventLog(payload={})`, `"Dock 9" is not a valid zone_name`},
		{"unknown transition", zone, `def main(event):
    if event.get("transition") == "enter":
        return EventLog(payload={})`, `"enter" is not a valid transition`},
		{"zone class uses the primary model's classes", zone, `def main(event):
    if event.get("class_name") == "truck":
        return EventLog(payload={})`, `"truck" is not a valid class_name`},
		{"wrong tool node key", zone, `def main(event):
    tools.http.post("http-2", "/count", json={"count": 1})`, `"http-2" is not a http node`},
		{"non-literal tool node key", zone, `def main(event):
    key = "variables-1"
    tools.variables.get(key, "n", 0)`, "must be the node key string"},
		{"pose fields", zone, `def main(event):
    pose = event.models.get("pose-1")
    if not pose:
        return None
    for person in pose.people:
        for point in person.keypoints:
            if point.score > 0.5:
                return EventLog(payload={})`, `keypoints have no field "score"`},
		{"valid zone occupancy logic", zone, `def main(event):
    transition = event.get("transition")
    if not transition:
        return None
    state_name = "bay:" + event.camera_key + ":" + event.class_name
    tracks = tools.variables.get("variables-1", state_name, [])
    if transition == "entered" and event.zone_name == "Loading Bay" and event.class_name in ["forklift", "pallet"]:
        tracks = tracks + [event.track_id]
    elif transition == "exited":
        tracks = [track for track in tracks if track != event.track_id]
    tools.variables.set("variables-1", state_name, tracks)
    tools.http.post("http-1", "/occupancy", json={"count": len(tracks)})
    if len(tracks) >= 2:
        return EventLog(payload={"count": len(tracks), "camera": event.camera_key}, evidence=Evidence(snapshot=True))
    return None`, ""},
		{"payload dict reusing a loop name is not an object", sizemark, `def main(event):
    for obj in event.models["model-1"].objects:
        pass
    obj = {"zone_id": 1}
    return EventLog(payload={"zone": obj["zone_id"]})`, ""},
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

func TestContractFallsBackWhenClassesAreUnknown(t *testing.T) {
	lc := buildContext(t, sizemarkDraft, nil)
	if lc.Models[0].Resolved || len(lc.Warnings) == 0 {
		t.Fatalf("expected an unresolved model with a warning: %+v", lc)
	}
	if reason := contractValidationError(userReportedCode, lc); strings.Contains(reason, "is not a valid class_name") || !strings.Contains(reason, `no field "zone_id"`) {
		t.Fatalf("unknown classes must skip the class check but keep field checks, got %q", reason)
	}
}

func TestTokenizerHandlesPythonStrings(t *testing.T) {
	toks, err := tokenizePython("x = r'a\\'b' + \"\"\"multi\nline\"\"\" + f\"{y}\" # comment 'z'\ny = 1e-5")
	if err != nil {
		t.Fatal(err)
	}
	var strs []pyToken
	var numbers []string
	for _, tok := range toks {
		switch tok.kind {
		case tokString:
			strs = append(strs, tok)
		case tokNumber:
			numbers = append(numbers, tok.text)
		}
	}
	if len(strs) != 3 || strs[0].text != `a\'b` || strs[1].text != "multi\nline" || !strs[2].fstring {
		t.Fatalf("unexpected strings: %+v", strs)
	}
	if len(numbers) != 1 || numbers[0] != "1e-5" {
		t.Fatalf("unexpected numbers (the comment must be skipped): %v", numbers)
	}
	if _, err := tokenizePython("x = 'unterminated\n"); err == nil {
		t.Fatal("unterminated string accepted")
	}
}
