package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// Deployment status strings this supervisor treats as "should be running" —
// mirrors ai-service's domain.DeployStatus* constants (a separate Go
// module, so duplicated as literals rather than imported).
// deploymentShouldRun must include every status this supervisor's own
// report() calls ever set (deploying, starting, running — see
// startDeployment) in addition to the desired-state statuses a browser sets
// (pending, deployed) — omitting one is a self-inflicted stop: the instant
// this Edge reports a transitional status, reconcile's stop-loop reads it
// straight back from the next poll and, seeing a status it doesn't
// recognize as "running," kills the very process it just started
// (confirmed live: reporting "starting" without it listed here made every
// launch fail with "context canceled" moments after "process started").
func deploymentShouldRun(status string) bool {
	switch status {
	case "pending", "deploying", "deployed", "running",
		"building_runtime", "downloading", "installing", "starting":
		return true
	}
	return false
}

const (
	maxDeploymentRestarts  = 5
	deploymentStderrTailKB = 4
	// stabilityWindow is how long a launch must stay running before it's
	// promoted to "last known good" for rollback purposes. Long enough that
	// a config which crash-loops within seconds (the common case observed
	// live this session) never gets mistaken for healthy.
	stabilityWindow = 15 * time.Second
)

// deploymentEventContext builds the context configure_workflow() passes to
// tools.event.emit(). project_id/edge_id MUST be the database UUIDs the
// event ingestion endpoint authorizes against (envelope.EdgeID is compared
// directly to the authenticated Edge's ID) — never cfg.ProjectKey/EdgeKey,
// the human-readable keys local to this device's own config, which don't
// match anything server-side. Confirmed live: using the keys made every
// tools.event.emit() delivery fail with a 403 "event does not belong to
// authenticated edge". d.ProjectID/d.EdgeID come straight from ai-service's
// DeploymentDTO, which already carries the real UUIDs.
func deploymentEventContext(d DeploymentDTO) map[string]string {
	return map[string]string{
		"project_id":          d.ProjectID,
		"workflow_version_id": d.WorkflowVersionID,
		"deployment_id":       d.ID,
		"edge_id":             d.EdgeID,
	}
}

// needsUpgradeRestart reports whether a tracked, otherwise-healthy process
// needs to be killed and relaunched to pick up a new desired_revision.
// Gated on status == "running" specifically (not "deploying"/"starting") so
// an Upgrade bumped mid-launch doesn't interrupt that launch, and excludes
// an entry already mid-stop or mid-upgrade so this doesn't re-fire every
// reconcile pass while the old process is still exiting.
//
// desiredRevision != p.blockedRevision guards against a thrash loop: once a
// revision has crash-looped past maxDeploymentRestarts and been rolled back
// (see scheduleRestartOrDrop), p.runningRevision reverts to the last-good
// revision, which again differs from the still-bad desiredRevision — without
// this guard, the very next reconcile would immediately re-attempt the same
// known-bad upgrade, crash, roll back, and repeat forever. ai-service's
// desired_revision only ever increases (BumpDesiredRevision), so a real new
// upgrade attempt always produces a fresh value that clears this guard
// naturally; it can never equal a previously-blocked revision again.
func needsUpgradeRestart(p *deploymentProc, desiredRevision int) bool {
	return !p.stopping && !p.upgrading && p.status == "running" &&
		p.runningRevision != desiredRevision && desiredRevision != p.blockedRevision
}

// deploymentProc tracks one supervised Python process.
type deploymentProc struct {
	cancel          context.CancelFunc
	status          string // operator-visible only; authoritative status lives on ai-service
	restarts        int
	stopping        bool // true once an intentional stop/removal has been requested
	upgrading       bool // true once a revision-mismatch restart has been requested (see reconcile)
	runningRevision int  // DesiredRevision this process actually reached "running" against
	lastErr         string
	backoffAt       time.Time
	// secretEnv carries the deployment's resolved ${KEY} values for its
	// Python process only (workflow_secrets.go). Memory only; never logged.
	secretEnv []string

	// Rollback state (see scheduleRestartOrDrop and needsUpgradeRestart).
	hasLastGood        bool              // true once some revision has stabilized (see stabilityWindow)
	lastGoodScript     []byte            // bootstrap script that last stabilized
	lastGoodModelPaths map[string]string // nodeKey -> resolved local model path, for the revision that last stabilized
	lastGoodRevision   int
	rolledBack         bool // true while running lastGood as a fallback after a failed upgrade
	blockedRevision    int  // a desiredRevision that just crash-looped and was rolled back from

	// Resource-limit state (see resource_limits.go).
	killedForMemory bool
	memoryUsedMB    int
}

// DeploymentSupervisor reconciles the Edge's actually-running deployments
// against ai-service's desired-state snapshot, launching/killing Python
// processes and reporting status back.
type DeploymentSupervisor struct {
	mu    sync.Mutex
	procs map[string]*deploymentProc

	versionMu    sync.Mutex
	versionCache map[string]*WorkflowVersionDTO

	desiredMu sync.Mutex
	desired   []DeploymentDTO // last snapshot from PollDeployments — read by the local backoff ticker

	// exiting is set when the Agent process itself is shutting down, as
	// opposed to the backend asking for a deployment to stop.
	exiting atomic.Bool
}

