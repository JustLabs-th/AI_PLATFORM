package main

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"sync"
)

// pythonMetadataFilter is a persistent NDJSON bridge between DeepStream and
// user-authored main(event) business logic. Frames never enter this process.
type pythonMetadataFilter struct {
	cmd    *exec.Cmd
	stdin  io.WriteCloser
	stdout *bufio.Scanner
	done   <-chan error
	mu     sync.Mutex
}

const metadataRunner = `
import contextlib
import json
import sys
import traceback

if "main" not in globals() or not callable(main):
    raise RuntimeError("main.py must define callable main(event)")

print(json.dumps({"ready": True}), flush=True)

for _line in sys.stdin:
    try:
        _request = json.loads(_line)
        _event = EventMetadata(_request["event"])
        with contextlib.redirect_stdout(sys.stderr):
            _result = main(_event)
        if _result is None:
            _response = {"emit": False}
        elif isinstance(_result, dict):
            _payload = _result.get("payload", _request["event"])
            _response = {
                "emit": True,
                "payload": _payload,
                "evidence": _result.get("evidence"),
            }
        else:
            raise TypeError("main(event) must return dict or None")
        print(json.dumps(_response, separators=(",", ":")), flush=True)
    except Exception as _error:
        traceback.print_exc(file=sys.stderr)
        print(json.dumps({"error": str(_error)}, separators=(",", ":")), flush=True)
`

const metadataPrelude = `
def _metadata_value(value):
    if isinstance(value, dict):
        return MetadataObject(value)
    if isinstance(value, list):
        return [_metadata_value(item) for item in value]
    return value


class MetadataObject(dict):
    """Recursive read-only-by-convention metadata with dict and attribute access."""
    def __init__(self, value=None, **kwargs):
        source = dict(value or {})
        source.update(kwargs)
        super().__init__((key, _metadata_value(item)) for key, item in source.items())

    def __getattr__(self, name):
        try:
            return self[name]
        except KeyError as error:
            raise AttributeError(name) from error

    def to_dict(self):
        def plain(value):
            if isinstance(value, dict):
                return {key: plain(item) for key, item in value.items()}
            if isinstance(value, list):
                return [plain(item) for item in value]
            return value
        return plain(self)


class EventMetadata(MetadataObject):
    """One frame's correlated metadata, including event.models.<tool_key>.

    event.measurements holds Image Measure results keyed by node key on frame
    events whose reference model has a Measure node; it is None on every other
    event, so logic can test it without event.get().
    """
    def __getattr__(self, name):
        if name == "measurements" and name not in self:
            return None
        return MetadataObject.__getattr__(self, name)


class EventLog(dict):
    def __init__(self, payload, evidence=None, event_type=None):
        # event_type remains accepted for backward compatibility with code
        # generated before the published contract became immutable. The Edge
        # always emits the Event node's published event_type.
        super().__init__(payload=payload, evidence=evidence)


class Evidence(dict):
    def __init__(self, snapshot=False, object_crop=False, video_before_sec=0, video_after_sec=0):
        super().__init__(
            snapshot=bool(snapshot),
            object_crop=bool(object_crop),
            video_before_sec=max(0, min(int(video_before_sec), 30)),
            video_after_sec=max(0, min(int(video_after_sec), 30)),
        )


# Compatibility for complete files produced by external coding assistants or
# older editor prompts. EventLog and Evidence are runtime-provided symbols, so
# an import is unnecessary, but importing them from python_tools
# should remain harmless instead of preventing the metadata process from
# starting before main(event) is reached.
import sys as _sys
import types as _types
_python_tools_compat = _types.ModuleType("python_tools")
_python_tools_compat.EventLog = EventLog
_python_tools_compat.Evidence = Evidence
_sys.modules.setdefault("python_tools", _python_tools_compat)

`

