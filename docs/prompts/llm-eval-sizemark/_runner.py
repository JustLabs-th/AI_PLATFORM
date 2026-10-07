"""Isolated runner for one generated main(event) over a list of synthetic events.

Started by eval_sizemark.py as a separate process (`python -I _runner.py`, request on stdin, result on
stdout). It mirrors what the Edge gives the code: MetadataObject / EventLog / Evidence (see
edge-agent/python_metadata_filter.go), a bound `tools` object, restricted builtins and an allowlisted
`import`. It is a test harness, not a security boundary: only run code you are willing to run locally.
"""

import builtins as _builtins
import json
import sys

request = json.loads(sys.stdin.read())

try:
    import resource

    for name, value in (("RLIMIT_CPU", 5), ("RLIMIT_AS", 1 << 29), ("RLIMIT_FSIZE", 0)):
        if hasattr(resource, name):
            resource.setrlimit(getattr(resource, name), (value, value))
except Exception:  # not available on Windows
    pass

ALLOWED_IMPORTS = set(request["allowed_imports"])
_real_import = _builtins.__import__


def _guarded_import(name, globals=None, locals=None, fromlist=(), level=0):
    if level != 0 or name.split(".")[0] not in ALLOWED_IMPORTS:
        raise ImportError("import of %r is not allowed in Workflow logic" % name)
    return _real_import(name, globals, locals, fromlist, level)


def _wrap(value):
    if isinstance(value, dict):
        return MetadataObject(value)
    if isinstance(value, list):
        return [_wrap(item) for item in value]
    return value


class MetadataObject(dict):
    def __init__(self, value=None):
        super().__init__((key, _wrap(item)) for key, item in dict(value or {}).items())

    def __getattr__(self, name):
        try:
            return self[name]
        except KeyError as error:
            raise AttributeError(name) from error


class Evidence(dict):
    def __init__(self, snapshot=False, object_crop=False, video_before_sec=0, video_after_sec=0):
        super().__init__(
            snapshot=bool(snapshot),
            object_crop=bool(object_crop),
            video_before_sec=max(0, min(int(video_before_sec), 30)),
            video_after_sec=max(0, min(int(video_after_sec), 30)),
        )


class EventLog(dict):
    def __init__(self, payload, evidence=None, event_type=None):
        if event_type is not None:
            raise ValueError("the Event node fixes event_type; never set it in Python")
        super().__init__(payload=payload, evidence=evidence)


class _Response:
    """What tools.http.get returns on the Edge: an httpx.Response."""

    def __init__(self, status_code, body):
        self.status_code = status_code
        self._body = body
        self.text = json.dumps(body)
        self.headers = {}

    @property
    def is_success(self):
        return 200 <= self.status_code < 300

    ok = is_success

    def json(self):
        return self._body

    def raise_for_status(self):
        if not self.is_success:
            raise RuntimeError("HTTP %d" % self.status_code)


HTTP_CALLS = []


class _Http:
    def __init__(self, node_keys, script):
        self._nodes = set(node_keys)
        self._script = list(script)

    def _call(self, fn, node, path, kwargs):
        HTTP_CALLS.append({"fn": fn, "node": node, "path": path, "kwargs": sorted(kwargs)})
        if node not in self._nodes:
            raise ValueError("tool node %r is not connected" % node)
        behaviour = self._script.pop(0) if len(self._script) > 1 else self._script[0]
        if "raise" in behaviour:
            raise TimeoutError(behaviour["raise"])
        return _Response(behaviour["status"], behaviour["json"])

    def get(self, node, path, **kwargs):
        return self._call("get", node, path, kwargs)

    def post(self, node, path, json_data=None, **kwargs):
        return self._call("post", node, path, kwargs)


class _Logs:
    def __init__(self):
        self.lines = []

    def _log(self, level):
        return lambda message, **_kw: self.lines.append((level, str(message)))

    def __getattr__(self, name):
        if name in ("info", "warning", "error", "debug"):
            return self._log(name)
        raise AttributeError(name)


class _Tools:
    def __init__(self, http_nodes, script):
        self.logs = _Logs()
        if http_nodes:
            self.http = _Http(http_nodes, script)


SAFE = (
    "abs all any bool dict enumerate filter float int isinstance len list map max min range "
    "reversed round set sorted str sum tuple zip print repr divmod pow slice frozenset "
    "ValueError TypeError KeyError IndexError AttributeError Exception StopIteration"
).split()
safe_builtins = {name: getattr(_builtins, name) for name in SAFE}
safe_builtins["__import__"] = _guarded_import
safe_builtins["__build_class__"] = _builtins.__build_class__

tools = _Tools(request.get("http_nodes", []), request.get("http_script", [{"status": 200, "json": {}}]))
namespace = {
    "__builtins__": safe_builtins,
    "__name__": "workflow_logic",
    "EventLog": EventLog,
    "Evidence": Evidence,
    "tools": tools,
}

results = []
try:
    exec(compile(request["code"], "<generated>", "exec"), namespace)
    main = namespace["main"]
except Exception as error:
    print(json.dumps({"load_error": "%s: %s" % (type(error).__name__, error)}))
    sys.exit(0)

for raw in request["events"]:
    try:
        returned = main(MetadataObject(raw))
        if returned is None:
            results.append({"returned": None})
        elif isinstance(returned, EventLog):
            results.append({"returned": {"payload": json.loads(json.dumps(returned["payload"])), "evidence": returned["evidence"]}})
        else:
            results.append({"error": "main returned %s, expected None or EventLog" % type(returned).__name__})
    except Exception as error:
        results.append({"error": "%s: %s" % (type(error).__name__, error)})

print(json.dumps({"results": results, "http_calls": HTTP_CALLS, "logs": tools.logs.lines}))
