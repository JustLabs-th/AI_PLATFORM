package quicksetup

import (
	"encoding/json"
	"fmt"
	"slices"
	"sort"
	"strings"
)

type promptOutput int

const (
	// outputJSON is the in-product generator: a JSON object the server parses.
	outputJSON promptOutput = iota
	// outputPythonFile is the "AI coding guide" prompt pasted into any LLM.
	outputPythonFile
)

// logicPrompt renders the contract main(event) must follow for one Workflow.
// Every fact in it comes from the LogicContext; nothing is generic filler that
// could contradict this Workflow's Node Setup.
func logicPrompt(lc LogicContext, packages PackageContext, output promptOutput) string {
	var b strings.Builder
	b.WriteString("You write the Python business logic main(event) for one TIANYAN Edge Workflow.\n")
	if output == outputJSON {
		b.WriteString(`Return one JSON object only: {"code":"<complete Python file>","explanation":"<one or two sentences>","warnings":["<anything the requirement needs that this Workflow lacks>"]}.` + "\n")
	} else {
		b.WriteString("Return only one complete Python file. No Markdown fences, no explanation outside comments.\n")
	}

	b.WriteString("\n## How the Edge calls main(event)\n")
	b.WriteString("- DeepStream on the Edge already decodes the camera, runs the models, tracks objects and evaluates zones. main(event) only receives the resulting metadata, one event per call, and must return promptly.\n")
	b.WriteString("- Every event kind listed below arrives through the same main(event). Work out the kind first and read only the fields that kind has.\n")
	b.WriteString("- event supports attribute access (event.camera_key) and dict access (event.get(\"zone_name\")). Reading an attribute the current event does not have raises AttributeError and fails that event, so use event.get(...) for any field that only some kinds carry.\n")
	b.WriteString("- Return None to ignore the event, or EventLog(payload={...}, evidence=Evidence(...)) to record one Event. EventLog and Evidence are provided by the runtime; do not import them. Evidence(snapshot=bool, object_crop=bool, video_before_sec=0-30, video_after_sec=0-30).\n")
	b.WriteString("- The Event node fixes event_type; never set it in Python.\n")

	writeEventKinds(&b, lc)
	writeModels(&b, lc)
	writeMeasurements(&b, lc)
	writeZones(&b, lc)
	writeEventOutput(&b, lc)
	writeTools(&b, lc)
	writeRules(&b, lc)

	b.WriteString("\n## Imports\n")
	fmt.Fprintf(&b, "- Standard library allowlist: %s.\n", strings.Join(standardLibraryList(), ", "))
	installed, _ := json.Marshal(packages.Installed)
	available, _ := json.Marshal(packages.Available)
	fmt.Fprintf(&b, "- Installed Workflow packages (importable): %s\n", installed)
	fmt.Fprintf(&b, "- Registry packages NOT installed (recommend in warnings only, never import): %s\n", available)
	return b.String()
}

func writeEventKinds(b *strings.Builder, lc LogicContext) {
	b.WriteString("\n## Event kinds this Workflow produces\n")
	if len(lc.EventKinds) == 0 {
		b.WriteString("- None: there is no primary detection model and no camera zone, so main(event) is never called. Return safe code and say so in warnings.\n")
		return
	}
	primary := lc.primaryModel()
	for _, kind := range lc.EventKinds {
		fmt.Fprintf(b, "### %s — %s\n", kind.Name, kind.Description)
		switch kind.Name {
		case eventKindFrame, eventKindPose:
			modelsShape := fmt.Sprintf(`{"%s": {"task": "detect", "objects": [...]}}`, primary.NodeKey)
			if primary.Task == "pose" {
				modelsShape = fmt.Sprintf(`{"%s": {"task": "pose", "people": [...]}}`, primary.NodeKey)
			}
			if kind.Name == eventKindPose {
				for _, model := range lc.Models {
					if model.Stage == "secondary" && model.Task == "pose" {
						modelsShape = fmt.Sprintf(`{"%s": {"task": "detect", "objects": [...]}, "%s": {"task": "pose", "people": [...]}}`, primary.NodeKey, model.NodeKey)
						break
					}
				}
			}
			measurements := ""
			if slices.Contains(kind.Fields, "measurements") {
				measurements = `, measurements {"<measure node key>": {...}} (see Image Measure results)`
			}
			fmt.Fprintf(b, "Fields: camera_key (str), frame_num (int), frame_pts_ns (int), occurred_at (str), models %s%s.\n", modelsShape, measurements)
			b.WriteString("Detect this kind with event.get(\"models\"). It has NO class_name, confidence, bbox, track_id, zone or transition fields at the top level: those live on each object inside models.\n")
			b.WriteString("Evidence on this kind: snapshot is captured when the camera keeps exact frames (GigE cameras, or cameras with zones) and skipped without error otherwise. object_crop needs a single top-level bbox, which this kind does not have, so do not request it. video_before_sec/video_after_sec are recorded only where the camera buffers video (RTSP cameras).\n")
		case eventKindZone:
			b.WriteString("Fields: camera_key (str), track_id (int), class_id (int), class_name (str), confidence (float), zone_id (str), zone_name (str), inside (bool), transition (\"entered\" or \"exited\"), bbox ([x, y, w, h] normalized), occurred_at (str). It has no models field.\n")
			b.WriteString("Detect this kind with event.get(\"transition\"). An \"exited\" event for a track that vanished carries class_id -1, confidence 0 and a zero bbox.\n")
			b.WriteString("Evidence on this kind: snapshot, object_crop and video are all available.\n")
		}
	}
}

