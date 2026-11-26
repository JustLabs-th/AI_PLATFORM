package quicksetup

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestExtractJSONObjectSkipsAReasoningPreamble(t *testing.T) {
	reply := "<think>\nthe user wants {a count}, so I will {try}\n</think>\n{\"code\":\"def main(event):\\n    return None\",\"explanation\":\"x\"}"
	got, ok := extractJSONObject(reply)
	if !ok || !strings.HasPrefix(got, `{"code":`) {
		t.Fatalf("got %q, ok=%v; braces inside the reasoning must not be read as the answer", got, ok)
	}
	// A reply cut off while still reasoning has no answer at all.
	if got, ok := extractJSONObject("<think>\nstill working {\"code\": \"x\"}"); ok {
		t.Fatalf("an unterminated reasoning block produced %q", got)
	}
}

func TestCodeFromPlainReply(t *testing.T) {
	code := "def main(event):\n    return None"
	cases := map[string]string{
		"fenced python":       "Here you go:\n```python\n" + code + "\n```\nDone.",
		"fenced, no language": "```\n" + code + "\n```",
		"after a think block": "<think>plan</think>\n```python\n" + code + "\n```",
		"bare code":           code,
	}
	for name, reply := range cases {
		t.Run(name, func(t *testing.T) {
			got, ok := codeFromPlainReply(reply)
			if !ok || got != code {
				t.Fatalf("got %q, ok=%v", got, ok)
			}
		})
	}
	for name, reply := range map[string]string{
		"prose only":           "I cannot help with that.",
		"fence without main":   "```python\nprint('hi')\n```",
		"empty":                "",
		"cut off in reasoning": "<think>def main(event): return None",
	} {
		t.Run("rejects "+name, func(t *testing.T) {
			if got, ok := codeFromPlainReply(reply); ok {
				t.Fatalf("accepted %q", got)
			}
		})
	}
}

// A model that ignores the JSON format and answers with the Python file must still produce a result,
// and it must still pass the same checks as any other answer.
func TestGenerateLogicCodeAcceptsAFencedPythonReplyAndAsksNotToThink(t *testing.T) {
	var userMessage string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var request chatRequest
		_ = json.NewDecoder(r.Body).Decode(&request)
		userMessage = request.Messages[len(request.Messages)-1].Content
		reply := "<think>reasoning</think>\n```python\n" + correctOCRCode + "\n```"
		_ = json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{
			"message": map[string]any{"role": "assistant", "content": reply}, "finish_reason": "stop",
		}}, "usage": map[string]any{"completion_tokens": 42}})
	}))
	defer server.Close()

	uc := New(server.URL+"/v1", "m", 5*time.Second, WithModelResolver(sizemarkResolver(t)))
	generated, err := uc.GenerateLogicCode(context.Background(), "project-1", json.RawMessage(sizemarkDraft), PackageContext{}, "อ่าน size mark แล้วบันทึกข้อความ")
	if err != nil {
		t.Fatal(err)
	}
	if generated.Code != correctOCRCode {
		t.Fatalf("code = %q", generated.Code)
	}
	if !strings.HasSuffix(userMessage, noThinkSuffix) || !strings.HasPrefix(userMessage, "อ่าน size mark") {
		t.Fatalf("user message = %q; it must carry the request followed by the no-think switch", userMessage)
	}
}

// Safety is unchanged by the fallback: plain code that breaks a rule is rejected like JSON code.
func TestPlainCodeReplyStillFailsTheSafetyCheck(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		reply := "```python\ndef main(event):\n    import subprocess\n    return None\n```"
		_ = json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{
			"message": map[string]any{"role": "assistant", "content": reply},
		}}})
	}))
	defer server.Close()

	uc := New(server.URL+"/v1", "m", 5*time.Second, WithModelResolver(sizemarkResolver(t)))
	_, err := uc.GenerateLogicCode(context.Background(), "project-1", json.RawMessage(sizemarkDraft), PackageContext{}, "read the size mark")
	if err == nil || !strings.Contains(err.Error(), "did not pass validation") {
		t.Fatalf("err = %v, want a validation failure", err)
	}
}
