package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

const testDeploymentID = "11111111-2222-4333-8444-555555555555"

func supervisorWith(p *deploymentProc) *DeploymentSupervisor {
	return &DeploymentSupervisor{procs: map[string]*deploymentProc{testDeploymentID: p}}
}

func TestRestartDeploymentRelaunchesARunningOneWithoutStopping(t *testing.T) {
	cancelled := 0
	p := &deploymentProc{status: "running", cancel: func() { cancelled++ }}
	s := supervisorWith(p)

	if err := s.RestartDeployment(testDeploymentID); err != nil {
		t.Fatal(err)
	}
	if cancelled != 1 || !p.upgrading {
		t.Fatalf("expected one cancel and upgrading=true, got cancel=%d upgrading=%v", cancelled, p.upgrading)
	}
	// The whole point: a restart must never look like an intentional stop, because that
	// reports "stopped" to the backend and the deployment would then never start again.
	if p.stopping {
		t.Fatal("a restart must not mark the deployment as stopping")
	}
	if p.restarts != 0 {
		t.Fatalf("a restart must not count towards the crash-loop rollback, restarts=%d", p.restarts)
	}
}

func TestRestartDeploymentRefusesAnythingNotRunning(t *testing.T) {
	cases := map[string]*deploymentProc{
		"starting":         {status: "deploying", cancel: func() {}},
		"failed":           {status: "failed", cancel: func() {}},
		"stopping":         {status: "running", stopping: true, cancel: func() {}},
		"already upgrade":  {status: "running", upgrading: true, cancel: func() {}},
		"no cancel yet":    {status: "running"},
		"stopped, backoff": {status: "stopped", cancel: func() {}},
	}
	for name, p := range cases {
		cancelled := 0
		if p.cancel != nil {
			inner := p.cancel
			p.cancel = func() { cancelled++; inner() }
		}
		wasUpgrading := p.upgrading
		if err := supervisorWith(p).RestartDeployment(testDeploymentID); err != errDeploymentNotRunning {
			t.Fatalf("%s: err = %v, want errDeploymentNotRunning", name, err)
		}
		if cancelled != 0 || p.upgrading != wasUpgrading {
			t.Fatalf("%s: a refused restart must not touch the process (cancel=%d upgrading=%v)", name, cancelled, p.upgrading)
		}
	}
	if err := supervisorWith(&deploymentProc{status: "running", cancel: func() {}}).RestartDeployment("someone-else"); err != errDeploymentNotTracked {
		t.Fatalf("unknown id: err = %v, want errDeploymentNotTracked", err)
	}
}

func TestRestartEndpointStatusCodes(t *testing.T) {
	previous := bundleSupervisor.Load()
	t.Cleanup(func() { bundleSupervisor.Store(previous) })

	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/deployments/{id}/restart", handleRestartDeployment)
	do := func(id string) int {
		res := httptest.NewRecorder()
		mux.ServeHTTP(res, httptest.NewRequest(http.MethodPost, "/api/deployments/"+id+"/restart", nil))
		return res.Code
	}

	bundleSupervisor.Store(nil)
	if code := do(testDeploymentID); code != http.StatusServiceUnavailable {
		t.Fatalf("no supervisor: %d", code)
	}
	bundleSupervisor.Store(supervisorWith(&deploymentProc{status: "running", cancel: func() {}}))
	if code := do("bad%20id"); code != http.StatusBadRequest {
		t.Fatalf("bad id: %d", code)
	}
	if code := do("aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"); code != http.StatusNotFound {
		t.Fatalf("unknown deployment: %d", code)
	}
	if code := do(testDeploymentID); code != http.StatusOK {
		t.Fatalf("running deployment: %d", code)
	}
	if code := do(testDeploymentID); code != http.StatusConflict {
		t.Fatalf("second restart while upgrading: %d", code)
	}
}

func TestRestartEndpointIsBehindWebAuth(t *testing.T) {
	previous := gConfig.Load()
	t.Cleanup(func() { gConfig.Store(previous) })
	gConfig.Store(&Config{WebUsername: "edge", WebPassword: "pw"})
	previousSup := bundleSupervisor.Load()
	t.Cleanup(func() { bundleSupervisor.Store(previousSup) })
	cancelled := 0
	bundleSupervisor.Store(supervisorWith(&deploymentProc{status: "running", cancel: func() { cancelled++ }}))

	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/deployments/{id}/restart", handleRestartDeployment)
	h := requireWebAuth(mux)

	res := httptest.NewRecorder()
	h.ServeHTTP(res, httptest.NewRequest(http.MethodPost, "/api/deployments/"+testDeploymentID+"/restart", nil))
	if res.Code != http.StatusUnauthorized || cancelled != 0 {
		t.Fatalf("unauthenticated restart must be rejected without acting: code=%d cancel=%d", res.Code, cancelled)
	}
	req := httptest.NewRequest(http.MethodPost, "/api/deployments/"+testDeploymentID+"/restart", nil)
	req.SetBasicAuth("edge", "pw")
	res = httptest.NewRecorder()
	h.ServeHTTP(res, req)
	if res.Code != http.StatusOK || cancelled != 1 {
		t.Fatalf("authenticated restart: code=%d cancel=%d", res.Code, cancelled)
	}
}