func writeModels(b *strings.Builder, lc LogicContext) {
	b.WriteString("\n## Models\n")
	if len(lc.Models) == 0 {
		b.WriteString("- No Model node is configured. Never read event.models.\n")
		return
	}
	for _, model := range lc.Models {
		label := "primary object detection"
		if model.Stage != "secondary" && model.Task == "pose" {
			label = "primary pose estimation"
		}
		if model.Stage == "secondary" {
			label = "secondary " + model.Task
		}
		version := "version unknown"
		if model.Resolved {
			version = fmt.Sprintf("model %q version %d", firstNonEmpty(model.ModelName, "unnamed"), model.ModelVersion)
		}
		fmt.Fprintf(b, "### \"%s\" — %s, %s\n", model.NodeKey, label, version)
		if model.Task == "pose" {
			fmt.Fprintf(b, "event.models[\"%s\"].people is a list (at most 10) of {confidence, bbox, zones, keypoints}; each keypoint is {index, x, y, confidence}. zones is the list of {id, name} of the camera zones the person is standing in (their feet, the bottom-centre of the box, are inside the zone); it is empty when the person is in no zone, so use it to find who is inside a zone and never test coordinates against zone shapes yourself.", model.NodeKey)
			if model.KeypointCount > 0 {
				fmt.Fprintf(b, " Each person has %d keypoints.", model.KeypointCount)
			}
			b.WriteString(" Coordinates are normalized 0-1.\n")
			if model.TriggerModel != "" {
				fmt.Fprintf(b, "It runs only while \"%s\" detects %s, so it is absent from most frame events: always use event.models.get(\"%s\").\n",
					model.TriggerModel, describeTrigger(model.TriggerClasses), model.NodeKey)
			}
			continue
		}
		fmt.Fprintf(b, "event.models[\"%s\"].objects is a list of objects with exactly these fields: track_id (int), class_id (int), class_name (str), confidence (float 0-1), bbox ([x, y, width, height] normalized 0-1; x, y is the top-left corner).\n", model.NodeKey)
		b.WriteString("No other field exists on an object: zone_id, zone_name, inside and transition are NOT object fields.\n")
		if len(model.ClassNames) > 0 {
			classes, _ := json.Marshal(model.ClassNames)
			fmt.Fprintf(b, "class_name is always one of these %d exact strings: %s. Compare class_name only with strings from this list.\n", len(model.ClassNames), classes)
		} else {
			b.WriteString("Its class names could not be loaded. Do not compare class_name with guessed strings; ask for the class names in warnings.\n")
		}
		if model.Stage != "secondary" {
			if model.Tracking {
				b.WriteString("Tracking is ON: track_id is a stable identity for one physical object across events.\n")
			} else {
				b.WriteString("Tracking is OFF: track_id is not a stable identity. Never use track_id to count, deduplicate or remember objects.\n")
			}
		}
		if model.isCharacterModel() {
			fmt.Fprintf(b, "This model detects single characters (OCR). One object is one character, never a whole word or code. To read text: take one frame event's event.models[\"%s\"].objects, sort them left to right by bbox[0] (group into rows by bbox[1] first when the text spans several lines), then join their class_name values. Filter out low-confidence characters before joining when the requirement cares about accuracy.\n", model.NodeKey)
		}
	}
}

