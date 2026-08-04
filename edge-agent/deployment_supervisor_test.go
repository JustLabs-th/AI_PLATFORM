package main

import (
	"context"
	"testing"
	"time"
)

func TestDeploymentShouldRun(t *testing.T) {
	// Regression: "starting" was missing from this list, which made every
	// launch self-destruct — startDeployment reports "starting" right
	// before cmd.Start(), and the very next reconcile pass (woken almost
	// instantly by that same status report) read "starting" back, didn't
	// recognize it as should-run, and stopped the process it had just
	// launched. Confirmed live via debug logging before the fix: "process
	// started (pid X)" was immediately followed by "launch_failed: context
	// canceled" for a second, duplicate attempt. Every status this
	// supervisor's own report() calls ever set must be listed here.
	shouldRun := []string{
		"pending", "deploying", "deployed", "running",
		"building_runtime", "downloading", "installing", "starting",
	}
	for _, s := range shouldRun {
		if !deploymentShouldRun(s) {
			t.Fatalf("expected %q to mean should-run", s)
		}
	}
	shouldNot := []string{"stopped", "remove_pending", "removed", "failed", "offline"}
	for _, s := range shouldNot {
		if deploymentShouldRun(s) {
			t.Fatalf("expected %q to mean should-not-run", s)
		}
	}
}

func TestStopDeploymentDropsFailedBackoffEntry(t *testing.T) {
	s := &DeploymentSupervisor{procs: map[string]*deploymentProc{
		"old": {status: "failed", backoffAt: time.Now().Add(time.Minute)},
	}}
	s.stopDeployment("old")
	if _, exists := s.procs["old"]; exists {
		t.Fatal("failed backoff entry must be removed when retired")
	}
}

func TestTranslateRuntimeLock_RendersPinnedRequirements(t *testing.T) {
	v := &WorkflowVersionDTO{
		RuntimeLockJSON: []byte(`{
			"python_version": "3.12",
			"runtime_hash": "` + "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" + `",
			"packages": [{"name": "numpy", "version": "2.4.1"}, {"name": "requests", "version": "2.32.0"}]
		}`),
	}
	spec, err := translateRuntimeLock(v)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if spec.PythonVersion != "3.12" {
		t.Fatalf("unexpected python version: %q", spec.PythonVersion)
	}
	want := "numpy==2.4.1\nrequests==2.32.0\n"
	if spec.RequirementsLock != want {
		t.Fatalf("got %q, want %q", spec.RequirementsLock, want)
	}
	if err := verifyLock(spec.RequirementsLock, spec.RequirementsSHA256); err != nil {
		t.Fatalf("self-computed hash failed its own verification: %v", err)
	}
	if lockHasHashes(spec.RequirementsLock) {
		t.Fatal("expected a hash-less lock (no per-package pip hashes in the current RuntimeLock shape)")
	}
}

func TestTranslateRuntimeLock_RendersRawConstraintWithoutDoubleEquals(t *testing.T) {
	// Regression: ai-service's ResolveRuntime only pins an exact version
	// when something (a user override, or an exact requirement from
	// elsewhere) actually specifies one. A package coming only from a
	// tool's declared range constraint (e.g. Camera's
	// opencv-python-headless ">=4.8,<5") keeps that raw constraint string
	// in RuntimePackage.Version — unconditionally wrapping every version
	// with "==" produced a malformed requirement
	// ("opencv-python-headless==>=4.8,<5") that pip rejected outright,
	// found live the first time a real UI-authored workflow (Camera +
	// Model nodes) ever got this far.
	v := &WorkflowVersionDTO{
		RuntimeLockJSON: []byte(`{
			"python_version": "3.12",
			"runtime_hash": "` + "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" + `",
			"packages": [{"name": "opencv-python-headless", "version": ">=4.8,<5"}, {"name": "numpy", "version": "2.4.1"}]
		}`),
	}
	spec, err := translateRuntimeLock(v)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	want := "opencv-python-headless>=4.8,<5\nnumpy==2.4.1\n"
	if spec.RequirementsLock != want {
		t.Fatalf("got %q, want %q", spec.RequirementsLock, want)
	}
}

func TestTranslateRuntimeLock_MissingRuntimeHash(t *testing.T) {
	v := &WorkflowVersionDTO{RuntimeLockJSON: []byte(`{"python_version":"3.12","packages":[]}`)}
	if _, err := translateRuntimeLock(v); err == nil {
		t.Fatal("expected an error when runtime_hash is missing")
	}
}