// RunDeploymentSupervisor long-polls ai-service for this Edge's desired
// deployments and reconciles them. Cancellable via ctx: on shutdown, every
// tracked process is sent a best-effort stop.
func RunDeploymentSupervisor(ctx context.Context, client *Client, runtimeMgr *RuntimeManager) {
	s := &DeploymentSupervisor{
		procs:        map[string]*deploymentProc{},
		versionCache: map[string]*WorkflowVersionDTO{},
	}
	bundleSupervisor.Store(s)
	var cursor string

	// The network long-poll only wakes early on a server-side change, so a
	// purely local condition (a crash's backoff window elapsing, or an
	// upgrade needing to relaunch) would otherwise sit unnoticed until the
	// poll's own ~18s deadline. This ticker re-runs reconcile against
	// whatever desired-state snapshot was last seen, independent of the
	// poll, so those local conditions are checked on a ~1s cadence instead —
	// reconcile only mutates s.procs under s.mu, so calling it concurrently
	// from here and from the poll loop below is already safe.
	backoffTicker := time.NewTicker(time.Second)
	defer backoffTicker.Stop()
	go func() {
		for {
			select {
			case <-ctx.Done():
				return
			case <-backoffTicker.C:
				s.desiredMu.Lock()
				desired := s.desired
				s.desiredMu.Unlock()
				if desired == nil {
					continue
				}
				s.reconcile(ctx, client, runtimeMgr, desired)
				gState.SetDeployments(s.Snapshot())
			}
		}
	}()

	for {
		select {
		case <-ctx.Done():
			s.shutdown()
			return
		default:
		}

		cfg := gConfig.Load()
		if cfg.ServerURL == "" || cfg.APIToken == "" {
			if !sleepCtx(ctx, cfg.HeartbeatDuration) {
				s.shutdown()
				return
			}
			continue
		}
		client.SetBase(cfg.ServerURL)

		desired, newCursor, err := client.PollDeployments(ctx, cfg, cursor)
		if err != nil {
			log.Printf("[deployment] poll error: %v", err)
			if !sleepCtx(ctx, cfg.HeartbeatDuration) {
				s.shutdown()
				return
			}
			continue
		}
		if ctx.Err() != nil {
			s.shutdown()
			return
		}
		cursor = newCursor
		s.desiredMu.Lock()
		s.desired = desired
		s.desiredMu.Unlock()
		s.reconcile(ctx, client, runtimeMgr, desired)
		gState.SetDeployments(s.Snapshot())
	}
}

// Snapshot returns an operator-visible view of every currently-tracked
// deployment process for the local status API — no config, no payload.
func (s *DeploymentSupervisor) Snapshot() []DeploymentStatus {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]DeploymentStatus, 0, len(s.procs))
	for id, p := range s.procs {
		out = append(out, DeploymentStatus{ID: id, Status: p.status, Restarts: p.restarts, LastErr: p.lastErr})
	}
	return out
}

func (s *DeploymentSupervisor) shutdown() {
	s.exiting.Store(true)
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, p := range s.procs {
		p.stopping = true
		if p.cancel != nil {
			p.cancel()
		}
	}
}

func (s *DeploymentSupervisor) reconcile(ctx context.Context, client *Client, runtimeMgr *RuntimeManager, desired []DeploymentDTO) {
	bundleMaintenance.RLock()
	defer bundleMaintenance.RUnlock()
	if bundleInstalling.Load() {
		return
	}
	byID := make(map[string]DeploymentDTO, len(desired))
	for _, d := range desired {
		byID[d.ID] = d
	}

	s.mu.Lock()
	tracked := make(map[string]*deploymentProc, len(s.procs))
	for id, p := range s.procs {
		tracked[id] = p
	}
	s.mu.Unlock()

	// retryEligible extends deploymentShouldRun with one case it
	// deliberately excludes: a deployment THIS edge itself just reported as
	// "failed" and is still locally tracking for backoff-retry. The
	// server-side status field doubles as both "what the browser desires"
	// and "what this edge last observed" — there's no separate column — so
	// the instant a crash is reported, the very next poll's desired status
	// reads back "failed" too. Without this, deploymentShouldRun correctly
	// treats "failed" as should-not-run and the stop-loop below would mark
	// the entry stopping (blocking scheduleRestartOrDrop's own retry
	// forever) while the start-loop would never reconsider it — the
	// crash-backoff-restart logic would be unreachable dead code. Only
	// "failed" is special-cased, and only while an in-memory entry for it
	// already exists (alive) — a deployment this edge has never attempted,
	// or no longer remembers (e.g. after its own restart), stays exactly
	// what "failed" means: not auto-resurrected.
	retryEligible := func(status string, alive bool) bool {
		return deploymentShouldRun(status) || (status == "failed" && alive)
	}

	// Stop anything that should no longer run (removed from the desired
	// list entirely, or explicitly stopped/removed).
	for id := range tracked {
		d, stillDesired := byID[id]
		if !stillDesired || !retryEligible(d.Status, true) {
			s.stopDeployment(id)
		}
	}

	// Do not begin a replacement while an old runtime is still releasing
	// DeepStream/CUDA memory. This is especially important on 8 GB Jetsons:
	// TensorRT export otherwise overlaps the old runtime and can be OOM-killed.
	s.mu.Lock()
	hasStoppingRuntime := false
	for _, proc := range s.procs {
		if proc.stopping || proc.upgrading {
			hasStoppingRuntime = true
			break
		}
	}
	s.mu.Unlock()

	// Start anything desired-to-run that isn't already tracked, or whose
	// backoff window has elapsed after a prior crash. The new entry is
	// registered in s.procs HERE, synchronously, before the goroutine
	// starts — not inside startDeployment. Registering it there instead
	// left a race window: PollDeployments now returns near-instantly on
	// any status change (by design, so the poll doesn't hot-loop but also
	// doesn't sit idle for 18s on real changes), so the very act of
	// reporting "deploying" moments after a launch could wake the next
	// reconcile before the async goroutine had reached its own
	// s.procs[d.ID] = entry line, making that ID look untracked and
	// triggering a second, duplicate launch for the same deployment.
	for _, d := range desired {
		if hasStoppingRuntime {
			break
		}
		s.mu.Lock()
		p, alive := s.procs[d.ID]
		if !retryEligible(d.Status, alive) {
			s.mu.Unlock()
			continue
		}
		crashedPastBackoff := alive && !p.stopping && !p.backoffAt.IsZero() && time.Now().After(p.backoffAt)
		// A revision bump (Upgrade) on an otherwise-healthy, already-running
		// process needs a restart to pick up the new definition/config.
		// Cancel with upgrading (not stopping) set: startDeployment's exit
		// handler skips every status report on that path, since
		// UpgradeDeployment never touches desired_revision's sibling status
		// field — reporting "stopped" here would make the very next poll's
		// desired status look should-not-run and strand the upgrade
		// half-finished.
		if alive && needsUpgradeRestart(p, d.DesiredRevision) {
			p.upgrading = true
			if p.cancel != nil {
				p.cancel()
			}
		}
		if alive && !crashedPastBackoff {
			s.mu.Unlock()
			continue // already running/upgrading, or still within its backoff window
		}
		// Reuse the tracked entry across a backoff-triggered relaunch rather
		// than replacing it with a fresh zero-valued one — entry.restarts
		// (and the rollback state: hasLastGood/lastGoodScript/rolledBack/
		// blockedRevision) must accumulate across crash cycles for
		// maxDeploymentRestarts and rollback to ever trigger. A prior version
		// of this loop always allocated `entry := &deploymentProc{}` here
		// unconditionally, silently discarding that state on every single
		// backoff cycle — confirmed live: restarts effectively pinned at 1
		// forever (backoff stuck at the first 2s tier, never escalating to
		// 4/8/16/30s, and giveup/rollback never reachable) since every retry
		// started counting from a brand-new zero. Only a genuinely new,
		// never-tracked deployment ID gets a fresh entry.
		var entry *deploymentProc
		if alive {
			entry = p
			// Clear backoffAt now, still under s.mu, atomically with the
			// decision to relaunch — otherwise it stays "elapsed" until the
			// launched goroutine eventually fails again and calls
			// scheduleRestartOrRollback to set a fresh one. Any reconcile
			// pass that runs in that gap (the 1s ticker, or the poll loop —
			// both call reconcile independently, see RunDeploymentSupervisor)
			// would see the same stale past backoffAt and crashedPastBackoff
			// would still be true, launching a SECOND goroutine for the same
			// entry. Confirmed live: without this, a fast crash-loop produced
			// a duplicate-launch storm (a dozen+ processes started within the
			// same second for one deployment ID) the instant entries started
			// being reused instead of replaced fresh each time.
			entry.backoffAt = time.Time{}
		} else {
			entry = &deploymentProc{}
		}
		entry.status = "deploying"
		s.procs[d.ID] = entry
		s.mu.Unlock()
		go s.startDeployment(ctx, client, runtimeMgr, d, entry)
	}
}

