"""
TIANYAN - Workflow Runtime Tools Library
Python adapter implementing tools.camera, tools.http, tools.logs, tools.model,
tools.mqtt, tools.plc, tools.database, tools.storage, tools.timer, and tools.variables.
"""

import os
import sys
import time
import json
import base64
import urllib.error
import logging
import tempfile
import threading
import uuid
import re
import socket
import struct
import hashlib
from contextlib import contextmanager
from datetime import datetime
from typing import Any, Dict, List, Optional, Union

# ── Structured Logger ─────────────────────────────────────────────────────────

logger = logging.getLogger("tianyan.workflow.tools")
if not logger.handlers:
    # stdout is reserved for the metadata runner's NDJSON protocol.  Tool and
    # background health-check logs must never share that stream or they can
    # corrupt a response line while the Go bridge is decoding it.
    handler = logging.StreamHandler(sys.stderr)
    handler.setFormatter(logging.Formatter('[%(asctime)s] [%(levelname)s] %(message)s'))
    logger.addHandler(handler)
    logger.setLevel(logging.INFO)


# ── Global Tool Config Context ────────────────────────────────────────────────

_tool_configs: Dict[str, Dict[str, Any]] = {}
_variable_store: Dict[str, Any] = {}
_event_context: Dict[str, Any] = {}
_event_quota_lock = threading.Lock()
_EVENT_QUOTA_RESCAN_SECONDS = 2.0
_camera_captures: Dict[str, Any] = {}
_camera_capture_lock = threading.Lock()
_zone_track_state: Dict[str, Dict[str, Dict[int, Dict[str, Any]]]] = {}
_zone_frame_counters: Dict[str, int] = {}
_ZONE_TRACK_STALE_FRAMES = 30
_plc_clients: Dict[str, Any] = {}
_plc_clients_lock = threading.Lock()
_tool_health_state: Dict[str, Dict[str, Any]] = {}
_health_threads_started = set()


def _write_tool_health(kind: str, tool_key: str, success: bool, started: float, result: Any = None, error: Exception = None):
    now = datetime.utcnow().isoformat(timespec="milliseconds") + "Z"
    state_key = f"{kind}:{tool_key}"
    previous = _tool_health_state.get(state_key, {})
    status_code = int(getattr(result, "status_code", 0) or 0)
    healthy = success and (not status_code or 200 <= status_code < 400)
    state = {
        "tool_key": tool_key, "kind": kind, "status": "healthy" if healthy else "unreachable",
        "latency_ms": round((time.monotonic() - started) * 1000, 3), "http_status": status_code,
        "last_checked_at": now,
        "last_success_at": now if healthy else previous.get("last_success_at"),
        "consecutive_failures": 0 if healthy else int(previous.get("consecutive_failures", 0)) + 1,
        "last_error": None if healthy else (type(error).__name__ if error else f"http_{status_code}"),
    }
    _tool_health_state[state_key] = state
    root = os.environ.get("AI_TOOL_HEALTH_DIR")
    if not root:
        return
    os.makedirs(root, mode=0o700, exist_ok=True)
    name = hashlib.sha256(state_key.encode()).hexdigest() + ".json"
    target = os.path.join(root, name)
    fd, temp_path = tempfile.mkstemp(prefix=".health-", dir=root)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(state, handle, separators=(",", ":"))
        os.chmod(temp_path, 0o600)
        os.replace(temp_path, target)
    except Exception:
        try:
            os.unlink(temp_path)
        except FileNotFoundError:
            pass


def _health_call(kind: str, tool_key: str, call):
    started = time.monotonic()
    try:
        result = call()
        _write_tool_health(kind, tool_key, True, started, result=result)
        return result
    except Exception as error:
        _write_tool_health(kind, tool_key, False, started, error=error)
        raise

def set_tool_configs(configs: Dict[str, Dict[str, Any]]):
    global _tool_configs
    _tool_configs = configs or {}


def set_event_context(context: Dict[str, Any]):
    """Inject immutable deployment identity before Workflow code runs."""
    global _event_context
    _event_context = dict(context or {})


# ── Secret bindings ───────────────────────────────────────────────────────────
# A tool config may reference a deployment secret as ${KEY}. The Edge Agent
# passes the bound values in AI_WORKFLOW_SECRETS (base64 JSON) to this
# process only; they are substituted in memory and never logged or written.
# The pattern must stay identical to edge-agent/workflow_secrets.go and
# ai-service usecase/workflow/secret_bindings.go.

_SECRET_REFERENCE = re.compile(r"\$\{([A-Z0-9_]{1,128})\}")
_WORKFLOW_SECRETS_ENV = "AI_WORKFLOW_SECRETS"
_workflow_secrets: Optional[Dict[str, str]] = None


def _load_workflow_secrets() -> Dict[str, str]:
    """Read and remove the secrets variable once per process, so user code
    and its subprocesses do not inherit it through os.environ."""
    global _workflow_secrets
    if _workflow_secrets is None:
        raw = os.environ.pop(_WORKFLOW_SECRETS_ENV, "")
        secrets: Dict[str, str] = {}
        if raw:
            try:
                decoded = json.loads(base64.b64decode(raw).decode("utf-8"))
            except Exception:
                raise RuntimeError(f"{_WORKFLOW_SECRETS_ENV} is malformed") from None
            if not isinstance(decoded, dict):
                raise RuntimeError(f"{_WORKFLOW_SECRETS_ENV} is malformed")
            secrets = {str(key): str(value) for key, value in decoded.items()}
        _workflow_secrets = secrets
    return _workflow_secrets


def _resolve_secret_refs(value: Any, secrets: Dict[str, str], unresolved: set) -> Any:
    if isinstance(value, str):
        def substitute(match):
            key = match.group(1)
            if key in secrets:
                return secrets[key]
            unresolved.add(key)
            return match.group(0)
        return _SECRET_REFERENCE.sub(substitute, value)
    if isinstance(value, dict):
        return {key: _resolve_secret_refs(item, secrets, unresolved) for key, item in value.items()}
    if isinstance(value, list):
        return [_resolve_secret_refs(item, secrets, unresolved) for item in value]
    return value


def configure_workflow(definition: Dict[str, Any], context: Dict[str, Any]):
    """Bind published node configs and immutable deployment context in one call."""
    secrets = _load_workflow_secrets()
    unresolved: set = set()
    configs: Dict[str, Dict[str, Any]] = {}
    for node in (definition or {}).get("nodes", []):
        if not isinstance(node, dict) or node.get("type") == "python_main":
            continue
        data = node.get("data") or {}
        tool_key = data.get("tool_key")
        if not tool_key:
            continue
        config = _resolve_secret_refs(dict(data.get("config") or {}), secrets, unresolved)
        config["node_id"] = node.get("id")
        config["tool_type"] = data.get("toolType") or data.get("tool_type") or node.get("type")
        configs[tool_key] = config
    if unresolved:
        # The Edge Agent refuses to launch with unbound references; reaching
        # here means a local/test run. Name the keys only, never values.
        logger.warning(f"[configure_workflow] unresolved secret bindings: {', '.join(sorted(unresolved))}")
    set_tool_configs(configs)
    set_event_context(context)
    for tool_key, config in configs.items():
        kind = str(config.get("tool_type", "")).lower()
        state_key = f"{kind}:{tool_key}"
        if state_key in _health_threads_started:
            continue
        if kind == "http" and config.get("health_check_path"):
            _health_threads_started.add(state_key)
            threading.Thread(target=_http_health_loop, args=(tool_key,), daemon=True).start()
        elif kind == "plc" and config.get("health_check_device"):
            _health_threads_started.add(state_key)
            threading.Thread(target=_plc_health_loop, args=(tool_key,), daemon=True).start()


