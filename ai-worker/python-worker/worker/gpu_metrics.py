"""Live GPU readings for the heartbeat, via nvidia-smi (present in the
NVIDIA container runtime). Never raises: no GPU or a failing query gives []."""

import logging
import subprocess
from typing import Any, Optional

_FIELDS = [
    ("index", "index"),
    ("name", "name"),
    ("utilization.gpu", "utilization_pct"),
    ("memory.used", "memory_used_mb"),
    ("memory.total", "memory_total_mb"),
    ("temperature.gpu", "temperature_c"),
    ("power.draw", "power_w"),
    ("power.limit", "power_limit_w"),
    ("fan.speed", "fan_pct"),
]
_QUERY = ",".join(q for q, _ in _FIELDS)
_TIMEOUT_SEC = 3

_log = logging.getLogger("gpu_metrics")


def _number(raw: str) -> Optional[float]:
    raw = raw.strip()
    if not raw or raw.startswith("[") or raw.upper() in {"N/A", "NOT SUPPORTED"}:
        return None
    try:
        return float(raw)
    except ValueError:
        return None


def parse_nvidia_smi_csv(text: str) -> list[dict[str, Any]]:
    """Parse `--format=csv,noheader,nounits` output for _QUERY's fields."""
    gpus: list[dict[str, Any]] = []
    for line in text.splitlines():
        parts = [p.strip() for p in line.split(",")]
        if len(parts) != len(_FIELDS):
            continue
        gpu: dict[str, Any] = {}
        for (query, key), raw in zip(_FIELDS, parts):
            if query == "name":
                gpu[key] = raw[:80]
            elif query == "index":
                value = _number(raw)
                if value is None:
                    break
                gpu[key] = int(value)
            else:
                gpu[key] = _number(raw)
        else:
            gpus.append(gpu)
    return gpus


def collect_gpu_metrics() -> list[dict[str, Any]]:
    try:
        out = subprocess.run(
            ["nvidia-smi", f"--query-gpu={_QUERY}", "--format=csv,noheader,nounits"],
            capture_output=True, text=True, timeout=_TIMEOUT_SEC, check=False,
        )
    except (FileNotFoundError, subprocess.TimeoutExpired, OSError) as exc:
        _log.debug("gpu_metrics_unavailable", extra={"error": str(exc)})
        return []
    if out.returncode != 0:
        _log.debug("gpu_metrics_failed", extra={"code": out.returncode})
        return []
    return parse_nvidia_smi_csv(out.stdout)
