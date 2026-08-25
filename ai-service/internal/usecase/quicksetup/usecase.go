// Package quicksetup generates the Python glue code for a Workflow's Quick
// Setup pipeline (Camera -> Model -> Event, at the fixed node keys
// "camera-1"/"model-1"/"event-output-1") via an internal Ollama server.
//
// The LLM's response is untrusted text. It is never returned to a caller
// without first passing a strict, hand-written allowlist validator that only
// accepts lines shaped exactly like calls to the four functions Quick Setup
// is allowed to use. Anything else -- imports, other function/attribute
// names, extra statements -- causes the whole response to be rejected.
package quicksetup

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"time"
)

var (
	// ErrNotConfigured is returned when no Ollama base URL is configured for
	// this environment. Callers should treat this the same as a generation
	// failure and fall back to the deterministic template.
	ErrNotConfigured = errors.New("quick setup code generation is not configured")
	// ErrInvalidGeneration is returned when the LLM's response does not pass
	// the output allowlist validator.
	ErrInvalidGeneration = errors.New("generated code did not pass validation")
)

const (
	cameraNodeKey = "camera-1"
	modelNodeKey  = "model-1"
	eventNodeKey  = "event-output-1"
)

// ZoneInput is a single configured Camera zone name, as authored in Quick
// Setup's Camera step.
type ZoneInput struct {
	Name string
}

// zoneNameRe restricts zone names accepted into the prompt to a simple safe
// charset. This is not itself a security boundary (the output validator is
// the real gate) -- it just keeps the prompt well-formed.
var zoneNameRe = regexp.MustCompile(`^[A-Za-z0-9 _-]{1,64}$`)

// extraLogicDisallowedRe strips anything outside a small natural-language
// charset from the user's optional "extra logic" description before it is
// interpolated into the prompt. Like zoneNameRe, this is not the security
// boundary (the output validator is) -- it just keeps the prompt well-formed.
var extraLogicDisallowedRe = regexp.MustCompile(`[^\p{L}\p{N} ,.!?()%_-]`)

const extraLogicMaxRunes = 200

func sanitizeExtraLogic(s string) string {
	cleaned := extraLogicDisallowedRe.ReplaceAllString(strings.TrimSpace(s), "")
	runes := []rune(cleaned)
	if len(runes) > extraLogicMaxRunes {
		runes = runes[:extraLogicMaxRunes]
	}
	return strings.TrimSpace(string(runes))
}

type UseCase struct {
	baseURL string
	model   string
	apiKey  string
	client  *http.Client
}

func New(baseURL, model string, timeout time.Duration, apiKey ...string) *UseCase {
	key := ""
	if len(apiKey) > 0 {
		key = strings.TrimSpace(apiKey[0])
	}
	return &UseCase{
		baseURL: strings.TrimRight(baseURL, "/"),
		model:   model,
		apiKey:  key,
		client:  &http.Client{Timeout: timeout},
	}
}

type generateRequest struct {
	Model  string `json:"model"`
	Prompt string `json:"prompt"`
	Stream bool   `json:"stream"`
	Think  bool   `json:"think"`
}

type generateResponse struct {
	Response string `json:"response"`
}

