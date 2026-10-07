package main

import (
	"bytes"
	"log"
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

