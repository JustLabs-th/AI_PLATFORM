package main

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"reflect"
	"strings"
	"testing"
)

const secretDefinition = `{"nodes":[
 {"id":"n1","type":"tool","data":{"toolType":"http","tool_key":"threadline","config":{
   "auth_type":"oauth2_client_credentials","oauth_client_secret":"${IAM_SECRET}",
   "headers":{"X-Api":"k-${API_KEY}"},"ignored":"${lower}"}}},
 {"id":"n2","type":"python_main","data":{"config":{"x":"${NOT_BOUND}"}}}
]}`

func TestWorkflowSecretRefs(t *testing.T) {
	refs, err := workflowSecretRefs([]byte(secretDefinition))
	if err != nil {
		t.Fatal(err)
	}
	if want := []string{"API_KEY", "IAM_SECRET"}; !reflect.DeepEqual(refs, want) {
		t.Fatalf("refs = %v, want %v", refs, want)
	}
}

func TestWorkflowSecretEnvironmentSkipsFetchWithoutReferences(t *testing.T) {
	env, err := workflowSecretEnvironment(func(string) (map[string]string, error) {
		t.Fatal("fetched secrets for a Workflow that references none")
		return nil, nil
	}, "d1", []byte(`{"nodes":[{"id":"n","type":"tool","data":{"config":{"auth_header":"Bearer static"}}}]}`))
	if err != nil || env != nil {
		t.Fatalf("env=%v err=%v", env, err)
	}
}

func TestWorkflowSecretEnvironmentCarriesOnlyReferencedValues(t *testing.T) {
	env, err := workflowSecretEnvironment(func(id string) (map[string]string, error) {
		if id != "d1" {
			t.Fatalf("fetched deployment %q", id)
		}
		return map[string]string{"IAM_SECRET": "s3cr3t", "API_KEY": "k1", "UNRELATED": "x"}, nil
	}, "d1", []byte(secretDefinition))
	if err != nil || len(env) != 1 || !strings.HasPrefix(env[0], workflowSecretsEnv+"=") {
		t.Fatalf("env=%v err=%v", env, err)
	}
	raw, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(env[0], workflowSecretsEnv+"="))
	if err != nil {
		t.Fatal(err)
	}
	var got map[string]string
	if err := json.Unmarshal(raw, &got); err != nil {
		t.Fatal(err)
	}
	if want := map[string]string{"IAM_SECRET": "s3cr3t", "API_KEY": "k1"}; !reflect.DeepEqual(got, want) {
		t.Fatalf("secrets = %v, want %v", got, want)
	}
}

func TestWorkflowSecretEnvironmentFailsClosedWithoutLeaking(t *testing.T) {
	_, err := workflowSecretEnvironment(func(string) (map[string]string, error) {
		return map[string]string{"IAM_SECRET": "s3cr3t"}, nil
	}, "d1", []byte(secretDefinition))
	if err == nil || !strings.Contains(err.Error(), "API_KEY") || strings.Contains(err.Error(), "s3cr3t") {
		t.Fatalf("missing binding must fail naming the key only: %v", err)
	}

	_, err = workflowSecretEnvironment(func(string) (map[string]string, error) {
		return nil, &HTTPError{StatusCode: 404, Message: "not found"}
	}, "d1", []byte(secretDefinition))
	if err == nil || !strings.Contains(err.Error(), "HTTP 404") {
		t.Fatalf("old ai-service must fail clearly: %v", err)
	}

	_, err = workflowSecretEnvironment(func(string) (map[string]string, error) {
		return nil, errors.New("connection refused")
	}, "d1", []byte(secretDefinition))
	if err == nil {
		t.Fatal("fetch failure did not fail the launch")
	}
}
