package main

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
)

type deepStreamLaunchPlan struct {
	Executable   string
	ManifestPath string
	Environment  []string
	Manifest     DeepStreamManifest
	PythonSource string
}

// prepareDeepStreamLaunch creates every device-specific artifact before the
// native runtime is started. RTSP URLs are process-only environment values;
// neither the manifest nor its metadata contains camera credentials.
func prepareDeepStreamLaunch(ctx context.Context, cfg *Config, deployment DeploymentDTO, definitionJSON []byte, modelPaths map[string]string, run ultralyticsEngineRunner) (deepStreamLaunchPlan, error) {
	pythonSource, err := buildBootstrapScript(definitionJSON, deploymentEventContext(deployment))
	if err != nil {
		// Definitions published before Hybrid Runtime did not carry a
		// python_main node. Preserve their previous direct-event behavior.
		pythonSource = "def main(event):\n    return {\"payload\": event}\n"
	}
	manifest, err := compileDeepStreamManifest(definitionJSON, deployment, modelPaths)
	if err != nil {
		return deepStreamLaunchPlan{}, err
	}
	if cfg.RuntimeFingerprint == "" {
		return deepStreamLaunchPlan{}, fmt.Errorf("DEEPSTREAM_RUNTIME_FINGERPRINT is required")
	}
	if run == nil {
		run = commandUltralyticsRunner(cfg.EngineBuilderPython)
	}
	for i := range manifest.Models {
		model := &manifest.Models[i]
		spec := UltralyticsEngineSpec{ModelPath: model.ModelPath, EnginePath: model.EnginePath,
			Precision: model.Precision, InputWidth: 640, InputHeight: 640,
			BatchSize: len(manifest.Sources), RuntimeFingerprint: cfg.RuntimeFingerprint}
		sharedPath, err := sharedUltralyticsEnginePath(cfg, spec)
		if err != nil {
			return deepStreamLaunchPlan{}, fmt.Errorf("model %s: %w", model.ToolKey, err)
		}
		spec.EnginePath = sharedPath
		model.EnginePath = sharedPath
		if _, err := ensureUltralyticsEngine(ctx, spec, run); err != nil {
			return deepStreamLaunchPlan{}, fmt.Errorf("model %s: %w", model.ToolKey, err)
		}
		if model.Stage == "primary" {
			manifest.Inference = model.DeepStreamInference
		}
	}

	cameraURLs := make(map[string]string, len(cfg.Cameras))
	for _, camera := range cfg.Cameras {
		cameraURLs[camera.Key] = camera.RtspURL
	}
	environment := make([]string, 0, len(manifest.Sources))
	for _, source := range manifest.Sources {
		rtspURL := cameraURLs[source.CameraKey]
		if rtspURL == "" {
			return deepStreamLaunchPlan{}, fmt.Errorf("camera_key %q is not configured on this Edge", source.CameraKey)
		}
		environment = append(environment, fmt.Sprintf("AI_CAMERA_RTSP_%d=%s", source.SourceID, rtspURL))
	}

	workDir := filepath.Join(cfg.RuntimeDir, "deployments", deployment.ID)
	if err := os.MkdirAll(workDir, 0750); err != nil {
		return deepStreamLaunchPlan{}, fmt.Errorf("create deployment workdir: %w", err)
	}
	encoded, err := json.MarshalIndent(manifest, "", "  ")
	if err != nil {
		return deepStreamLaunchPlan{}, err
	}
	manifestPath := filepath.Join(workDir, "deepstream-manifest.json")
	if err := writeFileAtomic(manifestPath, encoded, 0600); err != nil {
		return deepStreamLaunchPlan{}, fmt.Errorf("write DeepStream manifest: %w", err)
	}
	return deepStreamLaunchPlan{Executable: cfg.DeepStreamBinary, ManifestPath: manifestPath, Environment: environment, Manifest: manifest, PythonSource: pythonSource}, nil
}
