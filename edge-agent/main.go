package main

import (
	"context"
	"log"
	"os"
	"os/signal"
	"runtime"
	"syscall"
)

// version is injected from platform-version.yaml by deploy/deploy.ps1.
var version = "dev"

var gRuntimeManager *RuntimeManager
var gPythonToolsDir string
var gEvidenceManager *EvidenceManager

func main() {
	if len(os.Args) > 1 && (os.Args[1] == "--verify-update-bundle" || os.Args[1] == "--install-update-bundle") {
		if err := runOfflineBundle(os.Args[1:]); err != nil {
			log.Print("signed bundle operation failed")
			os.Exit(1)
		}
		return
	}
	log.SetFlags(log.Ldate | log.Ltime | log.Lmsgprefix)
	log.SetPrefix("[edge-agent] ")

	cfg := loadConfig()
	client := NewClient(cfg.ServerURL)

	log.Printf("starting edge-agent v%s  edge=%s  project=%s  device=%s",
		version, cfg.EdgeKey, cfg.ProjectKey, cfg.DeviceType)
	startUpdateVerification(getEnv("UPDATE_STATE_DIR", "/var/lib/edge-agent"), version)

	// Self-register if we don't have a token yet and we have registration details
	if cfg.APIToken == "" && cfg.ServerURL != "" && cfg.EdgeKey != "" {
		if cfg.RegistrationSecret != "" {
			log.Printf("no token found — self-registering with server...")
			token, err := client.Register(cfg)
			if err != nil {
				log.Printf("self-register failed: %v — paste an admin-issued API token at http://localhost:%s to finish setup", err, cfg.WebPort)
			} else {
				cfg.APIToken = token
				if err := saveToken(cfg.TokenFile, token); err != nil {
					// The in-memory token still works for this run, but it is
					// gone on restart and the backend has already burned the
					// one-time plaintext — say so loudly rather than silently
					// re-registering (and creating a duplicate Edge) later.
					log.Printf("registered, but persisting the token to %s failed: %v", cfg.TokenFile, err)
				} else {
					log.Printf("registered successfully — token persisted to %s", cfg.TokenFile)
				}
			}
		} else {
			log.Printf("no API_TOKEN and no REGISTRATION_SECRET found — please configure and register via Web UI")
		}
	} else if cfg.APIToken == "" {
		log.Printf("unconfigured device — please navigate to http://localhost:%s to configure settings", cfg.WebPort)
	}

	log.Printf("heartbeat every %ds  cameras=%d  model-dir=%s",
		cfg.HeartbeatInterval, len(cfg.Cameras), cfg.ModelDir)
	if cfg.SingleIngestV2 {
		log.Printf("[single-ingest] v2 desired-state coordinator enabled")
		gIngestManager = NewIngestManager(cfg.IngestManagerBinary)
	}

	if err := os.MkdirAll(cfg.ModelDir, 0755); err != nil {
		log.Fatalf("create model dir: %v", err)
	}
	if err := os.MkdirAll(cfg.RuntimeDir, 0750); err != nil {
		log.Fatalf("create runtime dir: %v", err)
	}
	if err := os.MkdirAll(cfg.EventSpoolDir, 0700); err != nil {
		log.Fatalf("create event spool dir: %v", err)
	}
	if err := os.MkdirAll(cfg.EvidenceDir, 0700); err != nil {
		log.Fatalf("create evidence dir: %v", err)
	}
	pythonToolsDir, err := extractPythonTools(cfg.RuntimeDir)
	if err != nil {
		log.Fatalf("extract python_tools: %v", err)
	}
	gPythonToolsDir = pythonToolsDir
	gRuntimeManager = NewRuntimeManager(cfg.RuntimeDir, cfg.PythonExecutable, cfg.PythonVersion, cfg.PackageIndexURL)

	// Only the capture long-poll loop gets a cancellable context today —
	// RunHeartbeat/RunEventDispatcher have no shutdown handling of their own
	// (pre-existing; out of scope here to retrofit both uniformly).
	ctx, cancel := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer cancel()
	startBundleUpdates(ctx)
	gEvidenceManager = NewEvidenceManager(cfg, client)
	go gEvidenceManager.Run(ctx)
	go RunHeartbeatHealthCollector(ctx)
	if cfg.DiskGuardianEnabled {
		go RunDiskGuardian(ctx)
	}

	if gIngestManager != nil {
		go gIngestManager.Run(ctx)
		go gIngestManager.RunStallWatchdog(ctx)
	}
	go StartWebServer(cfg.WebPort)
	if store, err := NewLocalEventStore(cfg.LocalEventsDir); err != nil {
		log.Printf("[local-events] disabled: %v", err)
	} else {
		gLocalEvents = store
		go store.RunPruner(ctx.Done())
	}
	go RunEdgeDashboardSync(ctx, client, cfg.LocalEventsDir)
	go RunEventDispatcher(client)
	go RunLivePreviewPoll(ctx, client)
	go RunDeploymentSupervisor(ctx, client, gRuntimeManager)
	go RunHeartbeat(client)

	// The heartbeat loop predates cancellable shutdown and blocks forever.
	// Run it alongside the other workers so main can return as soon as the
	// signal context is cancelled; process exit then tears down the remaining
	// legacy loops without forcing systemd to wait for StopTimeoutSec.
	<-ctx.Done()
}

func RuntimeCapabilities() EdgeCapabilities {
	cfg := gConfig.Load()
	cached := []string{}
	if gRuntimeManager != nil {
		cached = gRuntimeManager.CachedRuntimeHashes()
	}
	return EdgeCapabilities{
		Platform:            runtime.GOOS + "/" + runtime.GOARCH,
		PythonVersions:      []string{cfg.PythonVersion},
		RuntimeAPIVersion:   "1",
		CachedRuntimeHashes: cached,
		Features:            append(edgeFeatures(cfg, gNativeFeatures), "edge_update_bundle_v1"),
	}
}

// platform returns a short OS/arch string sent in heartbeat payloads.
func platform() string {
	host, _ := os.Hostname()
	return runtime.GOOS + "/" + runtime.GOARCH + " " + host
}
