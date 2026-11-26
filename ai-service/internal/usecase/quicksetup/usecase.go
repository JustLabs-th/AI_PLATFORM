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
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"net/http"
	"os"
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
	source  ConfigSource

	configErr error
}

// RuntimeConfig is the generation server's address and credentials, read on every request so an
// administrator's change takes effect without a restart.
type RuntimeConfig struct {
	BaseURL string
	Model   string
	APIKey  string
	Timeout time.Duration
}

// ConfigSource supplies the current RuntimeConfig.
type ConfigSource func(ctx context.Context) RuntimeConfig

type Option func(*UseCase)

// WithConfigSource makes the use case read its server address, model, key and timeout from source
// on every request instead of the values given to New. The per-request timeout then replaces the
// client's fixed one.
func WithConfigSource(source ConfigSource) Option {
	return func(uc *UseCase) {
		uc.source = source
		uc.client.Timeout = 0
	}
}

// runtime returns the configuration to use for one request.
func (uc *UseCase) runtime(ctx context.Context) RuntimeConfig {
	if uc.source != nil {
		cfg := uc.source(ctx)
		cfg.BaseURL = strings.TrimRight(strings.TrimSpace(cfg.BaseURL), "/")
		cfg.APIKey = strings.TrimSpace(cfg.APIKey)
		if cfg.Timeout <= 0 {
			cfg.Timeout = 45 * time.Second
		}
		return cfg
	}
	return RuntimeConfig{BaseURL: uc.baseURL, Model: uc.model, APIKey: uc.apiKey, Timeout: uc.client.Timeout}
}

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

// WithRootCAFile makes the generation client trust the PEM certificates in
// path in addition to the system roots (the internal gateway is signed by the
// company root CA). An empty path keeps the system roots only; an unreadable
// or non-PEM file is an error so a misconfiguration fails at startup.
func WithRootCAFile(path string) Option {
	return func(uc *UseCase) {
		path = strings.TrimSpace(path)
		if path == "" {
			return
		}
		pem, err := os.ReadFile(path)
		if err != nil {
			uc.configErr = fmt.Errorf("logic generator CA file cannot be read")
			return
		}
		pool, err := x509.SystemCertPool()
		if err != nil || pool == nil {
			pool = x509.NewCertPool()
		}
		if !pool.AppendCertsFromPEM(pem) {
			uc.configErr = fmt.Errorf("logic generator CA file contains no PEM certificate")
			return
		}
		transport := http.DefaultTransport.(*http.Transport).Clone()
		transport.TLSClientConfig = &tls.Config{RootCAs: pool, MinVersion: tls.VersionTLS12}
		uc.client.Transport = transport
	}
}

// ConfigError reports an option that could not be applied.
func (uc *UseCase) ConfigError() error { return uc.configErr }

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
