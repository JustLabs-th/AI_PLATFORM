package quicksetup

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// gateway answers 200 only for the one key it knows, like ant-queen does.
func gateway(t *testing.T, goodKey string, hits *atomic.Int32) *httptest.Server {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		hits.Add(1)
		if r.URL.Path != "/v1/models" {
			http.NotFound(w, r)
			return
		}
		if r.Header.Get("Authorization") != "Bearer "+goodKey {
			http.Error(w, `{"error":{"code":"invalid_api_key"}}`, http.StatusUnauthorized)
			return
		}
		_, _ = w.Write([]byte(`{"data":[]}`))
	}))
	t.Cleanup(server.Close)
	return server
}

func TestConfigSourceIsReadOnEveryRequest(t *testing.T) {
	var hits atomic.Int32
	server := gateway(t, "good-key", &hits)
	current := RuntimeConfig{BaseURL: server.URL + "/v1", APIKey: "stale-key", Timeout: 5 * time.Second}
	uc := New("", "", time.Second, WithConfigSource(func(context.Context) RuntimeConfig { return current }))

	rejected := uc.CheckConnection(context.Background())
	if rejected.OK || rejected.Status != http.StatusUnauthorized {
		t.Fatalf("a wrong key must be reported as rejected, got %+v", rejected)
	}
	if strings.Contains(rejected.Message, "stale-key") || strings.Contains(rejected.Message, "invalid_api_key") {
		t.Fatalf("the message leaks the key or the server's body: %q", rejected.Message)
	}

	current.APIKey = "good-key" // an administrator saves a new key; no restart
	if accepted := uc.CheckConnection(context.Background()); !accepted.OK {
		t.Fatalf("the new key must take effect on the next request, got %+v", accepted)
	}
}

// A generation request must carry the key and model of the moment, not those the service started with.
func TestCompleteSendsTheCurrentKeyAndModel(t *testing.T) {
	var gotAuth, gotModel string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotAuth = r.Header.Get("Authorization")
		var body chatRequest
		_ = json.NewDecoder(r.Body).Decode(&body)
		gotModel = body.Model
		_, _ = w.Write([]byte(`{"choices":[{"message":{"role":"assistant","content":"ok"}}]}`))
	}))
	t.Cleanup(server.Close)
	current := RuntimeConfig{BaseURL: server.URL + "/v1", Model: "model-a", APIKey: "key-a", Timeout: 5 * time.Second}
	uc := New("", "", time.Second, WithConfigSource(func(context.Context) RuntimeConfig { return current }))

	call := func() {
		cfg := uc.runtime(context.Background())
		if _, err := uc.complete(context.Background(), cfg, cfg.BaseURL+"/chat/completions", chatRequest{Model: cfg.Model}); err != nil {
			t.Fatal(err)
		}
	}
	call()
	if gotAuth != "Bearer key-a" || gotModel != "model-a" {
		t.Fatalf("first call sent %q / %q", gotAuth, gotModel)
	}
	current.APIKey, current.Model = "key-b", "model-b"
	call()
	if gotAuth != "Bearer key-b" || gotModel != "model-b" {
		t.Fatalf("after a settings change the call still sent %q / %q", gotAuth, gotModel)
	}
}

func TestCheckConnectionWithoutBaseURLMakesNoRequest(t *testing.T) {
	var hits atomic.Int32
	gateway(t, "good-key", &hits)
	uc := New("", "", time.Second, WithConfigSource(func(context.Context) RuntimeConfig { return RuntimeConfig{} }))
	result := uc.CheckConnection(context.Background())
	if result.OK || hits.Load() != 0 {
		t.Fatalf("result = %+v, hits = %d; want not ok and no request", result, hits.Load())
	}
}

func TestGenerateLogicCodeUsesTheLiveConfigAndReportsNotConfigured(t *testing.T) {
	uc := New("https://static.example/v1", "static", time.Second, WithConfigSource(func(context.Context) RuntimeConfig {
		return RuntimeConfig{}
	}))
	_, err := uc.GenerateLogicCode(context.Background(), "p", nil, PackageContext{}, "count people")
	if err != ErrNotConfigured {
		t.Fatalf("err = %v; a cleared base URL must win over the value given to New", err)
	}
}
