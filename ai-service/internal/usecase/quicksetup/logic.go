package quicksetup

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"regexp"
	"sort"
	"strings"
)

const (
	maxLogicPromptRunes = 2000
	maxGeneratedCode    = 16 * 1024
	maxLogicAttempts    = 2
)

type LogicGeneration struct {
	Code        string   `json:"code"`
	Explanation string   `json:"explanation,omitempty"`
	Warnings    []string `json:"warnings,omitempty"`
}

type LogicPackage struct {
	Name    string `json:"name"`
	Version string `json:"version,omitempty"`
}

type PackageContext struct {
	Installed []LogicPackage `json:"installed"`
	Available []LogicPackage `json:"available_in_registry"`
}

// LogicDescription is what the editor shows before generating: the Workflow's
// LogicContext and the prompt an author can paste into any external LLM.
type LogicDescription struct {
	Context     LogicContext `json:"context"`
	GuidePrompt string       `json:"guide_prompt"`
}

type chatMessage struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

// chatRequest carries only fields every OpenAI-compatible gateway accepts. The company gateway
// (ant-queen) decodes with DisallowUnknownFields and answers 400 to anything else, so llama.cpp
// extras such as chat_template_kwargs or response_format must not be added here: the system prompt
// already demands a JSON object and extractJSONObject reads it from the reply.
type chatRequest struct {
	Model       string        `json:"model"`
	Messages    []chatMessage `json:"messages"`
	Temperature float64       `json:"temperature"`
	MaxTokens   int           `json:"max_tokens"`
}

type chatResponse struct {
	Choices []struct {
		Message      chatMessage `json:"message"`
		FinishReason string      `json:"finish_reason"`
	} `json:"choices"`
	Usage struct {
		CompletionTokens int `json:"completion_tokens"`
	} `json:"usage"`
}

// noThinkSuffix is the Qwen3 soft switch that turns off the reasoning preamble. The gateway accepts
// no chat_template_kwargs, so the switch travels inside the user message; other models read it as text.
const noThinkSuffix = "\n\n/no_think"

// generationMaxTokens leaves room for the code even when a model still reasons first. A reasoning model
// was seen spending all of 4096 tokens thinking and returning an empty answer (finish_reason=length).
const generationMaxTokens = 8192

func sanitizeLogicPrompt(value string) string {
	value = strings.TrimSpace(value)
	runes := []rune(value)
	if len(runes) > maxLogicPromptRunes {
		runes = runes[:maxLogicPromptRunes]
	}
	return string(runes)
}

// DescribeLogic returns the LogicContext and external-LLM guide prompt for a
// Workflow draft. It needs no generation server.
func (uc *UseCase) DescribeLogic(ctx context.Context, projectID string, draft json.RawMessage, packages PackageContext) (LogicDescription, error) {
	lc, err := BuildLogicContext(ctx, projectID, draft, uc.models)
	if err != nil {
		return LogicDescription{}, err
	}
	return LogicDescription{Context: lc, GuidePrompt: logicPrompt(lc, packages, outputPythonFile)}, nil
}

// GenerateLogicCode asks an OpenAI-compatible server for main(event) and
// returns it only after it passes the safety check, the Node Setup contract
// check, the requirement check and the dry-run. A failing attempt is retried
// once with every reason fed back to the model.
func (uc *UseCase) GenerateLogicCode(ctx context.Context, projectID string, draft json.RawMessage, packages PackageContext, userPrompt string) (LogicGeneration, error) {
	cfg := uc.runtime(ctx)
	if cfg.BaseURL == "" {
		return LogicGeneration{}, ErrNotConfigured
	}
	prompt := sanitizeLogicPrompt(userPrompt)
	if prompt == "" {
		return LogicGeneration{}, errors.New("logic generation prompt is required")
	}
	lc, err := BuildLogicContext(ctx, projectID, draft, uc.models)
	if err != nil {
		return LogicGeneration{}, err
	}
	body := chatRequest{
		Model: cfg.Model,
		Messages: []chatMessage{
			{Role: "system", Content: logicPrompt(lc, packages, outputJSON)},
			{Role: "user", Content: prompt + noThinkSuffix},
		},
		Temperature: 0.1,
		MaxTokens:   generationMaxTokens,
	}
	endpoint := cfg.BaseURL + "/chat/completions"
	var lastReason string
	for attempt := 0; attempt < maxLogicAttempts; attempt++ {
		raw, err := uc.complete(ctx, cfg, endpoint, body)
		if err != nil {
			return LogicGeneration{}, err
		}
		generated, reason, note := uc.checkGeneration(ctx, raw, prompt, lc, packages)
		if reason == "" {
			generated.Warnings = append(nonNil(generated.Warnings), lc.Warnings...)
			if note != "" {
				generated.Warnings = append(generated.Warnings, note)
			}
			return generated, nil
		}
		lastReason = reason
		body.Messages = append(body.Messages,
			chatMessage{Role: "assistant", Content: raw},
			chatMessage{Role: "user", Content: repairInstruction(reason)},
		)
	}
	return LogicGeneration{}, fmt.Errorf("%w: %s", ErrInvalidGeneration, lastReason)
}

