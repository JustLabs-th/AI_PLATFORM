package main

import (
	"fmt"
	"sort"
	"sync"
)

// EdgeIngestTopology is the secret-free desired state for the v2 Edge-owned
// DeepStream process. Sources own upstream camera sessions; branches retain
// deployment-specific inference, tracking, zones, and event behavior.
type EdgeIngestTopology struct {
	SchemaVersion int                  `json:"schema_version"`
	Sources       []EdgeIngestSource   `json:"sources"`
	Branches      []EdgeWorkflowBranch `json:"branches"`
}

type EdgeIngestSource struct {
	SourceID  int    `json:"source_id"`
	CameraKey string `json:"camera_key"`
}

type EdgeWorkflowBranch struct {
	Deployment DeepStreamDeployment `json:"deployment"`
	Sources    []DeepStreamSource   `json:"sources"`
	Inference  DeepStreamInference  `json:"inference"`
	Models     []DeepStreamModel    `json:"models,omitempty"`
	Measures   []DeepStreamMeasure  `json:"measures,omitempty"`
	Tracker    DeepStreamTracker    `json:"tracker"`
	Event      DeepStreamEvent      `json:"event"`
}

// singleIngestCoordinator owns the desired, secret-free topology independently
// from native process lifecycle. Reconcile can upsert one deployment revision
// without reconnecting cameras referenced by unchanged branches.
type singleIngestCoordinator struct {
	mu         sync.RWMutex
	manifests  map[string]DeepStreamManifest
	generation uint64
}

var gSingleIngestCoordinator = newSingleIngestCoordinator()

func newSingleIngestCoordinator() *singleIngestCoordinator {
	return &singleIngestCoordinator{manifests: map[string]DeepStreamManifest{}}
}

func (c *singleIngestCoordinator) Upsert(manifest DeepStreamManifest) (uint64, error) {
	if manifest.Deployment.DeploymentID == "" {
		return 0, fmt.Errorf("single-ingest branch has no deployment_id")
	}
	if _, err := buildEdgeIngestTopology([]DeepStreamManifest{manifest}); err != nil {
		return 0, err
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	c.manifests[manifest.Deployment.DeploymentID] = manifest
	c.generation++
	return c.generation, nil
}

func (c *singleIngestCoordinator) Remove(deploymentID string) uint64 {
	c.mu.Lock()
	defer c.mu.Unlock()
	if _, exists := c.manifests[deploymentID]; exists {
		delete(c.manifests, deploymentID)
		c.generation++
	}
	return c.generation
}

func (c *singleIngestCoordinator) Snapshot() (EdgeIngestTopology, uint64, error) {
	c.mu.RLock()
	manifests := make([]DeepStreamManifest, 0, len(c.manifests))
	for _, manifest := range c.manifests {
		manifests = append(manifests, manifest)
	}
	generation := c.generation
	c.mu.RUnlock()
	topology, err := buildEdgeIngestTopology(manifests)
	return topology, generation, err
}

// buildEdgeIngestTopology collapses repeated camera references across active
// deployments while preserving every Workflow's local source IDs. Stable,
// sorted Edge source IDs make topology diffs deterministic across reconciles.
func buildEdgeIngestTopology(manifests []DeepStreamManifest) (EdgeIngestTopology, error) {
	topology := EdgeIngestTopology{SchemaVersion: 2, Sources: []EdgeIngestSource{}, Branches: []EdgeWorkflowBranch{}}
	cameraSet := map[string]struct{}{}
	deploymentSet := map[string]struct{}{}

	for _, manifest := range manifests {
		deploymentID := manifest.Deployment.DeploymentID
		if deploymentID == "" {
			return EdgeIngestTopology{}, fmt.Errorf("single-ingest branch has no deployment_id")
		}
		if _, exists := deploymentSet[deploymentID]; exists {
			return EdgeIngestTopology{}, fmt.Errorf("single-ingest deployment %q is duplicated", deploymentID)
		}
		deploymentSet[deploymentID] = struct{}{}
		branch := EdgeWorkflowBranch{Deployment: manifest.Deployment, Sources: append([]DeepStreamSource(nil), manifest.Sources...), Inference: manifest.Inference, Models: append([]DeepStreamModel(nil), manifest.Models...), Measures: append([]DeepStreamMeasure(nil), manifest.Measures...), Tracker: manifest.Tracker, Event: manifest.Event}
		for _, source := range branch.Sources {
			if source.CameraKey == "" {
				return EdgeIngestTopology{}, fmt.Errorf("single-ingest deployment %q has an empty camera_key", deploymentID)
			}
			cameraSet[source.CameraKey] = struct{}{}
		}
		topology.Branches = append(topology.Branches, branch)
	}

	cameraKeys := make([]string, 0, len(cameraSet))
	for cameraKey := range cameraSet {
		cameraKeys = append(cameraKeys, cameraKey)
	}
	sort.Strings(cameraKeys)
	for sourceID, cameraKey := range cameraKeys {
		topology.Sources = append(topology.Sources, EdgeIngestSource{SourceID: sourceID, CameraKey: cameraKey})
	}
	sort.Slice(topology.Branches, func(i, j int) bool {
		return topology.Branches[i].Deployment.DeploymentID < topology.Branches[j].Deployment.DeploymentID
	})
	return topology, nil
}
