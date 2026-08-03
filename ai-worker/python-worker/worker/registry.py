import logging
import os
import platform
from typing import Any

from worker.http_client import HttpClient


class WorkerRegistry:
    def __init__(self, cfg) -> None:
        self._cfg = cfg
        self._log = logging.getLogger("registry")
        self._http = HttpClient(cfg)

    def register(self) -> str:
        payload = {
            "workerKey": self._cfg.worker_key,
            "workerType": self._cfg.worker_type,
            "capabilities": {
                "gpu": _gpu_available(),
                "memoryMb": _memory_mb(),
                "frameworks": ["yolo", "onnx"],
                "platform": platform.platform(),
                "appVersion": os.getenv("APP_VERSION", "dev"),
            },
        }
        data = self._http.post_json("/v1/workers/register", payload)

        # Allow either plain {workerId: ...} or direct id
        worker_id = None
        if isinstance(data, dict):
            worker_id = data.get("workerId") or data.get("id")
        elif isinstance(data, str):
            worker_id = data

        if not worker_id:
            raise RuntimeError(f"invalid register response: {data}")

        return str(worker_id)

    def close(self) -> None:
        self._http.close()


def _gpu_available() -> bool:
    try:
        import torch
        return bool(torch.cuda.is_available())
    except Exception:
        return False


def _memory_mb() -> int:
    try:
        import psutil
        return int(psutil.virtual_memory().total // (1024 * 1024))
    except Exception:
        return 0

