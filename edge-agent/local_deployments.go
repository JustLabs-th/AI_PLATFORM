package main

import (
	"errors"
	"net/http"
	"regexp"
)

var (
	errDeploymentNotTracked = errors.New("deployment is not running on this Edge")
	errDeploymentNotRunning = errors.New("deployment is not in a running state")
)

// deploymentIDPattern matches the UUIDs the backend issues; anything else is rejected
// before it reaches the supervisor or a log line.
var deploymentIDPattern = regexp.MustCompile(`^[0-9a-fA-F-]{8,64}$`)

// RestartDeployment relaunches one healthy, running deployment on this Edge without
// telling the backend anything.
//
// It deliberately reuses the revision-upgrade relaunch (upgrading + cancel): the exit
// handler of every launch path keeps the tracked entry, skips every status report, and
// lets reconcile start it again on its next pass. A plain stop would instead report
// "stopped", and since that field is both desired and observed state, the deployment
// would then never be started again. The crash counter is not incremented, so restarts
// requested here cannot trigger the crash-loop rollback.
//
// Only a deployment that is currently "running" may be restarted. One that is starting,
// failed, backing off, stopping or already being upgraded is owned by the supervisor's
// own retry logic and is refused rather than raced.
func (s *DeploymentSupervisor) RestartDeployment(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	p, ok := s.procs[id]
	if !ok {
		return errDeploymentNotTracked
	}
	if p.stopping || p.upgrading || p.status != "running" || p.cancel == nil {
		return errDeploymentNotRunning
	}
	p.upgrading = true
	p.cancel()
	return nil
}

// handleRestartDeployment is POST /api/deployments/{id}/restart. It sits behind the
// local Basic Auth boundary like all device controls; it is not a public monitor path.
func handleRestartDeployment(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !deploymentIDPattern.MatchString(id) {
		writeError(w, "invalid deployment id", http.StatusBadRequest)
		return
	}
	supervisor := bundleSupervisor.Load()
	if supervisor == nil {
		writeError(w, "deployment supervisor is not running", http.StatusServiceUnavailable)
		return
	}
	switch err := supervisor.RestartDeployment(id); {
	case errors.Is(err, errDeploymentNotTracked):
		writeError(w, err.Error(), http.StatusNotFound)
	case errors.Is(err, errDeploymentNotRunning):
		writeError(w, err.Error(), http.StatusConflict)
	case err != nil:
		writeError(w, err.Error(), http.StatusInternalServerError)
	default:
		writeJSON(w, map[string]string{"ok": "true", "message": "restart requested; the deployment relaunches within a few seconds"})
	}
}
