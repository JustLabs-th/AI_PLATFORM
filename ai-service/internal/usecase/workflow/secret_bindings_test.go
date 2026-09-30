package workflow

import (
	"ai-service/internal/domain"
	"ai-service/pkg/secretbox"
	"bytes"
	"context"
	"errors"
	"reflect"
	"strings"
	"testing"
)

const secretRefDefinition = `{"nodes":[
 {"id":"n1","type":"tool","data":{"toolType":"http","tool_key":"threadline","config":{
   "base_url":"http://api","auth_type":"oauth2_client_credentials",
   "oauth_client_secret":"${IAM_SECRET}","oauth_client_id":"${IAM_CLIENT}",
   "nested":{"list":["prefix-${IAM_SECRET}-suffix","${lower_case_ignored}"]}}}},
 {"id":"n2","type":"python_main","data":{"config":{"ignored":"${NOT_A_TOOL}"}}},
 {"id":"n3","type":"tool","data":{"toolType":"mqtt","tool_key":"broker","config":{"password":"${MQTT_PASSWORD}"}}}
]}`

func TestSecretReferencesScansToolConfigsOnly(t *testing.T) {
	refs, err := SecretReferences([]byte(secretRefDefinition))
	if err != nil {
		t.Fatal(err)
	}
	want := []string{"IAM_CLIENT", "IAM_SECRET", "MQTT_PASSWORD"}
	if !reflect.DeepEqual(refs, want) {
		t.Fatalf("refs = %v, want %v", refs, want)
	}
	if _, err := SecretReferences([]byte("not json")); err == nil {
		t.Fatal("malformed definition accepted")
	}
}

func TestValidateSecretValues(t *testing.T) {
	refs := []string{"A", "B"}
	if err := ValidateSecretValues(refs, map[string]string{"A": "1", "B": "2"}); err != nil {
		t.Fatalf("complete bindings rejected: %v", err)
	}
	err := ValidateSecretValues(refs, map[string]string{"A": "supersecret", "B": ""})
	if err == nil || !strings.Contains(err.Error(), "B") || strings.Contains(err.Error(), "supersecret") {
		t.Fatalf("missing/empty value not reported by key only: %v", err)
	}
	if err := ValidateSecretValues(refs, map[string]string{"A": "1", "B": "2", "C": "3"}); err == nil {
		t.Fatal("unreferenced key accepted")
	}
	if err := ValidateSecretValues(nil, map[string]string{}); err != nil {
		t.Fatalf("no references and no bindings rejected: %v", err)
	}
	if err := ValidateSecretValues([]string{"A"}, map[string]string{"A": strings.Repeat("x", maxSecretValueBytes+1)}); err == nil {
		t.Fatal("oversized value accepted")
	}
}

func TestParseSecretValues(t *testing.T) {
	for _, raw := range []string{"", "null", "{}"} {
		values, err := ParseSecretValues([]byte(raw))
		if err != nil || len(values) != 0 {
			t.Fatalf("ParseSecretValues(%q) = %v, %v", raw, values, err)
		}
	}
	if _, err := ParseSecretValues([]byte(`{"A":1}`)); err == nil {
		t.Fatal("non-string value accepted")
	}
	if _, err := ParseSecretValues([]byte(`["A"]`)); err == nil {
		t.Fatal("non-object accepted")
	}
}

func newSecretTestUseCase(t *testing.T) (*UseCase, *fakeRepo) {
	t.Helper()
	box, err := secretbox.New(bytes.Repeat([]byte{9}, 32))
	if err != nil {
		t.Fatal(err)
	}
	repo := newFakeRepo()
	uc := New(repo)
	uc.SetSecretSealer(box)
	return uc, repo
}

