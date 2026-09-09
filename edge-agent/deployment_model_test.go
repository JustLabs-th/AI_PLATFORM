package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestValidateModelArtifactContract(t *testing.T) {
	tests := []struct {
		name     string
		declared string
		info     *ModelDownloadInfo
		wantErr  bool
	}{
		// Legacy detect model versions predate output_metadata; the control
		// plane allows deploying them, so the Edge must not fail here.
		{name: "detect missing classes tolerated", declared: "detect", info: &ModelDownloadInfo{}},
		{name: "detect empty object tolerated", declared: "detect", info: &ModelDownloadInfo{TaskType: "detect", OutputMetadata: json.RawMessage(`{}`)}},
		{name: "detect malformed metadata", declared: "detect", info: &ModelDownloadInfo{TaskType: "detect", OutputMetadata: json.RawMessage(`{bad`)}, wantErr: true},
		{name: "detect valid", declared: "detect", info: &ModelDownloadInfo{TaskType: "detect", OutputMetadata: json.RawMessage(`{"class_names":["car","truck"]}`)}},
		{name: "task mismatch", declared: "pose", info: &ModelDownloadInfo{TaskType: "detect"}, wantErr: true},
		{name: "pose missing metadata", declared: "pose", info: &ModelDownloadInfo{TaskType: "pose", OutputMetadata: json.RawMessage(`{}`)}, wantErr: true},
		{name: "pose valid", declared: "pose", info: &ModelDownloadInfo{TaskType: "pose", OutputMetadata: json.RawMessage(`{"keypoint_count":17}`)}},
		{name: "pose names mismatch", declared: "pose", info: &ModelDownloadInfo{TaskType: "pose", OutputMetadata: json.RawMessage(`{"keypoint_count":2,"keypoint_names":["nose"]}`)}, wantErr: true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := validateModelArtifactContract(tt.declared, tt.info)
			if (err != nil) != tt.wantErr {
				t.Fatalf("error = %v, wantErr %v", err, tt.wantErr)
			}
		})
	}
}

func TestSyncDeploymentModelFormatDownloadsONNXForDeepStream(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/model.onnx" {
			t.Fatalf("unexpected artifact requested: %s", r.URL.Path)
		}
		_, _ = w.Write([]byte("onnx-model"))
	}))
	defer server.Close()

	cfg := &Config{RuntimeDir: t.TempDir()}
	info := &ModelDownloadInfo{VersionNum: 4, DownloadURL: server.URL + "/model.pt", OnnxURL: server.URL + "/model.onnx"}
	path, err := syncDeploymentModelFormat(cfg, "dep-1", "model-1", info, "onnx")
	if err != nil {
		t.Fatal(err)
	}
	if filepath.Ext(path) != ".onnx" {
		t.Fatalf("expected ONNX path, got %q", path)
	}
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if string(data) != "onnx-model" {
		t.Fatalf("unexpected artifact content %q", data)
	}
}

func TestSyncDeploymentModelFormatRequiresONNXURL(t *testing.T) {
	cfg := &Config{RuntimeDir: t.TempDir()}
	_, err := syncDeploymentModelFormat(cfg, "dep-1", "model-1", &ModelDownloadInfo{VersionNum: 1, DownloadURL: "https://example/model.pt"}, "onnx")
	if err == nil {
		t.Fatal("expected missing ONNX artifact to fail")
	}
}

func TestSyncDeploymentModel_NilInfoIsNoop(t *testing.T) {
	cfg := &Config{RuntimeDir: t.TempDir()}
	path, err := syncDeploymentModel(cfg, "dep-1", "model-1", nil)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if path != "" {
		t.Fatalf("expected empty path for nil info, got %q", path)
	}
}