def _http_health_loop(tool_key: str):
    while True:
        cfg = _tool_configs.get(tool_key, {})
        try:
            http.get(tool_key, str(cfg.get("health_check_path", "/health")))
        except Exception:
            pass
        time.sleep(max(5, min(300, int(cfg.get("health_check_interval_sec", 30)))))


def _plc_health_loop(tool_key: str):
    while True:
        cfg = _tool_configs.get(tool_key, {})
        try:
            plc.read_words(tool_key, str(cfg.get("health_check_device", "D0")), 1)
        except Exception:
            pass
        time.sleep(max(5, min(300, int(cfg.get("health_check_interval_sec", 30)))))


# ── 1. Camera Tool ────────────────────────────────────────────────────────────

class CameraTool:
    def capture(self, tool_key: str) -> Any:
        cfg = _tool_configs.get(tool_key, {})
        rtsp_url = cfg.get("rtsp_url")
        if not isinstance(rtsp_url, str) or not rtsp_url.startswith("rtsp://"):
            raise RuntimeError(f"tools.camera.capture: camera {tool_key!r} has no resolved RTSP URL")
        try:
            import cv2
        except ImportError as exc:
            raise RuntimeError("tools.camera.capture: OpenCV is not installed") from exc

        with _camera_capture_lock:
            cap = _camera_captures.get(tool_key)
            if cap is None or not cap.isOpened():
                cap = cv2.VideoCapture(rtsp_url)
                _camera_captures[tool_key] = cap
            ret, frame = cap.read()
            if not ret or frame is None:
                cap.release()
                _camera_captures.pop(tool_key, None)
                raise RuntimeError(f"tools.camera.capture: failed to read camera {tool_key!r}")
            return frame

    def read(self, tool_key: str) -> Any:
        return self.capture(tool_key)

    def get_zones(self, tool_key: str) -> List[Dict[str, Any]]:
        cfg = _tool_configs.get(tool_key, {})
        return cfg.get("zones", [])

    def in_zone(self, tool_key: str, zone_name: str, x: float, y: float) -> bool:
        cfg = _tool_configs.get(tool_key, {})
        zones = cfg.get("zones", [])
        matched_zone = next((z for z in zones if z.get("name") == zone_name or z.get("id") == zone_name), None)
        if not matched_zone:
            logger.warning(f"[tools.camera.in_zone] Zone '{zone_name}' not found for camera {tool_key}")
            return False

        try:
            from shapely.geometry import Polygon, Point
            polygon_coords = matched_zone.get("polygon")
            if polygon_coords and isinstance(polygon_coords, list) and len(polygon_coords) >= 3:
                poly = Polygon(polygon_coords)
                return poly.contains(Point(x, y))
        except ImportError:
            pass
        return True

    def filter_by_zone(self, tool_key: str, zone_name: str, detections: Any) -> Any:
        cfg = _tool_configs.get(tool_key, {})
        zones = cfg.get("zones", [])
        matched_zone = next((z for z in zones if z.get("name") == zone_name or z.get("id") == zone_name), None)
        if not matched_zone:
            return detections

        try:
            from shapely.geometry import Polygon, Point
            polygon_coords = matched_zone.get("polygon")
            if polygon_coords and isinstance(polygon_coords, list) and len(polygon_coords) >= 3:
                poly = Polygon(polygon_coords)
                filtered = []
                if isinstance(detections, list):
                    for det in detections:
                        pt = Point(det.get("x", 0), det.get("y", 0)) if isinstance(det, dict) else Point(0, 0)
                        if poly.contains(pt):
                            filtered.append(det)
                    return filtered
        except ImportError:
            pass
        return detections

    def zone_entries(
        self,
        tool_key: str,
        zone_name: str,
        detections: Any,
        classes: Optional[List[str]] = None,
    ) -> List[Dict[str, Any]]:
        """Return detections only when a tracked object enters a zone.

        The test point is the bottom-center of the bounding box, which
        approximates where a vehicle touches the ground. An object emits once
        per visit and may emit again only after it exits and re-enters.
        """
        cfg = _tool_configs.get(tool_key, {})
        zones = cfg.get("zones", [])
        zone = next((z for z in zones if z.get("name") == zone_name or z.get("id") == zone_name), None)
        polygon = zone.get("polygon") if isinstance(zone, dict) else None
        if not isinstance(polygon, list) or len(polygon) < 3:
            raise RuntimeError(f"tools.camera.zone_entries: zone {zone_name!r} is not configured")
        allowed = {str(item).strip().casefold() for item in (classes or ["car"]) if str(item).strip()}
        state_key = f"{tool_key}:{zone.get('id') or zone_name}"
        frame = _zone_frame_counters.get(state_key, 0) + 1
        _zone_frame_counters[state_key] = frame
        by_track = _zone_track_state.setdefault(tool_key, {}).setdefault(state_key, {})
        entries: List[Dict[str, Any]] = []
        seen = set()
        for original in detections if isinstance(detections, list) else []:
            if not isinstance(original, dict) or str(original.get("label", "")).casefold() not in allowed:
                continue
            track_id = original.get("track_id")
            if track_id is None:
                raise RuntimeError("tools.camera.zone_entries requires Model tracking (track_id missing)")
            track_id = int(track_id)
            seen.add(track_id)
            point_x = float(original.get("x", 0.0))
            point_y = float(original.get("y", 0.0)) + float(original.get("height", 0.0)) / 2.0
            inside = _point_in_polygon(point_x, point_y, polygon)
            state = by_track.setdefault(track_id, {"inside": False, "last_seen": frame})
            was_inside = bool(state["inside"])
            state["inside"] = inside
            state["last_seen"] = frame
            if inside and not was_inside:
                entries.append({
                    **original,
                    "zone_id": zone.get("id") or zone_name,
                    "zone_name": zone.get("name") or zone_name,
                    "entered_at": datetime.utcnow().isoformat(timespec="milliseconds") + "Z",
                })
        for track_id in list(by_track):
            if track_id not in seen and frame - int(by_track[track_id]["last_seen"]) > _ZONE_TRACK_STALE_FRAMES:
                del by_track[track_id]
        return entries


def _point_in_polygon(x: float, y: float, polygon: List[List[float]]) -> bool:
    inside = False
    j = len(polygon) - 1
    for i in range(len(polygon)):
        xi, yi = float(polygon[i][0]), float(polygon[i][1])
        xj, yj = float(polygon[j][0]), float(polygon[j][1])
        if (yi > y) != (yj > y):
            crossing_x = (xj - xi) * (y - yi) / (yj - yi) + xi
            if x < crossing_x:
                inside = not inside
        j = i
    return inside


# ── 2. HTTP Tool ──────────────────────────────────────────────────────────────

