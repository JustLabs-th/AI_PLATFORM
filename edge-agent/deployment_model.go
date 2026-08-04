package main

import (
	"fmt"
	"os"
	"path/filepath"
)

// syncDeploymentModel downloads the model version resolved for one Model
// node into its own per-deployment-per-node directory
// (RuntimeDir/deployments/{id}/model/{nodeKey}/), deliberately separate from
// the project-wide heartbeat model mechanism (model_sync.go's SyncModel /
// ModelDir "current" symlink) — a Workflow deployment must not fight that
// shared symlink with whatever else is using it, and different Model nodes
// in the same deployment must not collide on the same local file even if
// they resolve to different model versions. Returns ("", nil) when info is
// nil (this node has no trained model available). Reuses model_sync.go's
// download() helper (temp-file-then-rename) rather than duplicating it.
func syncDeploymentModel(cfg *Config, deploymentID, nodeKey string, info *ModelDownloadInfo) (string, error) {
	format := "pytorch"
	if cfg.DeviceType == "mobile" {
		format = "onnx"
	}
	return syncDeploymentModelFormat(cfg, deploymentID, nodeKey, info, format)
}

// syncDeploymentModelFormat selects the artifact required by a runtime.
// DeepStream and Python both request the original PyTorch weights. On Jetson,
// DeepStream builds its device-specific TensorRT engine through Ultralytics;
// this keeps YOLO graph/export compatibility inside the model framework.
func syncDeploymentModelFormat(cfg *Config, deploymentID, nodeKey string, info *ModelDownloadInfo, format string) (string, error) {
	if info == nil {
		return "", nil
	}
	downloadURL := info.DownloadURL
	ext := ".pt"
	if format == "onnx" {
		if info.OnnxURL == "" {
			return "", fmt.Errorf("model version %d has no ONNX artifact", info.VersionNum)
		}
		downloadURL = info.OnnxURL
		ext = ".onnx"
	} else if format != "pytorch" {
		return "", fmt.Errorf("unsupported model artifact format %q", format)
	}
	if downloadURL == "" {
		return "", fmt.Errorf("no download URL for model version %d", info.VersionNum)
	}

	dir := filepath.Join(cfg.RuntimeDir, "deployments", deploymentID, "model", nodeKey)
	if err := os.MkdirAll(dir, 0750); err != nil {
		return "", fmt.Errorf("create model dir: %w", err)
	}
	dest := filepath.Join(dir, fmt.Sprintf("model_v%d%s", info.VersionNum, ext))

	if _, err := os.Stat(dest); err == nil {
		return dest, nil // already downloaded — presigned URLs expire but the file itself doesn't change
	}
	if err := download(downloadURL, dest); err != nil {
		return "", fmt.Errorf("download model v%d: %w", info.VersionNum, err)
	}
	return dest, nil
}
