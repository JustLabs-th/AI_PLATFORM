package quicksetup

import (
	"bytes"
	"context"
	"crypto/rand"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"os/exec"
	"sort"
	"strings"
	"time"
)

//go:embed dryrun_harness.py
var dryRunHarness string

const (
	dryRunTimeout   = 10 * time.Second
	dryRunMaxOutput = 64 << 10
)

// dryRunner executes generated logic against synthetic events in a separate
// Python process: restricted builtins and imports inside the process, and on
// Linux an unprivileged uid, its own process group and CPU/memory/file-size
// limits (sandbox_linux.go). The code has already passed the safety and
// contract checks before it gets here.
type dryRunner struct {
	python string
}

type dryRunEvent struct {
	Kind  string         `json:"kind"`
	Event map[string]any `json:"event"`
}

type dryRunRequest struct {
	Nonce          string              `json:"nonce"`
	Code           string              `json:"code"`
	Events         []dryRunEvent       `json:"events"`
	Tools          map[string][]string `json:"tools"`
	AllowedImports []string            `json:"allowed_imports"`
}

type dryRunResult struct {
	Nonce   string `json:"nonce"`
	Status  string `json:"status"`
	Stage   string `json:"stage"`
	Index   int    `json:"index"`
	Kind    string `json:"kind"`
	Error   string `json:"error"`
	Reason  string `json:"reason"`
	Events  int    `json:"events"`
	Emitted int    `json:"emitted"`
}

// dryRunOutcome separates a verdict on the code (failure, fed back to the
// LLM) from information about the run itself (note, shown to the author).
type dryRunOutcome struct {
	failure string
	note    string
}

func (d *dryRunner) run(ctx context.Context, code string, lc LogicContext, installed []LogicPackage) dryRunOutcome {
	events := syntheticEvents(lc)
	if len(events) == 0 {
		return dryRunOutcome{note: "Dry-run skipped: this Workflow produces no events to test with."}
	}
	nonce, err := randomNonce()
	if err != nil {
		return dryRunOutcome{note: "Dry-run skipped: " + err.Error()}
	}
	tools := map[string][]string{}
	for _, tool := range lc.Tools {
		tools[tool.ToolType] = append(tools[tool.ToolType], tool.NodeKey)
	}
	imports := make([]string, 0)
	for root := range allowedImportRoots(installed) {
		imports = append(imports, root)
	}
	sort.Strings(imports)
	request, err := json.Marshal(dryRunRequest{Nonce: nonce, Code: code, Events: events, Tools: tools, AllowedImports: imports})
	if err != nil {
		return dryRunOutcome{note: "Dry-run skipped: could not encode the test events."}
	}

	runCtx, cancel := context.WithTimeout(ctx, dryRunTimeout)
	defer cancel()
	cmd := exec.CommandContext(runCtx, d.python, "-I", "-S", "-B", "-c", dryRunHarness)
	cmd.Env = []string{"PATH=/usr/local/bin:/usr/bin:/bin", "LANG=C.UTF-8", "PYTHONIOENCODING=utf-8"}
	cmd.Dir = os.TempDir()
	cmd.Stdin = bytes.NewReader(request)
	stdout := &cappedBuffer{limit: dryRunMaxOutput}
	stderr := &cappedBuffer{limit: 4 << 10}
	cmd.Stdout, cmd.Stderr = stdout, stderr
	cmd.WaitDelay = 2 * time.Second
	sandboxCommand(cmd)
	runErr := cmd.Run()

	if errors.Is(runErr, exec.ErrNotFound) {
		return dryRunOutcome{note: "Dry-run skipped: Python is not available on the server."}
	}
	result, found := findDryRunResult(stdout.String(), nonce)
	if !found {
		if errors.Is(runCtx.Err(), context.DeadlineExceeded) {
			return dryRunOutcome{failure: fmt.Sprintf("dry-run: main(event) did not finish %d synthetic events within %s; it must return promptly", len(events), dryRunTimeout)}
		}
		if exitErr := (*exec.ExitError)(nil); errors.As(runErr, &exitErr) && !exitErr.Exited() {
			return dryRunOutcome{failure: "dry-run: main(event) exceeded the CPU or memory limit on synthetic events"}
		}
		log.Printf("[quicksetup] dry-run produced no verdict: %v; stderr: %.500s", runErr, stderr.String())
		return dryRunOutcome{note: "Dry-run could not complete on the server; the code passed the static checks only."}
	}
	switch result.Status {
	case "passed":
		if result.Emitted == 0 {
			return dryRunOutcome{note: fmt.Sprintf("Dry-run: main(event) ran cleanly on %d synthetic events and returned no EventLog for any of them; check the condition if you expected one for typical detections.", result.Events)}
		}
		return dryRunOutcome{note: fmt.Sprintf("Dry-run: main(event) ran cleanly on %d synthetic events and returned %d EventLogs.", result.Events, result.Emitted)}
	case "skipped":
		return dryRunOutcome{note: "Dry-run skipped: " + result.Reason + "."}
	case "failed":
		if result.Stage == "load" {
			return dryRunOutcome{failure: "dry-run: main.py failed to load: " + result.Error}
		}
		return dryRunOutcome{failure: fmt.Sprintf("dry-run: main(event) raised %s on a synthetic %s event. %s", result.Error, result.Kind, kindHint(result.Kind))}
	}
	return dryRunOutcome{note: "Dry-run returned an unknown verdict; the code passed the static checks only."}
}