// repairInstruction feeds a failed check back to the model. A generic "fix
// it" was observed to return the same code again, so failures that have one
// correct rewrite get that rewrite spelled out.
func repairInstruction(reason string) string {
	instruction := "Your previous response failed validation: " + reason + ". Fix every issue and return corrected JSON only. " +
		"The code must define def main(event) (module-level helper functions are allowed), use only the node keys, class names, zones and fields listed in the system message, and must not capture frames, run inference, poll, or loop with while/async."
	switch {
	case strings.HasPrefix(reason, "unsupported loop source: in range("):
		instruction += " Only range(len(x)), range(len(x) - N), range(N, len(x)), range(N, len(x) - N) and integer-literal ranges up to 999 such as range(3) are allowed. " +
			"Replace every other range with slices, zip or enumerate: for example ''.join(o['class_name'] for o in chars[:cut1 + 1]) and chars[cut1 + 1:cut2 + 1] " +
			"instead of looping over range(cut1 + 1) or range(cut1 + 1, cut2 + 1)."
	case strings.HasPrefix(reason, "unsupported operation: getattr(") || strings.HasPrefix(reason, "unsupported operation: setattr("):
		instruction += " Do not use getattr or setattr. Read attributes directly: the HTTP tool always returns a response with resp.status_code and resp.json()."
	case strings.Contains(reason, "_Logs.") && strings.Contains(reason, "positional argument"):
		instruction += " tools.logs.info/warning/error take exactly one positional argument, the message string. Join the values into it with an f-string, " +
			"for example tools.logs.info(f\"person count {n} in {zone}\"), or pass them as keyword arguments such as tools.logs.info(\"person detected\", count=n)."
	case strings.HasPrefix(reason, "model returned an empty answer"):
		instruction += " Do not reason at length: answer immediately with the JSON object."
	case strings.HasPrefix(reason, "classes, async functions and nested functions"):
		instruction += " Move every nested def to module level as a plain def helper and call it from main(event)."
	}
	return instruction
}

func (uc *UseCase) complete(ctx context.Context, cfg RuntimeConfig, endpoint string, body chatRequest) (string, error) {
	if uc.source != nil && cfg.Timeout > 0 {
		var cancel context.CancelFunc
		ctx, cancel = context.WithTimeout(ctx, cfg.Timeout)
		defer cancel()
	}
	encoded, err := json.Marshal(body)
	if err != nil {
		return "", fmt.Errorf("build logic generation request: %w", err)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, strings.NewReader(string(encoded)))
	if err != nil {
		return "", fmt.Errorf("build logic generation request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	if cfg.APIKey != "" {
		req.Header.Set("Authorization", "Bearer "+cfg.APIKey)
	}
	resp, err := uc.client.Do(req)
	if err != nil {
		return "", fmt.Errorf("contact logic generation service: %w", err)
	}
	defer resp.Body.Close()
	var completion chatResponse
	decodeErr := json.NewDecoder(resp.Body).Decode(&completion)
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("logic generation service returned status %d", resp.StatusCode)
	}
	if decodeErr != nil || len(completion.Choices) == 0 {
		return "", fmt.Errorf("parse logic generation response")
	}
	reply := completion.Choices[0]
	// Metadata only, never the reply text: enough to tell an empty, truncated or reasoning-only answer
	// from a malformed one when a generation fails.
	log.Printf("logic generation reply: finish_reason=%q chars=%d completion_tokens=%d think_tag=%t",
		reply.FinishReason, len(reply.Message.Content), completion.Usage.CompletionTokens, strings.Contains(reply.Message.Content, "<think>"))
	return reply.Message.Content, nil
}

