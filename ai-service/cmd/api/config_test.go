package main

import (
	"bytes"
	"log"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestRequiredSecrets(t *testing.T) {
	keys := []string{"JWT_SECRET", "SERVICE_TOKEN", "AI_DB_PASSWORD", "S3_ACCESS_KEY", "S3_SECRET_KEY"}
	for _, key := range keys {
		t.Setenv(key, strings.Repeat("test-only-value-", 3))
	}
	if err := validateRequiredSecrets(); err != nil {
		t.Fatal(err)
	}
	for _, key := range keys {
		for _, value := range []string{"", " \t", "change-me", "minioadmin", "dev-service-token"} {
			t.Run(key+"/"+value, func(t *testing.T) {
				t.Setenv(key, value)
				if err := validateRequiredSecrets(); err == nil || !strings.Contains(err.Error(), key) {
					t.Fatalf("expected error naming %s", key)
				}
			})
		}
	}
	t.Setenv("JWT_SECRET", "private-short-test-value")
	if err := validateRequiredSecrets(); err == nil || strings.Contains(err.Error(), "private-short-test-value") {
		t.Fatal("short JWT secret must be rejected without exposing its value")
	}
}

func ssoEnv(m map[string]string) func(string) string { return func(k string) string { return m[k] } }

func TestLoadSSOConfig(t *testing.T) {
	good := map[string]string{
		"OIDC_ENABLED":          "true",
		"OIDC_ISSUER_URL":       "https://sso.digitalx.srt/auth/realms/srt",
		"OIDC_CLIENT_ID":        "ai-platform",
		"OIDC_CLIENT_SECRET":    "private-test-only-secret",
		"OIDC_REDIRECT_URL":     "https://tianyan.ai/api/ai/v1/auth/sso/callback",
		"OIDC_FRONTEND_ORIGINS": "https://tianyan.ai, https://frontend.digitaltransformation-fa.srt",
	}
	clone := func(over map[string]string) map[string]string {
		m := map[string]string{}
		for k, v := range good {
			m[k] = v
		}
		for k, v := range over {
			m[k] = v
		}
		return m
	}

	// Off by default, and an explicit false skips validation entirely.
	for _, env := range []map[string]string{{}, {"OIDC_ENABLED": "false", "OIDC_ISSUER_URL": "nonsense"}} {
		cfg, err := loadSSOConfig(ssoEnv(env))
		if err != nil || cfg.Enabled {
			t.Fatalf("disabled: cfg=%v err=%v", cfg, err)
		}
	}

	cfg, err := loadSSOConfig(ssoEnv(good))
	if err != nil || !cfg.Enabled {
		t.Fatalf("good config: %v", err)
	}
	if cfg.RequiredRole != "tianyan" || len(cfg.UserClaims) != 4 || cfg.UserClaims[3] != "preferred_username" {
		t.Fatalf("defaults not applied: role=%q claims=%v", cfg.RequiredRole, cfg.UserClaims)
	}
	if len(cfg.FrontendOrigins) != 2 {
		t.Fatalf("origins not split: %v", cfg.FrontendOrigins)
	}
	custom, err := loadSSOConfig(ssoEnv(clone(map[string]string{"OIDC_REQUIRED_ROLE": "other", "OIDC_USER_CLAIMS": "employee_id"})))
	if err != nil || custom.RequiredRole != "other" || len(custom.UserClaims) != 1 {
		t.Fatalf("overrides: %+v %v", custom, err)
	}

	// Enabled but broken must stop startup, naming the setting and never the secret.
	for key, bad := range map[string]string{
		"OIDC_ENABLED":          "maybe",
		"OIDC_ISSUER_URL":       "http://sso.digitalx.srt/auth/realms/srt",
		"OIDC_CLIENT_ID":        "",
		"OIDC_CLIENT_SECRET":    "",
		"OIDC_REDIRECT_URL":     "tianyan.ai/cb",
		"OIDC_FRONTEND_ORIGINS": "",
		"OIDC_CA_FILE":          "does-not-exist.pem",
	} {
		_, err := loadSSOConfig(ssoEnv(clone(map[string]string{key: bad})))
		if err == nil || !strings.Contains(err.Error(), key) {
			t.Fatalf("%s=%q: want an error naming the key, got %v", key, bad, err)
		}
		if strings.Contains(err.Error(), "private-test-only-secret") {
			t.Fatalf("%s: error leaked the secret", key)
		}
	}

	// A CA file must actually contain a certificate.
	notPEM := filepath.Join(t.TempDir(), "ca.pem")
	if err := os.WriteFile(notPEM, []byte("not a certificate"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := loadSSOConfig(ssoEnv(clone(map[string]string{"OIDC_CA_FILE": notPEM}))); err == nil || !strings.Contains(err.Error(), "OIDC_CA_FILE") {
		t.Fatalf("non-PEM CA file accepted: %v", err)
	}
}

func TestExporterConfigFromEnv(t *testing.T) {
	env := func(m map[string]string) func(string) string { return func(k string) string { return m[k] } }
	var logs bytes.Buffer
	log.SetOutput(&logs)
	defer log.SetOutput(nil)

	if newExporterConfig(env(map[string]string{"NODE_EXPORTER_USER": "tianyan"})) != nil {
		t.Fatal("enabled without a password")
	}
	cfg := newExporterConfig(env(map[string]string{
		"NODE_EXPORTER_USER":     "tianyan",
		"NODE_EXPORTER_PASSWORD": "pw-not-logged",
		"NODE_EXPORTER_HOSTS":    "worker-01=192.168.100.25, worker=192.168.100.26,evil=10.0.0.1,broken,=192.168.100.9",
	}))
	if cfg == nil || cfg.Port != 9100 || cfg.Allowed.String() != "192.168.100.0/24" {
		t.Fatalf("defaults: %+v", cfg)
	}
	if len(cfg.BareMetal) != 2 || cfg.BareMetal[0].Name != "worker-01" || cfg.BareMetal[1].IP.String() != "192.168.100.26" {
		t.Fatalf("bare metal = %+v", cfg.BareMetal)
	}
	if !strings.Contains(logs.String(), "evil=10.0.0.1") || strings.Contains(logs.String(), "pw-not-logged") {
		t.Fatalf("logs = %s", logs.String())
	}
	for _, bad := range []map[string]string{
		{"NODE_EXPORTER_USER": "u", "NODE_EXPORTER_PASSWORD": "p", "NODE_EXPORTER_ALLOWED_CIDR": "nope"},
		{"NODE_EXPORTER_USER": "u", "NODE_EXPORTER_PASSWORD": "p", "NODE_EXPORTER_PORT": "70000"},
	} {
		if newExporterConfig(env(bad)) != nil {
			t.Fatalf("accepted %v", bad)
		}
	}
}

