package main

import (
	"context"
	"encoding/json"
	"os/exec"
	"slices"
	"sync"
	"time"
)

// featureImageMeasure gates Workflows with an Image Measure node (ADR 009).
// It is reported only when the installed native runtime says it implements
// the operation, so an agent upgraded ahead of its runtime never advertises it.
const featureImageMeasure = "image_measure_v1"

// nativeFeatureProbe caches what `ai-edge-ingest-manager --features` reports.
// A failed probe is not cached, so a runtime installed after the agent started
// is picked up on a later heartbeat.
type nativeFeatureProbe struct {
	mu     sync.Mutex
	binary string
	known  bool
	list   []string
	run    func(ctx context.Context, binary string) ([]byte, error)
}

var gNativeFeatures = &nativeFeatureProbe{run: func(ctx context.Context, binary string) ([]byte, error) {
	return exec.CommandContext(ctx, binary, "--features").Output()
}}

func (p *nativeFeatureProbe) features(binary string) []string {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.known && p.binary == binary {
		return p.list
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	output, err := p.run(ctx, binary)
	if err != nil {
		return nil
	}
	var reply struct {
		Features []string `json:"features"`
	}
	if json.Unmarshal(output, &reply) != nil {
		return nil
	}
	p.binary, p.known, p.list = binary, true, reply.Features
	return p.list
}

// edgeFeatures is the heartbeat capability list. Native features count only
// under single-ingest v2: the per-deployment v1 runtime cannot run them.
func edgeFeatures(cfg *Config, probe *nativeFeatureProbe) []string {
	features := []string{featureWorkflowSecretBindings}
	if cfg != nil && cfg.SingleIngestV2 && cfg.IngestManagerBinary != "" &&
		slices.Contains(probe.features(cfg.IngestManagerBinary), featureImageMeasure) {
		features = append(features, featureImageMeasure)
	}
	return features
}