func (s *DeploymentSupervisor) stopDeployment(id string) {
	if cfg := gConfig.Load(); cfg != nil && cfg.SingleIngestV2 {
		generation := gSingleIngestCoordinator.Remove(id)
		log.Printf("[single-ingest] removed deployment=%s generation=%d", id, generation)
	}
	s.mu.Lock()
	p, ok := s.procs[id]
	if ok {
		p.stopping = true
		// cancel is nil for the brief window between reconcile registering
		// a new entry and startDeployment's goroutine actually assigning
		// it — startDeployment checks p.stopping right after assigning
		// cancel and cancels immediately if it's already true, so a stop
		// requested in that window is not lost, just deferred slightly.
		if p.cancel != nil {
			p.cancel()
		}
		// A failed launch retained only for retry backoff has no child process
		// whose Wait path can remove it. Retiring that deployment must remove
		// the entry now, otherwise hasStoppingRuntime remains true forever and
		// blocks every newer pending deployment on this Edge.
		if p.status == "failed" || !p.backoffAt.IsZero() {
			delete(s.procs, id)
		}
	}
	s.mu.Unlock()
}

// startDeployment runs a deployment's full launch pipeline in its own
// goroutine. entry is already registered in s.procs by reconcile (see the
// comment there) before this goroutine starts — this function only fills
// in its cancel func and reports status transitions onto it.
func (s *DeploymentSupervisor) startDeployment(parentCtx context.Context, client *Client, runtimeMgr *RuntimeManager, d DeploymentDTO, entry *deploymentProc) {
	bundleMaintenance.RLock()
	if bundleInstalling.Load() {
		bundleMaintenance.RUnlock()
		return
	}
	// reconcile registered a deploying entry under the same gate. Its status
	// now prevents installation; never hold this lock for the runtime lifetime.
	bundleMaintenance.RUnlock()
	cfg := gConfig.Load()

	procCtx, cancel := context.WithCancel(parentCtx)
	s.mu.Lock()
	entry.cancel = cancel
	alreadyStopping := entry.stopping
	s.mu.Unlock()
	if alreadyStopping {
		cancel()
	}

	report := func(status, message, errMsg string, deployedRevision *int) {
		s.mu.Lock()
		if e, ok := s.procs[d.ID]; ok {
			e.status = status
			if errMsg != "" {
				e.lastErr = errMsg
			}
			if status == "running" && deployedRevision != nil {
				e.runningRevision = *deployedRevision
			}
		}
		s.mu.Unlock()
		_ = client.PostDeploymentStatus(cfg, d.ID, status, message, errMsg, deployedRevision)
	}

	fail := func(code, message string) {
		log.Printf("[deployment] %s: %s: %s", d.ID, code, message)
		entry.lastErr = message
		report("failed", "", message, nil)
		s.scheduleRestartOrDrop(d.ID, entry)
	}

	version, err := s.getVersion(client, cfg, d.WorkflowVersionID)
	if err != nil {
		fail("version_fetch_failed", err.Error())
		return
	}
	backend, err := workflowExecutionBackend(version.DefinitionJSON)
	if err != nil {
		fail("invalid_execution_backend", err.Error())
		return
	}

	if backend == "python" {
		spec, err := translateRuntimeLock(version)
		if err != nil {
			fail("invalid_runtime_lock", err.Error())
			return
		}

		report("deploying", "preparing Python runtime", "", nil)
		if err := runtimeMgr.Prepare(procCtx, spec, func(p RuntimeProgress) {
			report("deploying", p.Message, "", nil)
		}); err != nil {
			fail("runtime_prepare_failed", err.Error())
			return
		}
	}
	// Each Model node picks its own model version directly in its node
	// config (empty = this project's latest trained version, resolved
	// server-side; a UUID = a pinned version) — download and inject each
	// one independently rather than the deployment sharing a single model.
	modelNodeSpecs, err := listModelNodeSpecs(version.DefinitionJSON)
	if err != nil {
		fail("invalid_definition", err.Error())
		return
	}
	modelPaths := map[string]string{}
	modelInfos := map[string]*ModelDownloadInfo{}
	for _, nodeSpec := range modelNodeSpecs {
		nodeKey := nodeSpec.NodeKey
		report("deploying", "downloading model for "+nodeKey, "", nil)
		modelInfo, err := client.GetDeploymentModel(cfg, d.ID, nodeKey)
		if err != nil {
			fail("model_download_failed", err.Error())
			return
		}
		if err := validateModelArtifactContract(nodeSpec.Task, modelInfo); err != nil {
			fail("model_artifact_contract_mismatch", fmt.Sprintf("model %s: %v", nodeKey, err))
			return
		}
		modelFormat := "pytorch"
		path, err := syncDeploymentModelFormat(cfg, d.ID, nodeKey, modelInfo, modelFormat)
		if err != nil {
			fail("model_download_failed", err.Error())
			return
		}
		if path != "" {
			modelPaths[nodeKey] = path
			modelInfos[nodeKey] = modelInfo
		}
	}

	definitionJSON, err := mergeConfigOverrides(version.DefinitionJSON, d.ConfigOverrides)
	if err != nil {
		fail("invalid_config_overrides", err.Error())
		return
	}
	secretEnv, err := workflowSecretEnvironment(func(id string) (map[string]string, error) {
		return client.GetDeploymentSecrets(cfg, id)
	}, d.ID, definitionJSON)
	if err != nil {
		fail("secret_binding_failed", err.Error())
		return
	}
	s.mu.Lock()
	entry.secretEnv = secretEnv
	s.mu.Unlock()
	definitionJSON, err = injectModelClassNames(definitionJSON, modelInfos)
	if err != nil {
		fail("invalid_model_metadata", err.Error())
		return
	}
	if backend == "deepstream" {
		report("deploying", "preparing DeepStream deployment", "", nil)
		logBatcher := newDeploymentLogBatcher(func(lines string) {
			report("deploying", lines, "", nil)
		})
		engineRunner := commandUltralyticsRunner(cfg.EngineBuilderPython, logBatcher.Add)
		plan, err := prepareDeepStreamLaunch(procCtx, cfg, d, definitionJSON, modelPaths, func(ctx context.Context, spec UltralyticsEngineSpec) error {
			// ensureUltralyticsEngine invokes the runner only on a cache miss.
			// Reporting from here keeps logic-only deployments honest: a cache
			// hit never claims to be rebuilding TensorRT.
			report("deploying", "building TensorRT engine", "", nil)
			return engineRunner(ctx, spec)
		})
		logBatcher.Close()
		if err != nil {
			fail("deepstream_prepare_failed", err.Error())
			return
		}
		if cfg.SingleIngestV2 {
			generation, err := gSingleIngestCoordinator.Upsert(plan.Manifest)
			if err != nil {
				fail("single_ingest_topology_failed", err.Error())
				return
			}
			topology, _, err := gSingleIngestCoordinator.Snapshot()
			if err != nil {
				fail("single_ingest_topology_failed", err.Error())
				return
			}
			log.Printf("[single-ingest] shadow topology generation=%d sources=%d branches=%d", generation, len(topology.Sources), len(topology.Branches))
			s.launchSingleIngestAndSupervise(procCtx, client, cfg, d, entry, plan, d.DesiredRevision)
			return
		}
		s.launchDeepStreamAndSupervise(procCtx, client, runtimeMgr, cfg, d, entry, plan, d.DesiredRevision)
		return
	}
	definitionJSON, err = injectEdgeCameraURLs(definitionJSON, d.EdgeID, cfg.Cameras)
	if err != nil {
		fail("camera_binding_failed", err.Error())
		return
	}
	definitionJSON, err = injectModelKeysIfUnset(definitionJSON, modelPaths)
	if err != nil {
		fail("invalid_definition", err.Error())
		return
	}
	script, err := buildBootstrapScript(definitionJSON, deploymentEventContext(d))
	if err != nil {
		fail("invalid_definition", err.Error())
		return
	}

	s.launchAndSupervise(procCtx, client, runtimeMgr, cfg, d, entry, []byte(script), modelPaths, d.DesiredRevision)
}

