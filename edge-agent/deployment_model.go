package main

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
)

type poseOutputMetadata struct {
	KeypointCount int      `json:"keypoint_count"`
	KeypointNames []string `json:"keypoint_names"`
}

// validateModelArtifactContract fails before download/export when a Workflow
// node and its selected artifact describe different inference outputs.
func validateModelArtifactContract(declaredTask string, info *ModelDownloadInfo) error {
	if info == nil {
		return fmt.Errorf("model artifact metadata is missing")
	}
	if declaredTask == "" {
		declaredTask = "detect"
	}
	artifactTask := info.TaskType
	if artifactTask == "" {
		artifactTask = "detect"
	}
	if artifactTask != declaredTask {
		return fmt.Errorf("workflow declares task %q but artifact provides %q", declaredTask, artifactTask)
	}
	if declaredTask == "detect" {
		// A model version trained before output_metadata existed legitimately
		// has an empty blob. The control plane no longer blocks deploying such
		// a workflow, so the Edge must not fail the whole deployment here
		// either — events for that node fall back to numeric class ids. Only a
		// metadata blob that is present but unparseable is a real contract
		// break.
		if len(info.OutputMetadata) == 0 || string(info.OutputMetadata) == "null" {
			return nil
		}
		var metadata struct {
			ClassNames []string `json:"class_names"`
		}
		if json.Unmarshal(info.OutputMetadata, &metadata) != nil {
			return fmt.Errorf("detect artifact output_metadata is not valid JSON")
		}
		return nil
	}
	var metadata poseOutputMetadata
	if len(info.OutputMetadata) == 0 || string(info.OutputMetadata) == "null" {
		return fmt.Errorf("pose artifact requires output_metadata.keypoint_count")
	}
	if err := json.Unmarshal(info.OutputMetadata, &metadata); err != nil {
		return fmt.Errorf("invalid pose output_metadata: %w", err)
	}
	if metadata.KeypointCount <= 0 {
		return fmt.Errorf("pose artifact requires output_metadata.keypoint_count greater than zero")
	}
	if len(metadata.KeypointNames) > 0 && len(metadata.KeypointNames) != metadata.KeypointCount {
		return fmt.Errorf("pose output_metadata has %d keypoint_names, expected %d", len(metadata.KeypointNames), metadata.KeypointCount)
	}
	return nil
}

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