// checkGeneration returns the parsed generation, the validation failure
// reason ("" when it passed) and an informational note from the dry-run.
func (uc *UseCase) checkGeneration(ctx context.Context, raw, prompt string, lc LogicContext, packages PackageContext) (LogicGeneration, string, string) {
	var generated LogicGeneration
	if content, ok := extractJSONObject(raw); ok {
		if err := json.Unmarshal([]byte(content), &generated); err != nil {
			return LogicGeneration{}, "malformed JSON response", ""
		}
	} else if code, isCode := codeFromPlainReply(raw); isCode {
		generated.Code = code
	} else if strings.TrimSpace(raw) == "" {
		return LogicGeneration{}, "model returned an empty answer (it ran out of tokens while reasoning)", ""
	} else {
		return LogicGeneration{}, "model response was not a JSON object", ""
	}
	generated.Code = strings.TrimSpace(stripCodeFence(generated.Code))
	if reason := metadataLogicValidationError(generated.Code, allowedImportRoots(packages.Installed)); reason != "" {
		return generated, reason, ""
	}
	if reason := contractValidationError(generated.Code, lc); reason != "" {
		return generated, reason, ""
	}
	if reason := logicRequirementValidationError(prompt, generated.Code, lc); reason != "" {
		return generated, reason, ""
	}
	if uc.dryRun == nil {
		return generated, "", ""
	}
	outcome := uc.dryRun.run(ctx, generated.Code, lc, packages.Installed)
	return generated, outcome.failure, outcome.note
}

func nonNil(values []string) []string {
	if values == nil {
		return []string{}
	}
	return values
}

// logicRequirementValidationError catches syntactically safe code that
// ignores an explicit part of the requirement. It stays conservative: only a
// requirement the prompt states and the Workflow can satisfy becomes mandatory.
func logicRequirementValidationError(prompt, code string, lc LogicContext) string {
	requirement := strings.ToLower(prompt)
	generated := strings.ToLower(code)
	hasNumericThreshold := strings.Contains(requirement, ">=") || strings.Contains(requirement, "at least") || strings.Contains(requirement, "อย่างน้อย")
	mentionsROI := strings.Contains(requirement, "roi") || strings.Contains(requirement, "zone") || strings.Contains(requirement, "พื้นที่")
	mentionsAPI := strings.Contains(requirement, "api") || strings.Contains(requirement, "http")

	if hasNumericThreshold && mentionsROI && lc.hasZones() && lc.trackingEnabled() && lc.hasTool("variables") {
		if !strings.Contains(generated, "tools.variables.") || !strings.Contains(generated, "track_id") || !strings.Contains(generated, "camera_key") {
			return "zone object counts must use the connected Variables node and track state separately by camera_key and track_id"
		}
	}
	if mentionsAPI && lc.hasTool("http") && !strings.Contains(generated, "tools.http.") {
		return "the requirement asks to send an API result, so the connected HTTP node must be used"
	}
	return ""
}

// extractJSONObject tolerates reasoning text and Markdown accidentally added
// by an OpenAI-compatible model while still requiring exactly one decodable
// JSON object as the useful response.
func extractJSONObject(content string) (string, bool) {
	content = stripThinking(content)
	if strings.HasPrefix(content, "```") {
		content = stripCodeFence(content)
	}
	start := strings.IndexByte(content, '{')
	end := strings.LastIndexByte(content, '}')
	if start < 0 || end <= start {
		return "", false
	}
	candidate := content[start : end+1]
	var value map[string]any
	if json.Unmarshal([]byte(candidate), &value) != nil {
		return "", false
	}
	return candidate, true
}

var thinkBlockRe = regexp.MustCompile(`(?s)<think>.*?</think>`)

// stripThinking removes a reasoning preamble (<think>...</think>) that some models put in the reply.
// A block that never closes means the reply was cut off while reasoning, so nothing after it is usable.
func stripThinking(content string) string {
	content = thinkBlockRe.ReplaceAllString(content, "")
	if i := strings.Index(content, "<think>"); i >= 0 {
		content = content[:i]
	}
	return strings.TrimSpace(content)
}

var replyCodeFenceRe = regexp.MustCompile("(?s)```(?:python|py)?\\s*\\n(.*?)```")