// GenerateQuickSetupCode asks the configured Ollama server for the Quick
// Setup pipeline's Python code, then validates the response before
// returning it. Returns ErrNotConfigured if no base URL is set, and
// ErrInvalidGeneration if the LLM's output does not pass the allowlist.
func (uc *UseCase) GenerateQuickSetupCode(ctx context.Context, zones []ZoneInput, extraLogic string) (string, error) {
	if uc.baseURL == "" {
		return "", ErrNotConfigured
	}

	safeZones := make([]string, 0, len(zones))
	for _, z := range zones {
		name := strings.TrimSpace(z.Name)
		if name != "" && zoneNameRe.MatchString(name) {
			safeZones = append(safeZones, name)
		}
	}
	safeExtraLogic := sanitizeExtraLogic(extraLogic)

	reqBody, err := json.Marshal(generateRequest{
		Model:  uc.model,
		Prompt: buildPrompt(safeZones, safeExtraLogic),
		Stream: false,
		Think:  false,
	})
	if err != nil {
		return "", fmt.Errorf("build generation request: %w", err)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, uc.baseURL+"/api/generate", strings.NewReader(string(reqBody)))
	if err != nil {
		return "", fmt.Errorf("build generation request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")

	resp, err := uc.client.Do(req)
	if err != nil {
		return "", fmt.Errorf("contact generation service: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("generation service returned status %d", resp.StatusCode)
	}

	var parsed generateResponse
	if err := json.NewDecoder(resp.Body).Decode(&parsed); err != nil {
		return "", fmt.Errorf("parse generation response: %w", err)
	}

	code := stripCodeFence(parsed.Response)
	if !validateGeneratedCode(code, safeZones) {
		return "", ErrInvalidGeneration
	}
	return code, nil
}

func buildPrompt(zones []string, extraLogic string) string {
	var b strings.Builder
	b.WriteString("You are generating Python glue code for an industrial vision workflow pipeline. ")
	b.WriteString("You may ONLY call these existing functions, nothing else: ")
	b.WriteString(`tools.camera.capture(node_key), tools.model.predict(node_key, frame), `)
	b.WriteString(`tools.camera.filter_by_zone(node_key, zone_name, detections), tools.event.emit(node_key, payload_dict), time.sleep(seconds). `)
	b.WriteString("You may also use Python's own len() and a single if statement, nothing else. ")
	b.WriteString("Do not import anything, do not define classes, do not use any other library -- tools and time are already available. ")
	b.WriteString("Always call functions with positional arguments in the exact order shown above -- never use keyword arguments (no name=value). ")
	fmt.Fprintf(&b, "Node keys available: %s, %s, %s. ", cameraNodeKey, modelNodeKey, eventNodeKey)
	fmt.Fprintf(&b, "%q is always the first argument to tools.camera.capture and tools.camera.filter_by_zone. ", cameraNodeKey)
	fmt.Fprintf(&b, "%q is always the first argument to tools.model.predict. ", modelNodeKey)
	fmt.Fprintf(&b, "%q is always the first argument to tools.event.emit. ", eventNodeKey)
	b.WriteString("This is a continuously-running vision pipeline, not a one-shot script -- the ENTIRE body must be wrapped in \"while True:\" ")
	b.WriteString("(the very first line, with no code before it) and every other line indented by exactly 4 spaces under it. ")
	b.WriteString("The last line inside the loop, after everything else, must always be exactly \"time.sleep(1.0)\" so each iteration pauses one second before the next frame. ")

	var basePipeline string
	if len(zones) == 1 {
		fmt.Fprintf(&b, "Write a script that captures a frame, runs prediction, filters detections to zone %q, and emits an event with the filtered detection count, once per loop iteration. ", zones[0])
		basePipeline = fmt.Sprintf(
			"frame = tools.camera.capture(%q)\n"+
				"detections = tools.model.predict(%q, frame)\n"+
				"filtered = tools.camera.filter_by_zone(%q, %q, detections)\n"+
				"count = len(filtered)\n",
			cameraNodeKey, modelNodeKey, cameraNodeKey, zones[0])
	} else {
		b.WriteString("Write a script that captures a frame, runs prediction, and emits an event with the detection count, once per loop iteration. ")
		basePipeline = fmt.Sprintf(
			"frame = tools.camera.capture(%q)\n"+
				"detections = tools.model.predict(%q, frame)\n"+
				"count = len(detections)\n",
			cameraNodeKey, modelNodeKey)
	}

	if extraLogic == "" {
		fmt.Fprintf(&b, "Example of the exact style to follow (adapt variable names as needed, and remember to indent every line by 4 spaces under while True:):\nwhile True:\n%stools.event.emit(%q, {\"count\": count})\n    time.sleep(1.0)\n",
			indentPipeline(basePipeline), eventNodeKey)
	} else {
		fmt.Fprintf(&b, "The user also requested this additional behavior: %q. ", extraLogic)
		b.WriteString("You may express this ONLY as a numeric threshold check immediately before the emit, using an operator from > >= < <= ==, exactly like this example. ")
		b.WriteString("If the request cannot be expressed as a single numeric threshold on the detection count, ignore it and just emit unconditionally instead. ")
		fmt.Fprintf(&b, "Example of the exact style to follow when a threshold applies (adapt the number and operator to match the request):\nwhile True:\n%sif count > 3:\n        tools.event.emit(%q, {\"count\": count})\n    time.sleep(1.0)\n",
			indentPipeline(basePipeline), eventNodeKey)
	}
	b.WriteString("Output ONLY the Python code, no explanation.")
	return b.String()
}

// indentPipeline prefixes each line of a base pipeline snippet with 4 spaces,
// for embedding inside the required "while True:" loop body in prompt
// examples.
func indentPipeline(pipeline string) string {
	lines := strings.Split(strings.TrimRight(pipeline, "\n"), "\n")
	for i, line := range lines {
		lines[i] = "    " + line
	}
	return strings.Join(lines, "\n") + "\n"
}

var codeFenceRe = regexp.MustCompile("(?s)^```(?:python)?\\s*\\n?(.*?)\\n?```$")

func stripCodeFence(response string) string {
	trimmed := strings.TrimSpace(response)
	if m := codeFenceRe.FindStringSubmatch(trimmed); m != nil {
		return strings.TrimSpace(m[1])
	}
	return trimmed
}

const identPattern = `[a-z_][a-z0-9_]*`

var (
	identRe       = regexp.MustCompile(`^` + identPattern + `$`)
	dictLiteralRe = regexp.MustCompile(`^\{\s*(?:` + dictPairPattern() + `(?:\s*,\s*` + dictPairPattern() + `)*\s*)?\}$`)
	whileTrueRe   = regexp.MustCompile(`^while True:$`)
	sleepLineRe   = regexp.MustCompile(`^time\.sleep\(\d+(?:\.\d+)?\)$`)
	captureLineRe = regexp.MustCompile(`^` + identPattern + ` = tools\.camera\.capture\("` + cameraNodeKey + `"\)$`)
	predictLineRe = regexp.MustCompile(`^` + identPattern + ` = tools\.model\.predict\("` + modelNodeKey + `", ` + identPattern + `\)$`)
	filterLineRe  = regexp.MustCompile(`^(` + identPattern + `) = tools\.camera\.filter_by_zone\("` + cameraNodeKey + `", "([^"]*)", ` + identPattern + `\)$`)
	emitLineRe    = regexp.MustCompile(`^(?:` + identPattern + ` = )?tools\.event\.emit\("` + eventNodeKey + `", (.+)\)$`)
	// Models sometimes build the emit payload as its own statement rather
	// than an inline literal -- these two additional shapes are just as
	// restrictive (a bare len() call or a dict literal, nothing else can
	// appear on the right-hand side) so they're allowed alongside the four
	// tool-call shapes above.
	lenAssignLineRe  = regexp.MustCompile(`^(` + identPattern + `) = len\(` + identPattern + `\)$`)
	dictAssignLineRe = regexp.MustCompile(`^` + identPattern + ` = (\{.*\})$`)
	// ifLineRe is the one control-flow shape "extra logic" is allowed to
	// compile down to: a numeric threshold guard on a previously len()-assigned
	// identifier, wrapping nothing but the final emit.
	ifLineRe = regexp.MustCompile(`^if (` + identPattern + `) (>=|<=|==|>|<) \d+:$`)
)

func dictValuePattern() string {
	return `(?:len\(` + identPattern + `\)|` + identPattern + `|\d+|"[^"\\]*")`
}

func dictPairPattern() string {
	return `"[A-Za-z_][A-Za-z0-9_]*"\s*:\s*` + dictValuePattern()
}

// codeLine is one non-blank line of generated code, keeping both its raw
// (indentation-preserving) and trimmed forms.
type codeLine struct {
	raw     string
	trimmed string
}

// validateGeneratedCode returns true only if the whole script is exactly
// "while True:" followed by a 4-space-indented loop body ending in
// "time.sleep(<number>)", where the rest of the (dedented) body is one of
// the allowed Quick Setup shapes, using only the fixed node keys, one of the
// caller-provided zone names, and -- for the optional "extra logic"
// threshold -- a single if-block wrapping nothing but the emit. This is a
// continuously-running vision pipeline, not a one-shot script (see
// buildPrompt) -- edge-agent's process supervisor does not restart a process
// that exits normally, so the loop has to be in the generated code itself.
//
// Python allows both single- and double-quoted string literals and models
// are inconsistent about which they use, so quotes are normalized to double
// before matching. This is safe within this restricted grammar only because
// zoneNameRe already forbids quote characters inside zone names.
func validateGeneratedCode(code string, allowedZones []string) bool {
	var rawLines []string
	for raw := range strings.SplitSeq(strings.ReplaceAll(code, "'", "\""), "\n") {
		if strings.TrimSpace(raw) == "" {
			continue
		}
		rawLines = append(rawLines, raw)
	}
	if len(rawLines) < 2 || !whileTrueRe.MatchString(strings.TrimSpace(rawLines[0])) {
		return false
	}

	// Dedent the loop body by exactly the one 4-space level "while True:"
	// introduces. Every line must carry at least that much indentation --
	// this is also what stops a line from sneaking in "unindented" (i.e.
	// outside the loop) while still passing the later regex checks.
	var lines []codeLine
	for _, raw := range rawLines[1:] {
		if !strings.HasPrefix(raw, "    ") {
			return false
		}
		dedented := raw[4:]
		lines = append(lines, codeLine{raw: dedented, trimmed: strings.TrimSpace(dedented)})
	}
	if len(lines) == 0 || !sleepLineRe.MatchString(lines[len(lines)-1].trimmed) {
		return false
	}
	lines = lines[:len(lines)-1] // the sleep call itself isn't part of the pipeline grammar below

	if len(lines) == 0 {
		return false
	}

	lenAssigned := map[string]bool{}
	emitCount := 0

	validateEmitPayload := func(m []string) bool {
		payload := strings.TrimSpace(m[1])
		return identRe.MatchString(payload) || dictLiteralRe.MatchString(payload)
	}

	for i := 0; i < len(lines); i++ {
		line := lines[i].trimmed

		switch {
		case captureLineRe.MatchString(line):
			continue
		case predictLineRe.MatchString(line):
			continue
		case filterLineRe.MatchString(line):
			m := filterLineRe.FindStringSubmatch(line)
			if !slices.Contains(allowedZones, m[2]) {
				return false
			}
			continue
		case lenAssignLineRe.MatchString(line):
			m := lenAssignLineRe.FindStringSubmatch(line)
			lenAssigned[m[1]] = true
			continue
		case dictAssignLineRe.MatchString(line):
			m := dictAssignLineRe.FindStringSubmatch(line)
			if !dictLiteralRe.MatchString(m[1]) {
				return false
			}
			continue
		case emitLineRe.MatchString(line):
			m := emitLineRe.FindStringSubmatch(line)
			if !validateEmitPayload(m) {
				return false
			}
			emitCount++
			continue
		case ifLineRe.MatchString(line):
			m := ifLineRe.FindStringSubmatch(line)
			if !lenAssigned[m[1]] {
				return false
			}
			// The if-block must be the very last thing in the script, and
			// its body must be exactly one indented emit line -- nothing
			// else is allowed inside it.
			if i+1 != len(lines)-1 {
				return false
			}
			body := lines[i+1]
			if !strings.HasPrefix(body.raw, "    ") {
				return false
			}
			bodyM := emitLineRe.FindStringSubmatch(body.trimmed)
			if bodyM == nil || !validateEmitPayload(bodyM) {
				return false
			}
			emitCount++
			i++ // consume the body line
			continue
		default:
			return false
		}
	}
	return emitCount == 1
}
