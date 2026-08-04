package main

import (
	"encoding/json"
	"log"
	"os"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
)

// FileConfig is the JSON-serialisable config stored in config.json.
// Secrets (APIToken, RegistrationSecret) are never written to the file.
type FileConfig struct {
	ServerURL         string         `json:"server_url"`
	ProjectKey        string         `json:"project_key"`
	EdgeKey           string         `json:"edge_key"`
	EdgeName          string         `json:"edge_name"`
	DeviceType        string         `json:"device_type"` // computer_runtime | mobile
	HeartbeatInterval int            `json:"heartbeat_interval_sec"`
	WebPort           string         `json:"web_port"`
	Cameras           []CameraConfig `json:"cameras"`
}

// Config is the full runtime config (file fields + secrets from env).
type Config struct {
	FileConfig

	// Secrets — from env only, never written to file
	APIToken            string
	TokenFile           string
	RegistrationSecret  string
	ModelDir            string
	RuntimeDir          string
	PythonExecutable    string
	PythonVersion       string
	PackageIndexURL     string
	EventSpoolDir       string
	EvidenceDir         string
	FFmpegBinary        string
	DeepStreamBinary    string
	TensorRTBuilder     string
	EngineBuilderPython string
	RuntimeFingerprint  string
	ConfigFile          string

	HeartbeatDuration time.Duration

	// DeploymentMemoryLimitMB caps a single deployment's resident memory
	// before the supervisor kills and restarts it — a safety net so one
	// runaway Workflow can't take down the whole device. Linux-only
	// enforcement (see resource_limits.go); 0 disables the check.
	DeploymentMemoryLimitMB int
}

// gConfig is the live config, hot-reloadable from the web UI.
var gConfig atomic.Pointer[Config]

func loadConfig() *Config {
	configFile := getEnv("CONFIG_FILE", "/var/lib/edge-agent/config.json")

	// Read JSON config (may not exist on first boot)
	fc := FileConfig{
		ServerURL:         getEnv("SERVER_URL", "https://192.168.89.15/srt-ai"),
		ProjectKey:        getEnv("PROJECT_KEY", ""),
		EdgeKey:           getEnv("EDGE_KEY", ""),
		EdgeName:          getEnv("EDGE_NAME", ""),
		DeviceType:        getEnv("DEVICE_TYPE", "computer_runtime"),
		HeartbeatInterval: 30,
		WebPort:           getEnv("WEB_PORT", "9090"),
	}
	if data, err := os.ReadFile(configFile); err == nil {
		if err := json.Unmarshal(data, &fc); err != nil {
			log.Printf("[config] parse %s: %v — using defaults", configFile, err)
		} else {
			log.Printf("[config] loaded %s", configFile)
		}
	} else {
		// No config file yet — also try CAMERAS env
		for _, pair := range strings.Split(os.Getenv("CAMERAS"), ",") {
			pair = strings.TrimSpace(pair)
			if pair == "" {
				continue
			}
			parts := strings.SplitN(pair, "=", 2)
			if len(parts) == 2 {
				fc.Cameras = append(fc.Cameras, CameraConfig{
					Key:     strings.TrimSpace(parts[0]),
					RtspURL: strings.TrimSpace(parts[1]),
				})
			}
		}
	}

	fc.ServerURL = strings.TrimSuffix(strings.TrimSpace(fc.ServerURL), "/")

	if fc.EdgeName == "" {
		fc.EdgeName = fc.EdgeKey
	}
	if fc.HeartbeatInterval <= 0 {
		fc.HeartbeatInterval = 30
	}
	if fc.WebPort == "" {
		fc.WebPort = "9090"
	}

	tokenFile := getEnv("TOKEN_FILE", "/var/lib/edge-agent/token")
	cfg := &Config{
		FileConfig:              fc,
		ConfigFile:              configFile,
		TokenFile:               tokenFile,
		ModelDir:                getEnv("MODEL_DIR", "/var/lib/edge-agent/models"),
		RuntimeDir:              getEnv("RUNTIME_DIR", "/var/lib/edge-agent/runtimes"),
		PythonExecutable:        getEnv("PYTHON_EXECUTABLE", "python3"),
		PythonVersion:           getEnv("PYTHON_VERSION", "3.12"),
		PackageIndexURL:         getEnv("PACKAGE_INDEX_URL", ""),
		EventSpoolDir:           getEnv("EVENT_SPOOL_DIR", "/var/lib/edge-agent/event-spool"),
		EvidenceDir:             getEnv("EVIDENCE_DIR", "/var/lib/edge-agent/evidence"),
		FFmpegBinary:            getEnv("FFMPEG_BINARY", "ffmpeg"),
		DeepStreamBinary:        getEnv("DEEPSTREAM_RUNTIME_BINARY", "/usr/local/bin/ai-deepstream-runtime"),
		TensorRTBuilder:         getEnv("TENSORRT_BUILDER", "/usr/src/tensorrt/bin/trtexec"),
		EngineBuilderPython:     getEnv("ENGINE_BUILDER_PYTHON", "/opt/ai-edge-engine-builder/bin/python3"),
		RuntimeFingerprint:      getEnv("DEEPSTREAM_RUNTIME_FINGERPRINT", ""),
		RegistrationSecret:      os.Getenv("REGISTRATION_SECRET"),
		HeartbeatDuration:       time.Duration(fc.HeartbeatInterval) * time.Second,
		DeploymentMemoryLimitMB: getEnvInt("DEPLOYMENT_MEMORY_LIMIT_MB", 1024),
	}

	// Load token: env first, then token file
	cfg.APIToken = os.Getenv("API_TOKEN")
	if cfg.APIToken == "" {
		if data, err := os.ReadFile(tokenFile); err == nil {
			cfg.APIToken = strings.TrimSpace(string(data))
		}
	}

	gConfig.Store(cfg)
	return cfg
}

// SaveFileConfig writes fc to the config file and hot-swaps the live config.
func SaveFileConfig(fc FileConfig) error {
	cur := gConfig.Load()

	data, err := json.MarshalIndent(fc, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(dirOf(cur.ConfigFile), 0755); err != nil {
		return err
	}
	if err := os.WriteFile(cur.ConfigFile, data, 0644); err != nil {
		return err
	}

	// hot-swap
	next := *cur
	next.FileConfig = fc
	next.HeartbeatDuration = time.Duration(fc.HeartbeatInterval) * time.Second
	gConfig.Store(&next)
	return nil
}

func saveToken(tokenFile, token string) {
	if err := os.MkdirAll(dirOf(tokenFile), 0755); err != nil {
		return
	}
	os.WriteFile(tokenFile, []byte(token), 0600)
}

func getEnv(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}

func getEnvInt(key string, fallback int) int {
	v := os.Getenv(key)
	if v == "" {
		return fallback
	}
	n, err := strconv.Atoi(v)
	if err != nil {
		return fallback
	}
	return n
}

func dirOf(path string) string {
	for i := len(path) - 1; i >= 0; i-- {
		if path[i] == '/' || path[i] == '\\' {
			return path[:i]
		}
	}
	return "."
}