// launchAndSupervise writes script to the deployment's workdir, runs it,
// enforces the configured memory limit, and handles the outcome — including
// falling back to entry's last-known-good script if a post-upgrade crash
// loop exhausts maxDeploymentRestarts (see the giving-up branch below).
// revision is what gets reported as deployed_revision if the launch reaches
// "running" — the desired revision for a fresh/upgrade launch, or
// entry.lastGoodRevision for a rollback relaunch, so ai-service's
// deployed_revision always reflects what's actually running, not what was
// merely attempted.
func (s *DeploymentSupervisor) launchAndSupervise(procCtx context.Context, client *Client, runtimeMgr *RuntimeManager, cfg *Config, d DeploymentDTO, entry *deploymentProc, script []byte, modelPaths map[string]string, revision int) {
	report := func(status, message, errMsg string, deployedRevision *int) {
		s.mu.Lock()
		if e, ok := s.procs[d.ID]; ok {
			e.status = status
			if errMsg != "" {
				e.lastErr = errMsg
			}
			if status == "running" && deployedRevision != nil {
				e.runningRevision = *deployedRevision
			}
		}
		s.mu.Unlock()
		_ = client.PostDeploymentStatus(cfg, d.ID, status, message, errMsg, deployedRevision)
	}

	workDir := filepath.Join(cfg.RuntimeDir, "deployments", d.ID)
	if err := os.MkdirAll(workDir, 0750); err != nil {
		log.Printf("[deployment] %s: workdir_failed: %v", d.ID, err)
		report("failed", "", err.Error(), nil)
		s.scheduleRestartOrDrop(d.ID, entry)
		return
	}
	scriptPath := filepath.Join(workDir, "main.py")
	if err := os.WriteFile(scriptPath, script, 0600); err != nil {
		log.Printf("[deployment] %s: workdir_failed: %v", d.ID, err)
		report("failed", "", err.Error(), nil)
		s.scheduleRestartOrDrop(d.ID, entry)
		return
	}

	pythonPath, err := s.pythonPathFor(client, runtimeMgr, cfg, d.WorkflowVersionID)
	if err != nil {
		log.Printf("[deployment] %s: runtime_not_ready: %v", d.ID, err)
		report("failed", "", err.Error(), nil)
		s.scheduleRestartOrDrop(d.ID, entry)
		return
	}

	report("starting", "launching process", "", nil)

	cmd := exec.CommandContext(procCtx, pythonPath, scriptPath)
	cmd.Dir = workDir
	cmd.Env = os.Environ()
	if gPythonToolsDir != "" {
		// python_tools isn't shipped alongside the bare binary (unlike the
		// Docker image, which bakes it in via ENV PYTHONPATH) — see
		// python_tools_embed.go. Prepend so it isn't shadowed by anything in
		// the process's existing environment.
		cmd.Env = append(cmd.Env, "PYTHONPATH="+gPythonToolsDir)
	}
	s.mu.Lock()
	cmd.Env = append(cmd.Env, entry.secretEnv...)
	s.mu.Unlock()
	stderrPipe, err := cmd.StderrPipe()
	if err != nil {
		report("failed", "", err.Error(), nil)
		s.scheduleRestartOrDrop(d.ID, entry)
		return
	}
	if err := cmd.Start(); err != nil {
		report("failed", "", err.Error(), nil)
		s.scheduleRestartOrDrop(d.ID, entry)
		return
	}
	log.Printf("[deployment] %s: process started (pid %d, revision %d)", d.ID, cmd.Process.Pid, revision)
	reportedRevision := revision
	report("running", "", "", &reportedRevision)

	stderrTail := &tailBuffer{limit: deploymentStderrTailKB << 10}
	go func() {
		_, _ = io.Copy(stderrTail, stderrPipe)
	}()

	memCtx, stopMemCheck := context.WithCancel(procCtx)
	defer stopMemCheck()
	go enforceMemoryLimit(memCtx, cmd.Process.Pid, cfg.DeploymentMemoryLimitMB, func(usedMB int) {
		log.Printf("[deployment] %s: memory limit exceeded (%dMB > %dMB) — killing", d.ID, usedMB, cfg.DeploymentMemoryLimitMB)
		s.mu.Lock()
		entry.killedForMemory = true
		entry.memoryUsedMB = usedMB
		s.mu.Unlock()
		_ = cmd.Process.Kill()
	})

	// Promote this launch to "last known good" once it survives
	// stabilityWindow without being stopped/upgraded/killed — a config that
	// crash-loops within seconds (the common case) never reaches this.
	stabilizeCtx, stopStabilize := context.WithCancel(procCtx)
	defer stopStabilize()
	go func() {
		select {
		case <-time.After(stabilityWindow):
			s.mu.Lock()
			entry.hasLastGood = true
			entry.lastGoodScript = script
			entry.lastGoodModelPaths = modelPaths
			entry.lastGoodRevision = revision
			entry.rolledBack = false
			s.mu.Unlock()
		case <-stabilizeCtx.Done():
		}
	}()

	waitErr := cmd.Wait()
	intentional := entry.stopping
	upgrading := entry.upgrading
	s.mu.Lock()
	killedForMemory := entry.killedForMemory
	memoryUsedMB := entry.memoryUsedMB
	entry.killedForMemory = false
	s.mu.Unlock()

	if upgrading {
		// Deliberately do NOT delete entry from s.procs and do NOT report any
		// status: UpgradeDeployment never touched the desired-state status
		// field, so there is nothing to reconcile it back to, and reporting
		// "stopped"/"failed" here would incorrectly flip that field and
		// strand the upgrade.
		//
		// entry must stay tracked (not deleted) so the relaunch reuses it —
		// preserving hasLastGood/lastGoodScript/restarts/rolledBack, which
		// rollback depends on. An earlier version of this branch deleted the
		// entry here (matching the pre-rollback code, which had no state
		// worth preserving), relying on reconcile's start-loop "not alive"
		// path to relaunch fresh; confirmed live that this silently threw
		// away hasLastGood on every single upgrade, making rollback
		// unreachable even when a stabilized good revision genuinely
		// existed. Clearing backoffAt to already-elapsed (not zero) is what
		// makes reconcile's existing crashedPastBackoff check pick this back
		// up on its very next pass, through the exact same reused-entry path
		// a crash-retry uses — no new relaunch mechanism needed.
		s.mu.Lock()
		entry.upgrading = false
		entry.status = "stopped"
		entry.backoffAt = time.Now().Add(-time.Second)
		s.mu.Unlock()
		return
	}
	if intentional {
		if cfg.SingleIngestV2 {
			gSingleIngestCoordinator.Remove(d.ID)
		}
		s.mu.Lock()
		delete(s.procs, d.ID)
		s.mu.Unlock()
		s.reportIntentionalStop(client, cfg, d.ID)
		return
	}
	if waitErr != nil {
		var msg string
		if killedForMemory {
			msg = fmt.Sprintf("killed: exceeded memory limit (%dMB > %dMB)", memoryUsedMB, cfg.DeploymentMemoryLimitMB)
		} else {
			msg = sanitizeExitError(waitErr, stderrTail.String())
		}
		log.Printf("[deployment] %s: process exited unexpectedly: %s", d.ID, msg)
		_ = client.PostDeploymentStatus(cfg, d.ID, "failed", "", msg, nil)
		entry.lastErr = msg
		// scheduleRestartOrRollback re-registers (or deletes, if giving up
		// without a rollback candidate) entry in s.procs itself.
		s.scheduleRestartOrRollback(procCtx, client, runtimeMgr, cfg, d, entry, revision)
		return
	}
	// Clean exit (status 0) with no stop requested — the Workflow's own code
	// finished running; nothing to restart unless the desired state changes.
	s.mu.Lock()
	delete(s.procs, d.ID)
	s.mu.Unlock()
	if cfg.SingleIngestV2 {
		gSingleIngestCoordinator.Remove(d.ID)
	}
	_ = client.PostDeploymentStatus(cfg, d.ID, "stopped", "process exited normally", "", nil)
}

