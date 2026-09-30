package main

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"sort"
)

// Workflow secret bindings (docs/adr/006-workflow-secret-bindings.md).
//
// A published tool config may reference a credential as ${KEY}. The value is
// fetched from ai-service for this deployment only when the definition
// references it, and handed to the Workflow's Python process in the
// workflowSecretsEnv variable. It is never written into the on-disk
// bootstrap script, the DeepStream manifest, the native runtime's
// environment, logs, or the status API; configure_workflow() substitutes it
// in memory and removes the variable from the Python process environment.

const (
	featureWorkflowSecretBindings = "workflow_secret_bindings_v1"
	workflowSecretsEnv            = "AI_WORKFLOW_SECRETS"
)

// Must stay identical to ai-service usecase/workflow/secret_bindings.go and
// python_tools/tools.py.
var workflowSecretReference = regexp.MustCompile(`\$\{([A-Z0-9_]{1,128})\}`)

// workflowSecretRefs returns the sorted ${KEY} names referenced by the tool
// configs of a (merged) Workflow definition — every node except python_main,
// matching what configure_workflow() binds.
func workflowSecretRefs(definitionJSON []byte) ([]string, error) {
	var graph struct {
		Nodes []struct {
			Type string `json:"type"`
			Data struct {
				Config any `json:"config"`
			} `json:"data"`
		} `json:"nodes"`
	}
	if err := json.Unmarshal(definitionJSON, &graph); err != nil {
		return nil, fmt.Errorf("parse workflow definition: %w", err)
	}
	seen := map[string]bool{}
	var walk func(any)
	walk = func(value any) {
		switch v := value.(type) {
		case string:
			for _, match := range workflowSecretReference.FindAllStringSubmatch(v, -1) {
				seen[match[1]] = true
			}
		case map[string]any:
			for _, item := range v {
				walk(item)
			}
		case []any:
			for _, item := range v {
				walk(item)
			}
		}
	}
	for _, node := range graph.Nodes {
		if node.Type != "python_main" {
			walk(node.Data.Config)
		}
	}
	keys := make([]string, 0, len(seen))
	for key := range seen {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys, nil
}

type deploymentSecretFetcher func(deploymentID string) (map[string]string, error)

// workflowSecretEnvironment returns the environment entry carrying exactly
// the referenced secret values, or nil when the definition references none
// (no request is made then, so secret-free Workflows keep working against an
// ai-service that predates the secrets endpoint). Errors name keys, never
// values.
func workflowSecretEnvironment(fetch deploymentSecretFetcher, deploymentID string, definitionJSON []byte) ([]string, error) {
	refs, err := workflowSecretRefs(definitionJSON)
	if err != nil || len(refs) == 0 {
		return nil, err
	}
	bindings, err := fetch(deploymentID)
	if err != nil {
		var httpErr *HTTPError
		if errors.As(err, &httpErr) && (httpErr.StatusCode == http.StatusNotFound || httpErr.StatusCode == http.StatusServiceUnavailable) {
			return nil, fmt.Errorf("secret bindings are unavailable for this deployment (HTTP %d): ai-service may predate secret bindings or lack WORKFLOW_SECRET_KEY", httpErr.StatusCode)
		}
		return nil, fmt.Errorf("fetch secret bindings: %w", err)
	}
	selected := make(map[string]string, len(refs))
	var missing []string
	for _, key := range refs {
		value, ok := bindings[key]
		if !ok || value == "" {
			missing = append(missing, key)
			continue
		}
		selected[key] = value
	}
	if len(missing) > 0 {
		return nil, fmt.Errorf("no value bound for secret reference(s) %v; redeploy with these secret bindings", missing)
	}
	encoded, err := json.Marshal(selected)
	if err != nil {
		return nil, err
	}
	return []string{workflowSecretsEnv + "=" + base64.StdEncoding.EncodeToString(encoded)}, nil
}
