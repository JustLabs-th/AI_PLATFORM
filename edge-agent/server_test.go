package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestHandleSaveConfigUpdatesEdgeKeyPreservesRest(t *testing.T) {
	previous := gConfig.Load()
	t.Cleanup(func() { gConfig.Store(previous) })

	configPath := filepath.Join(t.TempDir(), "config.json")
	gConfig.Store(&Config{
		FileConfig: FileConfig{
			ServerURL:         "https://old.example/api/ai",
			ProjectKey:        "assigned-project",
			EdgeKey:           "registered-edge",
			EdgeName:          "Registered Edge",
			DeviceType:        "computer_runtime",
			HeartbeatInterval: 30,
		},
		ConfigFile:        configPath,
		APIToken:          "existing-device-token",
		HeartbeatDuration: 30 * time.Second,
	})

	body := `{"server_url":"https://new.example/api/ai","project_key":"other-project","edge_key":"other-edge","edge_name":"Renamed Edge","device_type":"mobile","heartbeat_interval_sec":45,"cameras":[]}`
	req := httptest.NewRequest(http.MethodPost, "/api/config", strings.NewReader(body))
	res := httptest.NewRecorder()

	handleSaveConfig(res, req)

	if res.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d; body: %s", res.Code, http.StatusOK, res.Body.String())
	}

	got := gConfig.Load()
	// project_key/device_type stay Registry-owned (no UI field, always locked
	// to the current value); edge_key/edge_name are user-editable since the
	// Registry does not use edge_key to authenticate heartbeats — only the
	// bearer token does — so the device must be able to correct its local
	// edge_key to match the Registry entry it was created under.
	if got.ProjectKey != "assigned-project" || got.DeviceType != "computer_runtime" {
		t.Fatalf("registry-owned identity changed after local save: %+v", got.FileConfig)
	}
	if got.EdgeKey != "other-edge" || got.EdgeName != "Renamed Edge" {
		t.Fatalf("edge_key/edge_name were not updated from submitted settings: %+v", got.FileConfig)
	}
	if got.ServerURL != fixedServerURL {
		t.Fatalf("platform gateway was not locked to fixedServerURL: %+v", got.FileConfig)
	}
	if got.HeartbeatInterval != 45 {
		t.Fatalf("local connection settings were not saved: %+v", got.FileConfig)
	}
	if got.APIToken != "existing-device-token" {
		t.Fatal("saving local settings replaced the provisioned API token")
	}

	data, err := os.ReadFile(configPath)
	if err != nil {
		t.Fatal(err)
	}
	var persisted FileConfig
	if err := json.Unmarshal(data, &persisted); err != nil {
		t.Fatal(err)
	}
	if persisted.ProjectKey != "assigned-project" || persisted.DeviceType != "computer_runtime" {
		t.Fatalf("persisted registry-owned identity changed: %+v", persisted)
	}
	if persisted.EdgeKey != "other-edge" || persisted.EdgeName != "Renamed Edge" {
		t.Fatalf("persisted edge_key/edge_name were not updated: %+v", persisted)
	}
	if persisted.ServerURL != fixedServerURL {
		t.Fatalf("persisted platform gateway was not locked: %+v", persisted)
	}
}

func TestHandleSaveConfigBlankEdgeKeyKeepsCurrent(t *testing.T) {
	previous := gConfig.Load()
	t.Cleanup(func() { gConfig.Store(previous) })

	configPath := filepath.Join(t.TempDir(), "config.json")
	gConfig.Store(&Config{
		FileConfig: FileConfig{
			EdgeKey:           "registered-edge",
			EdgeName:          "Registered Edge",
			HeartbeatInterval: 30,
		},
		ConfigFile:        configPath,
		APIToken:          "existing-device-token",
		HeartbeatDuration: 30 * time.Second,
	})

	body := `{"heartbeat_interval_sec":45,"cameras":[]}`
	req := httptest.NewRequest(http.MethodPost, "/api/config", strings.NewReader(body))
	res := httptest.NewRecorder()

	handleSaveConfig(res, req)

	if res.Code != http.StatusOK {
		t.Fatalf("status = %d, want %d; body: %s", res.Code, http.StatusOK, res.Body.String())
	}
	got := gConfig.Load()
	if got.EdgeKey != "registered-edge" || got.EdgeName != "Registered Edge" {
		t.Fatalf("blank edge_key in request should keep the current identity: %+v", got.FileConfig)
	}
}