// codeFromPlainReply is the fallback when the reply is not the requested JSON object: a model that
// ignores the format often answers with the Python file itself, in a Markdown fence or bare. The
// code still goes through every safety, contract and dry-run check afterwards.
func codeFromPlainReply(content string) (string, bool) {
	content = stripThinking(content)
	for _, match := range replyCodeFenceRe.FindAllStringSubmatch(content, -1) {
		if strings.Contains(match[1], "def main(event)") {
			return strings.TrimSpace(match[1]), true
		}
	}
	if i := strings.Index(content, "def main(event)"); i >= 0 && !strings.Contains(content, "```") {
		return strings.TrimSpace(content[i:]), true
	}
	return "", false
}

var mainFunctionRe = regexp.MustCompile(`(?m)^def main\(event\):\s*$`)

// Module-level helper functions are allowed next to main(event) (models write
// them naturally, e.g. OCR text assembly). Classes, async functions and
// nested functions stay forbidden, and recursion is rejected so a helper can
// never multiply the work done per event.
const maxHelperFunctions = 8

var topLevelDefRe = regexp.MustCompile(`(?m)^def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(`)
var boundedRangeRe = regexp.MustCompile(`\sin\s+range\(\s*(?:(?:\d+\s*,\s*)?len\(\s*[a-z_][a-z0-9_]*\s*\)\s*(?:-\s*\d+\s*)?|\d{1,3}\s*(?:,\s*\d{1,3}\s*)?)\)`)
var forbiddenDefinitionRe = regexp.MustCompile(`(?m)^[ \t]*(?:async[ \t]+def|class)[ \t]|^[ \t]+def[ \t]`)
var importLineRe = regexp.MustCompile(`(?m)^\s*(?:from\s+([A-Za-z_][A-Za-z0-9_.]*)\s+import\s+[A-Za-z_*][A-Za-z0-9_]*(?:\s+as\s+[A-Za-z_][A-Za-z0-9_]*)?|import\s+([A-Za-z_][A-Za-z0-9_.]*)(?:\s+as\s+[A-Za-z_][A-Za-z0-9_]*)?)\s*$`)

var standardLibraryImports = map[string]bool{
	"datetime": true, "json": true, "math": true, "statistics": true,
	"decimal": true, "collections": true, "itertools": true,
	"functools": true, "re": true, "time": true, "uuid": true,
}

func standardLibraryList() []string {
	names := make([]string, 0, len(standardLibraryImports))
	for name := range standardLibraryImports {
		names = append(names, name)
	}
	sort.Strings(names)
	return names
}

var distributionImportRoots = map[string][]string{
	"opencv-python":          {"cv2"},
	"opencv-python-headless": {"cv2"},
	"paho-mqtt":              {"paho"},
	"psycopg2-binary":        {"psycopg2"},
	"pillow":                 {"PIL"},
	"pyyaml":                 {"yaml"},
	"scikit-learn":           {"sklearn"},
	"python-dateutil":        {"dateutil"},
}

func allowedImportRoots(packages []LogicPackage) map[string]bool {
	allowed := map[string]bool{}
	for root := range standardLibraryImports {
		allowed[root] = true
	}
	for _, pkg := range packages {
		name := strings.ToLower(strings.TrimSpace(pkg.Name))
		roots := distributionImportRoots[name]
		if len(roots) == 0 {
			roots = []string{strings.ReplaceAll(strings.ReplaceAll(name, "-", "_"), ".", "_")}
		}
		for _, root := range roots {
			allowed[root] = true
		}
	}
	return allowed
}