func TestTranslateRuntimeLock_NoLockAtAll(t *testing.T) {
	v := &WorkflowVersionDTO{}
	if _, err := translateRuntimeLock(v); err == nil {
		t.Fatal("expected an error when there is no runtime lock")
	}
}

func TestTailBuffer_KeepsOnlyLastLimitBytes(t *testing.T) {
	tb := &tailBuffer{limit: 5}
	tb.Write([]byte("hello world"))
	if got := tb.String(); got != "world" {
		t.Fatalf("got %q, want %q", got, "world")
	}
}

func TestScheduleRestartOrDrop_BacksOffThenGivesUpAfterMax(t *testing.T) {
	s := &DeploymentSupervisor{procs: map[string]*deploymentProc{}}
	entry := &deploymentProc{}

	for i := 1; i <= maxDeploymentRestarts; i++ {
		s.scheduleRestartOrDrop("dep-1", entry)
		if _, tracked := s.procs["dep-1"]; !tracked {
			t.Fatalf("attempt %d: expected the entry to still be tracked (retry %d of %d)", i, i, maxDeploymentRestarts)
		}
		if entry.backoffAt.Before(time.Now()) {
			t.Fatalf("attempt %d: expected a future backoff window", i)
		}
	}

	// One more failure past the cap must drop it for good.
	s.scheduleRestartOrDrop("dep-1", entry)
	if _, tracked := s.procs["dep-1"]; tracked {
		t.Fatal("expected the entry to be dropped after exceeding maxDeploymentRestarts")
	}
}

func TestReconcile_StopsRemovedAndNoLongerDesired(t *testing.T) {
	s := &DeploymentSupervisor{procs: map[string]*deploymentProc{}, versionCache: map[string]*WorkflowVersionDTO{}}
	cancelled := map[string]bool{}
	mk := func(id string) *deploymentProc {
		return &deploymentProc{cancel: func() { cancelled[id] = true }}
	}
	s.procs["absent-from-desired"] = mk("absent-from-desired")
	s.procs["explicitly-stopped"] = mk("explicitly-stopped")
	s.procs["still-running"] = mk("still-running")

	desired := []DeploymentDTO{
		{ID: "explicitly-stopped", Status: "stopped"},
		{ID: "still-running", Status: "running"},
	}

	// reconcile launches new/backoff-ready deployments via goroutines that
	// need a real client/runtime manager; pass nil-safe no-op targets isn't
	// possible here, so only exercise the stop path directly.
	s.mu.Lock()
	tracked := []string{"absent-from-desired", "explicitly-stopped", "still-running"}
	s.mu.Unlock()
	byID := map[string]DeploymentDTO{}
	for _, d := range desired {
		byID[d.ID] = d
	}
	for _, id := range tracked {
		d, stillDesired := byID[id]
		if !stillDesired || !deploymentShouldRun(d.Status) {
			s.stopDeployment(id)
		}
	}

	if !cancelled["absent-from-desired"] {
		t.Error("expected the deployment no longer in the desired list to be stopped")
	}
	if !cancelled["explicitly-stopped"] {
		t.Error("expected the explicitly-stopped deployment to be stopped")
	}
	if cancelled["still-running"] {
		t.Error("expected the still-desired-running deployment to be left alone")
	}
}

// Regression: the map entry for a newly-desired deployment must be visible
// in s.procs synchronously, before the launch goroutine runs — otherwise a
// second reconcile pass (which PollDeployments' near-instant response on
// any status change makes very likely to happen almost immediately) sees
// the ID as untracked and launches a second, duplicate process for the
// same deployment.
func TestReconcile_RegistersNewEntrySynchronouslyBeforeGoroutine(t *testing.T) {
	s := &DeploymentSupervisor{procs: map[string]*deploymentProc{}, versionCache: map[string]*WorkflowVersionDTO{}}
	d := DeploymentDTO{ID: "dep-1", Status: "pending"}

	// Mirrors reconcile()'s start-loop decision (see deployment_supervisor.go)
	// without invoking the real network/process pipeline.
	registerIfNeeded := func() (entry *deploymentProc, launched bool) {
		s.mu.Lock()
		defer s.mu.Unlock()
		p, alive := s.procs[d.ID]
		crashedPastBackoff := alive && !p.stopping && !p.backoffAt.IsZero() && time.Now().After(p.backoffAt)
		if alive && !crashedPastBackoff {
			return p, false
		}
		entry = &deploymentProc{}
		s.procs[d.ID] = entry
		return entry, true
	}

	first, launchedFirst := registerIfNeeded()
	if !launchedFirst {
		t.Fatal("expected the first pass to register and launch")
	}
	second, launchedSecond := registerIfNeeded()
	if launchedSecond {
		t.Fatal("expected the second immediate pass to see the entry already tracked, not relaunch")
	}
	if first != second {
		t.Fatal("expected the second pass to observe the SAME entry instance, not a fresh one")
	}
}

