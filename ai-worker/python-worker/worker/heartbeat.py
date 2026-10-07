import logging
import os
import threading
import time
from pathlib import Path

from worker.http_client import HttpClient
from worker.gpu_metrics import collect_gpu_metrics
from worker.utils import rfc3339_now


def _collect_device_info() -> dict:
    """Collect GPU/device info once at import time, reuse on every heartbeat."""
    try:
        import torch
        cuda = torch.cuda.is_available()
        return {
            "device": "cuda" if cuda else "cpu",
            "cuda_available": cuda,
            "gpu_name": torch.cuda.get_device_name(0) if cuda else None,
            "gpu_count": torch.cuda.device_count() if cuda else 0,
            "torch_version": torch.__version__,
            "base_model": _find_base_model(),
        }
    except Exception:
        return {"device": "cpu", "cuda_available": False, "gpu_name": None, "gpu_count": 0,
                "torch_version": "unknown", "base_model": "unknown"}


def _find_base_model() -> str:
    base_dir = os.environ.get(
        "MODEL_DIR", str(Path(__file__).resolve().parent / "jobs" / "models")
    )
    for name in ("yolo11l.pt", "yolo11m.pt", "yolo11n.pt", "yolo26l.pt", "yolo26s.pt", "yolo26n.pt"):
        if os.path.exists(os.path.join(base_dir, name)):
            return name
    return "not found"


# Collected once at startup so we don't re-import torch on every heartbeat.
_DEVICE_INFO = _collect_device_info()


class HeartbeatLoop:
    def __init__(self, cfg, worker_id: str, runner, stop_event: threading.Event) -> None:
        self._cfg = cfg
        self._worker_id = worker_id
        self._runner = runner
        self._stop_event = stop_event
        self._stopped = threading.Event()
        self._log = logging.getLogger("heartbeat")
        self._http = HttpClient(cfg)

    def stop(self) -> None:
        self._stopped.set()

    def run(self) -> None:
        interval = max(1, int(self._cfg.heartbeat_sec))
        while not self._stop_event.is_set() and not self._stopped.is_set():
            try:
                st = self._runner.status_snapshot()
                payload = {
                    "ts": rfc3339_now(),
                    "status": st.get("status", "idle"),
                    "currentJobId": st.get("currentJobId"),
                    "progress": st.get("progress", 0),
                    "runningJobIds": self._runner.running_job_ids(),
                    "appVersion": os.environ.get("APP_VERSION", "dev"),
                    # Static device facts plus live per-GPU readings (load, VRAM,
                    # temperature, power) taken at this heartbeat.
                    "deviceInfo": {**_DEVICE_INFO, "gpus": collect_gpu_metrics()},
                }
                resp = self._http.post_json(f"/v1/workers/{self._worker_id}/heartbeat", payload)
                if isinstance(resp, dict):
                    cancel_ids = resp.get("cancelJobIds") or []
                    if cancel_ids:
                        self._runner.cancel_jobs(cancel_ids)
                self._log.info("heartbeat_sent", extra={"workerId": self._worker_id, **st})
            except Exception as e:
                self._log.warning("heartbeat_failed", extra={"workerId": self._worker_id, "error": str(e)})

            # Sleep in small steps for responsive shutdown
            for _ in range(interval * 10):
                if self._stop_event.is_set() or self._stopped.is_set():
                    break
                time.sleep(0.1)

        try:
            self._http.close()
        except Exception:
            pass
