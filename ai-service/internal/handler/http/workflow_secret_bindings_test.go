package http

import (
	"ai-service/internal/domain"
	workflowuc "ai-service/internal/usecase/workflow"
	"strings"
	"testing"
)

func TestValidateDraftSecretsRejectsPlaintextOAuthClientSecret(t *testing.T) {
	cases := map[string]struct {
		config string
		code   string
	}{
		"binding accepted":         {`{"auth_type":"oauth2_client_credentials","oauth_client_secret":"${IAM_SECRET}"}`, ""},
		"incomplete draft saves":   {`{"auth_type":"oauth2_client_credentials"}`, ""},
		"header mode untouched":    {`{"auth_header":"Bearer ${TOKEN}"}`, ""},
		"plaintext rejected":       {`{"auth_type":"oauth2_client_credentials","oauth_client_secret":"hunter2"}`, "plaintext_secret"},
		"partial binding rejected": {`{"auth_type":"oauth2_client_credentials","oauth_client_secret":"x${IAM_SECRET}"}`, "plaintext_secret"},
		"unknown auth type":        {`{"auth_type":"basic"}`, "invalid_auth_type"},
	}
	for name, tc := range cases {
		definition := []byte(`{"nodes":[{"id":"n1","type":"tool","data":{"toolType":"http","config":` + tc.config + `}}]}`)
		errs := validateDraftSecrets(definition)
		if tc.code == "" {
			if len(errs) != 0 {
				t.Errorf("%s: unexpected errors %#v", name, errs)
			}
			continue
		}
		if len(errs) != 1 || errs[0].Code != tc.code {
			t.Errorf("%s: want %s, got %#v", name, tc.code, errs)
			continue
		}
		if strings.Contains(errs[0].Message, "hunter2") {
			t.Errorf("%s: error echoes the secret", name)
		}
	}
}

func TestValidateHTTPToolConfigRequiresCompleteOAuthAtPublish(t *testing.T) {
	complete := map[string]any{
		"auth_type": "oauth2_client_credentials", "oauth_token_url": "http://iam:7300/oauth/token",
		"oauth_client_id": "station", "oauth_client_secret": "${IAM_SECRET}",
	}
	if errs := validateHTTPToolConfig("n1", complete); len(errs) != 0 {
		t.Fatalf("complete OAuth config rejected: %#v", errs)
	}
	if errs := validateHTTPToolConfig("n1", map[string]any{"auth_type": "oauth2_client_credentials"}); len(errs) != 3 {
		t.Fatalf("want 3 required-field errors, got %#v", errs)
	}
	bad := map[string]any{}
	for k, v := range complete {
		bad[k] = v
	}
	bad["oauth_token_url"] = "iam:7300/oauth/token"
	if errs := validateHTTPToolConfig("n1", bad); len(errs) != 1 || errs[0].Code != "invalid_url" {
		t.Fatalf("want invalid_url, got %#v", errs)
	}
	if errs := validateHTTPToolConfig("n1", map[string]any{"base_url": "http://api"}); len(errs) != 0 {
		t.Fatalf("header-mode config rejected: %#v", errs)
	}
}

func TestEdgeHasFeature(t *testing.T) {
	meta := func(raw string) *domain.Edge {
		b := []byte(raw)
		return &domain.Edge{LastHeartbeatMeta: &b}
	}
	feature := workflowuc.EdgeFeatureSecretBindings
	if !edgeHasFeature(meta(`{"capabilities":{"features":["live_preview_v1","`+feature+`"]}}`), feature) {
		t.Fatal("reported feature not detected")
	}
	for name, edge := range map[string]*domain.Edge{
		"nil edge":          nil,
		"never heartbeated": {},
		"old agent":         meta(`{"capabilities":{"platform":"linux/arm64","runtime_api_version":"1"}}`),
		"malformed meta":    meta(`not json`),
		"other features":    meta(`{"capabilities":{"features":["live_preview_v1"]}}`),
	} {
		if edgeHasFeature(edge, feature) {
			t.Errorf("%s: feature wrongly reported as supported", name)
		}
	}
}