// launchDeepStreamAndSupervise runs the native DeepStream runtime with a
// non-secret manifest. Camera URLs exist only in the child environment and
// are never included in command arguments or supervisor logs.
func (s *DeploymentSupervisor) launchDeepStreamAndSupervise(procCtx context.Context, client *Client, runtimeMgr *RuntimeManager, cfg *Config, d DeploymentDTO, entry *deploymentProc, plan deepStreamLaunchPlan, revision int) {
	report := func(status, message, errMsg string, deployedRevision *int) {
		s.mu.Lock()
		if e, ok := s.procs[d.ID]; ok {
			e.status = status
			if errMsg != "" {
				e.lastErr = errMsg
			}
			if status == "running" && deployedRevision != nil {
				e.runningRevision = *deployedRevision
			}
		}
		s.mu.Unlock()
		_ = client.PostDeploymentStatus(cfg, d.ID, status, message, errMsg, deployedRevision)
	}

	report("starting", "launching Python metadata logic", "", nil)
	s.mu.Lock()
	secretEnv := entry.secretEnv
	s.mu.Unlock()
	// Secrets go to the Python metadata process only, never to the native
	// DeepStream child launched below.
	metadataFilter, err := startPythonMetadataFilter(
		procCtx, cfg.PythonExecutable, filepath.Dir(plan.ManifestPath), filepath.Join(cfg.RuntimeDir, "tool-health"), plan.PythonSource, secretEnv...,
	)
	if err != nil {
		report("failed", "", err.Error(), nil)
		s.scheduleRestartOrDrop(d.ID, entry)
		return
	}
	defer metadataFilter.close()

	// Under v2 the camera pipeline lives in the Edge-wide ingest process, so
	// this deployment's events arrive on that process's stdout rather than on
	// the child launched below. Registering the sink is what gives those
	// events their envelope identity and routes them through this
	// deployment's Python logic.
	if cfg.SingleIngestV2 && gIngestManager != nil {
		gIngestManager.RegisterEventSink(d, plan.Manifest, metadataFilter)
		defer gIngestManager.UnregisterEventSink(d.ID)
	}

	report("starting", "launching DeepStream runtime", "", nil)
	cmd := exec.CommandContext(procCtx, plan.Executable, "--manifest", plan.ManifestPath)
	cmd.Dir = filepath.Dir(plan.ManifestPath)
	cmd.Env = append(os.Environ(), plan.Environment...)
	stdoutPipe, err := cmd.StdoutPipe()
	if err != nil {
		report("failed", "", err.Error(), nil)
		s.scheduleRestartOrDrop(d.ID, entry)
		return
	}
	stderrPipe, err := cmd.StderrPipe()
	if err != nil {
		report("failed", "", err.Error(), nil)
		s.scheduleRestartOrDrop(d.ID, entry)
		return
	}
	if err := cmd.Start(); err != nil {
		report("failed", "", err.Error(), nil)
		s.scheduleRestartOrDrop(d.ID, entry)
		return
	}
	log.Printf("[deployment] %s: DeepStream process started (pid %d, revision %d)", d.ID, cmd.Process.Pid, revision)
	reportedRevision := revision
	report("running", "", "", &reportedRevision)

	stderrTail := &tailBuffer{limit: deploymentStderrTailKB << 10}
	go func() { _, _ = io.Copy(stderrTail, stderrPipe) }()
	eventErr := make(chan error, 1)
	go func() {
		err := ingestDeepStreamEvents(stdoutPipe, cfg, d, plan.Manifest, metadataFilter)
		eventErr <- err
		if err != nil && cmd.Process != nil {
			_ = cmd.Process.Kill()
		}
	}()
	memCtx, stopMemCheck := context.WithCancel(procCtx)
	defer stopMemCheck()
	go enforceMemoryLimit(memCtx, cmd.Process.Pid, cfg.DeploymentMemoryLimitMB, func(usedMB int) {
		log.Printf("[deployment] %s: memory limit exceeded (%dMB > %dMB) — killing", d.ID, usedMB, cfg.DeploymentMemoryLimitMB)
		s.mu.Lock()
		entry.killedForMemory = true
		entry.memoryUsedMB = usedMB
		s.mu.Unlock()
		_ = cmd.Process.Kill()
	})

	waitErr := cmd.Wait()
	if streamErr := <-eventErr; streamErr != nil {
		waitErr = fmt.Errorf("DeepStream event stream failed: %w", streamErr)
	}
	s.mu.Lock()
	intentional := entry.stopping
	upgrading := entry.upgrading
	killedForMemory := entry.killedForMemory
	memoryUsedMB := entry.memoryUsedMB
	entry.killedForMemory = false
	s.mu.Unlock()
	if upgrading {
		s.mu.Lock()
		entry.upgrading = false
		entry.status = "stopped"
		entry.backoffAt = time.Now().Add(-time.Second)
		s.mu.Unlock()
		return
	}
	if intentional {
		if cfg.SingleIngestV2 {
			gSingleIngestCoordinator.Remove(d.ID)
		}
		s.mu.Lock()
		delete(s.procs, d.ID)
		s.mu.Unlock()
		s.reportIntentionalStop(client, cfg, d.ID)
		return
	}
	if waitErr != nil {
		message := sanitizeExitError(waitErr, stderrTail.String())
		if killedForMemory {
			message = fmt.Sprintf("killed: exceeded memory limit (%dMB > %dMB)", memoryUsedMB, cfg.DeploymentMemoryLimitMB)
		}
		log.Printf("[deployment] %s: DeepStream process exited unexpectedly: %s", d.ID, message)
		_ = client.PostDeploymentStatus(cfg, d.ID, "failed", "", message, nil)
		entry.lastErr = message
		s.scheduleRestartOrRollback(procCtx, client, runtimeMgr, cfg, d, entry, revision)
		return
	}
	s.mu.Lock()
	delete(s.procs, d.ID)
	s.mu.Unlock()
	if cfg.SingleIngestV2 {
		gSingleIngestCoordinator.Remove(d.ID)
	}
	_ = client.PostDeploymentStatus(cfg, d.ID, "stopped", "DeepStream process exited normally", "", nil)
}

