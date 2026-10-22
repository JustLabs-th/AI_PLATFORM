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

// noPythonMainFallbackSource is the metadata logic used when a published
// definition has no python_main node. It preserves the pre-Hybrid Runtime
// direct-event behavior for real zone transitions (payload carries
// "transition") but drops per-frame detector/pose metadata frames, which are
// pushed to metadata logic only for aggregation: with nothing to consume them
// each frame would spool as an Event that fails the published output schema,
// ai-service rejects it 422, the Edge retries 422 as transient, and the spool
// grows ~5 files/sec/camera without bound.
const noPythonMainFallbackSource = "def main(event):\n" +
	"    if isinstance(event, dict) and \"transition\" not in event:\n" +
	"        return None\n" +
	"    return {\"payload\": event}\n"

// prepareDeepStreamLaunch creates every device-specific artifact before the
// native runtime is started. RTSP URLs are process-only environment values;
// neither the manifest nor its metadata contains camera credentials.
func prepareDeepStreamLaunch(ctx context.Context, cfg *Config, deployment DeploymentDTO, definitionJSON []byte, modelPaths map[string]string, run ultralyticsEngineRunner) (deepStreamLaunchPlan, error) {
	pythonSource, err := buildBootstrapScript(definitionJSON, deploymentEventContext(deployment))
	if err != nil {
		pythonSource = noPythonMainFallbackSource
	}
	manifest, err := compileDeepStreamManifest(definitionJSON, deployment, modelPaths)
	if err != nil {
		return deepStreamLaunchPlan{}, err
	}
	if len(manifest.Measures) > 0 && !cfg.SingleIngestV2 {
		// The per-deployment v1 runtime has no Measure support; running the
		// Workflow without it would silently drop event.measurements.
		return deepStreamLaunchPlan{}, fmt.Errorf("Image Measure nodes require SINGLE_INGEST_V2")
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

	environment, err := deepStreamCameraEnvironment(cfg, manifest.Sources)
	if err != nil {
		return deepStreamLaunchPlan{}, err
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

// deepStreamCameraEnvironment validates every source against the Edge's full
// camera registry. RTSP credentials remain process-only environment values.
// Native GigE sources need no URL: SINGLE_INGEST_V2 binds their saved MVS
// identity/config directly when it constructs the shared ingest topology.
func deepStreamCameraEnvironment(cfg *Config, sources []DeepStreamSource) ([]string, error) {
	configured := make(map[string]CameraConfig, len(cfg.Cameras))
	for _, camera := range cfg.Cameras {
		configured[camera.Key] = camera
	}
	environment := make([]string, 0, len(sources))
	for _, source := range sources {
		camera, ok := configured[source.CameraKey]
		if !ok {
			return nil, fmt.Errorf("camera_key %q is not configured on this Edge", source.CameraKey)
		}
		if camera.sourceType() == "gige_mvs" {
			if camera.GigE == nil {
				return nil, fmt.Errorf("camera_key %q has incomplete GigE configuration", source.CameraKey)
			}
			if !cfg.SingleIngestV2 {
				return nil, fmt.Errorf("camera_key %q requires SINGLE_INGEST_V2 for GigE", source.CameraKey)
			}
			continue
		}
		if camera.RtspURL == "" {
			return nil, fmt.Errorf("camera_key %q has no RTSP URL", source.CameraKey)
		}
		environment = append(environment, fmt.Sprintf("AI_CAMERA_RTSP_%d=%s", source.SourceID, camera.RtspURL))
	}
	return environment, nil
}
