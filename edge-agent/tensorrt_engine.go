package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
)

type TensorRTEngineSpec struct {
	ONNXPath           string `json:"onnx_path"`
	EnginePath         string `json:"engine_path"`
	Precision          string `json:"precision"`
	InputTensor        string `json:"input_tensor"`
	InputWidth         int    `json:"input_width"`
	InputHeight        int    `json:"input_height"`
	BatchSize          int    `json:"batch_size"`
	RuntimeFingerprint string `json:"runtime_fingerprint"`
}

type tensorRTEngineMetadata struct {
	CacheKey string `json:"cache_key"`
}

type tensorRTRunner func(context.Context, []string) error

// ensureTensorRTEngine returns true only when a new engine was built. TensorRT
// engines are device/runtime specific, so reuse is allowed solely when the
// complete cache fingerprint still matches.
func ensureTensorRTEngine(ctx context.Context, spec TensorRTEngineSpec, run tensorRTRunner) (bool, error) {
	if spec.ONNXPath == "" || spec.EnginePath == "" {
		return false, fmt.Errorf("TensorRT ONNX and engine paths are required")
	}
	if spec.Precision != "fp16" && spec.Precision != "fp32" {
		return false, fmt.Errorf("unsupported TensorRT precision %q", spec.Precision)
	}
	if spec.InputTensor == "" {
		spec.InputTensor = "images"
	}
	if spec.InputWidth <= 0 {
		spec.InputWidth = 640
	}
	if spec.InputHeight <= 0 {
		spec.InputHeight = 640
	}
	if spec.BatchSize <= 0 {
		spec.BatchSize = 1
	}

	onnxSHA, err := fileSHA256(spec.ONNXPath)
	if err != nil {
		return false, fmt.Errorf("hash ONNX: %w", err)
	}
	cacheInput, err := json.Marshal(struct {
		ONNXSHA string             `json:"onnx_sha256"`
		Spec    TensorRTEngineSpec `json:"spec"`
	}{ONNXSHA: onnxSHA, Spec: spec})
	if err != nil {
		return false, err
	}
	cacheSum := sha256.Sum256(cacheInput)
	cacheKey := hex.EncodeToString(cacheSum[:])
	metadataPath := spec.EnginePath + ".json"
	if engineCacheMatches(spec.EnginePath, metadataPath, cacheKey) {
		return false, nil
	}

	if err := os.MkdirAll(filepath.Dir(spec.EnginePath), 0750); err != nil {
		return false, fmt.Errorf("create engine directory: %w", err)
	}
	temporaryEngine := spec.EnginePath + ".tmp"
	_ = os.Remove(temporaryEngine)
	args := []string{
		"--onnx=" + spec.ONNXPath,
		"--saveEngine=" + temporaryEngine,
		fmt.Sprintf("--shapes=%s:%dx3x%dx%d", spec.InputTensor, spec.BatchSize, spec.InputHeight, spec.InputWidth),
		"--buildOnly",
	}
	if spec.Precision == "fp16" {
		args = append(args, "--fp16")
	}
	if err := run(ctx, args); err != nil {
		_ = os.Remove(temporaryEngine)
		return false, fmt.Errorf("build TensorRT engine: %w", err)
	}
	if info, err := os.Stat(temporaryEngine); err != nil || info.Size() == 0 {
		_ = os.Remove(temporaryEngine)
		return false, fmt.Errorf("TensorRT builder did not produce an engine")
	}
	if err := os.Rename(temporaryEngine, spec.EnginePath); err != nil {
		_ = os.Remove(temporaryEngine)
		return false, fmt.Errorf("publish TensorRT engine: %w", err)
	}
	metadata, _ := json.Marshal(tensorRTEngineMetadata{CacheKey: cacheKey})
	if err := writeFileAtomic(metadataPath, metadata, 0600); err != nil {
		return false, fmt.Errorf("write TensorRT engine metadata: %w", err)
	}
	return true, nil
}

func engineCacheMatches(enginePath, metadataPath, cacheKey string) bool {
	info, err := os.Stat(enginePath)
	if err != nil || info.Size() == 0 {
		return false
	}
	data, err := os.ReadFile(metadataPath)
	if err != nil {
		return false
	}
	var metadata tensorRTEngineMetadata
	return json.Unmarshal(data, &metadata) == nil && metadata.CacheKey == cacheKey
}

func fileSHA256(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return hex.EncodeToString(h.Sum(nil)), nil
}

func writeFileAtomic(path string, data []byte, mode os.FileMode) error {
	temporary := path + ".tmp"
	if err := os.WriteFile(temporary, data, mode); err != nil {
		return err
	}
	if err := os.Rename(temporary, path); err != nil {
		_ = os.Remove(temporary)
		return err
	}
	return nil
}