func (s *DeploymentSupervisor) launchSingleIngestAndSupervise(procCtx context.Context, client *Client, cfg *Config, d DeploymentDTO, entry *deploymentProc, plan deepStreamLaunchPlan, revision int) {
	report := func(status, message, errMsg string, deployedRevision *int) {
		s.mu.Lock()
		if current, ok := s.procs[d.ID]; ok {
			current.status = status
			if errMsg != "" {
				current.lastErr = errMsg
			}
			if status == "running" && deployedRevision != nil {
				current.runningRevision = *deployedRevision
			}
		}
		s.mu.Unlock()
		_ = client.PostDeploymentStatus(cfg, d.ID, status, message, errMsg, deployedRevision)
	}

	if gIngestManager == nil {
		err := "single-ingest manager is not configured"
		report("failed", "", err, nil)
		s.scheduleRestartOrDrop(d.ID, entry)
		return
	}
	report("starting", "launching Python metadata logic", "", nil)
	s.mu.Lock()
	secretEnv := entry.secretEnv
	s.mu.Unlock()
	filter, err := startPythonMetadataFilter(procCtx, cfg.PythonExecutable, filepath.Dir(plan.ManifestPath), filepath.Join(cfg.RuntimeDir, "tool-health"), plan.PythonSource, secretEnv...)
	if err != nil {
		report("failed", "", err.Error(), nil)
		s.scheduleRestartOrDrop(d.ID, entry)
		return
	}
	defer filter.close()
	gIngestManager.RegisterEventSink(d, plan.Manifest, filter)
	defer gIngestManager.UnregisterEventSink(d.ID)

	report("starting", "attaching shared DeepStream branch", "", nil)
	expectedToken, err := gIngestManager.ExpectedBranchToken(d.ID)
	if err != nil {
		report("failed", "", err.Error(), nil)
		entry.lastErr = err.Error()
		s.scheduleRestartOrDrop(d.ID, entry)
		return
	}
	if err := gIngestManager.WaitForBranch(procCtx, d.ID, expectedToken, 30*time.Second); err != nil {
		if procCtx.Err() == nil {
			report("failed", "", err.Error(), nil)
			entry.lastErr = err.Error()
			s.scheduleRestartOrDrop(d.ID, entry)
		}
		return
	}
	reportedRevision := revision
	report("running", "", "", &reportedRevision)
	select {
	case <-procCtx.Done():
	case err := <-filter.done:
		if procCtx.Err() == nil {
			message := "Python metadata runtime exited"
			if err != nil {
				message += ": " + err.Error()
			}
			report("failed", "", message, nil)
			entry.lastErr = message
			s.scheduleRestartOrDrop(d.ID, entry)
			return
		}
	}

	s.mu.Lock()
	intentional := entry.stopping
	upgrading := entry.upgrading
	s.mu.Unlock()
	if upgrading {
		s.mu.Lock()
		entry.upgrading = false
		entry.status = "stopped"
		entry.backoffAt = time.Now().Add(-time.Second)
		s.mu.Unlock()
		return
	}
	if intentional {
		gSingleIngestCoordinator.Remove(d.ID)
		s.mu.Lock()
		delete(s.procs, d.ID)
		s.mu.Unlock()
		s.reportIntentionalStop(client, cfg, d.ID)
	}
}

