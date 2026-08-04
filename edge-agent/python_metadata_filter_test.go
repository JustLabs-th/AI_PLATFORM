package main

import (
	"context"
	"encoding/json"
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
