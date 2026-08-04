package main

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestEnsureTensorRTEngineBuildsAtomicallyAndReusesCache(t *testing.T) {
	dir := t.TempDir()
	onnxPath := filepath.Join(dir, "model.onnx")
	enginePath := filepath.Join(dir, "model.fp16.engine")
	if err := os.WriteFile(onnxPath, []byte("onnx-v1"), 0600); err != nil {
		t.Fatal(err)
	}
	spec := TensorRTEngineSpec{ONNXPath: onnxPath, EnginePath: enginePath, Precision: "fp16", InputTensor: "images", InputWidth: 640, InputHeight: 640, BatchSize: 2, RuntimeFingerprint: "trt-8.5.2-orin"}
	calls := 0
	runner := func(_ context.Context, args []string) error {
		calls++
		joinedArgs := strings.Join(args, " ")
		if !strings.Contains(joinedArgs, "--buildOnly") {
			t.Fatalf("TensorRT build must use --buildOnly: %v", args)
		}
		if strings.Contains(joinedArgs, "--skipInference") {
			t.Fatalf("TensorRT 8.5 does not support --skipInference: %v", args)
		}
		var output string
		for _, arg := range args {
			if strings.HasPrefix(arg, "--saveEngine=") {
				output = strings.TrimPrefix(arg, "--saveEngine=")
			}
		}
		if output == "" {
			t.Fatal("saveEngine argument missing")
		}
		return os.WriteFile(output, []byte("engine"), 0600)
	}
	built, err := ensureTensorRTEngine(context.Background(), spec, runner)
	if err != nil || !built {
		t.Fatalf("expected first build, built=%v err=%v", built, err)
	}
	if _, err := os.Stat(enginePath + ".tmp"); !os.IsNotExist(err) {
		t.Fatal("temporary engine was not removed")
	}
	built, err = ensureTensorRTEngine(context.Background(), spec, runner)
	if err != nil || built || calls != 1 {
		t.Fatalf("expected cache hit, built=%v calls=%d err=%v", built, calls, err)
	}
}

func TestEnsureTensorRTEngineRebuildsWhenONNXChanges(t *testing.T) {
	dir := t.TempDir()
	onnxPath := filepath.Join(dir, "model.onnx")
	enginePath := filepath.Join(dir, "model.engine")
	_ = os.WriteFile(onnxPath, []byte("v1"), 0600)
	spec := TensorRTEngineSpec{ONNXPath: onnxPath, EnginePath: enginePath, Precision: "fp16", RuntimeFingerprint: "trt"}
	calls := 0
	runner := func(_ context.Context, args []string) error {
		calls++
		joinedArgs := strings.Join(args, " ")
		if !strings.Contains(joinedArgs, "--buildOnly") {
			t.Fatalf("TensorRT build must use --buildOnly: %v", args)
		}
		if strings.Contains(joinedArgs, "--skipInference") {
			t.Fatalf("TensorRT 8.5 does not support --skipInference: %v", args)
		}
		for _, arg := range args {
			if strings.HasPrefix(arg, "--saveEngine=") {
				return os.WriteFile(strings.TrimPrefix(arg, "--saveEngine="), []byte("engine"), 0600)
			}
		}
		return nil
	}
	if _, err := ensureTensorRTEngine(context.Background(), spec, runner); err != nil {
		t.Fatal(err)
	}
	_ = os.WriteFile(onnxPath, []byte("v2"), 0600)
	built, err := ensureTensorRTEngine(context.Background(), spec, runner)
	if err != nil || !built || calls != 2 {
		t.Fatalf("expected rebuild, built=%v calls=%d err=%v", built, calls, err)
	}
}

func TestEnsureTensorRTEngineRemovesPartialOutputOnFailure(t *testing.T) {
	dir := t.TempDir()
	onnxPath := filepath.Join(dir, "model.onnx")
	enginePath := filepath.Join(dir, "model.engine")
	_ = os.WriteFile(onnxPath, []byte("v1"), 0600)
	runner := func(_ context.Context, args []string) error {
		for _, arg := range args {
			if strings.HasPrefix(arg, "--saveEngine=") {
				_ = os.WriteFile(strings.TrimPrefix(arg, "--saveEngine="), []byte("partial"), 0600)
			}
		}
		return context.DeadlineExceeded
	}
	_, err := ensureTensorRTEngine(context.Background(), TensorRTEngineSpec{ONNXPath: onnxPath, EnginePath: enginePath, Precision: "fp16"}, runner)
	if err == nil {
		t.Fatal("expected build failure")
	}
	if _, statErr := os.Stat(enginePath + ".tmp"); !os.IsNotExist(statErr) {
		t.Fatal("partial engine remains")
	}
}