func writeMeasurements(b *strings.Builder, lc LogicContext) {
	if len(lc.Measures) == 0 {
		return
	}
	b.WriteString("\n## Image Measure results\n")
	b.WriteString("- The Edge measures in the native runtime on the same frame as the model results and puts the finished numbers in event.measurements, a dict keyed by Image Measure node key. On events without a Measure result (zone events, and frame events of other models) event.measurements is None.\n")
	b.WriteString("- Read it as m = (event.measurements or {}).get(\"<node key>\") and return None when m is None: a node with every_n_frames above 1 leaves its key out on the frames it skips.\n")
	b.WriteString("- Check m.found first. When found is False, reason says why (no_line, too_few_strips, tilt, no_reference, too_few_objects, no_frame, budget, unsupported_source, error) and every number except object_count is None: never treat that as 0 or as a measured pass or fail.\n")
	for _, measure := range lc.Measures {
		mode := "one centre for all selected objects (row)"
		if measure.CenterMode == "groups" {
			mode = fmt.Sprintf("groups: the objects are split along the line into %d groups", measure.GroupCount)
		}
		fmt.Fprintf(b, "### \"%s\" — %s from the white line to the centre of the \"%s\" objects, %s\n", measure.NodeKey, measure.Operation, measure.ReferenceModel, mode)
		b.WriteString("Fields: op (str), found (bool), reason (str, only when found is False), distance_mm (float or None), distance_px (float or None), line_x, line_y (normalized point on the line nearest the reference), line_angle_deg (float), reference_x, reference_y (normalized reference centre), object_count (int), confidence (0-1), elapsed_ms (float).\n")
		b.WriteString("The distance is perpendicular from the reference centre (median of the box centres) to the line; positive means the reference is above the line (left of a vertical line).\n")
		if measure.CenterMode == "groups" {
			fmt.Fprintf(b, "groups is a list of %d entries ordered along the line, each {index, distance_mm, distance_px, reference_x, reference_y, object_count}; it is None when found is False. The top-level distance is the whole row.\n", measure.GroupCount)
		}
		if !measure.ScaleEntered {
			b.WriteString("Its scale is not entered yet, so distance_mm is always None for now: use distance_px, or write the mm check so it skips None, and say in warnings that the scale must be entered.\n")
		}
		if measure.EveryNFrames > 1 {
			fmt.Fprintf(b, "It measures every %d frame events, so its key is absent on the others.\n", measure.EveryNFrames)
		}
	}
	b.WriteString("- The Measure node only measures. Pass or fail belongs in this logic: compare distance_mm (or distance_px) with the requirement's tolerance.\n")
}

func describeTrigger(classes []string) string {
	if len(classes) == 0 {
		return "anything"
	}
	quoted := make([]string, len(classes))
	for i, class := range classes {
		quoted[i] = fmt.Sprintf("%q", class)
	}
	return strings.Join(quoted, " or ")
}

func writeZones(b *strings.Builder, lc LogicContext) {
	b.WriteString("\n## Camera zones\n")
	if !lc.hasZones() {
		b.WriteString("- No camera zones are configured. Events never carry zone_id, zone_name, inside or transition, and there are no zone_transition events. Never read those fields.\n")
		return
	}
	for _, camera := range lc.Cameras {
		for _, zone := range camera.Zones {
			fmt.Fprintf(b, "- Camera %q zone: zone_name %q, zone_id %q, trigger %s", camera.NodeKey, zone.Name, zone.ID, zone.TriggerMode)
			if zone.MinDwellSec > 0 {
				fmt.Fprintf(b, ", min dwell %gs", zone.MinDwellSec)
			}
			b.WriteString(".\n")
		}
	}
	b.WriteString("Compare zone_name/zone_id only with the values above.\n")
}

