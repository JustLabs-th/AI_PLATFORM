package quicksetup

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// fakeLLM answers each chat completion with the next code in order and keeps
// every request so tests can inspect the prompts.
type fakeLLM struct {
	t        *testing.T
	codes    []string
	requests []chatRequest
}

func (f *fakeLLM) server() *httptest.Server {
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/chat/completions" {
			f.t.Fatalf("unexpected path %s", r.URL.Path)
		}
		var request chatRequest
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
			f.t.Fatal(err)
		}
		f.requests = append(f.requests, request)
		code := f.codes[min(len(f.requests), len(f.codes))-1]
		content, _ := json.Marshal(map[string]any{"code": code, "explanation": "generated", "warnings": []string{}})
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{
			"message": map[string]any{"role": "assistant", "content": string(content)},
		}}})
	}))
}

func TestGenerateLogicCodeRetriesTheUserReportedCodeIntoCorrectOCR(t *testing.T) {
	llm := &fakeLLM{t: t, codes: []string{userReportedCode, correctOCRCode}}
	server := llm.server()
	defer server.Close()

	uc := New(server.URL+"/v1", "qwen3.8-27b", 5*time.Second, WithAPIKey("secret"), WithModelResolver(sizemarkResolver(t)))
	generated, err := uc.GenerateLogicCode(context.Background(), "project-1", json.RawMessage(sizemarkDraft), PackageContext{}, "อ่าน size mark แล้วบันทึกข้อความ")
	if err != nil {
		t.Fatal(err)
	}
	if generated.Code != correctOCRCode || len(llm.requests) != 2 {
		t.Fatalf("expected the retry to return the corrected code, got %d requests: %q", len(llm.requests), generated.Code)
	}
	system := llm.requests[0].Messages[0].Content
	if !strings.Contains(system, `"A","B","C"`) || !strings.Contains(system, "Tracking is OFF") {
		t.Fatalf("system prompt does not carry the Node Setup:\n%s", system)
	}
	feedback := llm.requests[1].Messages[3].Content
	if !strings.Contains(feedback, `"character" is not a valid class_name`) || !strings.Contains(feedback, `no field "zone_id"`) {
		t.Fatalf("retry did not feed the contract violations back: %s", feedback)
	}
}

func TestGenerateLogicCodeRunsTheDryRun(t *testing.T) {
	python := testPython(t)
	// Contract-valid (class_name exists on zone events and "forklift" is a real
	// class) but it reads class_name unguarded, which crashes on frame events.
	crashing := `def main(event):
    if event.class_name == "forklift":
        return EventLog(payload={"count": 1})
    return None`
	guarded := `def main(event):
    if event.get("transition") != "entered":
        return None
    if event.class_name == "forklift":
        return EventLog(payload={"count": 1}, evidence=Evidence(snapshot=True))
    return None`
	if reason := contractValidationError(crashing, buildContext(t, zoneDraft, zoneResolver(t))); reason != "" {
		t.Fatalf("test premise broken, the contract check already rejects it: %s", reason)
	}
	llm := &fakeLLM{t: t, codes: []string{crashing, guarded}}
	server := llm.server()
	defer server.Close()

	uc := New(server.URL+"/v1", "m", 5*time.Second, WithModelResolver(zoneResolver(t)), WithDryRunPython(python))
	generated, err := uc.GenerateLogicCode(context.Background(), "project-1", json.RawMessage(zoneDraft), PackageContext{}, "record forklifts entering the bay")
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(llm.requests[1].Messages[3].Content, "AttributeError: class_name") {
		t.Fatalf("dry-run failure was not fed back: %s", llm.requests[1].Messages[3].Content)
	}
	if !strings.Contains(strings.Join(generated.Warnings, " "), "ran cleanly") {
		t.Fatalf("expected the dry-run note in warnings, got %v", generated.Warnings)
	}
}

