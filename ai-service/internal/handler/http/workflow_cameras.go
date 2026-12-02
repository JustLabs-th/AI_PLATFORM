package http

import (
	"encoding/json"
	"fmt"
	"regexp"
	"strconv"

	"ai-service/internal/domain"
)

// Cameras node. An author sees one node that lists the Edge's cameras (enabled or not, with the zones
// of each and one set of camera settings). The runtime keeps its contract: one Camera node per camera,
// each bound to main. expandCameraGroups turns the one into the many when a definition is validated
// or published, so a published version, the Edge manifest compiler and the Python tools see exactly
// what they saw before this node existed. The draft itself stays grouped.
//
//	config.settings  fps, reconnect, reconnect_delay_sec, transport, latency_ms: apply to every camera
//	config.cameras   [{camera_key, enabled, node_key, zones}]
//
// node_key is the name the logic uses ("camera-1"). It is given to a camera the first time it is
// enabled and never changes afterwards, so logic and Measure nodes that name it keep working.
const camerasToolType = "cameras"

var cameraNodeKeyPattern = regexp.MustCompile(`^[A-Za-z][A-Za-z0-9_-]{0,63}$`)

// settings copied into every expanded Camera node, with the default the editor has always used.
var cameraSettingDefaults = []struct {
	key      string
	fallback any
}{
	{"fps", float64(10)},
	{"reconnect", true},
}

// optional settings, copied only when the author set them.
var cameraOptionalSettings = []string{"transport", "reconnect_delay_sec", "latency_ms"}

func workflowEdgeID(w *domain.Workflow) string {
	if w == nil || w.EdgeID == nil {
		return ""
	}
	return *w.EdgeID
}

func isCamerasNode(node map[string]any) bool {
	data, _ := node["data"].(map[string]any)
	if data == nil {
		return false
	}
	toolType, _ := data["toolType"].(string)
	if toolType == "" {
		toolType, _ = node["type"].(string)
	}
	return toolType == camerasToolType
}

// usedNodeKeys collects the tool keys of the plain (non-group) nodes of a graph.
func usedNodeKeys(nodes []any) map[string]bool {
	used := map[string]bool{}
	for _, raw := range nodes {
		node, _ := raw.(map[string]any)
		if node == nil || isCamerasNode(node) {
			continue
		}
		data, _ := node["data"].(map[string]any)
		for _, key := range []string{"tool_key", "nodeKey"} {
			if v := stringField(data, key); v != "" {
				used[v] = true
			}
		}
	}
	return used
}

// fillCameraNodeKeys gives every enabled camera without a node_key the smallest free "camera-N".
// Disabled cameras get none until they are first enabled. Reports whether anything was assigned.
func fillCameraNodeKeys(entries []any, used map[string]bool) bool {
	taken := map[string]bool{}
	for k := range used {
		taken[k] = true
	}
	for _, raw := range entries {
		if entry, _ := raw.(map[string]any); entry != nil {
			if key := stringField(entry, "node_key"); key != "" {
				taken[key] = true
			}
		}
	}
	assigned := false
	next := 1
	for _, raw := range entries {
		entry, _ := raw.(map[string]any)
		if entry == nil || entry["enabled"] != true || stringField(entry, "node_key") != "" {
			continue
		}
		for taken["camera-"+strconv.Itoa(next)] {
			next++
		}
		key := "camera-" + strconv.Itoa(next)
		entry["node_key"] = key
		taken[key] = true
		assigned = true
	}
	return assigned
}

func groupEntries(node map[string]any) (config map[string]any, entries []any) {
	data, _ := node["data"].(map[string]any)
	config, _ = data["config"].(map[string]any)
	if config == nil {
		return nil, nil
	}
	entries, _ = config["cameras"].([]any)
	return config, entries
}

// assignCameraNodeKeys persists the node keys of newly enabled cameras into a draft (a save must
// store them, or a later reorder would renumber the cameras). Anything else is returned untouched.
func assignCameraNodeKeys(definition json.RawMessage) json.RawMessage {
	var graph map[string]any
	if json.Unmarshal(definition, &graph) != nil {
		return definition
	}
	nodes, _ := graph["nodes"].([]any)
	used := usedNodeKeys(nodes)
	changed := false
	for _, raw := range nodes {
		node, _ := raw.(map[string]any)
		if node == nil || !isCamerasNode(node) {
			continue
		}
		if _, entries := groupEntries(node); fillCameraNodeKeys(entries, used) {
			changed = true
		}
	}
	if !changed {
		return definition
	}
	out, err := json.Marshal(graph)
	if err != nil {
		return definition
	}
	return out
}

