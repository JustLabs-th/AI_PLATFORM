# Dry-run harness for generated Workflow logic. Runs main(event) over
# synthetic events shaped exactly like the Edge runtime's and reports the first
# failure. MetadataObject/EventMetadata/EventLog/Evidence mirror
# edge-agent/python_metadata_filter.go (metadataPrelude); the tools stubs mirror
# the call signatures of edge-agent/python_tools/tools.py.
#
# The code under test only ever sees its own namespace: restricted builtins, an
# allowlisted __import__, and no access to sys or this module's globals. The
# result line carries a nonce so the code cannot forge a verdict.
import base64
import builtins as _builtins
import contextlib
import io
import json
import sys
import time
import traceback

_request = json.loads(sys.stdin.read())
_out = sys.stdout


def _report(result):
    result["nonce"] = _request["nonce"]
    _out.write(json.dumps(result) + "\n")
    _out.flush()
    sys.exit(0)


_allowed = set(_request.get("allowed_imports", []))
_missing = set()
for _name in sorted(_allowed):
    try:
        __import__(_name)
    except Exception:
        _missing.add(_name)

try:
    import resource

    for _limit, _value in (("RLIMIT_CPU", 5), ("RLIMIT_AS", 1 << 29), ("RLIMIT_FSIZE", 0)):
        if hasattr(resource, _limit):
            try:
                resource.setrlimit(getattr(resource, _limit), (_value, _value))
            except (ValueError, OSError):
                pass
except ImportError:
    pass


class _NotInstalled(Exception):
    pass


_real_import = _builtins.__import__


def _guarded_import(name, globals=None, locals=None, fromlist=(), level=0):
    root = name.split(".")[0]
    if level != 0 or root not in _allowed:
        raise ImportError("import of %r is not allowed in Workflow logic" % name)
    if root in _missing:
        raise _NotInstalled(root)
    return _real_import(name, globals, locals, fromlist, level)


def _metadata_value(value):
    if isinstance(value, dict):
        return MetadataObject(value)
    if isinstance(value, list):
        return [_metadata_value(item) for item in value]
    return value


class MetadataObject(dict):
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
    def __getattr__(self, name):
        if name == "measurements" and name not in self:
            return None
        return MetadataObject.__getattr__(self, name)


class EventLog(dict):
    def __init__(self, payload, evidence=None, event_type=None):
        super().__init__(payload=payload, evidence=evidence)


class Evidence(dict):
    def __init__(self, snapshot=False, object_crop=False, video_before_sec=0, video_after_sec=0):
        super().__init__(
            snapshot=bool(snapshot),
            object_crop=bool(object_crop),
            video_before_sec=max(0, min(int(video_before_sec), 30)),
            video_after_sec=max(0, min(int(video_after_sec), 30)),
        )


_connected = {kind: set(keys) for kind, keys in _request.get("tools", {}).items()}


def _node(kind, key):
    if key not in _connected.get(kind, set()):
        raise ValueError("%r is not a %s node of this Workflow" % (key, kind))


class _Response:
    status_code = 200
    text = ""
    content = b""
    headers = {}

    def json(self):
        return {}

    def raise_for_status(self):
        return None


class _Variables:
    def __init__(self):
        self._store = {}

    def get(self, tool_key, name, default=None):
        _node("variables", tool_key)
        return self._store.get(name, default)

    def set(self, tool_key, name, value):
        _node("variables", tool_key)
        self._store[name] = value

    def exists(self, tool_key, name):
        _node("variables", tool_key)
        return name in self._store


class _HTTP:
    def get(self, tool_key, path, **kwargs):
        _node("http", tool_key)
        return _Response()

    def post(self, tool_key, path, json_data=None, **kwargs):
        _node("http", tool_key)
        if json_data is None and "json" in kwargs:
            json_data = kwargs.pop("json")
        json.dumps(json_data)
        return _Response()


class _MQTT:
    def publish(self, tool_key, topic, payload, qos=0):
        _node("mqtt", tool_key)
        if isinstance(payload, (dict, list)):
            json.dumps(payload)


class _PLC:
    def read_words(self, tool_key, device, count=1):
        _node("plc", tool_key)
        return [0] * int(count)

    def read_bits(self, tool_key, device, count=1):
        _node("plc", tool_key)
        return [False] * int(count)

    def write_words(self, tool_key, device, values):
        _node("plc", tool_key)
        values = [int(value) for value in values]
        if any(value < 0 or value > 0xFFFF for value in values):
            raise ValueError("PLC word values must be unsigned 16-bit integers")

    def write_bits(self, tool_key, device, values):
        _node("plc", tool_key)
        [bool(value) for value in values]


class _Logs:
    def info(self, message, **kwargs):
        return None

    warning = info
    error = info


class _Tools:
    def __init__(self):
        self.variables = _Variables()
        self.http = _HTTP()
        self.mqtt = _MQTT()
        self.plc = _PLC()
        self.logs = _Logs()


def _describe(error):
    line = error.lineno if isinstance(error, SyntaxError) else None
    for frame in traceback.extract_tb(error.__traceback__):
        if frame.filename == "main.py":
            line = frame.lineno
    text = "%s: %s" % (type(error).__name__, str(error)[:300])
    if line:
        text += " (main.py line %d)" % line
    return text


_blocked = {
    "open", "exec", "eval", "compile", "input", "breakpoint", "getattr", "setattr", "delattr",
    "globals", "locals", "vars", "help", "exit", "quit", "memoryview",
}
_user_builtins = {key: value for key, value in _builtins.__dict__.items() if key not in _blocked}
_user_builtins["__import__"] = _guarded_import
_namespace = {
    "__builtins__": _user_builtins,
    "__name__": "__main__",
    "EventLog": EventLog,
    "Evidence": Evidence,
    "EventMetadata": EventMetadata,
    "MetadataObject": MetadataObject,
    "tools": _Tools(),
    # The Edge bootstrap imports these before main.py runs.
    "json": json,
    "time": time,
    "base64": base64,
}

try:
    with contextlib.redirect_stdout(io.StringIO()):
        exec(compile(_request["code"], "main.py", "exec"), _namespace)
except _NotInstalled as error:
    _report({"status": "skipped", "reason": "main.py imports %s, which is not installed on the validator" % error})
except BaseException as error:
    _report({"status": "failed", "stage": "load", "error": _describe(error)})

_main = _namespace.get("main")
if not callable(_main):
    _report({"status": "failed", "stage": "load", "error": "main.py must define callable main(event)"})

_emitted = 0
for _index, _item in enumerate(_request["events"]):
    _event = EventMetadata(_item["event"])
    try:
        with contextlib.redirect_stdout(io.StringIO()):
            _result = _main(_event)
        if _result is None:
            continue
        if not isinstance(_result, dict):
            raise TypeError("main(event) must return EventLog(...) or None, not %s" % type(_result).__name__)
        _evidence = _result.get("evidence")
        if _evidence is not None and not isinstance(_evidence, dict):
            raise TypeError("evidence must be Evidence(...) or None")
        json.dumps({"payload": _result.get("payload", _item["event"]), "evidence": _evidence})
        _emitted += 1
    except _NotInstalled as error:
        _report({"status": "skipped", "reason": "main.py imports %s, which is not installed on the validator" % error})
    except BaseException as error:
        _report({"status": "failed", "stage": "event", "index": _index, "kind": _item["kind"], "error": _describe(error)})

_report({"status": "passed", "events": len(_request["events"]), "emitted": _emitted})
