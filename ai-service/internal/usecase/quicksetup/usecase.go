// Package quicksetup generates a Workflow's Python main(event) business logic
// with an OpenAI-compatible LLM, grounded in that Workflow's own Node Setup.
//
// The LLM's response is untrusted text. It reaches a caller only after it
// passes, in order: the safety validator (logic.go), the Node Setup contract
// check (contract.go) and a sandboxed dry-run against synthetic events shaped
// exactly like the Edge runtime's (dryrun.go).
package quicksetup

import (
	"context"
	"errors"
	"net/http"
	"regexp"
	"strings"
	"time"

	"ai-service/internal/domain"
)

var (
	// ErrNotConfigured is returned when no generation server is configured for
	// this environment.
	ErrNotConfigured = errors.New("logic code generation is not configured")
	// ErrInvalidGeneration is returned when every attempt failed validation.
	ErrInvalidGeneration = errors.New("generated code did not pass validation")
)

// ModelResolver resolves a Model node to the exact model version the Edge
// will run (see model.UseCase.ResolveWorkflowModel).
type ModelResolver interface {
	ResolveWorkflowModel(ctx context.Context, projectID, task, modelKey string) (*domain.ModelVersion, error)
}

type UseCase struct {
	baseURL string
	model   string
	apiKey  string
	client  *http.Client
	models  ModelResolver
	dryRun  *dryRunner
}

type Option func(*UseCase)

func WithAPIKey(key string) Option {
	return func(uc *UseCase) { uc.apiKey = strings.TrimSpace(key) }
}

func WithModelResolver(resolver ModelResolver) Option {
	return func(uc *UseCase) { uc.models = resolver }
}

// WithDryRunPython enables the sandboxed dry-run with the given interpreter.
// An empty path leaves the dry-run disabled.
func WithDryRunPython(python string) Option {
	return func(uc *UseCase) {
		if python = strings.TrimSpace(python); python != "" {
			uc.dryRun = &dryRunner{python: python}
		}
	}
}

func New(baseURL, model string, timeout time.Duration, opts ...Option) *UseCase {
	uc := &UseCase{
		baseURL: strings.TrimRight(baseURL, "/"),
		model:   model,
		client:  &http.Client{Timeout: timeout},
	}
	for _, opt := range opts {
		opt(uc)
	}
	return uc
}

var codeFenceRe = regexp.MustCompile("(?s)^```(?:python)?\\s*\\n?(.*?)\\n?```$")

func stripCodeFence(response string) string {
	trimmed := strings.TrimSpace(response)
	if m := codeFenceRe.FindStringSubmatch(trimmed); m != nil {
		return strings.TrimSpace(m[1])
	}
	return trimmed
}
