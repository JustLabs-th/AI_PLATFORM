import logging
import threading
import time

from worker.http_client import HttpClient


class JobPoller:
    def __init__(self, cfg, worker_id: str, runner, stop_event: threading.Event) -> None:
        self._cfg = cfg
        self._worker_id = worker_id
        self._runner = runner
        self._stop_event = stop_event
        self._stopped = threading.Event()
        self._log = logging.getLogger("job_poller")
        self._http = HttpClient(cfg)

    def stop(self) -> None:
        self._stopped.set()

    def _supported_job_types(self) -> list[str]:
        # WorkerType is a hint; the server still decides assignment.
        if self._cfg.worker_type == "training":
            return ["train_detect", "train_verify", "infer_test", "predict", "predict_video"]
        if self._cfg.worker_type == "export":
            return ["export_onnx"]
        if self._cfg.worker_type == "verify":
            return ["train_verify"]
        return ["train_detect", "train_verify", "export_onnx", "infer_test", "predict", "predict_video"]

    def run(self) -> None:
        interval = max(1, int(self._cfg.job_poll_sec))
        while not self._stop_event.is_set() and not self._stopped.is_set():
            try:
                # If runner is at capacity, don't pull.
                if not self._runner.has_capacity():
                    time.sleep(0.5)
                    continue

                payload = {
                    "maxJobs": self._runner.available_capacity(),
                    "supportedJobTypes": self._supported_job_types(),
                }
                data = self._http.post_json(f"/v1/workers/{self._worker_id}/jobs/pull", payload)
                jobs = []
                if isinstance(data, dict):
                    jobs = data.get("jobs") or []
                elif isinstance(data, list):
                    jobs = data

                if jobs:
                    for j in jobs:
                        self._runner.submit(j)
                else:
                    time.sleep(interval)
            except Exception as e:
                self._log.warning("poll_failed", extra={"workerId": self._worker_id, "error": str(e)})
                self._stop_event.wait(min(interval, 5))

        try:
            self._http.close()
        except Exception:
            pass
