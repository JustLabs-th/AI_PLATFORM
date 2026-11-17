package main

import (
	"log"
	"time"
)

// RunHeartbeat blocks forever, sending a heartbeat on every tick.
// It reads the live config each tick so web-UI changes take effect without restart.
func RunHeartbeat(client *Client) {
	cfg := gConfig.Load()
	currentVersion := LocalVersion(cfg.ModelDir)
	if currentVersion > 0 {
		log.Printf("[heartbeat] local model v%d", currentVersion)
	} else {
		log.Printf("[heartbeat] no local model yet")
	}

	ticker := time.NewTicker(cfg.HeartbeatDuration)
	defer ticker.Stop()

	beat(client, &currentVersion)

	for range ticker.C {
		// Pick up any config changes saved via web UI
		newCfg := gConfig.Load()
		if newCfg.HeartbeatDuration != cfg.HeartbeatDuration {
			ticker.Reset(newCfg.HeartbeatDuration)
		}
		cfg = newCfg
		beat(client, &currentVersion)
	}
}

func beat(client *Client, currentVersion *int) {
	cfg := gConfig.Load()
	client.SetBase(cfg.ServerURL)
	if cfg.ServerURL == "" || cfg.EdgeKey == "" || cfg.APIToken == "" {
		gState.SetError("Waiting for configuration (Server URL, Edge Key, API Token)")
		return
	}
	cameras := CheckCameras(cfg.Cameras)

	resp, err := client.Heartbeat(cfg, cameras)
	if err != nil {
		log.Printf("[heartbeat] error: %v", err)
		gState.SetError(err.Error())
		return
	}
	if !resp.OK {
		log.Printf("[heartbeat] server not OK")
		gState.SetError("server returned ok=false")
		return
	}

	gState.SetOK(*currentVersion, cameras)

	if resp.AgentUpdate != nil {
		maybeApplyAgentUpdate(*resp.AgentUpdate)
	}

	if resp.Model != nil && resp.Model.VersionNum > *currentVersion {
		log.Printf("[heartbeat] new model v%d available (local: v%d)", resp.Model.VersionNum, *currentVersion)
		if err := SyncModel(cfg, resp.Model); err != nil {
			log.Printf("[heartbeat] model sync failed: %v", err)
		} else {
			*currentVersion = resp.Model.VersionNum
			gState.SetOK(*currentVersion, cameras)
		}
	}
}
