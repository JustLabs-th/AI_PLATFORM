package main

import (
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
