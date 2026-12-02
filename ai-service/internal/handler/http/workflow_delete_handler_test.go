package http

import (
	"net/http"
	"testing"

	"github.com/danielgtaylor/huma/v2/humatest"
)

// An anonymous caller is refused before the handler touches any usecase, so a zero-value handler
// is enough to prove the route is registered, is DELETE, and is closed to anonymous callers.
func TestDeleteWorkflowRejectsAnonymous(t *testing.T) {
	_, api := humatest.New(t)
	(&WorkflowHandler{}).registerDeleteWorkflow(api)

	resp := api.Delete("/v1/projects/p/workflows/w")
	if resp.Code != http.StatusUnauthorized {
		t.Fatalf("anonymous DELETE = %d, want 401; body %s", resp.Code, resp.Body.String())
	}
}