_AUTH_HEADER = "header"
_AUTH_OAUTH2_CLIENT_CREDENTIALS = "oauth2_client_credentials"
_OAUTH_RENEW_MARGIN_SECONDS = 60.0
# After a failed token request, callers get the same error for this long
# instead of each hitting the (rate-limited) token endpoint again.
_OAUTH_FAILURE_COOLDOWN_SECONDS = 5.0


def _http_auth_type(tool_key: str, cfg: Dict[str, Any]) -> str:
    auth_type = str(cfg.get("auth_type") or _AUTH_HEADER)
    if auth_type not in (_AUTH_HEADER, _AUTH_OAUTH2_CLIENT_CREDENTIALS):
        raise ValueError(f"tools.http: tool {tool_key!r} has unsupported auth_type {auth_type!r}")
    return auth_type


def _urllib_open(tool_key: str, request: Any, timeout: Any, label: str):
    """Open a urllib request with the HTTP tool's TLS and proxy policy."""
    import urllib.request
    import ssl
    # Internal platform endpoints currently use a legacy RSA
    # certificate. Keep normal CA verification, but lower OpenSSL
    # security level only for this explicitly configured fallback
    # so Jetson's system OpenSSL can negotiate it.
    context = ssl.create_default_context()
    try:
        context.set_ciphers("DEFAULT:@SECLEVEL=0")
    except ssl.SSLError:
        pass
    # urllib does not understand CIDR entries in NO_PROXY.  Edge
    # to platform traffic must stay on the LAN, never traverse
    # the outbound proxy (which presents a different certificate).
    opener = urllib.request.build_opener(
        urllib.request.ProxyHandler({}),
        urllib.request.HTTPSHandler(context=context),
    )
    try:
        return opener.open(request, timeout=timeout)
    except Exception as error:
        # A certificate that will not verify is NOT retried without
        # verification by default: doing so silently turns every
        # POST — including to operator-configured external URLs —
        # into a MITM-open request, and the downgrade is invisible.
        # An operator who genuinely faces the platform's legacy
        # self-signed internal cert must opt in explicitly per Edge
        # with AI_HTTP_TOOL_ALLOW_INSECURE_TLS=1; even then it is
        # logged loudly on every use.
        if "CERTIFICATE_VERIFY_FAILED" not in str(error):
            raise
        if os.environ.get("AI_HTTP_TOOL_ALLOW_INSECURE_TLS", "").strip().lower() not in ("1", "true", "yes"):
            raise RuntimeError(
                f"[{label}] TLS certificate verification failed for {tool_key}: "
                f"{error}. Install the endpoint's CA on this Edge, or set "
                f"AI_HTTP_TOOL_ALLOW_INSECURE_TLS=1 to deliberately disable verification "
                f"for this Edge (unsafe — exposes this request to interception)."
            ) from error
        logger.warning(
            "[%s] SENDING WITHOUT TLS VERIFICATION to %s "
            "(AI_HTTP_TOOL_ALLOW_INSECURE_TLS is set) — this request can be intercepted",
            label, tool_key,
        )
        insecure = ssl._create_unverified_context()
        insecure_opener = urllib.request.build_opener(
            urllib.request.ProxyHandler({}),
            urllib.request.HTTPSHandler(context=insecure),
        )
        return insecure_opener.open(request, timeout=timeout)


def _post_token_form(tool_key: str, token_url: str, client_id: str, client_secret: str,
                     form: Dict[str, str], timeout: Any):
    """POST the client-credentials form with HTTP Basic auth. Returns
    (status, body). Raised errors carry only the tool key and error type:
    exception text can include request details."""
    try:
        import httpx
    except ImportError:
        httpx = None
    if httpx is not None:
        try:
            # Same client and environment proxy rules as the tool's own
            # httpx requests; httpx verifies TLS by default.
            response = httpx.post(token_url, data=form, auth=(client_id, client_secret),
                                  headers={"Accept": "application/json"}, timeout=timeout)
        except Exception as error:
            raise RuntimeError(
                f"tools.http: OAuth2 token request for {tool_key!r} failed: {type(error).__name__}") from None
        return int(response.status_code), response.content

    import urllib.parse
    import urllib.request
    basic = base64.b64encode(f"{client_id}:{client_secret}".encode("utf-8")).decode("ascii")
    request = urllib.request.Request(
        token_url,
        data=urllib.parse.urlencode(form).encode("utf-8"),
        headers={"Authorization": f"Basic {basic}", "Accept": "application/json",
                 "Content-Type": "application/x-www-form-urlencoded"},
        method="POST",
    )
    try:
        with _urllib_open(tool_key, request, timeout, "tools.http.oauth") as response:
            return int(getattr(response, "status", 200) or 200), response.read()
    except urllib.error.HTTPError as error:
        error.close()
        return int(error.code), b""
    except RuntimeError as error:
        if "TLS certificate verification failed" in str(error):
            raise
        raise RuntimeError(
            f"tools.http: OAuth2 token request for {tool_key!r} failed: {type(error).__name__}") from None
    except Exception as error:
        raise RuntimeError(
            f"tools.http: OAuth2 token request for {tool_key!r} failed: {type(error).__name__}") from None


def _request_oauth_token(tool_key: str, cfg: Dict[str, Any]):
    """Fetch one client-credentials access token. Returns (token, expires_in)."""
    token_url = str(cfg.get("oauth_token_url") or "").strip()
    client_id = str(cfg.get("oauth_client_id") or "").strip()
    client_secret = str(cfg.get("oauth_client_secret") or "")
    audience = str(cfg.get("oauth_audience") or "").strip()
    missing = [name for name, value in (("oauth_token_url", token_url), ("oauth_client_id", client_id),
                                        ("oauth_client_secret", client_secret)) if not value]
    if missing:
        raise RuntimeError(f"tools.http: tool {tool_key!r} uses oauth2_client_credentials but has no {', '.join(missing)}")
    for name, value in (("oauth_token_url", token_url), ("oauth_client_id", client_id),
                        ("oauth_client_secret", client_secret)):
        if _SECRET_REFERENCE.search(value):
            raise RuntimeError(
                f"tools.http: {name} for tool {tool_key!r} is an unresolved secret binding; "
                f"deploy it with that secret binding")
    form = {"grant_type": "client_credentials"}
    if audience:
        form["audience"] = audience
    status, body = _post_token_form(tool_key, token_url, client_id, client_secret, form,
                                    cfg.get("timeout_seconds", 30))
    if not 200 <= status < 300:
        raise RuntimeError(f"tools.http: OAuth2 token request for {tool_key!r} failed with HTTP {status}")
    try:
        payload = json.loads(body)
    except (TypeError, ValueError):
        payload = None
    token = payload.get("access_token") if isinstance(payload, dict) else None
    expires_in = payload.get("expires_in") if isinstance(payload, dict) else None
    token_type = str(payload.get("token_type") or "Bearer") if isinstance(payload, dict) else ""
    if not isinstance(token, str) or not token:
        raise RuntimeError(f"tools.http: OAuth2 token response for {tool_key!r} has no access_token")
    if token_type.lower() != "bearer":
        raise RuntimeError(f"tools.http: OAuth2 token response for {tool_key!r} has unsupported token_type {token_type!r}")
    if isinstance(expires_in, bool) or not isinstance(expires_in, (int, float)) or expires_in <= 0:
        raise RuntimeError(f"tools.http: OAuth2 token response for {tool_key!r} has no valid expires_in")
    return token, float(expires_in)