func kindHint(kind string) string {
	switch kind {
	case eventKindFrame, eventKindPose:
		return "Frame events carry only " + strings.Join(frameEventFields, ", ") + "; read other fields from the objects in event.models, and use event.get(...) for fields only some event kinds have."
	case eventKindZone:
		return "Zone transition events have no models field; use event.get(\"models\") before reading it."
	}
	return ""
}

func findDryRunResult(output, nonce string) (dryRunResult, bool) {
	lines := strings.Split(strings.TrimSpace(output), "\n")
	for i := len(lines) - 1; i >= 0; i-- {
		var result dryRunResult
		if json.Unmarshal([]byte(lines[i]), &result) == nil && result.Nonce == nonce {
			return result, true
		}
	}
	return dryRunResult{}, false
}

func randomNonce() (string, error) {
	var value [16]byte
	if _, err := rand.Read(value[:]); err != nil {
		return "", fmt.Errorf("could not create a nonce: %w", err)
	}
	return hex.EncodeToString(value[:]), nil
}

type cappedBuffer struct {
	buffer bytes.Buffer
	limit  int
}

func (c *cappedBuffer) Write(p []byte) (int, error) {
	if room := c.limit - c.buffer.Len(); room > 0 {
		if len(p) > room {
			c.buffer.Write(p[:room])
		} else {
			c.buffer.Write(p)
		}
	}
	return len(p), nil
}

func (c *cappedBuffer) String() string { return c.buffer.String() }