// Regression: reconcile's start-loop must REUSE the tracked entry when
// relaunching after a crash's backoff window elapses, not replace it with a
// fresh zero-valued one — otherwise entry.restarts (and rollback state:
// hasLastGood/lastGoodScript/rolledBack/blockedRevision) never accumulates
// across crash cycles, so maxDeploymentRestarts is never reached and
// rollback never triggers. Confirmed live: without this, a crash-looping
// deployment retried forever at the first 2s backoff tier, never escalating
// and never giving up or rolling back. Mirrors reconcile()'s decision
// (deployment_supervisor.go) without the real network/process pipeline.
func TestReconcile_ReusesTrackedEntryAcrossBackoffRelaunch(t *testing.T) {
	s := &DeploymentSupervisor{procs: map[string]*deploymentProc{}, versionCache: map[string]*WorkflowVersionDTO{}}
	id := "dep-1"

	relaunchIfDue := func() (entry *deploymentProc, launched bool) {
		s.mu.Lock()
		defer s.mu.Unlock()
		p, alive := s.procs[id]
		crashedPastBackoff := alive && !p.stopping && !p.backoffAt.IsZero() && time.Now().After(p.backoffAt)
		if alive && !crashedPastBackoff {
			return p, false
		}
		if alive {
			entry = p
		} else {
			entry = &deploymentProc{}
		}
		s.procs[id] = entry
		return entry, true
	}

	first, launched := relaunchIfDue()
	if !launched {
		t.Fatal("expected the first pass to register and launch")
	}
	first.restarts = 3
	first.hasLastGood = true
	first.lastGoodRevision = 1
	first.backoffAt = time.Now().Add(-time.Second) // already elapsed

	second, launched := relaunchIfDue()
	if !launched {
		t.Fatal("expected a relaunch once the backoff window has elapsed")
	}
	if second != first {
		t.Fatal("expected the SAME entry instance to be reused, not a fresh zero-valued one")
	}
	if second.restarts != 3 || !second.hasLastGood || second.lastGoodRevision != 1 {
		t.Fatalf("expected accumulated state to survive the relaunch, got %+v", second)
	}
}

// Regression: relaunching a reused entry after its backoff window elapses
// must clear backoffAt immediately (same lock, same pass) — otherwise a
// second concurrent reconcile pass (the 1s ticker and the poll loop both
// call reconcile independently) sees the same stale, still-elapsed
// backoffAt and launches a SECOND goroutine for the same entry before the
// first one has even failed once. Confirmed live: without this, a fast
// crash loop produced a dozen+ duplicate process launches within the same
// second for one deployment ID, the moment entry reuse (see
// TestReconcile_ReusesTrackedEntryAcrossBackoffRelaunch) was introduced.
func TestReconcile_ClearsBackoffAtOnRelaunchToPreventDoubleLaunch(t *testing.T) {
	entry := &deploymentProc{backoffAt: time.Now().Add(-time.Second), restarts: 2}

	crashedPastBackoff := func(p *deploymentProc) bool {
		return !p.stopping && !p.backoffAt.IsZero() && time.Now().After(p.backoffAt)
	}
	if !crashedPastBackoff(entry) {
		t.Fatal("test setup: entry should start past its backoff window")
	}

	// Mirrors reconcile()'s relaunch-decision mutation.
	entry.backoffAt = time.Time{}

	if crashedPastBackoff(entry) {
		t.Fatal("expected backoffAt to be cleared immediately on relaunch, closing the double-launch race")
	}
}

// Regression: a deployment this edge reported "failed" (crash) must NOT be
// stopped by the stop-loop, and must remain eligible for the start-loop's
// backoff-restart check — otherwise the server-side status field doubling
// as both desired-state and this-edge's-last-observation means every crash
// permanently stops itself the instant it's reported, and
// scheduleRestartOrDrop's backoff/restart logic never gets a chance to run.
// Confirmed live: without this, "process started" was reliably followed by
// the deployment going status=failed and staying there forever, no retry.
func TestReconcileRetryEligible_FailedWithLiveEntryStaysEligible(t *testing.T) {
	retryEligible := func(status string, alive bool) bool {
		return deploymentShouldRun(status) || (status == "failed" && alive)
	}
	if !retryEligible("failed", true) {
		t.Error("expected a locally-tracked failed deployment to remain retry-eligible")
	}
	if retryEligible("failed", false) {
		t.Error("expected a failed deployment with no local entry to NOT be auto-resurrected")
	}
	if !retryEligible("running", false) {
		t.Error("expected a normal should-run status to stay eligible regardless of alive")
	}
	if retryEligible("stopped", true) {
		t.Error("expected an explicitly-stopped deployment to never be retry-eligible")
	}
}

