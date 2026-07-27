import hashlib
import os
import random
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


def rfc3339_now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def ensure_dir(path: str) -> None:
    Path(path).mkdir(parents=True, exist_ok=True)


def sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def file_size(path: str) -> int:
    return os.path.getsize(path)


def backoff_sleep(attempt: int, base: float, cap: float) -> None:
    # Exponential with full jitter
    sleep = min(cap, base * (2 ** max(0, attempt - 1)))
    sleep = random.uniform(0, sleep)
    time.sleep(sleep)


def safe_int(v: Any, default: int) -> int:
    try:
        return int(v)
    except Exception:
        return default