class _OAuthTokenCache:
    """In-memory, per-process, per-tool_key client-credentials tokens.

    Renewal is single-flight: a per-tool lock is held across the token request,
    so concurrent callers (Workflow code and the health-check thread) wait for
    one request and share its result. Tokens are never logged or persisted.
    """

    def __init__(self, clock=time.monotonic):
        self._clock = clock
        self._lock = threading.Lock()
        self._entries: Dict[str, Dict[str, Any]] = {}

    def _entry(self, tool_key: str, cfg: Dict[str, Any]) -> Dict[str, Any]:
        fingerprint = tuple(str(cfg.get(key) or "") for key in (
            "oauth_token_url", "oauth_client_id", "oauth_client_secret", "oauth_audience"))
        with self._lock:
            entry = self._entries.get(tool_key)
            if entry is None or entry["fingerprint"] != fingerprint:
                entry = {"fingerprint": fingerprint, "lock": threading.Lock(), "token": None,
                         "renew_at": 0.0, "failed_until": 0.0, "failure": ""}
                self._entries[tool_key] = entry
            return entry

    def token(self, tool_key: str, cfg: Dict[str, Any]) -> str:
        entry = self._entry(tool_key, cfg)
        with entry["lock"]:
            now = self._clock()
            if entry["token"] and now < entry["renew_at"]:
                return entry["token"]
            if now < entry["failed_until"]:
                raise RuntimeError(entry["failure"])
            try:
                token, expires_in = _request_oauth_token(tool_key, cfg)
            except Exception as error:
                entry["token"] = None
                entry["failed_until"] = self._clock() + _OAUTH_FAILURE_COOLDOWN_SECONDS
                entry["failure"] = str(error)
                raise
            margin = min(_OAUTH_RENEW_MARGIN_SECONDS, expires_in / 2.0)
            entry.update(token=token, renew_at=self._clock() + expires_in - margin,
                         failed_until=0.0, failure="")
            return token

    def invalidate(self, tool_key: str, rejected_token: str):
        """Drop rejected_token so the next call renews. A token already
        replaced by a concurrent caller is left alone (one renewal, not N)."""
        with self._lock:
            entry = self._entries.get(tool_key)
        if entry is None:
            return
        with entry["lock"]:
            if entry["token"] == rejected_token:
                entry["token"] = None


_oauth_tokens = _OAuthTokenCache()


class HTTPResponse(bytes):
    """What tools.http returns when httpx is not installed (the Edge's system
    Python running DeepStream metadata logic has none).

    It is the raw body as before (a bytes subclass, so callers that decode or
    compare bytes keep working) plus the httpx-style fields the Logic Generator
    and its dry-run promise: status_code, headers, content, text, json() and
    raise_for_status(). Like httpx, an HTTP error status is returned, not raised.
    """

    def __new__(cls, body: bytes, status_code: int, headers: Any = None):
        response = super().__new__(cls, body or b"")
        response.status_code = int(status_code)
        response.headers = dict(headers.items()) if headers is not None else {}
        return response

    @property
    def content(self) -> bytes:
        return bytes(self)

    @property
    def text(self) -> str:
        return bytes(self).decode("utf-8", errors="replace")

    def json(self) -> Any:
        return json.loads(bytes(self).decode("utf-8"))

    def raise_for_status(self):
        if self.status_code >= 400:
            raise RuntimeError(f"HTTP {self.status_code}")


def _urllib_response(open_response) -> HTTPResponse:
    """Run a urllib open() and wrap the result, turning HTTP error statuses
    into a response instead of an exception (network/TLS errors still raise)."""
    try:
        with open_response() as response:
            return HTTPResponse(response.read(), getattr(response, "status", 200) or 200,
                                getattr(response, "headers", None))
    except urllib.error.HTTPError as error:
        try:
            body = error.read() or b""
        finally:
            error.close()
        return HTTPResponse(body, error.code, error.headers)


def _send_with_auth(tool_key: str, cfg: Dict[str, Any], headers: Dict[str, Any], send):
    """Apply the tool's auth to headers and call send(headers).

    header mode keeps the original behaviour: auth_header, when set, is the
    Authorization header. oauth2_client_credentials sends the cached bearer
    token and, on HTTP 401 only, renews it and retries exactly once; the
    second response (or error) is returned as-is.
    """
    if _http_auth_type(tool_key, cfg) == _AUTH_HEADER:
        if cfg.get("auth_header"):
            headers["Authorization"] = cfg.get("auth_header")
        return send(headers)

    def attempt(token: str):
        return send({**headers, "Authorization": f"Bearer {token}"})

    token = _oauth_tokens.token(tool_key, cfg)
    try:
        result = attempt(token)
        if getattr(result, "status_code", None) != 401:
            return result
    except urllib.error.HTTPError as error:
        if error.code != 401:
            raise
        error.close()
    _oauth_tokens.invalidate(tool_key, token)
    logger.info(f"[tools.http] {tool_key}: access token rejected (401); renewing once")
    return attempt(_oauth_tokens.token(tool_key, cfg))


class HTTPTool:
    def get(self, tool_key: str, path: str, **kwargs) -> Any:
        cfg = _tool_configs.get(tool_key, {})
        base_url = cfg.get("base_url", "").rstrip("/")
        url = f"{base_url}/{path.lstrip('/')}" if base_url else path
        timeout = cfg.get("timeout_seconds", 30)
        logger.info(f"[tools.http.get] GET via {tool_key} (timeout={timeout}s)")

        try:
            import httpx
            headers = kwargs.pop("headers", {})
            return _health_call("http", tool_key, lambda: _send_with_auth(
                tool_key, cfg, headers, lambda h: httpx.get(url, headers=h, timeout=timeout, **kwargs)))
        except ImportError:
            import urllib.request
            if _http_auth_type(tool_key, cfg) == _AUTH_OAUTH2_CLIENT_CREDENTIALS:
                headers = dict(kwargs.get("headers") or {})
                return _health_call("http", tool_key, lambda: _send_with_auth(
                    tool_key, cfg, headers,
                    lambda h: _urllib_response(lambda: urllib.request.urlopen(
                        urllib.request.Request(url, headers=h), timeout=timeout))))
            req = urllib.request.Request(url, headers=kwargs.get("headers", {}))
            return _health_call("http", tool_key, lambda: _urllib_response(
                lambda: urllib.request.urlopen(req, timeout=timeout)))

    def post(self, tool_key: str, path: str, json_data: Any = None, **kwargs) -> Any:
        cfg = _tool_configs.get(tool_key, {})
        base_url = cfg.get("base_url", "").rstrip("/")
        url = f"{base_url}/{path.lstrip('/')}" if base_url else path
        timeout = cfg.get("timeout_seconds", 30)
        logger.info(f"[tools.http.post] POST via {tool_key}")

        try:
            # The generator commonly uses json=...; normalize that alias while
            # keeping json_data as the stable tool API.
            if json_data is None and "json" in kwargs:
                json_data = kwargs.pop("json")
            headers = dict(kwargs.pop("headers", {}) or {})
            try:
                import httpx
                return _health_call("http", tool_key, lambda: _send_with_auth(
                    tool_key, cfg, headers,
                    lambda h: httpx.post(url, json=json_data, headers=h, timeout=timeout, **kwargs)))
            except ImportError:
                import urllib.request
                body = json.dumps(json_data).encode("utf-8") if json_data is not None else None

                def send(h):
                    request = urllib.request.Request(url, data=body, headers={
                        **h, "Content-Type": "application/json"}, method="POST")
                    return _urllib_response(lambda: _urllib_open(tool_key, request, timeout, "tools.http.post"))

                return _health_call("http", tool_key, lambda: _send_with_auth(tool_key, cfg, headers, send))
        except Exception as e:
            logger.error(f"[tools.http.post] Request failed: {e}")
            raise


