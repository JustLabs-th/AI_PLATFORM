import logging
import threading
import time
import uuid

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

    # WorkerType is a hint; the server still decides assignment. Only types
    # this worker has a handler for are advertised - advertising one it cannot
    # run (export_onnx) made it claim jobs only to fail them, and leaving one
    # out (augment_detect) left those jobs queued forever.
    _TYPE_HINTS = {
        "training": ["train_detect", "train_verify", "infer_test", "predict", "predict_video", "augment_detect"],
        "verify": ["train_verify"],
        "export": [],
    }

    def _supported_job_types(self) -> list[str]:
        handled = set(self._runner.handled_job_types())
        hint = self._TYPE_HINTS.get(self._cfg.worker_type)
        if hint is None:
            return sorted(handled)
        return [t for t in hint if t in handled]

    def run(self) -> None:
        interval = max(1, int(self._cfg.job_poll_sec))
        while not self._stop_event.is_set() and not self._stopped.is_set():
            try:
                # If runner is at capacity, don't pull.
                if not self._runner.has_capacity():
                    time.sleep(0.5)
                    continue

                # The request id stays the same across HttpClient's retries of
                # this one call, so a pull whose response was lost is replayed
                # by the server instead of claiming (and stranding) more jobs.
                payload = {
                    "maxJobs": self._runner.available_capacity(),
                    "supportedJobTypes": self._supported_job_types(),
                    "requestId": str(uuid.uuid4()),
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
