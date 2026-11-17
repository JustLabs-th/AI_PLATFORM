package workflow

import (
	"encoding/json"
	"fmt"
)

// Image Measure nodes (ADR 009) run in the Edge's native runtime. An Edge
// whose runtime predates them would ignore the node and hand main(event) no
// measurements, so a Workflow version that has one is only deployed to Edges
// whose heartbeat reports this capability.
const EdgeFeatureImageMeasure = "image_measure_v1"

// UsesImageMeasure reports whether a Workflow definition has a measure node.
func UsesImageMeasure(definition []byte) (bool, error) {
	var graph struct {
		Nodes []struct {
			Type string `json:"type"`
			Data struct {
				ToolType string `json:"toolType"`
			} `json:"data"`
		} `json:"nodes"`
	}
	if err := json.Unmarshal(definition, &graph); err != nil {
		return false, fmt.Errorf("parse workflow definition: %w", err)
	}
	for _, node := range graph.Nodes {
		if node.Data.ToolType == "measure" || (node.Data.ToolType == "" && node.Type == "measure") {
			return true, nil
		}
	}
	return false, nil
}
