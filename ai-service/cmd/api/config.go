package main

import (
	"fmt"
	"log"
	"net"
	"os"
	"strconv"
	"strings"

	"ai-service/internal/repository"
	"ai-service/internal/usecase/hostmetrics"
	"ai-service/pkg/nodeexporter"
	"ai-service/pkg/proxmox"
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

// newHostRepository builds the Proxmox host metrics source from PROXMOX_*
// env. Unset means the feature is off; a bad value is logged (never the
// secret) and also turns it off rather than stopping the service.
func newHostRepository() repository.HostRepository {
	baseURL := os.Getenv("PROXMOX_API_URL")
	if baseURL == "" {
		return nil
	}
	client, err := proxmox.New(baseURL, os.Getenv("PROXMOX_TOKEN_ID"), os.Getenv("PROXMOX_TOKEN_SECRET"), os.Getenv("PROXMOX_TLS_FINGERPRINT"))
	if err != nil {
		log.Printf("host metrics disabled: invalid PROXMOX_* configuration: %v", err)
		return nil
	}
	return repository.NewProxmoxHostRepo(client)
}

func newHostMetrics() *hostmetrics.UseCase {
	return hostmetrics.New(newHostRepository(), newExporterConfig(os.Getenv))
}

// newExporterConfig reads NODE_EXPORTER_* env. Without user+password the
// exporter source is off. NODE_EXPORTER_ALLOWED_CIDR (default
// 192.168.100.0/24) bounds every scrape target; NODE_EXPORTER_HOSTS lists
// bare-metal servers as "name=ip,name=ip". Problems are logged by key name,
// never with the password, and turn the source (or that one host) off.
func newExporterConfig(get func(string) string) *hostmetrics.ExporterConfig {
	user, password := get("NODE_EXPORTER_USER"), get("NODE_EXPORTER_PASSWORD")
	if user == "" || password == "" {
		return nil
	}
	cidr := get("NODE_EXPORTER_ALLOWED_CIDR")
	if cidr == "" {
		cidr = "192.168.100.0/24"
	}
	_, allowed, err := net.ParseCIDR(cidr)
	if err != nil {
		log.Printf("node-exporter disabled: invalid NODE_EXPORTER_ALLOWED_CIDR")
		return nil
	}
	port := 9100
	if raw := get("NODE_EXPORTER_PORT"); raw != "" {
		if port, err = strconv.Atoi(raw); err != nil || port < 1 || port > 65535 {
			log.Printf("node-exporter disabled: invalid NODE_EXPORTER_PORT")
			return nil
		}
	}
	var bare []hostmetrics.BareMetalHost
	for _, entry := range strings.Split(get("NODE_EXPORTER_HOSTS"), ",") {
		entry = strings.TrimSpace(entry)
		if entry == "" {
			continue
		}
		name, rawIP, ok := strings.Cut(entry, "=")
		ip := net.ParseIP(strings.TrimSpace(rawIP)).To4()
		if !ok || strings.TrimSpace(name) == "" || ip == nil || !allowed.Contains(ip) {
			log.Printf("node-exporter: skipping NODE_EXPORTER_HOSTS entry %q (want name=ipv4 inside the allowed CIDR)", entry)
			continue
		}
		bare = append(bare, hostmetrics.BareMetalHost{Name: strings.TrimSpace(name), IP: ip})
	}
	client, err := nodeexporter.New(user, password)
	if err != nil {
		log.Printf("node-exporter disabled: %v", err)
		return nil
	}
	return &hostmetrics.ExporterConfig{Repo: repository.NewNodeExporterRepo(client), Allowed: allowed, Port: port, BareMetal: bare}
}