// syntheticEvents builds one deterministic sequence covering every event kind
// the Workflow produces, using its real camera key, model keys, class names
// and zones, so a crash on any real event shape shows up here first.
func syntheticEvents(lc LogicContext) []dryRunEvent {
	cameraKey := "cam-1"
	for _, camera := range lc.Cameras {
		if camera.CameraKey != "" {
			cameraKey = camera.CameraKey
			break
		}
	}
	base := time.Date(2026, 1, 1, 8, 0, 0, 0, time.UTC)
	var events []dryRunEvent
	add := func(kind string, event map[string]any) {
		event["occurred_at"] = base.Add(time.Duration(len(events)) * time.Second).Format(time.RFC3339Nano)
		events = append(events, dryRunEvent{Kind: kind, Event: event})
	}

	primary := lc.primaryModel()
	var classes []string
	if primary != nil {
		classes = primary.ClassNames
	}
	if len(classes) == 0 {
		classes = []string{"object"}
	}
	tracking := lc.trackingEnabled()
	objects := func(count int, reverse bool) []any {
		out := make([]any, 0, count)
		for k := 0; k < count; k++ {
			index := k
			if reverse {
				index = count - 1 - k
			}
			trackID := -1 // DeepStream's untracked object id, as the runtime emits it
			if tracking {
				trackID = index + 1
			}
			width := 0.8 / float64(count)
			out = append(out, map[string]any{
				"track_id":   trackID,
				"class_id":   index % len(classes),
				"class_name": classes[index%len(classes)],
				"confidence": 0.55 + 0.1*float64(index%5),
				"bbox":       []float64{0.1 + float64(index)*width, 0.40 + 0.02*float64(index%3), width * 0.8, 0.12},
			})
		}
		return out
	}
	frameNum := 0
	frame := func(kind string, models map[string]any) {
		frameNum++
		add(kind, map[string]any{
			"camera_key":   cameraKey,
			"frame_num":    frameNum,
			"frame_pts_ns": frameNum * 40_000_000,
			"models":       models,
		})
	}
	manyObjects := min(len(classes), 12)
	if manyObjects < 2 {
		manyObjects = 3
	}

	hasFrames := lc.hasEventKind(eventKindFrame)
	if hasFrames {
		frame(eventKindFrame, map[string]any{primary.NodeKey: map[string]any{"task": "detect", "objects": objects(1, false)}})
		frame(eventKindFrame, map[string]any{primary.NodeKey: map[string]any{"task": "detect", "objects": objects(manyObjects, false)}})
	}
	zoneTrack := 101
	if !tracking {
		zoneTrack = -1
	}
	for _, camera := range lc.Cameras {
		for zoneIndex, zone := range camera.Zones {
			if zoneIndex >= 2 {
				break
			}
			zoneEvent := func(transition string, lost bool) map[string]any {
				event := map[string]any{
					"camera_key": cameraKey, "track_id": zoneTrack, "class_id": 0, "class_name": classes[0],
					"confidence": 0.82, "zone_id": zone.ID, "zone_name": zone.Name,
					"inside": transition == "entered", "transition": transition,
					"bbox": []float64{0.42, 0.40, 0.10, 0.12},
				}
				if lost {
					event["class_id"], event["confidence"], event["bbox"] = -1, 0.0, []float64{0, 0, 0, 0}
				}
				return event
			}
			add(eventKindZone, zoneEvent("entered", false))
			if hasFrames {
				frame(eventKindFrame, map[string]any{primary.NodeKey: map[string]any{"task": "detect", "objects": objects(manyObjects, true)}})
			}
			add(eventKindZone, zoneEvent("exited", false))
			add(eventKindZone, zoneEvent("entered", false))
			add(eventKindZone, zoneEvent("exited", true))
		}
	}
	if hasFrames && lc.hasEventKind(eventKindPose) {
		for _, model := range lc.Models {
			if model.Stage != "secondary" || model.Task != "pose" {
				continue
			}
			keypointCount := model.KeypointCount
			if keypointCount <= 0 {
				keypointCount = 17
			}
			keypoints := make([]any, keypointCount)
			for k := range keypoints {
				keypoints[k] = map[string]any{"index": k, "x": 0.4 + 0.01*float64(k), "y": 0.3 + 0.02*float64(k), "confidence": 0.8}
			}
			frame(eventKindPose, map[string]any{
				primary.NodeKey: map[string]any{"task": "detect", "objects": objects(1, false)},
				model.NodeKey: map[string]any{"task": "pose", "people": []any{
					map[string]any{"confidence": 0.9, "bbox": []float64{0.3, 0.2, 0.3, 0.6}, "keypoints": keypoints},
				}},
			})
		}
	}
	if hasFrames {
		frame(eventKindFrame, map[string]any{primary.NodeKey: map[string]any{"task": "detect", "objects": objects(manyObjects, true)}})
	}
	return events
}