# ── 3. Logs Tool ──────────────────────────────────────────────────────────────

class LogsTool:
    def info(self, message: str, **kwargs):
        payload = {"message": message, "metadata": kwargs, "timestamp": datetime.utcnow().isoformat()}
        logger.info(json.dumps(payload))

    def warning(self, message: str, **kwargs):
        payload = {"message": message, "metadata": kwargs, "timestamp": datetime.utcnow().isoformat()}
        logger.warning(json.dumps(payload))

    def error(self, message: str, **kwargs):
        payload = {"message": message, "metadata": kwargs, "timestamp": datetime.utcnow().isoformat()}
        logger.error(json.dumps(payload))

    def debug(self, message: str, **kwargs):
        payload = {"message": message, "metadata": kwargs, "timestamp": datetime.utcnow().isoformat()}
        logger.debug(json.dumps(payload))


# ── 4. AI Model Tool ──────────────────────────────────────────────────────────

_model_cache: Dict[str, Any] = {}


def _normalize_detections(results: Any) -> List[Dict[str, Any]]:
    """Flatten ultralytics' raw Results into the platform's canonical
    detection shape: {label, confidence, x, y, width, height}, all bbox
    fields YOLO-center-convention normalized 0-1 relative to the source
    image. Must match ai-worker's predict.py (bounding_box_normalized) so a
    detection produced here is interchangeable with one produced by the
    training/prediction worker — and x/y flat on each detection (not nested
    under a "bbox" key) so tools.camera.filter_by_zone/in_zone, which reads
    det.get("x")/det.get("y") directly, works on this output unmodified.
    """
    if not results:
        return []
    first = results[0]
    boxes = getattr(first, "boxes", None)
    if boxes is None or len(boxes) == 0:
        return []
    orig_h, orig_w = first.orig_shape
    names = first.names
    # boxes.id is only populated by model.track() (persistent per-object ID
    # across frames via ByteTrack/BoT-SORT); plain model.predict() leaves it
    # None. Omit "track_id" entirely rather than emitting a null/placeholder
    # one when tracking isn't enabled.
    track_ids = getattr(boxes, "id", None)
    detections: List[Dict[str, Any]] = []
    for i in range(len(boxes)):
        xyxy = boxes.xyxy[i].cpu().numpy()
        x1, y1, x2, y2 = float(xyxy[0]), float(xyxy[1]), float(xyxy[2]), float(xyxy[3])
        cls = int(boxes.cls[i].cpu().numpy())
        conf = float(boxes.conf[i].cpu().numpy())
        det = {
            "label": str(names.get(cls, cls)) if isinstance(names, dict) else str(names[cls]),
            "confidence": round(conf, 6),
            "x": round((x1 + x2) / 2 / orig_w, 6),
            "y": round((y1 + y2) / 2 / orig_h, 6),
            "width": round((x2 - x1) / orig_w, 6),
            "height": round((y2 - y1) / orig_h, 6),
        }
        if track_ids is not None:
            det["track_id"] = int(track_ids[i].cpu().numpy())
        detections.append(det)
    return detections


# Per-tool_key, per-track_id stability state: {tool_key: {track_id: {"hits",
# "conf_history", "last_frame"}}}. Only meaningful when track=True, since
# stability filtering/smoothing correlates detections by track_id across
# calls. A track's state is dropped once it hasn't appeared for
# _TRACK_STATE_STALE_FRAMES calls (ByteTrack itself may have already retired
# it, or reassigned a new id after a gap) — otherwise a long-running
# deployment with objects constantly entering/leaving frame would leak state
# for every track_id ever seen.
_track_state: Dict[str, Dict[int, Dict[str, Any]]] = {}
_frame_counters: Dict[str, int] = {}
_TRACK_STATE_STALE_FRAMES = 30


def _apply_track_stability(
    tool_key: str,
    detections: List[Dict[str, Any]],
    min_track_frames: int,
    smoothing_window: int,
) -> List[Dict[str, Any]]:
    """Filters/smooths track-carrying detections using per-track_id history.

    min_track_frames: a track must have appeared this many consecutive calls
    (including this one) before its detections are kept — suppresses
    single-frame flicker/false-positives that never form a real track.
    smoothing_window: "confidence" is replaced with the mean of the last N
    raw confidences seen for that track_id — smooths per-frame confidence
    jitter without changing which detections pass min_track_frames.
    Detections with no "track_id" (tracking off, or this frame's box wasn't
    assigned one) pass through unchanged — this filter only ever applies to
    tracked detections.
    """
    frame = _frame_counters.get(tool_key, 0) + 1
    _frame_counters[tool_key] = frame
    state_by_track = _track_state.setdefault(tool_key, {})

    kept: List[Dict[str, Any]] = []
    seen_this_frame = set()
    for det in detections:
        track_id = det.get("track_id")
        if track_id is None:
            kept.append(det)
            continue
        seen_this_frame.add(track_id)
        state = state_by_track.setdefault(track_id, {"hits": 0, "conf_history": []})
        state["hits"] += 1
        state["last_frame"] = frame
        state["conf_history"].append(det["confidence"])
        if smoothing_window > 1:
            state["conf_history"] = state["conf_history"][-smoothing_window:]
            det = {**det, "confidence": round(sum(state["conf_history"]) / len(state["conf_history"]), 6)}
        if state["hits"] >= min_track_frames:
            kept.append(det)

    # Prune stale tracks (not seen this frame, and idle past the threshold)
    # so memory doesn't grow unbounded over a long-running deployment.
    for track_id in list(state_by_track.keys()):
        if track_id in seen_this_frame:
            continue
        if frame - state_by_track[track_id]["last_frame"] > _TRACK_STATE_STALE_FRAMES:
            del state_by_track[track_id]

    return kept


