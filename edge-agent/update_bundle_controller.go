package main

import (
	"context"
	"log"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

type bundleUpdateReport struct {
	Supported    bool   `json:"supported"`
	GuardReady   bool   `json:"guard_ready"`
	KeyID        string `json:"key_id"`
	Fingerprint  string `json:"runtime_fingerprint"`
	Architecture string `json:"architecture"`
	RequestID    string `json:"request_id,omitempty"`
	Version      string `json:"version,omitempty"`
	State        string `json:"state,omitempty"`
	ErrorCode    string `json:"error_code,omitempty"`
}

var bundleMaintenance sync.RWMutex
var bundleInstalling atomic.Bool
var bundleSupervisor atomic.Pointer[DeploymentSupervisor]
var bundleController struct {
	sync.Mutex
	ctx   context.Context
	state bundleUpdateState
	busy  bool
	guard bool
}

func bundleStateDir() string { return getEnv("UPDATE_STATE_DIR", "/var/lib/edge-agent") }

func bundleGuardReady(ctx context.Context) bool {
	if runtime.GOOS != "linux" || runtime.GOARCH != "arm64" {
		return false
	}
	path := "/usr/local/bin/edge-agent-update-guard"
	file, err := os.Lstat(path)
	if err != nil || !file.Mode().IsRegular() || file.Mode().Perm()&0o111 == 0 || file.Mode().Perm()&0o022 != 0 {
		return false
	}
	guardCode, err := os.ReadFile(path)
	if err != nil || len(guardCode) > 64<<10 || !strings.Contains(string(guardCode), "EDGE_BUNDLE_GUARD_V1") {
		return false
	}
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	output, err := exec.CommandContext(ctx, "systemctl", "show", "edge-agent", "-p", "ExecStartPre", "-p", "RestartForceExitStatus").Output()
	if err != nil || !strings.Contains(string(output), path) {
		return false
	}
	// An ignored ExecStartPre failure cannot guarantee recovery of a torn pair.
	_, guardEntry, found := strings.Cut(string(output), "path="+path+" ;")
	if !found {
		return false
	}
	guardEntry, _, _ = strings.Cut(guardEntry, "}")
	if !strings.Contains(guardEntry, "ignore_errors=no") {
		return false
	}
	for _, line := range strings.Split(string(output), "\n") {
		if strings.HasPrefix(line, "RestartForceExitStatus=") {
			for _, value := range strings.Fields(strings.TrimPrefix(line, "RestartForceExitStatus=")) {
				if value == "75" {
					return true
				}
			}
		}
	}
	return false
}

func currentBundleReport(cfg *Config) *bundleUpdateReport {
	bundleController.Lock()
	state, guard := bundleController.state, bundleController.guard
	bundleController.Unlock()
	id := ""
	if key, err := parseBundlePublicKey(updatePublicKey); err == nil {
		id = bundleKeyID(key)
	}
	return &bundleUpdateReport{Supported: runtime.GOOS == "linux" && runtime.GOARCH == "arm64", GuardReady: guard,
		KeyID: id, Fingerprint: cfg.RuntimeFingerprint, Architecture: runtime.GOARCH,
		RequestID: state.RequestID, Version: state.Version, State: state.State, ErrorCode: state.ErrorCode}
}

func setBundleState(state bundleUpdateState) error {
	if err := writeBundleState(bundleStateDir(), state); err != nil {
		return err
	}
	bundleController.Lock()
	bundleController.state = state
	bundleController.Unlock()
	return nil
}

func bundleSafety(trigger string) string {
	gLocalLive.mu.Lock()
	local := len(gLocalLive.sessions)
	gLocalLive.mu.Unlock()
	if local > 0 {
		return "preview_active"
	}
	if gIngestManager == nil {
		return "ingest_unhealthy"
	}
	gIngestManager.mu.Lock()
	previews := len(gIngestManager.preview)
	gIngestManager.mu.Unlock()
	if previews > 0 {
		return "preview_active"
	}
	cameras, up, _ := gIngestManager.Snapshot()
	if !up {
		return "ingest_unhealthy"
	}
	for _, camera := range cameras {
		if camera.State != "streaming" {
			return "ingest_unhealthy"
		}
	}
	if supervisor := bundleSupervisor.Load(); supervisor != nil {
		supervisor.mu.Lock()
		defer supervisor.mu.Unlock()
		for _, deployment := range supervisor.procs {
			if deployment.status != "running" || deployment.stopping || deployment.upgrading || !deployment.backoffAt.IsZero() {
				return "deployment_transition"
			}
		}
		if trigger == "auto_idle" && len(supervisor.procs) > 0 {
			return "workflow_active"
		}
	}
	return ""
}

func startBundleUpdates(ctx context.Context) {
	state := readBundleState(bundleStateDir())
	guard := bundleGuardReady(ctx)
	bundleController.Lock()
	bundleController.ctx = ctx
	bundleController.state = state
	bundleController.guard = guard
	bundleController.Unlock()
	if state.Phase == "installing" {
		// The independent guard normally handles this before Agent startup.
		if restoreBundle(bundleStateDir(), "/usr/local/bin/edge-agent", "/usr/local/bin/ai-edge-ingest-manager", state, "interrupted_install") == nil {
			os.Exit(updateExitCode)
		}
		log.Print("[update] interrupted-install recovery failed")
		os.Exit(1)
	}
	if state.State == "installed_unverified" {
		key, err := parseBundlePublicKey(updatePublicKey)
		if err != nil || state.KeyID != bundleKeyID(key) || state.Version != version {
			if restoreBundle(bundleStateDir(), "/usr/local/bin/edge-agent", "/usr/local/bin/ai-edge-ingest-manager", state, "verify_failed") != nil {
				log.Print("[update] trust verification rollback failed")
			}
			os.Exit(updateExitCode)
		}
		go verifyRunningBundle(ctx, state)
	} else if state.State == "downloading" || state.State == "verifying" {
		state.State = "failed"
		state.ErrorCode = "interrupted_install"
		if setBundleState(state) != nil {
			log.Print("[update] could not persist interrupted update")
		}
	}
}

func queueBundleUpdate(info AgentUpdateInfo) {
	if !bundleRequestID.MatchString(info.RequestID) || !edgeBundleVersionRE.MatchString(info.Version) || (info.Trigger != "manual" && info.Trigger != "auto_idle") {
		return
	}
	bundleController.Lock()
	current := bundleController.state
	if bundleController.busy || !bundleController.guard || bundleController.ctx == nil || current.State == "installed_unverified" || current.Phase == "installing" ||
		(current.RequestID == info.RequestID && (current.State == "succeeded" || current.State == "failed" || current.State == "rolled_back" || current.State == "installed_unverified")) {
		bundleController.Unlock()
		return
	}
	bundleController.busy = true
	ctx := bundleController.ctx
	bundleController.Unlock()
	go func() {
		defer func() { bundleController.Lock(); bundleController.busy = false; bundleController.Unlock() }()
		state := bundleUpdateState{RequestID: info.RequestID, Version: info.Version}
		if reason := bundleSafety(info.Trigger); reason != "" {
			state.State = "deferred"
			state.ErrorCode = reason
			if setBundleState(state) != nil {
				log.Print("[update] state write failed")
			}
			return
		}
		state.State = "downloading"
		if setBundleState(state) != nil {
			return
		}
		cfg := gConfig.Load()
		ctx, cancel := context.WithTimeout(ctx, 15*time.Minute)
		defer cancel()
		stage, err := prepareBundle(ctx, info, version, cfg.RuntimeFingerprint, runtime.GOARCH, bundleStateDir(), &http.Client{Timeout: 15 * time.Minute})
		if err != nil {
			state.State = "failed"
			state.ErrorCode = "verify_failed"
			if setBundleState(state) != nil {
				log.Print("[update] state write failed")
			}
			log.Print("[update] signed bundle preparation failed")
			return
		}
		defer os.RemoveAll(stage)
		state.State = "verifying"
		if setBundleState(state) != nil {
			return
		}
		bundleMaintenance.Lock()
		defer bundleMaintenance.Unlock()
		if reason := bundleSafety(info.Trigger); reason != "" {
			state.State = "deferred"
			state.ErrorCode = reason
			if setBundleState(state) != nil {
				log.Print("[update] state write failed")
			}
			return
		}
		if ctx.Err() != nil {
			state.State = "failed"
			state.ErrorCode = "download_failed"
			if setBundleState(state) != nil {
				log.Print("[update] state write failed")
			}
			return
		}
		agentPath, err := os.Executable()
		if err == nil {
			agentPath, err = filepath.EvalSymlinks(agentPath)
		}
		if err != nil || agentPath != "/usr/local/bin/edge-agent" || cfg.IngestManagerBinary != "/usr/local/bin/ai-edge-ingest-manager" {
			state.State = "failed"
			state.ErrorCode = "install_failed"
			if setBundleState(state) != nil {
				log.Print("[update] state write failed")
			}
			return
		}
		bundleInstalling.Store(true)
		if err = commitBundle(stage, bundleStateDir(), agentPath, cfg.IngestManagerBinary, state); err != nil {
			recovered := readBundleState(bundleStateDir())
			if recovered.RequestID != state.RequestID {
				recovered = state
			}
			if recovered.State != "rolled_back" {
				recovered.State = "failed"
				recovered.ErrorCode = "install_failed"
				if setBundleState(recovered) != nil {
					log.Print("[update] state write failed")
				}
			}
			log.Print("[update] installation failed; restarting with recovery state")
		}
		os.Exit(updateExitCode)
	}()
}

var bundleStableFor = 2 * time.Minute
var bundleVerifyDeadline = 5 * time.Minute

func verifyRunningBundle(ctx context.Context, state bundleUpdateState) {
	started := time.Now()
	stable := time.Time{}
	lastRestarts := -1
	ticker := time.NewTicker(5 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case now := <-ticker.C:
			up := false
			restarts := 0
			if gIngestManager != nil {
				_, up, restarts = gIngestManager.Snapshot()
			}
			if !up || restarts != lastRestarts {
				stable = time.Time{}
				lastRestarts = restarts
			}
			if up && stable.IsZero() {
				stable = now
			}
			if !stable.IsZero() && now.Sub(stable) >= bundleStableFor {
				state.State = "succeeded"
				state.Phase = "complete"
				state.ErrorCode = ""
				if setBundleState(state) != nil {
					log.Print("[update] verification state write failed")
				}
				return
			}
			if now.Sub(started) >= bundleVerifyDeadline {
				bundleMaintenance.Lock()
				bundleInstalling.Store(true)
				if restoreBundle(bundleStateDir(), "/usr/local/bin/edge-agent", "/usr/local/bin/ai-edge-ingest-manager", state, "native_unhealthy") != nil {
					log.Print("[update] native-health rollback failed")
				}
				os.Exit(updateExitCode)
			}
		}
	}
}