// functionDefinitionError allows main(event) plus up to maxHelperFunctions
// plain module-level helpers, and rejects classes, async or nested functions,
// duplicate names and any recursion (direct or mutual) between them.
func functionDefinitionError(code string) string {
	if forbiddenDefinitionRe.MatchString(code) {
		return "classes, async functions and nested functions are not allowed; use module-level def helpers"
	}
	lines := strings.Split(code, "\n")
	bodies := map[string]string{}
	var names []string
	for i, line := range lines {
		match := topLevelDefRe.FindStringSubmatch(line)
		if match == nil {
			continue
		}
		name := match[1]
		if _, seen := bodies[name]; seen {
			return "function " + name + " is defined more than once"
		}
		end := i + 1
		for end < len(lines) {
			next := lines[end]
			trimmed := strings.TrimSpace(next)
			if trimmed != "" && !strings.HasPrefix(trimmed, "#") && next[0] != ' ' && next[0] != '\t' {
				break
			}
			end++
		}
		bodies[name] = strings.Join(lines[i+1:end], "\n")
		names = append(names, name)
	}
	if len(names)-1 > maxHelperFunctions {
		return fmt.Sprintf("at most %d helper functions are allowed besides main(event)", maxHelperFunctions)
	}
	calls := map[string][]string{}
	for _, caller := range names {
		for _, callee := range names {
			if regexp.MustCompile(`\b` + regexp.QuoteMeta(callee) + `\s*\(`).MatchString(bodies[caller]) {
				calls[caller] = append(calls[caller], callee)
			}
		}
	}
	const unvisited, active, done = 0, 1, 2
	state := map[string]int{}
	var path []string
	var cycle string
	var visit func(string) bool
	visit = func(name string) bool {
		state[name] = active
		path = append(path, name)
		for _, callee := range calls[name] {
			if state[callee] == active {
				cycle = strings.Join(append(append([]string{}, path...), callee), " -> ")
				return true
			}
			if state[callee] == unvisited && visit(callee) {
				return true
			}
		}
		path = path[:len(path)-1]
		state[name] = done
		return false
	}
	for _, name := range names {
		if state[name] == unvisited && visit(name) {
			return "recursive functions are not allowed: " + cycle
		}
	}
	return ""
}

func validateMetadataLogic(code string) bool {
	return metadataLogicValidationError(code, allowedImportRoots(nil)) == ""
}

func metadataLogicValidationError(code string, allowedImports map[string]bool) string {
	if code == "" {
		return "model returned empty code"
	}
	if len(code) > maxGeneratedCode {
		return "generated code exceeds the size limit"
	}
	if !mainFunctionRe.MatchString(code) {
		return "generated code must define exactly def main(event):"
	}
	if strings.Contains(code, `.get("detections"`) || strings.Contains(code, `["detections"]`) || strings.Contains(code, "['detections']") {
		return "unsupported metadata field: detections; use event.models[model_key].objects"
	}
	if reason := functionDefinitionError(code); reason != "" {
		return reason
	}
	for _, raw := range strings.Split(code, "\n") {
		trimmed := strings.TrimSpace(raw)
		if !strings.HasPrefix(trimmed, "import ") && !strings.HasPrefix(trimmed, "from ") {
			continue
		}
		match := importLineRe.FindStringSubmatch(raw)
		if match == nil {
			return "only one allowlisted module may be imported per line"
		}
		module := match[1]
		if module == "" {
			module = match[2]
		}
		root := strings.Split(module, ".")[0]
		if !allowedImports[root] {
			return "module is not installed or allowlisted: " + root
		}
	}
	for _, forbidden := range []string{
		"__", "while ", "async for ", "open(", "eval(", "exec(", "compile(",
		"getattr(", "setattr(", "globals(", "locals(", "breakpoint(",
		"subprocess", "socket", "threading", "multiprocessing", "requests.",
		"tools.camera.capture", "tools.model.predict", "pip ",
		// Bounded aggregation over event-owned lists is allowed, but these
		// build or iterate arbitrarily large sequences with no `while` and no
		// enumerated iterator source: `for _ in [0]*10**9`, `for b in
		// bytes(10**9)`, comprehensions over a synthesized range. Block the
		// building blocks so the loop guard below cannot be sidestepped.
		"**", "]*", "] *", "*[", "* [", "bytes(", "bytearray(",
	} {
		if strings.Contains(code, forbidden) {
			return "unsupported operation: " + strings.TrimSpace(forbidden)
		}
	}
	// A for loop over event-owned detections is finite and is required for
	// aggregation workloads such as OCR. Workload-generating and potentially
	// endless iterators remain forbidden even though they use valid Python
	// syntax and do not contain `while`.
	// range over the length of a list is bounded by that list, so these exact
	// index-loop forms are allowed: range(len(x)), range(len(x) - N),
	// range(N, len(x)) and range(N, len(x) - N); so are small literal ranges,
	// range(N) and range(N, M) with integers of at most 3 digits. Any other
	// range stays rejected.
	lowerCode := boundedRangeRe.ReplaceAllString(strings.ToLower(code), " in bounded_range(")
	for _, forbiddenLoop := range []string{
		" in range(", " in iter(", " in itertools.count(",
		" in itertools.cycle(", " in itertools.repeat(",
	} {
		if strings.Contains(lowerCode, forbiddenLoop) {
			return "unsupported loop source: " + strings.TrimSpace(forbiddenLoop)
		}
	}
	return ""
}