class ModelTool:
    def predict(self, tool_key: str, image: Any, confidence: Optional[float] = None) -> Any:
        cfg = _tool_configs.get(tool_key, {})
        conf_thresh = confidence if confidence is not None else cfg.get("confidence", 0.5)
        iou_thresh = cfg.get("iou", 0.45)
        max_det = cfg.get("max_det", 300)
        track = bool(cfg.get("track", False))
        min_track_frames = max(1, int(cfg.get("min_track_frames", 1)))
        smoothing_window = max(1, int(cfg.get("confidence_smoothing_window", 1)))
        model_key = cfg.get("model_key", "default_model")
        logger.info(
            f"[tools.model.predict] Running inference (model={model_key}, conf={conf_thresh}, "
            f"iou={iou_thresh}, max_det={max_det}, track={track})"
        )

        # An explicit model_key (set by the author, or injected by
        # edge-agent's injectModelKeyIfUnset from the deployment's bound
        # model) that doesn't resolve to a real file on disk is a genuine
        # deployment/config error — silently substituting a completely
        # different bundled model would produce plausible-looking but wrong
        # detections with no indication anything was wrong. Only the
        # never-configured sentinel ("default_model", nothing ever set it)
        # gets the small bundled model as a deliberate, logged, zero-config
        # default for authoring/testing without a real project model.
        if model_key == "default_model":
            resolved_model_key = "yolov8n.pt"
            logger.warning(
                f"[tools.model.predict] tool_key={tool_key} has no model_key configured — "
                "using the bundled yolov8n.pt for authoring/testing. Bind a model version at "
                "deploy time (or set a fixed model_key) before relying on real detections."
            )
        elif not os.path.exists(model_key):
            raise RuntimeError(
                f"tools.model.predict: model_key {model_key!r} for tool_key={tool_key!r} "
                "does not exist on disk. If this deployment has a bound model, check the "
                "model download step; if model_key is a fixed value, verify the path."
            )
        else:
            resolved_model_key = model_key

        from ultralytics import YOLO  # raises ImportError loudly if missing, not swallowed

        model = _model_cache.get(resolved_model_key)
        if model is None:
            # Reloading weights from disk on every predict() call was the
            # previous behavior — expensive and pointless since a tool_key's
            # bound model never changes mid-run. Cache by resolved path.
            model = YOLO(resolved_model_key)
            _model_cache[resolved_model_key] = model

        # No device= override here — ultralytics auto-selects CUDA when
        # available and falls back to CPU on its own; a hardcoded device
        # (this used to always pass device=0 for "auto") broke on any Edge
        # without a GPU at index 0.
        if track:
            # persist=True keeps the tracker state alive on this cached
            # model instance across calls, so the same tool_key's frames
            # form one continuous track rather than restarting IDs every call.
            results = model.track(image, conf=conf_thresh, iou=iou_thresh, max_det=max_det, persist=True)
        else:
            results = model.predict(image, conf=conf_thresh, iou=iou_thresh, max_det=max_det)
        detections = _normalize_detections(results)
        if track and (min_track_frames > 1 or smoothing_window > 1):
            detections = _apply_track_stability(tool_key, detections, min_track_frames, smoothing_window)
        return {
            "model_key": resolved_model_key,
            "confidence_threshold": conf_thresh,
            "detections": detections,
        }


# ── 5. MQTT Tool ──────────────────────────────────────────────────────────────

class MQTTTool:
    def publish(self, tool_key: str, topic: str, payload: Any, qos: int = 0):
        cfg = _tool_configs.get(tool_key, {})
        broker = cfg.get("broker_url", "localhost")
        port = cfg.get("port", 1883)
        full_topic = f"{cfg.get('topic', '').rstrip('/')}/{topic.lstrip('/')}" if cfg.get("topic") else topic
        logger.info(f"[tools.mqtt.publish] Publish to {broker}:{port} topic={full_topic}")

        try:
            import paho.mqtt.publish as publish
            auth = None
            if cfg.get("username"):
                auth = {"username": cfg["username"], "password": cfg.get("password", "")}
            payload_bytes = json.dumps(payload) if isinstance(payload, (dict, list)) else str(payload)
            publish.single(full_topic, payload=payload_bytes, hostname=broker, port=port, qos=qos, auth=auth)
        except Exception as e:
            logger.error(f"[tools.mqtt.publish] Failed to publish message: {e}")

    def subscribe(self, tool_key: str, topic: str) -> Any:
        cfg = _tool_configs.get(tool_key, {})
        logger.info(f"[tools.mqtt.subscribe] Subscribe to topic={topic} via {tool_key}")
        return {"topic": topic, "payload": None, "timestamp": time.time()}


# ── 6. Database Tool ──────────────────────────────────────────────────────────

class DatabaseTool:
    def query(self, tool_key: str, sql: str, params: Optional[List[Any]] = None) -> List[Dict[str, Any]]:
        cfg = _tool_configs.get(tool_key, {})
        conn_str = cfg.get("connection_string")
        logger.info(f"[tools.database.query] Executing SQL query on {tool_key}")

        if not conn_str:
            logger.warning("[tools.database.query] No connection string configured")
            return []

        try:
            import psycopg2
            import psycopg2.extras
            with psycopg2.connect(conn_str) as conn:
                with conn.cursor(cursor_factory=psycopg2.extras.RealDictCursor) as cur:
                    cur.execute(sql, params or [])
                    return [dict(row) for row in cur.fetchall()]
        except Exception as e:
            logger.error(f"[tools.database.query] Query error: {e}")
            raise

    def execute(self, tool_key: str, sql: str, params: Optional[List[Any]] = None) -> int:
        cfg = _tool_configs.get(tool_key, {})
        conn_str = cfg.get("connection_string")
        logger.info(f"[tools.database.execute] Executing SQL statement on {tool_key}")

        if not conn_str:
            return 0

        try:
            import psycopg2
            with psycopg2.connect(conn_str) as conn:
                with conn.cursor() as cur:
                    cur.execute(sql, params or [])
                    conn.commit()
                    return cur.rowcount
        except Exception as e:
            logger.error(f"[tools.database.execute] Execution error: {e}")
            raise


# ── 7. Storage Tool ───────────────────────────────────────────────────────────

class StorageTool:
    def upload(self, tool_key: str, key: str, data: bytes, content_type: Optional[str] = None) -> str:
        cfg = _tool_configs.get(tool_key, {})
        bucket = cfg.get("bucket", "default-bucket")
        logger.info(f"[tools.storage.upload] Uploading {key} to bucket={bucket}")

        try:
            import boto3
            s3 = boto3.client("s3", endpoint_url=cfg.get("endpoint_url"))
            extra_args = {}
            if content_type:
                extra_args["ContentType"] = content_type
            s3.put_object(Bucket=bucket, Key=key, Body=data, **extra_args)
            return f"s3://{bucket}/{key}"
        except Exception as e:
            logger.warning(f"[tools.storage.upload] S3 upload fallback: {e}")
            return f"file://local/{bucket}/{key}"

    def download(self, tool_key: str, key: str) -> bytes:
        cfg = _tool_configs.get(tool_key, {})
        bucket = cfg.get("bucket", "default-bucket")
        logger.info(f"[tools.storage.download] Downloading {key} from bucket={bucket}")

        try:
            import boto3
            s3 = boto3.client("s3", endpoint_url=cfg.get("endpoint_url"))
            response = s3.get_object(Bucket=bucket, Key=key)
            return response["Body"].read()
        except Exception as e:
            logger.error(f"[tools.storage.download] Download error: {e}")
            return b""


# ── 8. Timer Tool ─────────────────────────────────────────────────────────────

class TimerTool:
    def sleep(self, tool_key: str, seconds: float):
        logger.info(f"[tools.timer.sleep] Sleeping for {seconds} seconds")
        time.sleep(max(0.0, float(seconds)))

    def now(self, tool_key: str) -> datetime:
        return datetime.utcnow()


# ── 9. Variables Tool ─────────────────────────────────────────────────────────

