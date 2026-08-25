package quicksetup

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strings"
)

const (
	maxLogicPromptRunes = 2000
	maxGeneratedCode    = 16 * 1024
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

type chatMessage struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

type chatRequest struct {
	Model              string         `json:"model"`
	Messages           []chatMessage  `json:"messages"`
	Temperature        float64        `json:"temperature"`
	MaxTokens          int            `json:"max_tokens"`
	ChatTemplateKwargs map[string]any `json:"chat_template_kwargs,omitempty"`
	ResponseFormat     struct {
		Type string `json:"type"`
	} `json:"response_format"`
}

type chatResponse struct {
	Choices []struct {
		Message chatMessage `json:"message"`
	} `json:"choices"`
}

type capabilityNode struct {
	NodeKey  string         `json:"node_key"`
	ToolType string         `json:"tool_type"`
	Config   map[string]any `json:"config"`
}

type draftCapabilities struct {
	Nodes []struct {
		ID   string `json:"id"`
		Type string `json:"type"`
		Data struct {
			ToolType string         `json:"toolType"`
			NodeKey  string         `json:"nodeKey"`
			ToolKey  string         `json:"tool_key"`
			Config   map[string]any `json:"config"`
		} `json:"data"`
	} `json:"nodes"`
}

var safeCapabilityConfigKeys = map[string]bool{
	"camera_key": true, "zones": true, "task": true, "track": true,
	"event_type": true, "schema_version": true, "output_schema": true,
}

func capabilityManifest(draft json.RawMessage) ([]capabilityNode, error) {
	var parsed draftCapabilities
	if err := json.Unmarshal(draft, &parsed); err != nil {
		return nil, fmt.Errorf("parse workflow capabilities: %w", err)
	}
	result := make([]capabilityNode, 0, len(parsed.Nodes))
	for _, node := range parsed.Nodes {
		toolType := node.Data.ToolType
		if toolType == "" && node.Type != "tool" && node.Type != "main" {
			toolType = node.Type
		}
		if toolType == "" || toolType == "main" {
			continue
		}
		nodeKey := node.Data.NodeKey
		if nodeKey == "" {
			nodeKey = node.Data.ToolKey
		}
		if nodeKey == "" {
			nodeKey = node.ID
		}
		config := map[string]any{}
		for key, value := range node.Data.Config {
			if safeCapabilityConfigKeys[key] {
				config[key] = value
			}
		}
		result = append(result, capabilityNode{NodeKey: nodeKey, ToolType: toolType, Config: config})
	}
	return result, nil
}

func sanitizeLogicPrompt(value string) string {
	value = strings.TrimSpace(value)
	runes := []rune(value)
	if len(runes) > maxLogicPromptRunes {
		runes = runes[:maxLogicPromptRunes]
	}
	return string(runes)
}

func logicSystemPrompt(capabilities []capabilityNode, packages PackageContext) string {
	manifest, _ := json.Marshal(capabilities)
	packageManifest, _ := json.Marshal(packages)
	return `You generate Python metadata business logic for the SRT AI Workflow runtime.
Return one JSON object only: {"code":"...","explanation":"...","warnings":[]}.
Rules:
- Generate exactly one top-level function: def main(event):
- DeepStream already decodes cameras, runs models, tracks objects, and evaluates zones.
- Never capture frames, run inference, create loops, or install/request packages.
- Imports are allowed only from the listed Python standard-library allowlist or installed Workflow packages.
- Registry packages not installed in this Workflow may only be recommended in warnings; never import them yet.
- Return None to ignore metadata or EventLog(payload=dict, evidence=Evidence(...)) to create an event.
- Only use documented event fields: camera_key, track_id, class_id, class_name, confidence, bbox, zone_id, zone_name, inside, transition, occurred_at, models, and event.to_dict().
- Evidence supports snapshot, object_crop, video_before_sec, video_after_sec.
- Do not use filesystem, network, subprocess, threads, eval, exec, dynamic attributes, or dunder names.
- Do not invent node keys, zones, models, fields, functions, or packages.
- Keep state and computation bounded and deterministic.
Connected workflow capabilities (configuration only; secrets are intentionally omitted):
` + string(manifest) + `
Python standard-library import allowlist: datetime, json, math, statistics, decimal, collections, itertools, functools, re, time, uuid.
Package context:
` + string(packageManifest)
}

// GenerateLogicCode calls an OpenAI-compatible server and validates its
// untrusted output before it can replace user-authored main.py.
func (uc *UseCase) GenerateLogicCode(ctx context.Context, draft json.RawMessage, packages PackageContext, userPrompt string) (LogicGeneration, error) {
	if uc.baseURL == "" {
		return LogicGeneration{}, ErrNotConfigured
	}
	prompt := sanitizeLogicPrompt(userPrompt)
	if prompt == "" {
		return LogicGeneration{}, errors.New("logic generation prompt is required")
	}
	capabilities, err := capabilityManifest(draft)
	if err != nil {
		return LogicGeneration{}, err
	}
	body := chatRequest{
		Model: uc.model,
		Messages: []chatMessage{
			{Role: "system", Content: logicSystemPrompt(capabilities, packages)},
			{Role: "user", Content: prompt},
		},
		Temperature: 0.1,
		MaxTokens:   2048,
		ChatTemplateKwargs: map[string]any{
			"enable_thinking": false,
		},
	}
	body.ResponseFormat.Type = "json_object"
	encoded, err := json.Marshal(body)
	if err != nil {
		return LogicGeneration{}, fmt.Errorf("build logic generation request: %w", err)
	}
	endpoint := strings.TrimRight(uc.baseURL, "/") + "/chat/completions"
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, strings.NewReader(string(encoded)))
	if err != nil {
		return LogicGeneration{}, fmt.Errorf("build logic generation request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	if uc.apiKey != "" {
		req.Header.Set("Authorization", "Bearer "+uc.apiKey)
	}
	resp, err := uc.client.Do(req)
	if err != nil {
		return LogicGeneration{}, fmt.Errorf("contact logic generation service: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return LogicGeneration{}, fmt.Errorf("logic generation service returned status %d", resp.StatusCode)
	}
	var completion chatResponse
	if err := json.NewDecoder(resp.Body).Decode(&completion); err != nil || len(completion.Choices) == 0 {
		return LogicGeneration{}, fmt.Errorf("parse logic generation response")
	}
	content, ok := extractJSONObject(completion.Choices[0].Message.Content)
	if !ok {
		return LogicGeneration{}, fmt.Errorf("%w: model response was not a JSON object", ErrInvalidGeneration)
	}
	var generated LogicGeneration
	if err := json.Unmarshal([]byte(content), &generated); err != nil {
		return LogicGeneration{}, fmt.Errorf("%w: malformed JSON response", ErrInvalidGeneration)
	}
	generated.Code = strings.TrimSpace(stripCodeFence(generated.Code))
	if reason := metadataLogicValidationError(generated.Code, allowedImportRoots(packages.Installed)); reason != "" {
		return LogicGeneration{}, fmt.Errorf("%w: %s", ErrInvalidGeneration, reason)
	}
	if generated.Warnings == nil {
		generated.Warnings = []string{}
	}
	return generated, nil
}

// extractJSONObject tolerates reasoning text and Markdown accidentally added
// by an OpenAI-compatible model while still requiring exactly one decodable
// JSON object as the useful response.
func extractJSONObject(content string) (string, bool) {
	content = strings.TrimSpace(content)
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

var mainFunctionRe = regexp.MustCompile(`(?m)^def main\(event\):\s*$`)
var anyDefinitionRe = regexp.MustCompile(`(?m)^(?:async\s+def|def|class)\s+`)
var importLineRe = regexp.MustCompile(`(?m)^\s*(?:from\s+([A-Za-z_][A-Za-z0-9_.]*)\s+import\s+[A-Za-z_*][A-Za-z0-9_]*(?:\s+as\s+[A-Za-z_][A-Za-z0-9_]*)?|import\s+([A-Za-z_][A-Za-z0-9_.]*)(?:\s+as\s+[A-Za-z_][A-Za-z0-9_]*)?)\s*$`)

var standardLibraryImports = map[string]bool{
	"datetime": true, "json": true, "math": true, "statistics": true,
	"decimal": true, "collections": true, "itertools": true,
	"functools": true, "re": true, "time": true, "uuid": true,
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
	if len(anyDefinitionRe.FindAllStringIndex(code, -1)) != 1 {
		return "additional functions or classes are not allowed"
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
		"__", "while ", "for ", "open(", "eval(", "exec(", "compile(",
		"getattr(", "setattr(", "globals(", "locals(", "breakpoint(",
		"subprocess", "socket", "threading", "multiprocessing", "requests.",
		"tools.camera.capture", "tools.model.predict", "pip ",
	} {
		if strings.Contains(code, forbidden) {
			return "unsupported operation: " + strings.TrimSpace(forbidden)
		}
	}
	return ""
}