func TestSyncDeploymentModel_DownloadsIntoPerDeploymentDir(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte("fake-model-weights"))
	}))
	defer srv.Close()

	runtimeDir := t.TempDir()
	cfg := &Config{RuntimeDir: runtimeDir}
	info := &ModelDownloadInfo{ModelVersionID: "mv-1", VersionNum: 5, DownloadURL: srv.URL}

	path, err := syncDeploymentModel(cfg, "dep-1", "model-1", info)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	wantDir := filepath.Join(runtimeDir, "deployments", "dep-1", "model", "model-1")
	if filepath.Dir(path) != wantDir {
		t.Fatalf("expected model under %q, got %q", wantDir, path)
	}
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("expected downloaded file to exist: %v", err)
	}
	if string(data) != "fake-model-weights" {
		t.Fatalf("unexpected file content: %q", data)
	}

	// A different deployment must get its own directory, not share this one.
	info2 := &ModelDownloadInfo{ModelVersionID: "mv-1", VersionNum: 5, DownloadURL: srv.URL}
	path2, err := syncDeploymentModel(cfg, "dep-2", "model-1", info2)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if path2 == path {
		t.Fatalf("expected separate per-deployment paths, got the same: %q", path)
	}
}

// Two Model nodes in the SAME deployment resolving to different model
// versions must not collide on the same local file.
func TestSyncDeploymentModel_DifferentNodesGetSeparateDirs(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte("weights"))
	}))
	defer srv.Close()

	cfg := &Config{RuntimeDir: t.TempDir()}
	infoA := &ModelDownloadInfo{VersionNum: 1, DownloadURL: srv.URL}
	infoB := &ModelDownloadInfo{VersionNum: 2, DownloadURL: srv.URL}

	pathA, err := syncDeploymentModel(cfg, "dep-1", "model-a", infoA)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	pathB, err := syncDeploymentModel(cfg, "dep-1", "model-b", infoB)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if filepath.Dir(pathA) == filepath.Dir(pathB) {
		t.Fatalf("expected separate per-node directories, got the same: %q", filepath.Dir(pathA))
	}
}

func TestSyncDeploymentModel_SkipsRedownloadIfAlreadyPresent(t *testing.T) {
	calls := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		w.Write([]byte("weights"))
	}))
	defer srv.Close()

	cfg := &Config{RuntimeDir: t.TempDir()}
	info := &ModelDownloadInfo{VersionNum: 1, DownloadURL: srv.URL}

	if _, err := syncDeploymentModel(cfg, "dep-1", "model-1", info); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if _, err := syncDeploymentModel(cfg, "dep-1", "model-1", info); err != nil {
		t.Fatalf("unexpected error on second call: %v", err)
	}
	if calls != 1 {
		t.Fatalf("expected exactly 1 download call, got %d", calls)
	}
}

func TestSyncDeploymentModel_PropagatesDownloadFailure(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer srv.Close()

	cfg := &Config{RuntimeDir: t.TempDir()}
	info := &ModelDownloadInfo{VersionNum: 1, DownloadURL: srv.URL}

	if _, err := syncDeploymentModel(cfg, "dep-1", "model-1", info); err == nil {
		t.Fatal("expected an error when the download server returns 500")
	}
}

func TestSyncDeploymentModel_MissingDownloadURL(t *testing.T) {
	cfg := &Config{RuntimeDir: t.TempDir()}
	info := &ModelDownloadInfo{VersionNum: 1}
	if _, err := syncDeploymentModel(cfg, "dep-1", "model-1", info); err == nil {
		t.Fatal("expected an error when DownloadURL is empty")
	}
}

func TestSyncDeploymentModel_MobileUsesOnnx(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Write([]byte("onnx-weights"))
	}))
	defer srv.Close()

	cfg := &Config{RuntimeDir: t.TempDir(), FileConfig: FileConfig{DeviceType: "mobile"}}
	info := &ModelDownloadInfo{VersionNum: 2, DownloadURL: "http://invalid.example/should-not-be-used", OnnxURL: srv.URL}

	path, err := syncDeploymentModel(cfg, "dep-1", "model-1", info)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if filepath.Ext(path) != ".onnx" {
		t.Fatalf("expected .onnx extension for mobile device, got %q", path)
	}
}
