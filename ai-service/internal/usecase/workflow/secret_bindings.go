package workflow

import (
	"ai-service/internal/domain"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"sort"
)

// Secret bindings let a published Workflow reference a credential as ${KEY}
// in a tool config. The value is supplied per deployment, stored sealed, and
// served only to the Edge that owns the deployment, which substitutes it in
// memory. See docs/adr/006-workflow-secret-bindings.md.

const (
	// EdgeFeatureSecretBindings is the heartbeat capability an Edge must
	// report before it is given a deployment that references ${KEY}.
	EdgeFeatureSecretBindings = "workflow_secret_bindings_v1"

	maxSecretBindings   = 64
	maxSecretValueBytes = 16 * 1024
)

var (
	// secretReferencePattern must stay identical to the Edge
	// (edge-agent/workflow_secrets.go, python_tools/tools.py) and the frontend
	// (components/workflow/secretBindings.ts).
	secretReferencePattern = regexp.MustCompile(`\$\{([A-Z0-9_]{1,128})\}`)

	// ErrSecretsUnavailable means this server has no WORKFLOW_SECRET_KEY, so
	// it can neither store nor serve secret bindings.
	ErrSecretsUnavailable = errors.New("secret bindings are not enabled on this server")
)

// SecretSealer is satisfied by *secretbox.Box.
type SecretSealer interface {
	Seal(plaintext, aad []byte) ([]byte, error)
	Open(data, aad []byte) ([]byte, error)
}

// SetSecretSealer enables secret bindings. Leave unset to disable them.
func (uc *UseCase) SetSecretSealer(s SecretSealer) {
	uc.secrets = s
}

// SecretBindingError is a caller-correctable problem with submitted bindings.
type SecretBindingError struct{ Message string }

func (e *SecretBindingError) Error() string { return e.Message }

// SecretReferences returns the sorted, de-duplicated ${KEY} names used in
// the tool configs of a Workflow definition — the same nodes the Edge's
// configure_workflow() binds (every node except python_main).
func SecretReferences(definition []byte) ([]string, error) {
	var graph struct {
		Nodes []struct {
			Type string `json:"type"`
			Data struct {
				Config any `json:"config"`
			} `json:"data"`
		} `json:"nodes"`
	}
	if err := json.Unmarshal(definition, &graph); err != nil {
		return nil, fmt.Errorf("parse workflow definition: %w", err)
	}
	seen := map[string]bool{}
	for _, node := range graph.Nodes {
		if node.Type == "python_main" {
			continue
		}
		collectSecretReferences(node.Data.Config, seen)
	}
	keys := make([]string, 0, len(seen))
	for key := range seen {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys, nil
}

func collectSecretReferences(value any, seen map[string]bool) {
	switch v := value.(type) {
	case string:
		for _, match := range secretReferencePattern.FindAllStringSubmatch(v, -1) {
			seen[match[1]] = true
		}
	case map[string]any:
		for _, item := range v {
			collectSecretReferences(item, seen)
		}
	case []any:
		for _, item := range v {
			collectSecretReferences(item, seen)
		}
	}
}

// ParseSecretValues decodes the create-deployment secret_bindings body:
// an object of KEY -> non-empty string. Absent, null, and {} are empty.
func ParseSecretValues(raw json.RawMessage) (map[string]string, error) {
	values := map[string]string{}
	if len(raw) == 0 || string(raw) == "null" {
		return values, nil
	}
	var decoded map[string]any
	if err := json.Unmarshal(raw, &decoded); err != nil {
		return nil, &SecretBindingError{"secret_bindings must be an object of KEY to string value"}
	}
	for key, value := range decoded {
		text, ok := value.(string)
		if !ok {
			return nil, &SecretBindingError{fmt.Sprintf("secret binding %s must be a string", key)}
		}
		values[key] = text
	}
	return values, nil
}

// ValidateSecretValues requires exactly one non-empty value for every
// referenced key and rejects keys the Workflow does not reference. Messages
// name keys, never values.
func ValidateSecretValues(references []string, values map[string]string) error {
	if len(values) > maxSecretBindings {
		return &SecretBindingError{fmt.Sprintf("at most %d secret bindings are allowed", maxSecretBindings)}
	}
	referenced := make(map[string]bool, len(references))
	var missing []string
	for _, key := range references {
		referenced[key] = true
		if values[key] == "" {
			missing = append(missing, key)
		}
	}
	if len(missing) > 0 {
		return &SecretBindingError{fmt.Sprintf("missing value for secret binding(s): %v", missing)}
	}
	var unknown []string
	for key, value := range values {
		if !referenced[key] {
			unknown = append(unknown, key)
		}
		if len(value) > maxSecretValueBytes {
			return &SecretBindingError{fmt.Sprintf("secret binding %s exceeds %d bytes", key, maxSecretValueBytes)}
		}
	}
	if len(unknown) > 0 {
		sort.Strings(unknown)
		return &SecretBindingError{fmt.Sprintf("secret binding(s) not referenced by this Workflow version: %v", unknown)}
	}
	return nil
}

// secretBindingsAAD binds a sealed value to the deployment row's identity
// (the (edge_id, workflow_version_id) upsert key plus project), so a
// ciphertext copied to another deployment row will not open.
func secretBindingsAAD(projectID, edgeID, workflowVersionID string) []byte {
	return []byte("tianyan/workflow-deployment-secrets/v1\x00" + projectID + "\x00" + edgeID + "\x00" + workflowVersionID)
}

func (uc *UseCase) sealSecretValues(projectID, edgeID, workflowVersionID string, values map[string]string) ([]byte, error) {
	if len(values) == 0 {
		return []byte("{}"), nil
	}
	if uc.secrets == nil {
		return nil, ErrSecretsUnavailable
	}
	plaintext, err := json.Marshal(values)
	if err != nil {
		return nil, err
	}
	return uc.secrets.Seal(plaintext, secretBindingsAAD(projectID, edgeID, workflowVersionID))
}

// GetDeploymentSecretsForEdge opens a deployment's secret bindings for the
// Edge that owns it. Deployments of other Edges, and removed ones, are
// ErrNotFound. A deployment without bindings returns an empty map.
func (uc *UseCase) GetDeploymentSecretsForEdge(ctx context.Context, deploymentID, edgeID string) (map[string]string, error) {
	d, err := uc.repo.GetDeploymentSecretBindings(ctx, deploymentID)
	if err != nil {
		return nil, err
	}
	if d == nil || d.EdgeID != edgeID || d.Status == domain.DeployStatusRemoved {
		return nil, ErrNotFound
	}
	values := map[string]string{}
	stored := []byte(d.SecretBindings)
	if len(stored) == 0 || string(stored) == "{}" || string(stored) == "null" {
		return values, nil
	}
	if uc.secrets == nil {
		return nil, ErrSecretsUnavailable
	}
	plaintext, err := uc.secrets.Open(stored, secretBindingsAAD(d.ProjectID, d.EdgeID, d.WorkflowVersionID))
	if err != nil {
		// Covers legacy plaintext rows too: they were never accepted through
		// the API (every client sent {}), so refuse rather than serve them.
		return nil, fmt.Errorf("open secret bindings for deployment %s: %w", deploymentID, err)
	}
	if err := json.Unmarshal(plaintext, &values); err != nil {
		return nil, fmt.Errorf("decode secret bindings for deployment %s", deploymentID)
	}
	return values, nil
}