_MC_DEVICE_CODES = {"SM": 0x91, "SD": 0xA9, "X": 0x9C, "Y": 0x9D, "M": 0x90,
                    "L": 0x92, "F": 0x93, "V": 0x94, "B": 0xA0, "D": 0xA8,
                    "W": 0xB4, "R": 0xAF, "ZR": 0xB0}
_MC_HEX_DEVICES = {"X", "Y", "B", "W"}


def _parse_mc_device(value: str):
    match = re.fullmatch(r"(ZR|SM|SD|X|Y|M|L|F|V|B|D|W|R)([0-9A-Fa-f]+)", str(value).strip(), re.IGNORECASE)
    if not match:
        raise ValueError(f"invalid Mitsubishi device {value!r}; expected D100, M10, X1A, etc.")
    name = match.group(1).upper()
    if name not in _MC_DEVICE_CODES:
        raise ValueError(f"unsupported Mitsubishi device type {name!r}")
    try:
        address = int(match.group(2), 16 if name in _MC_HEX_DEVICES else 10)
    except ValueError as exc:
        raise ValueError(f"invalid {name} address {match.group(2)!r}") from exc
    if address < 0 or address > 0xFFFFFF:
        raise ValueError("Mitsubishi device address is outside the 3E-frame range")
    return name, address, _MC_DEVICE_CODES[name]


def _parse_mc_ranges(value: Any):
    ranges = []
    for item in str(value or "").split(","):
        item = item.strip()
        if not item:
            continue
        parts = item.split("-", 1)
        start_name, start, _ = _parse_mc_device(parts[0])
        end_name, end, _ = _parse_mc_device(parts[1] if len(parts) == 2 else parts[0])
        if start_name != end_name or end < start:
            raise ValueError(f"invalid PLC allowlist range {item!r}")
        ranges.append((start_name, start, end))
    return ranges


def _require_mc_range(cfg: Dict[str, Any], device: str, count: int, write: bool):
    name, start, code = _parse_mc_device(device)
    count = int(count)
    if count < 1 or count > 960:
        raise ValueError("PLC point count must be between 1 and 960")
    end = start + count - 1
    field = "allowed_write_ranges" if write else "allowed_read_ranges"
    allowed = _parse_mc_ranges(cfg.get(field))
    if not any(n == name and start >= low and end <= high for n, low, high in allowed):
        raise PermissionError(f"PLC access {device}..{name}{end} is outside {field}")
    return start, code, count


class _MC3EClient:
    def __init__(self, cfg: Dict[str, Any], tool_key: str = "plc"):
        self.cfg, self.tool_key, self.sock, self.lock = cfg, tool_key, None, threading.Lock()

    def close(self):
        sock, self.sock = self.sock, None
        if sock is not None:
            try:
                sock.close()
            except OSError:
                pass

    def _connect(self):
        if self.sock is None:
            timeout = max(0.1, min(10.0, float(self.cfg.get("timeout_ms", 1000)) / 1000.0))
            self.sock = socket.create_connection((str(self.cfg["host"]), int(self.cfg.get("port", 5000))), timeout)
            self.sock.settimeout(timeout)

    def _recv_exact(self, size: int) -> bytes:
        chunks = []
        while size:
            chunk = self.sock.recv(size)
            if not chunk:
                raise ConnectionError("PLC closed the MC Protocol connection")
            chunks.append(chunk)
            size -= len(chunk)
        return b"".join(chunks)

    def _exchange_once(self, command: int, subcommand: int, payload: bytes) -> bytes:
        self._connect()
        body = struct.pack("<HHH", int(self.cfg.get("monitoring_timer", 4)), command, subcommand) + payload
        header = struct.pack("<HBBHBH", 0x5000, int(self.cfg.get("network_no", 0)),
                             int(self.cfg.get("pc_no", 0xFF)), int(self.cfg.get("module_io", 0x03FF)),
                             int(self.cfg.get("station_no", 0)), len(body))
        self.sock.sendall(header + body)
        response_header = self._recv_exact(9)
        subheader, _, _, _, _, length = struct.unpack("<HBBHBH", response_header)
        if subheader != 0xD000 or length < 2:
            raise RuntimeError("invalid Mitsubishi MC Protocol 3E response")
        response = self._recv_exact(length)
        end_code = struct.unpack_from("<H", response)[0]
        if end_code:
            raise RuntimeError(f"Mitsubishi PLC returned MC end code 0x{end_code:04X}")
        return response[2:]

    def exchange(self, command: int, subcommand: int, payload: bytes) -> bytes:
        def perform():
            with self.lock:
                try:
                    return self._exchange_once(command, subcommand, payload)
                except (OSError, ConnectionError):
                    self.close()
                    return self._exchange_once(command, subcommand, payload)
        return _health_call("plc", self.tool_key, perform)


def _plc_client(tool_key: str):
    cfg = _tool_configs.get(tool_key, {})
    if cfg.get("protocol", "mc_3e_binary") != "mc_3e_binary":
        raise ValueError("only Mitsubishi MC Protocol 3E Binary is currently supported")
    if not cfg.get("host"):
        raise RuntimeError(f"PLC node {tool_key!r} has no host configured")
    fingerprint = (cfg.get("host"), int(cfg.get("port", 5000)), int(cfg.get("timeout_ms", 1000)))
    with _plc_clients_lock:
        entry = _plc_clients.get(tool_key)
        if entry is None or entry[0] != fingerprint:
            if entry is not None:
                entry[1].close()
            entry = (fingerprint, _MC3EClient(cfg, tool_key))
            _plc_clients[tool_key] = entry
        return cfg, entry[1]


class PLCTool:
    def read_words(self, tool_key: str, device: str, count: int = 1) -> List[int]:
        cfg, client = _plc_client(tool_key)
        address, code, count = _require_mc_range(cfg, device, count, False)
        payload = address.to_bytes(3, "little") + bytes([code]) + struct.pack("<H", count)
        data = client.exchange(0x0401, 0x0000, payload)
        if len(data) != count * 2:
            raise RuntimeError("Mitsubishi PLC returned an unexpected word count")
        return list(struct.unpack("<" + "H" * count, data))

    def write_words(self, tool_key: str, device: str, values: List[int]):
        cfg, client = _plc_client(tool_key)
        values = [int(value) for value in values]
        address, code, count = _require_mc_range(cfg, device, len(values), True)
        if any(value < 0 or value > 0xFFFF for value in values):
            raise ValueError("PLC word values must be unsigned 16-bit integers")
        payload = address.to_bytes(3, "little") + bytes([code]) + struct.pack("<H", count)
        client.exchange(0x1401, 0x0000, payload + struct.pack("<" + "H" * count, *values))

    def read_bits(self, tool_key: str, device: str, count: int = 1) -> List[bool]:
        cfg, client = _plc_client(tool_key)
        address, code, count = _require_mc_range(cfg, device, count, False)
        payload = address.to_bytes(3, "little") + bytes([code]) + struct.pack("<H", count)
        data = client.exchange(0x0401, 0x0001, payload)
        result = []
        for byte in data:
            result.extend([bool((byte >> 4) & 1), bool(byte & 1)])
        return result[:count]

    def write_bits(self, tool_key: str, device: str, values: List[bool]):
        cfg, client = _plc_client(tool_key)
        bits = [bool(value) for value in values]
        address, code, count = _require_mc_range(cfg, device, len(bits), True)
        encoded = bytearray()
        for index in range(0, count, 2):
            encoded.append((0x10 if bits[index] else 0) | (1 if index + 1 < count and bits[index + 1] else 0))
        payload = address.to_bytes(3, "little") + bytes([code]) + struct.pack("<H", count) + bytes(encoded)
        client.exchange(0x1401, 0x0001, payload)