// expandCameraGroups replaces the Cameras node by one Camera node per enabled camera, in the same
// place in the node list (the order is the Edge's source order), each with a tool_binding edge to
// main. A definition without a Cameras node is returned as it came. On problems it returns the
// definition unchanged and the errors, so the caller reports them instead of publishing half of it.
func expandCameraGroups(definition json.RawMessage, edgeID string) (json.RawMessage, []ValidationError) {
	var graph map[string]any
	if json.Unmarshal(definition, &graph) != nil {
		return definition, nil
	}
	nodes, _ := graph["nodes"].([]any)
	var groups []int
	for i, raw := range nodes {
		if node, _ := raw.(map[string]any); node != nil && isCamerasNode(node) {
			groups = append(groups, i)
		}
	}
	if len(groups) == 0 {
		return definition, nil
	}
	fail := func(nodeID, field, code, message string) (json.RawMessage, []ValidationError) {
		id := nodeID
		return definition, []ValidationError{{NodeID: &id, Field: field, Code: code, Message: message}}
	}
	if len(groups) > 1 {
		second, _ := nodes[groups[1]].(map[string]any)
		return fail(stringField(second, "id"), "nodes", "duplicate_cameras_node", "a workflow has one Cameras node")
	}

	groupNode, _ := nodes[groups[0]].(map[string]any)
	groupID := stringField(groupNode, "id")
	config, entries := groupEntries(groupNode)
	settings, _ := config["settings"].(map[string]any)

	used := usedNodeKeys(nodes)
	usedCameraKeys := map[string]bool{}
	for _, raw := range nodes {
		node, _ := raw.(map[string]any)
		if node == nil || isCamerasNode(node) {
			continue
		}
		if data, _ := node["data"].(map[string]any); data != nil {
			if cfg, _ := data["config"].(map[string]any); cfg != nil {
				if key := stringField(cfg, "camera_key"); key != "" && data["toolType"] == "camera" {
					usedCameraKeys[key] = true
				}
			}
		}
	}
	fillCameraNodeKeys(entries, used)

	mainID := stringField(graph, "main_node_id")
	if mainID == "" {
		mainID = "main"
	}
	var expanded []any
	var expandedEdges []any
	seenNodeKeys := map[string]bool{}
	for i, raw := range entries {
		entry, _ := raw.(map[string]any)
		if entry == nil || entry["enabled"] != true {
			continue
		}
		field := func(name string) string { return fmt.Sprintf("data.config.cameras[%d].%s", i, name) }
		cameraKey := stringField(entry, "camera_key")
		nodeKey := stringField(entry, "node_key")
		switch {
		case cameraKey == "":
			return fail(groupID, field("camera_key"), "required", "an enabled camera has no camera_key")
		case usedCameraKeys[cameraKey]:
			return fail(groupID, field("camera_key"), "duplicate_camera_key", "camera "+cameraKey+" is configured more than once")
		case !cameraNodeKeyPattern.MatchString(nodeKey):
			return fail(groupID, field("node_key"), "invalid_node_key", "node_key "+strconv.Quote(nodeKey)+" must start with a letter and use letters, digits, - or _")
		case seenNodeKeys[nodeKey] || used[nodeKey]:
			return fail(groupID, field("node_key"), "duplicate_tool_key", "node_key "+nodeKey+" is already used by another node")
		}
		usedCameraKeys[cameraKey] = true
		seenNodeKeys[nodeKey] = true

		cfg := map[string]any{"camera_key": cameraKey}
		if edgeID != "" {
			cfg["edge_id"] = edgeID
		}
		for _, setting := range cameraSettingDefaults {
			if v, ok := settings[setting.key]; ok {
				cfg[setting.key] = v
			} else {
				cfg[setting.key] = setting.fallback
			}
		}
		for _, key := range cameraOptionalSettings {
			if v, ok := settings[key]; ok {
				cfg[key] = v
			}
		}
		cfg["zones"] = deepCopyJSON(entry["zones"], []any{})

		id := groupID + ":" + nodeKey
		expanded = append(expanded, map[string]any{
			"id":   id,
			"type": "tool",
			"data": map[string]any{
				"kind": "tool", "label": "Camera", "toolType": "camera",
				"nodeKey": nodeKey, "tool_key": nodeKey,
				"config": cfg, "configComplete": true,
			},
		})
		expandedEdges = append(expandedEdges, map[string]any{
			"id": "edge-" + id + "-main", "type": "tool_binding", "source": id, "target": mainID, "animated": false,
		})
	}
	if len(expanded) == 0 {
		return fail(groupID, "data.config.cameras", "no_enabled_camera", "switch on at least one camera in the Cameras node")
	}

	newNodes := make([]any, 0, len(nodes)+len(expanded))
	newNodes = append(newNodes, nodes[:groups[0]]...)
	newNodes = append(newNodes, expanded...)
	newNodes = append(newNodes, nodes[groups[0]+1:]...)
	graph["nodes"] = newNodes

	edges, _ := graph["edges"].([]any)
	newEdges := make([]any, 0, len(edges)+len(expandedEdges))
	for _, raw := range edges {
		edge, _ := raw.(map[string]any)
		if edge != nil && (stringField(edge, "source") == groupID || stringField(edge, "target") == groupID) {
			continue
		}
		newEdges = append(newEdges, raw)
	}
	graph["edges"] = append(newEdges, expandedEdges...)

	out, err := json.Marshal(graph)
	if err != nil {
		return definition, nil
	}
	return out, nil
}

func deepCopyJSON(value any, fallback any) any {
	if value == nil {
		return fallback
	}
	raw, err := json.Marshal(value)
	if err != nil {
		return fallback
	}
	var out any
	if json.Unmarshal(raw, &out) != nil {
		return fallback
	}
	return out
}

// draftForLogic is the saved draft as the runtime will see it, for the logic generator: it reads Camera
// nodes (their node keys, camera keys and zones), so a Cameras node is expanded first. If the node cannot be
// expanded yet (no camera switched on, say) the draft is used as it is and the context simply lists no cameras.
func draftForLogic(w *domain.Workflow) json.RawMessage {
	expanded, errs := expandCameraGroups(w.DraftJSON, workflowEdgeID(w))
	if len(errs) > 0 {
		return w.DraftJSON
	}
	return expanded
}

// validateWithCameraGroups validates a definition the way the runtime will see it: the Cameras node
// expanded into Camera nodes. It returns the expanded definition (what gets published) and the result;
// problems found while expanding are errors on the Cameras node.
func validateWithCameraGroups(definition json.RawMessage, edgeID string) (json.RawMessage, ValidationResult) {
	expanded, groupErrors := expandCameraGroups(definition, edgeID)
	result := validateWorkflowGraph([]byte(expanded))
	if len(groupErrors) > 0 {
		result.Errors = append(result.Errors, groupErrors...)
		result.Valid = false
	}
	return expanded, result
}
