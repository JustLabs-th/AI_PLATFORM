package main

import (
	"context"
	"encoding/binary"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"testing"
)

func TestTensorRTBuildFlagsFromHelpSupportsTRT8AndTRT10(t *testing.T) {
	tests := []struct {
		name string
		help string
		want []string
	}{
		{"trt8", "--buildOnly description\n--minTiming=M description\n--avgTiming=M description", []string{"--buildOnly", "--minTiming=1", "--avgTiming=1"}},
		{"trt10", "--skipInference description\n--avgTiming=M description", []string{"--skipInference", "--avgTiming=1"}},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if got := tensorRTBuildFlagsFromHelp(test.help); !reflect.DeepEqual(got, test.want) {
				t.Fatalf("flags=%v want=%v", got, test.want)
			}
		})
	}
}

func TestEnsureUltralyticsEngineBuildsAndCachesByBatch(t *testing.T) {
	dir := t.TempDir()
	model := filepath.Join(dir, "model.pt")
	if err := os.WriteFile(model, []byte("weights"), 0600); err != nil {
		t.Fatal(err)
	}
	engine := filepath.Join(dir, "model.batch2.fp16.engine")
	spec := UltralyticsEngineSpec{ModelPath: model, EnginePath: engine, Precision: "fp16", InputWidth: 640, InputHeight: 640, BatchSize: 2, RuntimeFingerprint: "orin-trt8.5"}
	calls := 0
	runner := func(_ context.Context, got UltralyticsEngineSpec) error {
		calls++
		if (got.BatchSize != 2 && got.BatchSize != 3) || got.Precision != "fp16" {
			t.Fatalf("unexpected spec: %+v", got)
		}
		return os.WriteFile(got.EnginePath, []byte("engine"), 0600)
	}
	built, err := ensureUltralyticsEngine(context.Background(), spec, runner)
	if err != nil || !built {
		t.Fatalf("first build: built=%v err=%v", built, err)
	}
	built, err = ensureUltralyticsEngine(context.Background(), spec, runner)
	if err != nil || built || calls != 1 {
		t.Fatalf("cache hit: built=%v calls=%d err=%v", built, calls, err)
	}
	spec.BatchSize = 3
	built, err = ensureUltralyticsEngine(context.Background(), spec, runner)
	if err != nil || !built || calls != 2 {
		t.Fatalf("batch rebuild: built=%v calls=%d err=%v", built, calls, err)
	}
}

func TestStripUltralyticsEngineMetadata(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "model.engine")
	metadata, _ := json.Marshal(map[string]any{"batch": 2, "task": "detect"})
	data := make([]byte, 4, 4+len(metadata)+8)
	binary.LittleEndian.PutUint32(data, uint32(len(metadata)))
	data = append(data, metadata...)
	data = append(data, []byte("TRT-RAW!")...)
	if err := os.WriteFile(path, data, 0600); err != nil {
		t.Fatal(err)
	}
	if err := stripUltralyticsEngineMetadata(path); err != nil {
		t.Fatal(err)
	}
	got, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != "TRT-RAW!" {
		t.Fatalf("unexpected raw engine %q", got)
	}
	if err := stripUltralyticsEngineMetadata(path); err != nil {
		t.Fatalf("raw engine must be idempotent: %v", err)
	}
}

func TestCommandUltralyticsRunnerIncludesBoundedDiagnostic(t *testing.T) {
	runner := commandUltralyticsRunner(filepath.Join(t.TempDir(), "missing-python"))
	err := runner(context.Background(), UltralyticsEngineSpec{ModelPath: "model.pt", EnginePath: "model.engine", Precision: "fp16", BatchSize: 1})
	if err == nil {
		t.Fatal("expected missing builder error")
	}
}

func TestSharedUltralyticsEnginePathIsContentAddressed(t *testing.T) {
	dir := t.TempDir()
	modelA := filepath.Join(dir, "a.pt")
	modelB := filepath.Join(dir, "nested", "b.pt")
	if err := os.MkdirAll(filepath.Dir(modelB), 0750); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{modelA, modelB} {
		if err := os.WriteFile(path, []byte("same weights"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	cfg := &Config{RuntimeDir: dir}
	base := UltralyticsEngineSpec{Precision: "fp16", InputWidth: 640, InputHeight: 640, BatchSize: 2, RuntimeFingerprint: "orin-trt8.5"}
	base.ModelPath = modelA
	pathA, err := sharedUltralyticsEnginePath(cfg, base)
	if err != nil {
		t.Fatal(err)
	}
	base.ModelPath = modelB
	pathB, err := sharedUltralyticsEnginePath(cfg, base)
	if err != nil {
		t.Fatal(err)
	}
	if pathA != pathB {
		t.Fatalf("identical weights must share an engine: %q != %q", pathA, pathB)
	}
	base.BatchSize = 1
	pathBatch1, err := sharedUltralyticsEnginePath(cfg, base)
	if err != nil {
		t.Fatal(err)
	}
	if pathBatch1 == pathA {
		t.Fatal("different batch sizes must not share an engine")
	}
}
