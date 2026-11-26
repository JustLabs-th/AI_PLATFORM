package quicksetup

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// strictRequest is the request shape ant-queen accepts (internal/provider/provider.go): it decodes
// with DisallowUnknownFields, so a field outside this list is answered with 400.
type strictRequest struct {
	Model         string          `json:"model"`
	Messages      []chatMessage   `json:"messages"`
	Stream        bool            `json:"stream,omitempty"`
	MaxTokens     int64           `json:"max_tokens,omitempty"`
	Temperature   *float64        `json:"temperature,omitempty"`
	TopP          *float64        `json:"top_p,omitempty"`
	Stop          json.RawMessage `json:"stop,omitempty"`
	Tools         json.RawMessage `json:"tools,omitempty"`
	ToolChoice    json.RawMessage `json:"tool_choice,omitempty"`
	StreamOptions json.RawMessage `json:"stream_options,omitempty"`
}

// The generator failed in production with "status 400" the day it was pointed at ant-queen, because
// it sent response_format and chat_template_kwargs. This fake gateway rejects exactly as ant-queen does.
func TestGenerationRequestIsAcceptedByAStrictGateway(t *testing.T) {
	var rejected string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		decoder := json.NewDecoder(bytes.NewReader(raw))
		decoder.DisallowUnknownFields()
		var request strictRequest
		if err := decoder.Decode(&request); err != nil {
			rejected = err.Error()
			http.Error(w, `{"error":{"code":"invalid_request"}}`, http.StatusBadRequest)
			return
		}
		content, _ := json.Marshal(map[string]any{"code": correctOCRCode, "explanation": "generated", "warnings": []string{}})
		_ = json.NewEncoder(w).Encode(map[string]any{"choices": []any{map[string]any{
			"message": map[string]any{"role": "assistant", "content": string(content)},
		}}})
	}))
	defer server.Close()

	uc := New(server.URL+"/v1", "llama/qwen3.8-27b", 5*time.Second, WithAPIKey("k"), WithModelResolver(sizemarkResolver(t)))
	generated, err := uc.GenerateLogicCode(context.Background(), "project-1", json.RawMessage(sizemarkDraft), PackageContext{}, "อ่าน size mark แล้วบันทึกข้อความ")
	if err != nil {
		t.Fatalf("a strict gateway rejected the request (%q): %v", rejected, err)
	}
	if rejected != "" || !strings.Contains(generated.Code, "def main(event)") {
		t.Fatalf("rejected = %q, code = %q", rejected, generated.Code)
	}
}