func TestGenerateLogicCodeFailsAfterRepeatedViolations(t *testing.T) {
	llm := &fakeLLM{t: t, codes: []string{userReportedCode}}
	server := llm.server()
	defer server.Close()

	uc := New(server.URL+"/v1", "m", 5*time.Second, WithModelResolver(sizemarkResolver(t)))
	_, err := uc.GenerateLogicCode(context.Background(), "project-1", json.RawMessage(sizemarkDraft), PackageContext{}, "read the size mark")
	if !errors.Is(err, ErrInvalidGeneration) || !strings.Contains(err.Error(), "character") {
		t.Fatalf("expected ErrInvalidGeneration naming the violation, got %v", err)
	}
}

func TestGenerateLogicCodeNotConfigured(t *testing.T) {
	_, err := New("", "m", time.Second).GenerateLogicCode(context.Background(), "p", json.RawMessage(sizemarkDraft), PackageContext{}, "x")
	if !errors.Is(err, ErrNotConfigured) {
		t.Fatalf("expected ErrNotConfigured, got %v", err)
	}
}

func TestDescribeLogicNeedsNoGenerator(t *testing.T) {
	description, err := New("", "m", time.Second, WithModelResolver(sizemarkResolver(t))).
		DescribeLogic(context.Background(), "project-1", json.RawMessage(sizemarkDraft), PackageContext{})
	if err != nil {
		t.Fatal(err)
	}
	if len(description.Context.Models) != 1 || !strings.Contains(description.GuidePrompt, "Return only one complete Python file") {
		t.Fatalf("unexpected description: %+v", description)
	}
}

func TestValidateMetadataLogicRejectsUnsafeCode(t *testing.T) {
	unsafe := []string{
		"import os\n\ndef main(event):\n    return None",
		"def main(event):\n    return open('/etc/passwd').read()",
		"def main(event):\n    while True:\n        pass",
		"def main(event):\n    for index in range(1000000000):\n        pass",
		"import itertools\n\ndef main(event):\n    for item in itertools.cycle(event.models):\n        pass",
		"def main(event):\n    tools.model.predict('model-1', event)",
		"class Reader:\n    pass\n\ndef main(event):\n    return None",
		"async def fetch(event):\n    return None\n\ndef main(event):\n    return None",
		"def main(event):\n    def inner(x):\n        return x\n    return inner(None)",
		"def walk(items):\n    return walk(items)\n\ndef main(event):\n    return walk([])",
		"def ping(n):\n    return pong(n)\n\ndef pong(n):\n    return ping(n)\n\ndef main(event):\n    return ping(1)",
		"def text(objs):\n    return ''\n\ndef text(objs):\n    return ''\n\ndef main(event):\n    return None",
		"def helper():\n    return None",
	}
	for _, code := range unsafe {
		if validateMetadataLogic(code) {
			t.Fatalf("accepted unsafe code:\n%s", code)
		}
	}
}

func TestRepairInstructionNamesTheRewrite(t *testing.T) {
	cases := map[string]string{
		"unsupported loop source: in range(": "chars[:cut1 + 1]",
		"unsupported operation: getattr(":    "resp.status_code",
		"classes, async functions and nested functions are not allowed; use module-level def helpers": "module level",
	}
	for reason, want := range cases {
		got := repairInstruction(reason)
		if !strings.Contains(got, reason) || !strings.Contains(got, want) {
			t.Errorf("repair for %q lacks %q:\n%s", reason, want, got)
		}
		if strings.Contains(got, "exactly one def main") {
			t.Errorf("repair for %q still says helpers are forbidden", reason)
		}
	}
	if got := repairInstruction("event has no field \"x\""); strings.Contains(got, "range(len(x))") {
		t.Errorf("unrelated failure got the range hint: %s", got)
	}
}

