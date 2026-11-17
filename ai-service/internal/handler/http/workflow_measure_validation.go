package http

import (
	"fmt"
	"math"
	"slices"
)

// validateMeasureNodes checks Image Measure nodes (ADR 009) against the rest
// of the graph: the camera and reference model they name must exist, the
// reference must be a model whose results reach a frame event (the primary
// detect model or a secondary pose model), and every numeric input must be
// usable. Scale inputs may be empty — nothing has been measured on the line
// yet — in which case the Edge reports distance_px and a null distance_mm.
func validateMeasureNodes(def graphDef) []ValidationError {
	type modelInfo struct {
		stage, task string
		classes     []string
	}
	cameras := map[string]bool{}
	models := map[string]modelInfo{}
	for _, n := range def.Nodes {
		switch graphNodeType(n.Type, n.Data.ToolType) {
		case "camera":
			cameras[n.Data.ToolKey] = true
		case "model":
			info := modelInfo{stage: "primary", task: "detect"}
			if stage, _ := n.Data.Config["stage"].(string); stage != "" {
				info.stage = stage
			}
			if task, _ := n.Data.Config["task"].(string); task != "" {
				info.task = task
			}
			info.classes = configStrings(n.Data.Config["class_names"])
			models[n.Data.ToolKey] = info
		}
	}

	var errs []ValidationError
	for _, n := range def.Nodes {
		if graphNodeType(n.Type, n.Data.ToolType) != "measure" {
			continue
		}
		config := n.Data.Config
		add := func(field, code, message string) {
			errs = append(errs, ValidationError{NodeID: ptr(n.ID), Field: "data.config." + field, Code: code, Message: message})
		}
		if def.Runtime.Backend != "deepstream" {
			errs = append(errs, ValidationError{NodeID: ptr(n.ID), Field: "type", Code: "requires_deepstream",
				Message: "Image Measure runs in the Edge's native runtime; the Workflow needs a camera and a model node"})
		}
		if operation, _ := config["operation"].(string); operation != "" && operation != "line_distance" {
			add("operation", "unsupported", "operation must be line_distance")
		}

		cameraNode, _ := config["camera_node"].(string)
		switch {
		case cameraNode != "" && !cameras[cameraNode]:
			add("camera_node", "invalid_reference", fmt.Sprintf("camera_node %q is not a camera node of this Workflow", cameraNode))
		case cameraNode == "" && len(cameras) != 1:
			add("camera_node", "required", "select the camera this measurement runs on")
		}

		if message := measureROIProblem(config["roi"]); message != "" {
			add("roi", "invalid_roi", message)
		}
		if !configEnum(config["line_orientation"], "horizontal", "vertical") {
			add("line_orientation", "unsupported", "line_orientation must be horizontal or vertical")
		}
		if !configEnum(config["line_color"], "white") {
			add("line_color", "unsupported", "line_color must be white")
		}
		checkRange := func(field string, low, high float64, integer bool) {
			value, present := config[field]
			if !present || value == nil {
				return
			}
			n, ok := value.(float64)
			if !ok || math.IsNaN(n) || n < low || n > high || (integer && n != math.Trunc(n)) {
				kind := "a number"
				if integer {
					kind = "an integer"
				}
				add(field, "out_of_range", fmt.Sprintf("%s must be %s from %g to %g", field, kind, low, high))
			}
		}
		checkRange("saturation_max", 1, 255, true)
		checkRange("max_tilt_deg", 0.1, 45, false)
		checkRange("every_n_frames", 1, 1000, true)
		checkRange("budget_ms", 1, 200, true)

		reference, _ := config["reference_model"].(string)
		model, known := models[reference]
		switch {
		case reference == "":
			add("reference_model", "required", "select the model whose objects are measured")
		case !known:
			add("reference_model", "invalid_reference", fmt.Sprintf("reference_model %q is not a model node of this Workflow", reference))
		case !(model.stage == "primary" && model.task == "detect") && !(model.stage == "secondary" && model.task == "pose"):
			add("reference_model", "unsupported_reference",
				fmt.Sprintf("reference_model %q is a %s %s model; only the primary detect model and secondary pose models publish frame results a measurement can use", reference, model.stage, model.task))
		}
		classes, ok := config["reference_classes"]
		if ok && classes != nil {
			if _, isList := classes.([]any); !isList {
				add("reference_classes", "invalid", "reference_classes must be a list of class names")
			} else if known && len(model.classes) > 0 {
				for _, class := range configStrings(classes) {
					if !slices.Contains(model.classes, class) {
						add("reference_classes", "unknown_class", fmt.Sprintf("class %q is not a class of model %q", class, reference))
					}
				}
			}
		}

		switch mode, _ := config["center_mode"].(string); mode {
		case "", "row":
		case "groups":
			count, ok := config["group_count"].(float64)
			if !ok || count < 2 || count > 20 || count != math.Trunc(count) {
				add("group_count", "out_of_range", "group_count must be an integer from 2 to 20 when center_mode is groups")
			}
		default:
			add("center_mode", "unsupported", "center_mode must be row or groups")
		}

		if !configEnum(config["scale_method"], "reference_height_mm", "mm_per_px", "camera", "none") {
			add("scale_method", "unsupported", "scale_method must be reference_height_mm, mm_per_px, camera or none")
		}
		for _, scale := range []struct {
			field string
			limit float64
		}{{"reference_height_mm", 1000}, {"mm_per_px", 100}, {"camera_distance_mm", 100000}, {"pixel_size_um", 100}, {"focal_length_mm", 1000}} {
			if message := measureScaleProblem(config[scale.field], scale.limit); message != "" {
				add(scale.field, "invalid_scale", scale.field+" "+message)
			}
		}
	}
	return errs
}

// measureROIProblem returns why an ROI cannot be searched, or "".
func measureROIProblem(value any) string {
	points, _ := value.([]any)
	if len(points) < 3 {
		return "draw the line search ROI (at least three points)"
	}
	minX, minY, maxX, maxY := 1.0, 1.0, 0.0, 0.0
	for _, raw := range points {
		point, _ := raw.([]any)
		if len(point) != 2 {
			return "every ROI point must be [x, y]"
		}
		x, xOK := point[0].(float64)
		y, yOK := point[1].(float64)
		if !xOK || !yOK || x < 0 || x > 1 || y < 0 || y > 1 {
			return "ROI coordinates must be normalized between 0 and 1"
		}
		minX, minY, maxX, maxY = math.Min(minX, x), math.Min(minY, y), math.Max(maxX, x), math.Max(maxY, y)
	}
	if maxX-minX < 0.01 || maxY-minY < 0.01 {
		return "the ROI encloses no area"
	}
	return ""
}

// measureScaleProblem allows an empty value (not measured yet) and otherwise
// requires a finite positive number up to limit.
func measureScaleProblem(value any, limit float64) string {
	if value == nil {
		return ""
	}
	if text, ok := value.(string); ok && text == "" {
		return ""
	}
	n, ok := value.(float64)
	if !ok || math.IsNaN(n) || math.IsInf(n, 0) || n <= 0 || n > limit {
		return fmt.Sprintf("must be empty or a positive number up to %g", limit)
	}
	return ""
}

func configEnum(value any, allowed ...string) bool {
	if value == nil {
		return true
	}
	text, ok := value.(string)
	return ok && (text == "" || slices.Contains(allowed, text))
}

func configStrings(value any) []string {
	items, _ := value.([]any)
	out := make([]string, 0, len(items))
	for _, item := range items {
		if text, ok := item.(string); ok && text != "" {
			out = append(out, text)
		}
	}
	return out
}