func TestCreateDeploymentSealsSecretsAndServesOnlyTheOwningEdge(t *testing.T) {
	uc, repo := newSecretTestUseCase(t)
	d, err := uc.CreateDeployment(context.Background(), CreateDeploymentParams{
		ProjectID: "p1", WorkflowVersionID: "v1", EdgeID: "edge-a", CreatedBy: "u",
		SecretValues: map[string]string{"IAM_SECRET": "plain-secret-value"},
	})
	if err != nil {
		t.Fatal(err)
	}
	stored := repo.deployments[d.ID].SecretBindings
	if bytes.Contains(stored, []byte("plain-secret-value")) || !secretbox.IsSealed(stored) {
		t.Fatalf("secret stored unsealed: %s", stored)
	}

	values, err := uc.GetDeploymentSecretsForEdge(context.Background(), d.ID, "edge-a")
	if err != nil || values["IAM_SECRET"] != "plain-secret-value" {
		t.Fatalf("owning Edge could not read its secret: %v %v", values, err)
	}
	if _, err := uc.GetDeploymentSecretsForEdge(context.Background(), d.ID, "edge-b"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("another Edge read the secret: err=%v", err)
	}
	if _, err := uc.GetDeploymentSecretsForEdge(context.Background(), "missing", "edge-a"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("missing deployment err=%v", err)
	}

	repo.deployments[d.ID].Status = domain.DeployStatusRemoved
	if _, err := uc.GetDeploymentSecretsForEdge(context.Background(), d.ID, "edge-a"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("removed deployment still served secrets: err=%v", err)
	}
}

func TestSealedSecretsDoNotOpenOnAnotherDeploymentRow(t *testing.T) {
	uc, repo := newSecretTestUseCase(t)
	a, _ := uc.CreateDeployment(context.Background(), CreateDeploymentParams{
		ProjectID: "p1", WorkflowVersionID: "v1", EdgeID: "edge-a",
		SecretValues: map[string]string{"K": "secret-a"},
	})
	b, _ := uc.CreateDeployment(context.Background(), CreateDeploymentParams{
		ProjectID: "p1", WorkflowVersionID: "v2", EdgeID: "edge-a",
		SecretValues: map[string]string{"K": "secret-b"},
	})
	repo.deployments[b.ID].SecretBindings = repo.deployments[a.ID].SecretBindings
	if _, err := uc.GetDeploymentSecretsForEdge(context.Background(), b.ID, "edge-a"); err == nil {
		t.Fatal("ciphertext copied between deployment rows still opened")
	}
}

func TestSecretsRequireAConfiguredKey(t *testing.T) {
	repo := newFakeRepo()
	uc := New(repo)
	_, err := uc.CreateDeployment(context.Background(), CreateDeploymentParams{
		ProjectID: "p1", WorkflowVersionID: "v1", EdgeID: "edge-a",
		SecretValues: map[string]string{"K": "v"},
	})
	if !errors.Is(err, ErrSecretsUnavailable) {
		t.Fatalf("err = %v, want ErrSecretsUnavailable", err)
	}
	// Deployments without secrets are unaffected by the missing key.
	d, err := uc.CreateDeployment(context.Background(), CreateDeploymentParams{
		ProjectID: "p1", WorkflowVersionID: "v1", EdgeID: "edge-a",
	})
	if err != nil || string(repo.deployments[d.ID].SecretBindings) != "{}" {
		t.Fatalf("secret-free deployment failed: %v", err)
	}
	values, err := uc.GetDeploymentSecretsForEdge(context.Background(), d.ID, "edge-a")
	if err != nil || len(values) != 0 {
		t.Fatalf("secret-free deployment secrets = %v, %v", values, err)
	}
}

func TestLegacyPlaintextBindingsAreNeverServed(t *testing.T) {
	uc, repo := newSecretTestUseCase(t)
	d, _ := uc.CreateDeployment(context.Background(), CreateDeploymentParams{ProjectID: "p1", WorkflowVersionID: "v1", EdgeID: "edge-a"})
	repo.deployments[d.ID].SecretBindings = []byte(`{"K":"legacy-plaintext"}`)
	_, err := uc.GetDeploymentSecretsForEdge(context.Background(), d.ID, "edge-a")
	if err == nil || strings.Contains(err.Error(), "legacy-plaintext") {
		t.Fatalf("legacy plaintext served or echoed: %v", err)
	}
}