func TestLogicPromptDescribesHTTPResponseOnlyWithHTTPTool(t *testing.T) {
	withHTTP := logicPrompt(LogicContext{Tools: []ToolCapability{{NodeKey: "http-1", ToolType: "http"}}}, PackageContext{}, outputJSON)
	if !strings.Contains(withHTTP, "resp.status_code") || !strings.Contains(withHTTP, "do not raise for HTTP error statuses") {
		t.Fatalf("HTTP response contract missing from prompt")
	}
	if strings.Contains(logicPrompt(LogicContext{}, PackageContext{}, outputJSON), "resp.status_code") {
		t.Fatalf("HTTP response contract shown without an HTTP node")
	}
}

func TestValidateMetadataLogicRangeOnlyOverListLength(t *testing.T) {
	wrap := func(loop string) string {
		return "def main(event):\n    chars = event.models['model-1'].objects\n    total = 0\n    " + loop + ":\n        total += 1\n    return None"
	}
	for _, loop := range []string{
		"for i in range(len(chars))",
		"for i in range(len(chars) - 1)",
		"for i in range(1, len(chars))",
		"for i in range(1, len(chars) - 1)",
		"for i in range( len( chars ) -1 )",
		"for i in range(3)",
		"for i in range(1, 3)",
		"for i in range(999)",
	} {
		if reason := metadataLogicValidationError(wrap(loop), allowedImportRoots(nil)); reason != "" {
			t.Errorf("bounded %q rejected: %s", loop, reason)
		}
	}
	for _, loop := range []string{
		"for i in range(1000000000)",
		"for i in range(n)",
		"for i in range(len(chars) * 1000)",
		"for i in range(len(chars) + 1000000)",
		"for i in range(len(chars), 1000000000)",
		"for i in range(len(make_list()))",
		"for i in range(1000)",
		"for i in range(1, 1000000)",
		"for i in range(cut1 + 1)",
		"for i in range(3, n)",
	} {
		if reason := metadataLogicValidationError(wrap(loop), allowedImportRoots(nil)); reason == "" {
			t.Errorf("unbounded %q accepted", loop)
		}
	}
}

func TestValidateMetadataLogicAllowsModuleLevelHelpers(t *testing.T) {
	code := `import re

GAP_GROUPS = 3


def _normalize(value):
    return re.sub(r"\s+", "", value or "").upper()


def _read_groups(objects):
    chars = sorted(objects, key=lambda o: o["bbox"][0])
    gaps = [b["bbox"][0] - (a["bbox"][0] + a["bbox"][2]) for a, b in zip(chars, chars[1:])]
    return _normalize("".join(o["class_name"] for o in chars)), gaps


# main stays the entry point and may call helpers, which may call each other.
def main(event):
    model = (event.get("models") or {}).get("model-1") or {}
    text, gaps = _read_groups(model.get("objects") or [])
    return EventLog(payload={"text": text, "gaps": len(gaps)})`
	if reason := metadataLogicValidationError(code, allowedImportRoots(nil)); reason != "" {
		t.Fatalf("module-level helpers rejected: %s", reason)
	}
	tooMany := ""
	for i := 0; i <= maxHelperFunctions; i++ {
		tooMany += fmt.Sprintf("def h%d(x):\n    return x\n\n", i)
	}
	tooMany += "def main(event):\n    return None"
	if reason := metadataLogicValidationError(tooMany, allowedImportRoots(nil)); !strings.Contains(reason, "at most") {
		t.Fatalf("more than %d helpers accepted: %q", maxHelperFunctions, reason)
	}
}

func TestValidateMetadataLogicAllowsBoundedDetectionLoop(t *testing.T) {
	code := `def main(event):
    detections = event.models["ocr-model"]["objects"]
    characters = []
    for detection in detections:
        characters.append(detection["class_name"])
    return EventLog(payload={"text": "".join(characters)})`
	if reason := metadataLogicValidationError(code, allowedImportRoots(nil)); reason != "" {
		t.Fatalf("bounded event detection loop rejected: %s", reason)
	}
}