// reportIntentionalStop tells the backend a stop it asked for has happened.
// Not when the Agent is only exiting (restart, upgrade, reboot): the status
// field is both the desired and the observed state, so "stopped" would make
// the next Agent process read the deployment as stopped and never start it
// again (seen 2026-09-25 after a plain systemctl restart). Leaving it as-is
// lets the restarted Agent resume the deployment.
func (s *DeploymentSupervisor) reportIntentionalStop(client *Client, cfg *Config, deploymentID string) {
	if s.exiting.Load() {
		log.Printf("[deployment] %s: agent shutting down; leaving the deployment's status for the next start", deploymentID)
		return
	}
	_ = client.PostDeploymentStatus(cfg, deploymentID, "stopped", "", "", nil)
}

// pythonPathFor resolves the interpreter path for a workflow version's
// locked runtime, preparing it first if this is the first time this
// supervisor has seen it. Kept separate from the version-fetch/prepare block
// in startDeployment because a rollback relaunch (see
// scheduleRestartOrRollback) reuses this without re-running the rest of that
// pipeline — the runtime lock never changes on an Upgrade, only
// config_overrides do, so it's always already prepared by this point.
func (s *DeploymentSupervisor) pythonPathFor(client *Client, runtimeMgr *RuntimeManager, cfg *Config, workflowVersionID string) (string, error) {
	version, err := s.getVersion(client, cfg, workflowVersionID)
	if err != nil {
		return "", err
	}
	spec, err := translateRuntimeLock(version)
	if err != nil {
		return "", err
	}
	return runtimeMgr.PythonPath(spec.RuntimeHash)
}

// canRollBackFrom reports whether a crash-looping revision that just
// exhausted maxDeploymentRestarts should fall back to entry's last-known-good
// launch rather than being dropped entirely: there must be a stabilized good
// launch (hasLastGood), it must not be the very revision that just failed
// (a config can't roll back to itself), and only one rollback is allowed per
// crash-loop episode (!entry.rolledBack) so a rolled-back launch that also
// fails doesn't rollback again into the same already-failed state.
func canRollBackFrom(entry *deploymentProc, failedRevision int) bool {
	return !entry.rolledBack && entry.hasLastGood && entry.lastGoodRevision != failedRevision
}

// scheduleRestartOrRollback re-tracks entry with an exponential backoff
// window so the next reconcile pass can relaunch it, same as
// scheduleRestartOrDrop — except that when retries are exhausted, instead of
// giving up outright it checks for a last-known-good script from before this
// failing revision and, if one exists, relaunches that directly rather than
// abandoning the deployment. Only one rollback is attempted per crash-loop
// episode (entry.rolledBack guards this): if the rolled-back launch itself
// later crash-loops, there is nothing better to fall back to, so it gives up
// exactly like scheduleRestartOrDrop always did.
func (s *DeploymentSupervisor) scheduleRestartOrRollback(procCtx context.Context, client *Client, runtimeMgr *RuntimeManager, cfg *Config, d DeploymentDTO, entry *deploymentProc, failedRevision int) {
	entry.restarts++
	if entry.restarts > maxDeploymentRestarts {
		s.mu.Lock()
		canRollback := canRollBackFrom(entry, failedRevision)
		s.mu.Unlock()
		if canRollback {
			log.Printf("[deployment] %s: giving up on revision %d after %d restarts — rolling back to last-known-good revision %d",
				d.ID, failedRevision, entry.restarts, entry.lastGoodRevision)
			s.mu.Lock()
			entry.restarts = 0
			entry.rolledBack = true
			entry.blockedRevision = failedRevision
			script := entry.lastGoodScript
			modelPaths := entry.lastGoodModelPaths
			goodRevision := entry.lastGoodRevision
			s.procs[d.ID] = entry
			s.mu.Unlock()
			go s.launchAndSupervise(procCtx, client, runtimeMgr, cfg, d, entry, script, modelPaths, goodRevision)
			return
		}
		log.Printf("[deployment] %s: giving up after %d restarts", d.ID, entry.restarts)
		s.mu.Lock()
		delete(s.procs, d.ID)
		s.mu.Unlock()
		return
	}
	backoff := time.Duration(1<<uint(entry.restarts)) * time.Second
	if backoff > 30*time.Second {
		backoff = 30 * time.Second
	}
	entry.backoffAt = time.Now().Add(backoff)
	s.mu.Lock()
	s.procs[d.ID] = entry
	s.mu.Unlock()
}

