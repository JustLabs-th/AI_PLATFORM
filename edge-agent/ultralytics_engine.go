package main

import (
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

var engineBuildMu sync.Mutex
var tensorRTEngineBuilding atomic.Bool

const tensorRTEngineBuildTimeout = 45 * time.Minute
const tensorRTWorkspaceSize = "512M"

type UltralyticsEngineSpec struct {
	ModelPath          string `json:"model_path"`
	EnginePath         string `json:"engine_path"`
	Precision          string `json:"precision"`
	InputWidth         int    `json:"input_width"`
	InputHeight        int    `json:"input_height"`
	BatchSize          int    `json:"batch_size"`
	RuntimeFingerprint string `json:"runtime_fingerprint"`
}

type ultralyticsEngineRunner func(context.Context, UltralyticsEngineSpec) error

type lineForwardWriter struct {
	mu       sync.Mutex
	pending  string
	callback func(string)
}

func (w *lineForwardWriter) Write(p []byte) (int, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	w.pending += string(p)
	for {
		index := strings.IndexByte(w.pending, '\n')
		if index < 0 {
			break
		}
		w.callback(strings.TrimSuffix(w.pending[:index], "\r"))
		w.pending = w.pending[index+1:]
	}
	return len(p), nil
}

func (w *lineForwardWriter) Flush() {
	w.mu.Lock()
	defer w.mu.Unlock()
	if w.pending != "" {
		w.callback(w.pending)
		w.pending = ""
	}
}

const ultralyticsExportScript = `
import os, sys
from ultralytics import YOLO
src, dst, width, height, batch = sys.argv[1:]
result = YOLO(src).export(format="onnx", imgsz=(int(height), int(width)), batch=int(batch), device=0, simplify=True, verbose=False)
result = os.path.abspath(str(result))
dst = os.path.abspath(dst)
if result != dst:
    os.replace(result, dst)
`

func commandUltralyticsRunner(python string, callbacks ...func(string)) ultralyticsEngineRunner {
	return func(ctx context.Context, spec UltralyticsEngineSpec) error {
		onnxPath := spec.EnginePath + ".build.onnx"
		defer os.Remove(onnxPath)
		diagnostic := &tailBuffer{limit: 16 << 10}
		var callback func(string)
		if len(callbacks) > 0 {
			callback = callbacks[0]
		}
		forward := &lineForwardWriter{callback: callback}
		writers := []io.Writer{os.Stdout, diagnostic}
		if callback != nil {
			writers = append(writers, forward)
			defer forward.Flush()
		}
		stream := io.MultiWriter(writers...)
		cmd := exec.CommandContext(ctx, python, "-c", ultralyticsExportScript,
			spec.ModelPath, onnxPath, strconv.Itoa(spec.InputWidth), strconv.Itoa(spec.InputHeight),
			strconv.Itoa(spec.BatchSize))
		cmd.Stdout = stream
		cmd.Stderr = stream
		if err := cmd.Run(); err != nil {
			return fmt.Errorf("Ultralytics ONNX export failed: %w: %s", err, strings.TrimSpace(diagnostic.String()))
		}
		trtexec, err := findTRTExec()
		if err != nil {
			return err
		}
		buildFlags, err := tensorRTBuildFlags(ctx, trtexec)
		if err != nil {
			return err
		}
		args := []string{"--onnx=" + onnxPath, "--saveEngine=" + spec.EnginePath, "--memPoolSize=workspace:" + tensorRTWorkspaceSize}
		args = append(args, buildFlags...)
		if spec.Precision == "fp16" {
			args = append(args, "--fp16")
		}
		cmd = exec.CommandContext(ctx, trtexec, args...)
		cmd.Stdout = stream
		cmd.Stderr = stream
		if err := cmd.Run(); err != nil {
			return fmt.Errorf("trtexec TensorRT build failed: %w: %s", err, strings.TrimSpace(diagnostic.String()))
		}
		return nil
	}
}

func tensorRTBuildFlags(ctx context.Context, trtexec string) ([]string, error) {
	output, err := exec.CommandContext(ctx, trtexec, "--help").CombinedOutput()
	if err != nil {
		return nil, fmt.Errorf("inspect trtexec capabilities: %w: %s", err, strings.TrimSpace(string(output)))
	}
	return tensorRTBuildFlagsFromHelp(string(output)), nil
}

func tensorRTBuildFlagsFromHelp(help string) []string {
	flags := make([]string, 0, 3)
	if strings.Contains(help, "--buildOnly") {
		flags = append(flags, "--buildOnly")
	} else if strings.Contains(help, "--skipInference") {
		flags = append(flags, "--skipInference")
	}
	if strings.Contains(help, "--minTiming=") {
		flags = append(flags, "--minTiming=1")
	}
	if strings.Contains(help, "--avgTiming=") {
		flags = append(flags, "--avgTiming=1")
	}
	return flags
}

func findTRTExec() (string, error) {
	if path, err := exec.LookPath("trtexec"); err == nil {
		return path, nil
	}
	for _, path := range []string{"/usr/src/tensorrt/bin/trtexec", "/opt/nvidia/deepstream/deepstream/bin/trtexec"} {
		if info, err := os.Stat(path); err == nil && !info.IsDir() {
			return path, nil
		}
	}
	return "", fmt.Errorf("trtexec binary not found")
}

func ensureUltralyticsEngine(ctx context.Context, spec UltralyticsEngineSpec, run ultralyticsEngineRunner) (bool, error) {
	// TensorRT/Ultralytics export has a large transient unified-memory peak on
	// Jetson. Never let two deployments build engines concurrently.
	engineBuildMu.Lock()
	defer engineBuildMu.Unlock()
	if err := ctx.Err(); err != nil {
		return false, err
	}
	if spec.ModelPath == "" || spec.EnginePath == "" {
		return false, fmt.Errorf("model and engine paths are required")
	}
	if spec.Precision != "fp16" && spec.Precision != "fp32" {
		return false, fmt.Errorf("unsupported precision %q", spec.Precision)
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
	modelSHA, err := fileSHA256(spec.ModelPath)
	if err != nil {
		return false, fmt.Errorf("hash model: %w", err)
	}
	cacheInput, err := json.Marshal(struct {
		ModelSHA           string `json:"model_sha256"`
		Precision          string `json:"precision"`
		InputWidth         int    `json:"input_width"`
		InputHeight        int    `json:"input_height"`
		BatchSize          int    `json:"batch_size"`
		RuntimeFingerprint string `json:"runtime_fingerprint"`
	}{modelSHA, spec.Precision, spec.InputWidth, spec.InputHeight, spec.BatchSize, spec.RuntimeFingerprint})
	if err != nil {
		return false, err
	}
	sum := sha256.Sum256(cacheInput)
	cacheKey := hex.EncodeToString(sum[:])
	metadataPath := spec.EnginePath + ".json"
	if err := stripUltralyticsEngineMetadata(spec.EnginePath); err != nil {
		return false, fmt.Errorf("normalize cached TensorRT engine: %w", err)
	}
	if engineCacheMatches(spec.EnginePath, metadataPath, cacheKey) {
		return false, nil
	}
	if err := os.MkdirAll(filepath.Dir(spec.EnginePath), 0750); err != nil {
		return false, fmt.Errorf("create engine directory: %w", err)
	}
	_ = os.Remove(spec.EnginePath)
	buildCtx, cancelBuild := context.WithTimeout(ctx, tensorRTEngineBuildTimeout)
	defer cancelBuild()
	tensorRTEngineBuilding.Store(true)
	defer tensorRTEngineBuilding.Store(false)
	if err := run(buildCtx, spec); err != nil {
		_ = os.Remove(spec.EnginePath)
		if errors.Is(buildCtx.Err(), context.DeadlineExceeded) {
			return false, fmt.Errorf("build TensorRT engine timed out after %s", tensorRTEngineBuildTimeout)
		}
		return false, fmt.Errorf("build TensorRT engine: %w", err)
	}
	if err := stripUltralyticsEngineMetadata(spec.EnginePath); err != nil {
		_ = os.Remove(spec.EnginePath)
		return false, fmt.Errorf("strip Ultralytics engine metadata: %w", err)
	}
	if info, err := os.Stat(spec.EnginePath); err != nil || info.Size() == 0 {
		return false, fmt.Errorf("Ultralytics did not produce an engine")
	}
	metadata, _ := json.Marshal(tensorRTEngineMetadata{CacheKey: cacheKey})
	if err := writeFileAtomic(metadataPath, metadata, 0600); err != nil {
		return false, fmt.Errorf("write engine metadata: %w", err)
	}
	return true, nil
}

// sharedUltralyticsEnginePath returns a device-local content-addressed cache
// path. Deployments using identical weights/runtime/batch share one engine.
func sharedUltralyticsEnginePath(cfg *Config, spec UltralyticsEngineSpec) (string, error) {
	modelSHA, err := fileSHA256(spec.ModelPath)
	if err != nil {
		return "", fmt.Errorf("hash model for engine cache: %w", err)
	}
	encoded, err := json.Marshal(struct {
		ModelSHA           string `json:"model_sha256"`
		Precision          string `json:"precision"`
		InputWidth         int    `json:"input_width"`
		InputHeight        int    `json:"input_height"`
		BatchSize          int    `json:"batch_size"`
		RuntimeFingerprint string `json:"runtime_fingerprint"`
	}{modelSHA, spec.Precision, spec.InputWidth, spec.InputHeight, spec.BatchSize, spec.RuntimeFingerprint})
	if err != nil {
		return "", err
	}
	sum := sha256.Sum256(encoded)
	return filepath.Join(cfg.RuntimeDir, "engine-cache", hex.EncodeToString(sum[:])+".engine"), nil
}

// Ultralytics prefixes TensorRT's serialized blob with a 4-byte little-endian
// JSON length and JSON metadata. Its own loader understands that envelope;
// DeepStream/nvinfer expects the raw TensorRT blob and rejects the prefix with
// a magic-tag mismatch. Normalize both fresh and previously cached engines.
func stripUltralyticsEngineMetadata(path string) error {
	f, err := os.Open(path)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil {
		return err
	}
	if info.Size() < 5 {
		return nil
	}
	var prefix [4]byte
	if _, err := io.ReadFull(f, prefix[:]); err != nil {
		return err
	}
	metadataLength := int64(binary.LittleEndian.Uint32(prefix[:]))
	if metadataLength <= 1 || metadataLength > 1<<20 || 4+metadataLength >= info.Size() {
		return nil
	}
	metadata := make([]byte, metadataLength)
	if _, err := io.ReadFull(f, metadata); err != nil {
		return err
	}
	if !json.Valid(metadata) {
		return nil
	}
	temporary := path + ".raw.tmp"
	out, err := os.OpenFile(temporary, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, info.Mode().Perm())
	if err != nil {
		return err
	}
	_, copyErr := io.Copy(out, f)
	closeErr := out.Close()
	if copyErr != nil {
		_ = os.Remove(temporary)
		return copyErr
	}
	if closeErr != nil {
		_ = os.Remove(temporary)
		return closeErr
	}
	if err := f.Close(); err != nil {
		_ = os.Remove(temporary)
		return err
	}
	if err := os.Remove(path); err != nil {
		_ = os.Remove(temporary)
		return err
	}
	if err := os.Rename(temporary, path); err != nil {
		return err
	}
	return nil
}
