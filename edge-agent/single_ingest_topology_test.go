package main

import "testing"

func TestBuildEdgeIngestTopologyDeduplicatesSharedCameras(t *testing.T) {
	first := DeepStreamManifest{
		Deployment: DeepStreamDeployment{DeploymentID: "workflow-a"},
		Sources:    []DeepStreamSource{{SourceID: 0, CameraKey: "cam2"}, {SourceID: 1, CameraKey: "cam1"}},
		Inference:  DeepStreamInference{ToolKey: "model-a", EnginePath: "a.engine"},
		Models:     []DeepStreamModel{{DeepStreamInference: DeepStreamInference{ToolKey: "model-a", EnginePath: "a.engine"}, Stage: "primary", Task: "detect"}, {DeepStreamInference: DeepStreamInference{ToolKey: "pose-a", EnginePath: "pose.engine"}, Stage: "secondary", Task: "pose"}},
	}
	second := DeepStreamManifest{
		Deployment: DeepStreamDeployment{DeploymentID: "workflow-b"},
		Sources:    []DeepStreamSource{{SourceID: 0, CameraKey: "cam1"}},
		Inference:  DeepStreamInference{ToolKey: "model-b", EnginePath: "b.engine"},
	}

	topology, err := buildEdgeIngestTopology([]DeepStreamManifest{second, first})
	if err != nil {
		t.Fatal(err)
	}
	if len(topology.Sources) != 2 || topology.Sources[0].CameraKey != "cam1" || topology.Sources[1].CameraKey != "cam2" {
		t.Fatalf("expected stable deduplicated sources, got %#v", topology.Sources)
	}
	if len(topology.Branches) != 2 || topology.Branches[0].Deployment.DeploymentID != "workflow-a" {
		t.Fatalf("expected stable independent branches, got %#v", topology.Branches)
	}
	if topology.Branches[0].Inference.ToolKey == topology.Branches[1].Inference.ToolKey {
		t.Fatal("different Workflow model branches were collapsed")
	}
	if topology.Branches[0].Sources[1].SourceID != 1 {
		t.Fatal("Workflow-local source IDs must be preserved")
	}
	if len(topology.Branches[0].Models) != 2 || topology.Branches[0].Models[1].ToolKey != "pose-a" {
		t.Fatalf("multi-model cascade was lost from topology: %#v", topology.Branches[0].Models)
	}
}

func TestBuildEdgeIngestTopologyRejectsInvalidDesiredState(t *testing.T) {
	if _, err := buildEdgeIngestTopology([]DeepStreamManifest{{Deployment: DeepStreamDeployment{}}}); err == nil {
		t.Fatal("expected missing deployment ID to fail")
	}
	duplicate := DeepStreamManifest{Deployment: DeepStreamDeployment{DeploymentID: "same"}, Sources: []DeepStreamSource{{CameraKey: "cam1"}}}
	if _, err := buildEdgeIngestTopology([]DeepStreamManifest{duplicate, duplicate}); err == nil {
		t.Fatal("expected duplicate deployment ID to fail")
	}
}

func TestSingleIngestCoordinatorKeepsSharedSourceUntilLastBranchIsRemoved(t *testing.T) {
	coordinator := newSingleIngestCoordinator()
	first := DeepStreamManifest{Deployment: DeepStreamDeployment{DeploymentID: "a"}, Sources: []DeepStreamSource{{CameraKey: "cam1"}}}
	second := DeepStreamManifest{Deployment: DeepStreamDeployment{DeploymentID: "b"}, Sources: []DeepStreamSource{{CameraKey: "cam1"}}}
	if _, err := coordinator.Upsert(first); err != nil {
		t.Fatal(err)
	}
	if _, err := coordinator.Upsert(second); err != nil {
		t.Fatal(err)
	}
	topology, generation, err := coordinator.Snapshot()
	if err != nil || generation != 2 || len(topology.Sources) != 1 || len(topology.Branches) != 2 {
		t.Fatalf("unexpected shared topology: generation=%d topology=%#v err=%v", generation, topology, err)
	}
	coordinator.Remove("a")
	topology, generation, err = coordinator.Snapshot()
	if err != nil || generation != 3 || len(topology.Sources) != 1 || len(topology.Branches) != 1 {
		t.Fatalf("shared source was removed too early: generation=%d topology=%#v err=%v", generation, topology, err)
	}
	coordinator.Remove("b")
	topology, generation, err = coordinator.Snapshot()
	if err != nil || generation != 4 || len(topology.Sources) != 0 || len(topology.Branches) != 0 {
		t.Fatalf("last source was not removed: generation=%d topology=%#v err=%v", generation, topology, err)
	}
}