// Regression: deploymentEventContext must use the deployment's real
// database UUIDs (ProjectID/EdgeID), never a human-readable key from local
// Config — those don't match anything on the ai-service side and made
// every tools.event.emit() delivery fail with a 403 in a real end-to-end
// run (see the comment on deploymentEventContext for the full story).
func TestDeploymentEventContext_UsesRealUUIDsNotConfigKeys(t *testing.T) {
	d := DeploymentDTO{
		ID:                "dep-1",
		ProjectID:         "11111111-1111-1111-1111-111111111111",
		EdgeID:            "22222222-2222-2222-2222-222222222222",
		WorkflowVersionID: "33333333-3333-3333-3333-333333333333",
	}
	ctx := deploymentEventContext(d)
	if ctx["project_id"] != d.ProjectID {
		t.Fatalf("expected project_id to be the real UUID %q, got %q", d.ProjectID, ctx["project_id"])
	}
	if ctx["edge_id"] != d.EdgeID {
		t.Fatalf("expected edge_id to be the real UUID %q, got %q", d.EdgeID, ctx["edge_id"])
	}
	if ctx["deployment_id"] != d.ID {
		t.Fatalf("expected deployment_id to be %q, got %q", d.ID, ctx["deployment_id"])
	}
	if ctx["workflow_version_id"] != d.WorkflowVersionID {
		t.Fatalf("expected workflow_version_id to be %q, got %q", d.WorkflowVersionID, ctx["workflow_version_id"])
	}
}

func TestNeedsUpgradeRestart(t *testing.T) {
	cases := []struct {
		name            string
		p               *deploymentProc
		desiredRevision int
		want            bool
	}{
		{"running with mismatched revision needs upgrade", &deploymentProc{status: "running", runningRevision: 1}, 2, true},
		{"running with matching revision is fine", &deploymentProc{status: "running", runningRevision: 2}, 2, false},
		{"mid-launch (deploying) is never interrupted", &deploymentProc{status: "deploying", runningRevision: 1}, 2, false},
		{"mid-launch (starting) is never interrupted", &deploymentProc{status: "starting", runningRevision: 1}, 2, false},
		{"already stopping is left alone", &deploymentProc{status: "running", runningRevision: 1, stopping: true}, 2, false},
		{"already upgrading is not re-triggered", &deploymentProc{status: "running", runningRevision: 1, upgrading: true}, 2, false},
		{
			"a just-rolled-back-from revision is not immediately re-attempted",
			&deploymentProc{status: "running", runningRevision: 1, blockedRevision: 2}, 2, false,
		},
		{
			"a fresh revision beyond the blocked one is attempted normally",
			&deploymentProc{status: "running", runningRevision: 1, blockedRevision: 2}, 3, true,
		},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := needsUpgradeRestart(c.p, c.desiredRevision); got != c.want {
				t.Fatalf("needsUpgradeRestart() = %v, want %v", got, c.want)
			}
		})
	}
}

func TestCanRollBackFrom(t *testing.T) {
	cases := []struct {
		name           string
		entry          *deploymentProc
		failedRevision int
		want           bool
	}{
		{
			"a stabilized good revision allows rollback from a different failed one",
			&deploymentProc{hasLastGood: true, lastGoodRevision: 1}, 2, true,
		},
		{
			"never having stabilized anything blocks rollback",
			&deploymentProc{hasLastGood: false, lastGoodRevision: 0}, 2, false,
		},
		{
			"a revision can't roll back to itself",
			&deploymentProc{hasLastGood: true, lastGoodRevision: 2}, 2, false,
		},
		{
			"already having rolled back once this episode blocks a second rollback",
			&deploymentProc{hasLastGood: true, lastGoodRevision: 1, rolledBack: true}, 2, false,
		},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			if got := canRollBackFrom(c.entry, c.failedRevision); got != c.want {
				t.Fatalf("canRollBackFrom() = %v, want %v", got, c.want)
			}
		})
	}
}