// scheduleRestartOrDrop is scheduleRestartOrRollback's behavior minus the
// rollback fallback — used for failures before a process ever launches
// (runtime/model/definition errors), where there is no running process to
// roll back from and entry carries no procCtx/client/cfg/d to relaunch with.
func (s *DeploymentSupervisor) scheduleRestartOrDrop(id string, entry *deploymentProc) {
	entry.restarts++
	if entry.restarts > maxDeploymentRestarts {
		log.Printf("[deployment] %s: giving up after %d restarts", id, entry.restarts)
		s.mu.Lock()
		delete(s.procs, id)
		s.mu.Unlock()
		return
	}
	backoff := time.Duration(1<<uint(entry.restarts)) * time.Second
	if backoff > 30*time.Second {
		backoff = 30 * time.Second
	}
	entry.backoffAt = time.Now().Add(backoff)
	s.mu.Lock()
	s.procs[id] = entry
	s.mu.Unlock()
}

func (s *DeploymentSupervisor) getVersion(client *Client, cfg *Config, versionID string) (*WorkflowVersionDTO, error) {
	s.versionMu.Lock()
	if v, ok := s.versionCache[versionID]; ok {
		s.versionMu.Unlock()
		return v, nil
	}
	s.versionMu.Unlock()

	v, err := client.GetWorkflowVersion(cfg, versionID)
	if err != nil {
		return nil, err
	}
	s.versionMu.Lock()
	s.versionCache[versionID] = v
	s.versionMu.Unlock()
	return v, nil
}

// pipRequirementLine renders one package's resolved version into a pip
// requirement line. ai-service's ResolveRuntime does not pin every package
// to one exact version — a tool that only declares a range constraint (e.g.
// Camera's opencv-python-headless ">=4.8,<5") with no exact/user override
// keeps that raw constraint string in RuntimePackage.Version, for pip
// itself to resolve. Only a bare version number (no leading comparison
// operator) needs the "==" pip requires for an exact pin; a string that
// already starts with an operator (>=, <=, ==, !=, ~=, >, <) must be
// concatenated as-is, or pip sees a malformed requirement like
// "name==>=4.8,<5" instead of "name>=4.8,<5".
func pipRequirementLine(name, version string) string {
	if version == "" {
		return name
	}
	switch version[0] {
	case '=', '>', '<', '!', '~':
		return name + version
	default:
		return name + "==" + version
	}
}

// translateRuntimeLock renders ai-service's WorkflowVersion.RuntimeLockJSON
// (python_version + resolved packages — exact-pinned where something pinned
// them, otherwise the raw tool-declared constraint for pip to resolve
// itself; no per-package hash field today) into edge-agent's
// RuntimeInstallSpec. The resulting RequirementsSHA256 is a
// self-consistency check only (computed from content we just derived
// ourselves), not an independent transit-integrity signature from the
// server — see runtime_manager.go's lockHasHashes comment for why
// --require-hashes is skipped for hash-less locks like this one.
func translateRuntimeLock(version *WorkflowVersionDTO) (RuntimeInstallSpec, error) {
	if len(version.RuntimeLockJSON) == 0 {
		return RuntimeInstallSpec{}, fmt.Errorf("workflow version has no runtime lock")
	}
	var lock struct {
		PythonVersion string `json:"python_version"`
		Packages      []struct {
			Name    string `json:"name"`
			Version string `json:"version"`
		} `json:"packages"`
		RuntimeHash string `json:"runtime_hash"`
	}
	if err := json.Unmarshal(version.RuntimeLockJSON, &lock); err != nil {
		return RuntimeInstallSpec{}, fmt.Errorf("parse runtime lock: %w", err)
	}
	if lock.RuntimeHash == "" {
		return RuntimeInstallSpec{}, fmt.Errorf("runtime lock is missing runtime_hash")
	}
	var sb strings.Builder
	for _, p := range lock.Packages {
		fmt.Fprintf(&sb, "%s\n", pipRequirementLine(p.Name, p.Version))
	}
	content := sb.String()
	sum := sha256.Sum256([]byte(content))
	return RuntimeInstallSpec{
		RuntimeHash:        lock.RuntimeHash,
		PythonVersion:      lock.PythonVersion,
		RequirementsLock:   content,
		RequirementsSHA256: hex.EncodeToString(sum[:]),
	}, nil
}

// tailBuffer keeps only the last `limit` bytes written to it — used to
// capture a bounded stderr excerpt for failure reporting without ever
// retaining a process's full output (which could echo a secret a future
// increment resolves into the environment).
type tailBuffer struct {
	mu    sync.Mutex
	limit int
	buf   []byte
}

func (t *tailBuffer) Write(p []byte) (int, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.buf = append(t.buf, p...)
	if len(t.buf) > t.limit {
		t.buf = t.buf[len(t.buf)-t.limit:]
	}
	return len(p), nil
}

func (t *tailBuffer) String() string {
	t.mu.Lock()
	defer t.mu.Unlock()
	return string(t.buf)
}

func sanitizeExitError(err error, stderrTail string) string {
	tail := strings.TrimSpace(stderrTail)
	if len(tail) > 500 {
		tail = tail[len(tail)-500:]
	}
	if tail == "" {
		return err.Error()
	}
	return fmt.Sprintf("%s: %s", err.Error(), tail)
}