func writeEventOutput(b *strings.Builder, lc LogicContext) {
	b.WriteString("\n## Event output\n")
	if len(lc.Events) == 0 {
		b.WriteString("- No Event Output node is configured; returned EventLogs cannot be recorded. Say so in warnings.\n")
		return
	}
	for _, event := range lc.Events {
		fmt.Fprintf(b, "- Event node %q records event_type %q.", event.NodeKey, event.EventType)
		if len(event.PayloadFields) == 0 {
			b.WriteString(" It declares no payload schema; use short snake_case keys.\n")
			continue
		}
		fields := make([]string, len(event.PayloadFields))
		for i, field := range event.PayloadFields {
			fields[i] = field.Name
			if field.Type != "" {
				fields[i] += " (" + field.Type + ")"
			}
			if field.Required {
				fields[i] += " required"
			}
		}
		fmt.Fprintf(b, " Payload fields declared by the node: %s. Build the payload with these keys.\n", strings.Join(fields, ", "))
	}
}

func writeTools(b *strings.Builder, lc LogicContext) {
	b.WriteString("\n## Tools you may call\n")
	tools := append([]ToolCapability(nil), lc.Tools...)
	sort.Slice(tools, func(i, j int) bool { return tools[i].NodeKey < tools[j].NodeKey })
	for _, tool := range tools {
		for _, function := range tool.Functions {
			fmt.Fprintf(b, "- %s\n", function)
		}
	}
	b.WriteString("- tools.logs.info(message) / tools.logs.warning(message) / tools.logs.error(message): message is ONE string, so build it with an f-string; extra context goes only in keyword arguments such as tools.logs.info(\"person detected\", count=n). Never pass a second positional argument.\n")
	if lc.hasTool("http") {
		b.WriteString("tools.http.get/post return a response object: resp.status_code (int), resp.json(), resp.text, resp.content. They do not raise for HTTP error statuses (check status_code), but they raise on network errors and timeouts, so wrap each call in try/except. Do not use getattr on the response.\n")
	}
	b.WriteString("The global tools object is already bound; do not import it. The first argument is always the exact node key shown above. Call nothing else on tools")
	if len(tools) == 0 {
		b.WriteString(": no Variables, HTTP, MQTT or PLC node is connected")
	}
	b.WriteString(".\n")
}

func writeRules(b *strings.Builder, lc LogicContext) {
	b.WriteString("\n## Rules\n")
	fmt.Fprintf(b, "- The file must define def main(event):. Module-level constants and up to %d module-level helper functions (plain def) are fine; no class, async def, nested def or recursion.\n", maxHelperFunctions)
	b.WriteString("- Never capture frames, run inference, poll, sleep, or loop forever. No while, async, threads, subprocess, filesystem, sockets, eval, exec, getattr/setattr or dunder names.\n")
	b.WriteString("- Bounded for loops over lists already inside the event (objects, people, keypoints) are fine for sorting, grouping, counting and OCR assembly. Never loop over iter(...) or itertools.count/cycle/repeat.\n")
	b.WriteString("- range is allowed only as range(len(items)), range(len(items) - N), range(N, len(items)), range(N, len(items) - N), or with integer literals up to 999 such as range(3) or range(1, 3); never with a variable such as range(cut1 + 1). Use slices items[start:end], zip(items, items[1:]) and enumerate(items) instead.\n")
	b.WriteString("- Do not invent node keys, model keys, class names, zones, fields, functions or packages. If the requirement needs something this Workflow lacks, write safe code without it and name what is missing in warnings.\n")
	b.WriteString("- A condition like \"<class> >= N\" or \"at least N <class>\" counts distinct objects of that class. It is never a confidence threshold unless the requirement says confidence or ความมั่นใจ; confidence is always between 0 and 1.\n")
	b.WriteString("- Create an EventLog when the requirement's condition holds (or is newly crossed for stateful rules), not for every event.\n")
	if lc.hasZones() && lc.trackingEnabled() && lc.hasTool("variables") {
		keys := lc.toolNodeKeys("variables")
		fmt.Fprintf(b, "- For zone occupancy counts, keep bounded per-camera state in tools.variables (node %q): add track_id on transition == \"entered\", remove it on \"exited\", keyed by camera_key and class_name, so a duplicate event never counts twice.\n", keys[0])
	} else if lc.hasZones() && !lc.trackingEnabled() {
		b.WriteString("- Tracking is off, so zone occupancy cannot be counted per object; react to individual zone_transition events instead and say so in warnings if the requirement needs a count.\n")
	}
}
