package main

import (
	"fmt"
	"os"
	"strings"
)

// Validate before opening any external connection. Errors name keys, never values.
func validateRequiredSecrets() error {
	for _, key := range []string{"JWT_SECRET", "SERVICE_TOKEN", "AI_DB_PASSWORD", "S3_ACCESS_KEY", "S3_SECRET_KEY"} {
		value := os.Getenv(key)
		if strings.TrimSpace(value) == "" {
			return fmt.Errorf("%s is required", key)
		}
		if strings.HasPrefix(strings.ToLower(strings.TrimSpace(value)), "change-me") || value == "minioadmin" || value == "dev-service-token" {
			return fmt.Errorf("%s must not use a placeholder credential", key)
		}
		if key == "JWT_SECRET" && len(value) < 32 {
			return fmt.Errorf("JWT_SECRET must contain at least 32 bytes")
		}
	}
	return nil
}
