package main

import (
	"bufio"
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

type ResourceHealth struct {
	CPUPercent      float64 `json:"cpu_percent"`
	RAMUsedBytes    uint64  `json:"ram_used_bytes"`
	RAMTotalBytes   uint64  `json:"ram_total_bytes"`
	DiskUsedBytes   uint64  `json:"disk_used_bytes"`
	DiskTotalBytes  uint64  `json:"disk_total_bytes"`
	DiskUsedPercent float64 `json:"disk_used_percent"`
	DiskPressure    string  `json:"disk_pressure,omitempty"`
	GPUPercent      float64 `json:"gpu_percent,omitempty"`
	TemperatureC    float64 `json:"temperature_c,omitempty"`
	UptimeSec       float64 `json:"uptime_sec"`
}

type RuntimeHealth struct {
	RuntimeFingerprint string             `json:"runtime_fingerprint,omitempty"`
	PipelineMode       string             `json:"pipeline_mode"`
	IngestSources      int                `json:"ingest_sources"`
	WorkflowBranches   int                `json:"workflow_branches"`
	ActiveDeployments  int                `json:"active_deployments"`
	Deployments        []DeploymentStatus `json:"deployments"`
	EngineCacheItems   int                `json:"engine_cache_items"`
	EngineCacheBytes   int64              `json:"engine_cache_bytes"`
	EngineBuilding     bool               `json:"engine_building"`

	// Single-ingest v2 only: live health of the Edge-owned camera pipeline
	// manager. Empty/false in per_deployment_v1 mode.
	IngestManagerUp       bool                 `json:"ingest_manager_up,omitempty"`
	IngestManagerRestarts int                  `json:"ingest_manager_restarts,omitempty"`
	IngestCameras         []IngestCameraStatus `json:"ingest_cameras,omitempty"`
	IngestBranches        []IngestBranchStatus `json:"ingest_branches,omitempty"`
}

type StorageHealth struct {
	EventSpoolItems int   `json:"event_spool_items"`
	EventSpoolBytes int64 `json:"event_spool_bytes"`
	EvidenceItems   int   `json:"evidence_items"`
	EvidenceBytes   int64 `json:"evidence_bytes"`
}

type ToolHealth struct {
	ToolKey             string     `json:"tool_key"`
	Kind                string     `json:"kind"`
	Status              string     `json:"status"`
	LatencyMS           float64    `json:"latency_ms,omitempty"`
	HTTPStatus          int        `json:"http_status,omitempty"`
	LastCheckedAt       *time.Time `json:"last_checked_at,omitempty"`
	LastSuccessAt       *time.Time `json:"last_success_at,omitempty"`
	ConsecutiveFailures int        `json:"consecutive_failures"`
	LastError           string     `json:"last_error,omitempty"`
}

// heartbeatHealthSnapshot keeps expensive filesystem/runtime telemetry off the
// heartbeat delivery path. A slow NAS, a large evidence spool, or a damaged
// mount must never make an otherwise healthy Edge appear offline.
type heartbeatHealthSnapshot struct {
	Resources  ResourceHealth
	Runtime    RuntimeHealth
	Storage    StorageHealth
	ToolHealth []ToolHealth
}

var cachedHeartbeatHealth atomic.Pointer[heartbeatHealthSnapshot]

func refreshHeartbeatHealth(cfg *Config) {
	snapshot := &heartbeatHealthSnapshot{
		Resources:  collectResourceHealth(cfg.RuntimeDir),
		Runtime:    collectRuntimeHealth(cfg),
		Storage:    collectStorageHealth(cfg),
		ToolHealth: collectToolHealth(cfg),
	}
	cachedHeartbeatHealth.Store(snapshot)
}

// RunHeartbeatHealthCollector refreshes best-effort telemetry independently
// from heartbeat delivery. The first scan intentionally runs in this worker,
// not inline in RunHeartbeat; if a filesystem walk stalls, heartbeat identity
// and camera status continue to reach the backend.
func RunHeartbeatHealthCollector(ctx context.Context) {
	for {
		refreshHeartbeatHealth(gConfig.Load())
		timer := time.NewTimer(30 * time.Second)
		select {
		case <-ctx.Done():
			if !timer.Stop() {
				<-timer.C
			}
			return
		case <-timer.C:
		}
	}
}

var cpuHealthSampler struct {
	sync.Mutex
	total uint64
	idle  uint64
}

func collectResourceHealth(path string) ResourceHealth {
	result := ResourceHealth{}
	if data, err := os.ReadFile("/proc/uptime"); err == nil {
		result.UptimeSec, _ = strconv.ParseFloat(strings.Fields(string(data))[0], 64)
	}
	if file, err := os.Open("/proc/meminfo"); err == nil {
		values := map[string]uint64{}
		scanner := bufio.NewScanner(file)
		for scanner.Scan() {
			fields := strings.Fields(scanner.Text())
			if len(fields) >= 2 {
				values[strings.TrimSuffix(fields[0], ":")], _ = strconv.ParseUint(fields[1], 10, 64)
			}
		}
		file.Close()
		result.RAMTotalBytes = values["MemTotal"] * 1024
		result.RAMUsedBytes = (values["MemTotal"] - values["MemAvailable"]) * 1024
	}
	result.DiskUsedBytes, result.DiskTotalBytes = diskUsage(path)
	if result.DiskTotalBytes > 0 {
		result.DiskUsedPercent = 100 * float64(result.DiskUsedBytes) / float64(result.DiskTotalBytes)
	}
	result.DiskPressure = currentDiskPressure()
	if data, err := os.ReadFile("/proc/stat"); err == nil {
		fields := strings.Fields(strings.SplitN(string(data), "\n", 2)[0])
		if len(fields) >= 5 {
			var total uint64
			for _, field := range fields[1:] {
				value, _ := strconv.ParseUint(field, 10, 64)
				total += value
			}
			idle, _ := strconv.ParseUint(fields[4], 10, 64)
			cpuHealthSampler.Lock()
			if cpuHealthSampler.total > 0 && total > cpuHealthSampler.total {
				result.CPUPercent = 100 * float64((total-cpuHealthSampler.total)-(idle-cpuHealthSampler.idle)) / float64(total-cpuHealthSampler.total)
			}
			cpuHealthSampler.total, cpuHealthSampler.idle = total, idle
			cpuHealthSampler.Unlock()
		}
	}
	if data, err := os.ReadFile("/sys/devices/gpu.0/load"); err == nil {
		value, _ := strconv.ParseFloat(strings.TrimSpace(string(data)), 64)
		result.GPUPercent = value / 10
	}
	matches, _ := filepath.Glob("/sys/class/thermal/thermal_zone*/temp")
	for _, match := range matches {
		if data, err := os.ReadFile(match); err == nil {
			value, _ := strconv.ParseFloat(strings.TrimSpace(string(data)), 64)
			if value/1000 > result.TemperatureC {
				result.TemperatureC = value / 1000
			}
		}
	}
	return result
}

func dirUsage(root string) (int, int64) {
	items, bytes := 0, int64(0)
	_ = filepath.Walk(root, func(_ string, info os.FileInfo, err error) error {
		if err == nil && info != nil && !info.IsDir() {
			items++
			bytes += info.Size()
		}
		return nil
	})
	return items, bytes
}

func collectRuntimeHealth(cfg *Config) RuntimeHealth {
	snapshot := gState.Snapshot()
	items, bytes := dirUsage(filepath.Join(cfg.RuntimeDir, "engine-cache"))
	active := 0
	for _, deployment := range snapshot.Deployments {
		if deployment.Status == "running" || deployment.Status == "deploying" || deployment.Status == "starting" {
			active++
		}
	}
	pipelineMode := "per_deployment_v1"
	ingestSources, workflowBranches := 0, 0
	var ingestCameras []IngestCameraStatus
	var ingestBranches []IngestBranchStatus
	ingestUp := false
	ingestRestarts := 0
	if cfg.SingleIngestV2 {
		pipelineMode = "single_ingest_v2"
		if topology, _, err := gSingleIngestCoordinator.Snapshot(); err == nil {
			ingestSources, workflowBranches = len(topology.Sources), len(topology.Branches)
		}
		if gIngestManager != nil {
			ingestCameras, ingestUp, ingestRestarts = gIngestManager.Snapshot()
			ingestBranches = gIngestManager.BranchSnapshot()
		}
	}
	return RuntimeHealth{RuntimeFingerprint: cfg.RuntimeFingerprint, PipelineMode: pipelineMode,
		IngestSources: ingestSources, WorkflowBranches: workflowBranches, ActiveDeployments: active,
		Deployments: snapshot.Deployments, EngineCacheItems: items, EngineCacheBytes: bytes,
		EngineBuilding:  tensorRTEngineBuilding.Load(),
		IngestManagerUp: ingestUp, IngestManagerRestarts: ingestRestarts,
		IngestCameras: ingestCameras, IngestBranches: ingestBranches}
}

func collectToolHealth(cfg *Config) []ToolHealth {
	entries, _ := os.ReadDir(filepath.Join(cfg.RuntimeDir, "tool-health"))
	result := []ToolHealth{}
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".json") {
			continue
		}
		data, err := os.ReadFile(filepath.Join(cfg.RuntimeDir, "tool-health", entry.Name()))
		var health ToolHealth
		if err == nil && json.Unmarshal(data, &health) == nil && (health.Kind == "http" || health.Kind == "plc") {
			result = append(result, health)
		}
	}
	return result
}

func collectStorageHealth(cfg *Config) StorageHealth {
	eventItems, eventBytes := dirUsage(cfg.EventSpoolDir)
	evidenceItems, evidenceBytes := dirUsage(cfg.EvidenceDir)
	return StorageHealth{EventSpoolItems: eventItems, EventSpoolBytes: eventBytes, EvidenceItems: evidenceItems, EvidenceBytes: evidenceBytes}
}

func productionHeartbeat(cfg *Config, cameras []CameraStatus) HeartbeatRequest {
	host, _ := os.Hostname()
	request := HeartbeatRequest{EdgeKey: cfg.EdgeKey, AppVersion: version, Platform: runtime.GOOS + "/" + runtime.GOARCH,
		Hostname: host, DeviceType: cfg.DeviceType, Cameras: cameras, Capabilities: RuntimeCapabilities(),
		Hardware: CachedHardwareInfo(), Update: currentBundleReport(cfg)}
	if health := cachedHeartbeatHealth.Load(); health != nil {
		request.Resources = health.Resources
		request.Runtime = health.Runtime
		request.Storage = health.Storage
		request.ToolHealth = append([]ToolHealth(nil), health.ToolHealth...)
	}
	return request
}