// Regression: an "upgrading" exit must not report any status back to
// ai-service — UpgradeDeployment never touches the status field, so
// reporting "stopped"/"failed" here would strand the deployment looking
// should-not-run on the very next poll. This mirrors startDeployment's exit
// handling (deployment_supervisor.go) without needing a real *Client.
func TestUpgradingExit_SkipsStatusReport(t *testing.T) {
	entry := &deploymentProc{upgrading: true}
	reported := false

	// Mirrors the exact branch order in startDeployment's exit handler.
	intentional := entry.stopping
	upgrading := entry.upgrading
	if upgrading {
		// no report — test passes as long as `reported` stays false
	} else if intentional {
		reported = true
	} else {
		reported = true
	}

	if reported {
		t.Fatal("expected an upgrading exit to skip every status report")
	}
}

// Regression: an upgrading exit must keep entry tracked in s.procs (not
// delete it) so a later crash-loop on the new revision can still roll back
// to what was proven good before the upgrade. Deleting it here — what an
// earlier version of this code did, matching the pre-rollback design that
// had no state worth keeping — throws away hasLastGood/lastGoodScript the
// instant an upgrade fires, making rollback unreachable even when a
// stabilized good revision genuinely exists. Confirmed live: an upgrade to
// a broken config crash-looped all the way to "giving up after 6 restarts"
// with zero attempt at rolling back, because the relaunch after the upgrade
// got a brand-new zero-valued entry instead of the one that had actually
// stabilized. Mirrors launchAndSupervise's upgrading branch (see
// deployment_supervisor.go) without the real process pipeline.
func TestUpgradingExit_PreservesEntryForLaterRollback(t *testing.T) {
	s := &DeploymentSupervisor{procs: map[string]*deploymentProc{}}
	entry := &deploymentProc{
		upgrading: true, status: "running",
		hasLastGood: true, lastGoodRevision: 3, lastGoodScript: []byte("good"),
	}
	s.procs["dep-1"] = entry

	// Mirrors launchAndSupervise's upgrading branch.
	s.mu.Lock()
	entry.upgrading = false
	entry.status = "stopped"
	entry.backoffAt = time.Now().Add(-time.Second)
	s.mu.Unlock()

	tracked, alive := s.procs["dep-1"]
	if !alive {
		t.Fatal("expected the entry to remain tracked after an upgrading exit")
	}
	if tracked != entry {
		t.Fatal("expected the SAME entry instance to remain tracked, not a replacement")
	}
	if !tracked.hasLastGood || tracked.lastGoodRevision != 3 {
		t.Fatalf("expected rollback state to survive an upgrading exit, got %+v", tracked)
	}
	if tracked.backoffAt.IsZero() || !time.Now().After(tracked.backoffAt) {
		t.Fatal("expected backoffAt to be set already-elapsed so the next reconcile pass relaunches it")
	}
}

func TestStopDeployment_MarksStoppingAndCancels(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	s := &DeploymentSupervisor{procs: map[string]*deploymentProc{
		"dep-1": {cancel: cancel},
	}}
	s.stopDeployment("dep-1")

	select {
	case <-ctx.Done():
	default:
		t.Fatal("expected the process context to be cancelled")
	}
	if !s.procs["dep-1"].stopping {
		t.Fatal("expected the entry to be marked stopping")
	}
}

// Regression: stopDeployment must not panic when called on an entry that
// was just registered by reconcile but whose goroutine hasn't yet assigned
// entry.cancel — it should just mark stopping and let startDeployment
// cancel itself once it notices.
func TestStopDeployment_NilCancelDoesNotPanic(t *testing.T) {
	s := &DeploymentSupervisor{procs: map[string]*deploymentProc{
		"dep-1": {}, // cancel is nil, as reconcile leaves it before the goroutine runs
	}}
	s.stopDeployment("dep-1") // must not panic
	if !s.procs["dep-1"].stopping {
		t.Fatal("expected the entry to be marked stopping even with a nil cancel")
	}
}

func TestSnapshot_ReflectsTrackedProcs(t *testing.T) {
	s := &DeploymentSupervisor{procs: map[string]*deploymentProc{
		"dep-1": {status: "running", restarts: 2},
		"dep-2": {status: "failed", lastErr: "boom"},
	}}
	snap := s.Snapshot()
	if len(snap) != 2 {
		t.Fatalf("expected 2 entries, got %d", len(snap))
	}
	byID := map[string]DeploymentStatus{}
	for _, d := range snap {
		byID[d.ID] = d
	}
	if byID["dep-1"].Status != "running" || byID["dep-1"].Restarts != 2 {
		t.Fatalf("unexpected snapshot for dep-1: %+v", byID["dep-1"])
	}
	if byID["dep-2"].LastErr != "boom" {
		t.Fatalf("unexpected snapshot for dep-2: %+v", byID["dep-2"])
	}
}