func TestValidateMetadataLogicRejectsLegacyDetectionsField(t *testing.T) {
	code := `def main(event):
    return EventLog(payload={"items": event.models["model-1"]["detections"]})`
	if reason := metadataLogicValidationError(code, allowedImportRoots(nil)); !strings.Contains(reason, "objects") {
		t.Fatalf("expected canonical objects-field error, got %q", reason)
	}
}

func TestMetadataLogicImportsFollowRuntimeLock(t *testing.T) {
	standard := "import math\n\ndef main(event):\n    return None"
	if reason := metadataLogicValidationError(standard, allowedImportRoots(nil)); reason != "" {
		t.Fatalf("standard library import rejected: %s", reason)
	}
	thirdParty := "import cv2\n\ndef main(event):\n    return None"
	if reason := metadataLogicValidationError(thirdParty, allowedImportRoots(nil)); reason == "" {
		t.Fatal("uninstalled third-party import was accepted")
	}
	installed := PackageContext{Installed: []LogicPackage{{Name: "opencv-python-headless", Version: "4.10.0"}}}
	if reason := metadataLogicValidationError(thirdParty, allowedImportRoots(installed.Installed)); reason != "" {
		t.Fatalf("installed package import rejected: %s", reason)
	}
}

func TestLogicRequirementValidation(t *testing.T) {
	zone := buildContext(t, zoneDraft, zoneResolver(t))
	prompt := "จับ object ภายใน zone: forklift >= 1 ส่ง 1 ไปยัง API และถ้าไม่มี case ให้ส่ง 0"
	stateless := `def main(event):
    if event.get("class_name") == "forklift":
        tools.http.post("http-1", "/", json={"value": 1})
    return None`
	if reason := logicRequirementValidationError(prompt, stateless, zone); !strings.Contains(reason, "Variables") {
		t.Fatalf("expected the tracked-count rule, got %q", reason)
	}
	noAPI := `def main(event):
    return None`
	if reason := logicRequirementValidationError("send the count to the API", noAPI, zone); !strings.Contains(reason, "HTTP") {
		t.Fatalf("expected the HTTP rule, got %q", reason)
	}
	// Without tracking a per-object count is impossible, so it is not demanded.
	untracked := buildContext(t, strings.Replace(zoneDraft, `"track": true`, `"track": false`, 1), zoneResolver(t))
	if reason := logicRequirementValidationError(prompt, stateless, untracked); reason != "" {
		t.Fatalf("tracked-count rule applied without tracking: %q", reason)
	}
}

func TestRepairInstructionSpellsOutTheLogsCall(t *testing.T) {
	reason := "dry-run: main(event) raised TypeError: _Logs.info() takes 2 positional arguments but 3 were given (main.py line 40) on a synthetic zone_transition event. "
	got := repairInstruction(reason)
	if !strings.Contains(got, "exactly one positional argument") || !strings.Contains(got, "f-string") {
		t.Fatalf("repair instruction does not spell out the logs call: %s", got)
	}
	if strings.Contains(repairInstruction("dry-run: main(event) raised ValueError: x"), "tools.logs") {
		t.Fatal("logs advice must only appear for a logs call error")
	}
}

func TestZoneHintOnlyForAMissingField(t *testing.T) {
	if got := kindHint(eventKindZone, "TypeError: _Logs.info() takes 2 positional arguments but 3 were given"); got != "" {
		t.Fatalf("unrelated error got a zone hint: %q", got)
	}
	if got := kindHint(eventKindZone, "TypeError: 'NoneType' object is not iterable"); got == "" {
		t.Fatal("a missing-field error lost its zone hint")
	}
}

func TestEmptyReplyIsNamedAndRepaired(t *testing.T) {
	_, reason, _ := (&UseCase{}).checkGeneration(context.Background(), "", "p", LogicContext{}, PackageContext{})
	if !strings.HasPrefix(reason, "model returned an empty answer") {
		t.Fatalf("reason = %q", reason)
	}
	if !strings.Contains(repairInstruction(reason), "answer immediately") {
		t.Fatal("repair instruction does not tell the model to stop reasoning")
	}
}