class VariablesTool:
    def get(self, tool_key: str, name: str, default: Any = None) -> Any:
        global _variable_store
        return _variable_store.get(name, default)

    def set(self, tool_key: str, name: str, value: Any):
        global _variable_store
        _variable_store[name] = value
        logger.info(f"[tools.variables.set] Variable '{name}' updated")

    def exists(self, tool_key: str, name: str) -> bool:
        global _variable_store
        return name in _variable_store


# ── 10. Event Output Tool ─────────────────────────────────────────────────────

class EventTool:
    def emit(self, tool_key: str, payload: Dict[str, Any]) -> str:
        cfg = _tool_configs.get(tool_key, {})
        if not isinstance(payload, dict):
            raise TypeError("Event payload must be a dict")

        required_context = (
            "project_id", "workflow_version_id", "deployment_id", "edge_id",
        )
        missing = [key for key in required_context if not _event_context.get(key)]
        if missing:
            raise RuntimeError(f"Event context missing: {', '.join(missing)}")
        event_type = cfg.get("event_type")
        node_id = cfg.get("node_id") or _event_context.get("node_id")
        if not event_type or not node_id:
            raise RuntimeError("Published Event Tool config requires event_type and node_id")

        event_id = str(uuid.uuid4())
        envelope = {
            "envelope_version": 1,
            "event_id": event_id,
            "event_type": event_type,
            "occurred_at": datetime.utcnow().isoformat(timespec="milliseconds") + "Z",
            "project_id": _event_context["project_id"],
            "workflow_version_id": _event_context["workflow_version_id"],
            "deployment_id": _event_context["deployment_id"],
            "edge_id": _event_context["edge_id"],
            "schema_version": int(cfg.get("schema_version", 1)),
            "persistence_mode": cfg.get("persistence_mode", "none"),
            "source": {
                "node_id": node_id,
                "tool_key": tool_key,
                **({"camera_id": _event_context["camera_id"]} if _event_context.get("camera_id") else {}),
            },
            "trace": {
                key: _event_context[key]
                for key in ("trace_id", "span_id")
                if _event_context.get(key)
            },
            "payload": payload,
        }
        record = {
            "envelope": envelope,
            "attempts": 0,
            "created_at": datetime.utcnow().isoformat(timespec="milliseconds") + "Z",
        }
        self._enqueue(event_id, record)
        logger.info(f"[tools.event.emit] queued event_id={event_id} event_type={event_type}")
        return event_id

    def _enqueue(self, event_id: str, record: Dict[str, Any]):
        spool_dir = os.environ.get("EVENT_SPOOL_DIR", "/var/lib/edge-agent/event-spool")
        max_items = int(os.environ.get("EVENT_SPOOL_MAX_ITEMS", "10000"))
        # Default MUST match config.go's EVENT_SPOOL_MAX_BYTES default. If the
        # two disagree, the Go disk-guardian frees space up to its own limit
        # while tools.event.emit keeps rejecting against a lower one.
        max_bytes = int(os.environ.get("EVENT_SPOOL_MAX_BYTES", str(512 * 1024 * 1024)))
        os.makedirs(spool_dir, mode=0o700, exist_ok=True)
        encoded = json.dumps(record, separators=(",", ":"), ensure_ascii=False).encode("utf-8")

        with _locked_event_quota(spool_dir):
            quota = _read_event_quota(spool_dir)
            now = time.time()
            if now - float(quota.get("scanned_at", 0)) >= _EVENT_QUOTA_RESCAN_SECONDS:
                quota = _scan_event_quota(spool_dir, now)
            if int(quota["items"]) >= max_items or int(quota["bytes"]) + len(encoded) > max_bytes:
                raise RuntimeError("Event spool capacity exceeded; event was not accepted")

            fd, temp_path = tempfile.mkstemp(prefix=".event-", suffix=".tmp", dir=spool_dir)
            target_path = os.path.join(spool_dir, f"{event_id}.event.json")
            try:
                with os.fdopen(fd, "wb") as handle:
                    handle.write(encoded)
                    handle.flush()
                    os.fsync(handle.fileno())
                os.chmod(temp_path, 0o600)
                os.replace(temp_path, target_path)
                quota["items"] = int(quota["items"]) + 1
                quota["bytes"] = int(quota["bytes"]) + len(encoded)
                _write_event_quota(spool_dir, quota)
            except Exception:
                try:
                    os.unlink(temp_path)
                except FileNotFoundError:
                    pass
                raise


@contextmanager
def _locked_event_quota(spool_dir: str):
    lock_path = os.path.join(spool_dir, ".event-quota.lock")
    with _event_quota_lock:
        with open(lock_path, "a+b") as lock_file:
            os.chmod(lock_path, 0o600)
            try:
                import fcntl
                fcntl.flock(lock_file.fileno(), fcntl.LOCK_EX)
            except ImportError:
                fcntl = None
            try:
                yield
            finally:
                if fcntl is not None:
                    fcntl.flock(lock_file.fileno(), fcntl.LOCK_UN)


def _read_event_quota(spool_dir: str) -> Dict[str, Any]:
    path = os.path.join(spool_dir, ".event-quota.json")
    try:
        with open(path, "r", encoding="utf-8") as handle:
            state = json.load(handle)
        return {
            "items": max(0, int(state.get("items", 0))),
            "bytes": max(0, int(state.get("bytes", 0))),
            "scanned_at": float(state.get("scanned_at", 0)),
        }
    except (OSError, ValueError, TypeError):
        return {"items": 0, "bytes": 0, "scanned_at": 0}


def _scan_event_quota(spool_dir: str, scanned_at: float) -> Dict[str, Any]:
    items = 0
    used_bytes = 0
    for entry in os.scandir(spool_dir):
        if entry.is_file() and entry.name.endswith(".event.json"):
            items += 1
            used_bytes += entry.stat().st_size
    return {"items": items, "bytes": used_bytes, "scanned_at": scanned_at}


def _write_event_quota(spool_dir: str, quota: Dict[str, Any]):
    path = os.path.join(spool_dir, ".event-quota.json")
    fd, temp_path = tempfile.mkstemp(prefix=".event-quota-", suffix=".tmp", dir=spool_dir)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(quota, handle, separators=(",", ":"))
            handle.flush()
            os.fsync(handle.fileno())
        os.chmod(temp_path, 0o600)
        os.replace(temp_path, path)
    except Exception:
        try:
            os.unlink(temp_path)
        except FileNotFoundError:
            pass
        raise


# ── Instantiate Singleton Tool Proxies ────────────────────────────────────────

camera = CameraTool()
http = HTTPTool()
logs = LogsTool()
model = ModelTool()
mqtt = MQTTTool()
plc = PLCTool()
database = DatabaseTool()
storage = StorageTool()
timer = TimerTool()
variables = VariablesTool()
event = EventTool()