// extraEnv is appended to the child environment only (used for the
// deployment's secret bindings); it is never written to the script file.
func startPythonMetadataFilter(ctx context.Context, pythonExecutable, workDir, healthDir, userSource string, extraEnv ...string) (*pythonMetadataFilter, error) {
	if userSource == "" {
		return nil, fmt.Errorf("Python business logic is empty")
	}
	scriptPath := filepath.Join(workDir, "metadata-main.py")
	if err := writeFileAtomic(scriptPath, []byte(metadataPrelude+"\n"+userSource+"\n"+metadataRunner), 0600); err != nil {
		return nil, fmt.Errorf("write Python metadata logic: %w", err)
	}
	cmd := exec.CommandContext(ctx, pythonExecutable, "-u", scriptPath)
	cmd.Dir = workDir
	cmd.Env = append(os.Environ(), "AI_TOOL_HEALTH_DIR="+healthDir)
	if gPythonToolsDir != "" {
		pythonPath := gPythonToolsDir
		if existing := os.Getenv("PYTHONPATH"); existing != "" {
			pythonPath += string(os.PathListSeparator) + existing
		}
		cmd.Env = append(cmd.Env, "PYTHONPATH="+pythonPath)
	}
	cmd.Env = append(cmd.Env, extraEnv...)
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	cmd.Stderr = os.Stderr
	if err := cmd.Start(); err != nil {
		return nil, fmt.Errorf("start Python metadata logic: %w", err)
	}
	done := make(chan error, 1)
	go func() {
		done <- cmd.Wait()
		close(done)
	}()
	scanner := bufio.NewScanner(stdout)
	scanner.Buffer(make([]byte, 64<<10), maxDeepStreamEventLineBytes)
	if !scanner.Scan() {
		_ = stdin.Close()
		<-done
		return nil, fmt.Errorf("Python metadata logic failed during startup")
	}
	var ready struct {
		Ready bool `json:"ready"`
	}
	if json.Unmarshal(scanner.Bytes(), &ready) != nil || !ready.Ready {
		_ = stdin.Close()
		<-done
		return nil, fmt.Errorf("Python metadata logic did not complete startup")
	}
	return &pythonMetadataFilter{cmd: cmd, stdin: stdin, stdout: scanner, done: done}, nil
}

type EvidenceRequest struct {
	Snapshot       bool `json:"snapshot"`
	ObjectCrop     bool `json:"object_crop"`
	VideoBeforeSec int  `json:"video_before_sec"`
	VideoAfterSec  int  `json:"video_after_sec"`
}

func (f *pythonMetadataFilter) apply(event json.RawMessage, defaultEventType string) (json.RawMessage, string, *EvidenceRequest, bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	request, err := json.Marshal(map[string]any{
		"event": json.RawMessage(event), "default_event_type": defaultEventType,
	})
	if err != nil {
		return nil, "", nil, false, err
	}
	if _, err := f.stdin.Write(append(request, '\n')); err != nil {
		return nil, "", nil, false, fmt.Errorf("write Python metadata event: %w", err)
	}
	if !f.stdout.Scan() {
		if err := f.stdout.Err(); err != nil {
			return nil, "", nil, false, err
		}
		return nil, "", nil, false, fmt.Errorf("Python metadata runtime exited")
	}
	var response struct {
		Emit     bool             `json:"emit"`
		Payload  json.RawMessage  `json:"payload"`
		Evidence *EvidenceRequest `json:"evidence"`
		Error    string           `json:"error"`
	}
	if err := json.Unmarshal(f.stdout.Bytes(), &response); err != nil {
		return nil, "", nil, false, fmt.Errorf("invalid Python metadata response: %w", err)
	}
	if response.Error != "" {
		return nil, "", nil, false, fmt.Errorf("Python main(event): %s", response.Error)
	}
	if !response.Emit {
		return nil, "", nil, false, nil
	}
	if !json.Valid(response.Payload) {
		return nil, "", nil, false, fmt.Errorf("Python main(event) returned invalid payload")
	}
	return response.Payload, defaultEventType, response.Evidence, true, nil
}

func (f *pythonMetadataFilter) close() {
	_ = f.stdin.Close()
	<-f.done
}
