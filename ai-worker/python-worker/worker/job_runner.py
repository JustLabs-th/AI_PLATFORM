import logging
import shutil
import threading
from concurrent.futures import Future, ThreadPoolExecutor
from typing import Any, Callable, Dict, Optional

from worker.http_client import HttpClient
from worker.utils import ensure_dir
from worker.jobs.augment_detect import augment_detect_job
from worker.jobs.infer_test import infer_test_job
from worker.jobs.predict import predict_job
from worker.jobs.predict_video import predict_video_job
from worker.jobs.train_yolo import train_detect_job
from worker.jobs.train_verify import train_verify_job


class _CombinedEvent:
    """Presents is_set() = True when either of two threading.Events is set."""
    def __init__(self, *events: threading.Event) -> None:
        self._events = events

    def is_set(self) -> bool:
        return any(e.is_set() for e in self._events)


class JobRunner:
    def __init__(self, cfg, worker_id: str, stop_event: threading.Event) -> None:
        self._cfg = cfg
        self._worker_id = worker_id
        self._stop_event = stop_event
        self._log = logging.getLogger("job_runner")
        self._http = HttpClient(cfg)

        self._max = max(1, int(cfg.max_concurrent_jobs))
        self._exec = ThreadPoolExecutor(max_workers=self._max, thread_name_prefix="job")
        self._lock = threading.Lock()
        self._inflight: Dict[str, Future | None] = {}
        self._progress: Dict[str, int] = {}
        self._cancel_events: Dict[str, threading.Event] = {}

        ensure_dir(self._cfg.work_dir)
        ensure_dir(self._cfg.artifact_dir)

        self._handlers: Dict[str, Callable[[dict[str, Any], Callable[[int, str, Optional[dict[str, Any]]], None], threading.Event], dict[str, Any]]] = {
            "train_detect": train_detect_job,
            "train_verify": train_verify_job,
            "predict": predict_job,
            "predict_video": predict_video_job,
            "infer_test": infer_test_job,
            "augment_detect": augment_detect_job,
        }

    def has_capacity(self) -> bool:
        with self._lock:
            return len(self._inflight) < self._max

    def available_capacity(self) -> int:
        with self._lock:
            return max(0, self._max - len(self._inflight))

    def cancel_jobs(self, job_ids: list[str]) -> None:
        with self._lock:
            for job_id in job_ids:
                ev = self._cancel_events.get(job_id)
                if job_id in self._inflight and ev is not None and not ev.is_set():
                    ev.set()
                    self._log.info("job_cancel_signalled", extra={"jobId": job_id})

    def running_job_ids(self) -> list[str]:
        """Jobs this process is executing. The heartbeat reports them so the
        server renews only their leases; anything else it thinks we hold
        expires and is reclaimed."""
        with self._lock:
            return list(self._inflight.keys())

    def handled_job_types(self) -> list[str]:
        return list(self._handlers.keys())

    def status_snapshot(self) -> dict[str, Any]:
        with self._lock:
            if not self._inflight:
                return {"status": "idle", "currentJobId": None, "progress": 0}
            # Pick first inflight job as representative
            job_id = next(iter(self._inflight.keys()))
            prog = self._progress.get(job_id, 0)
            return {"status": "busy", "currentJobId": job_id, "progress": prog}

    def submit(self, job: dict[str, Any]) -> None:
        if self._stop_event.is_set():
            return

        job_id = str(job.get("jobId") or "")
        job_type = str(job.get("jobType") or "")
        payload = job.get("payload") or {}

        if not job_id or not job_type:
            self._log.warning("job_invalid", extra={"job": job})
            return

        handler = self._handlers.get(job_type)
        if not handler:
            self._log.warning("job_type_unsupported", extra={"jobId": job_id, "jobType": job_type})
            # Report failed so server can mark and/or retry elsewhere
            self._report_complete(job_id, status="failed", artifacts=[], error=f"unsupported jobType: {job_type}")
            return

        with self._lock:
            if job_id in self._inflight:
                return
            if len(self._inflight) >= self._max:
                return
            self._progress[job_id] = 0
            # Reserve capacity before submitting. A very short job can finish
            # before ThreadPoolExecutor.submit returns; without this sentinel,
            # its finally block removes nothing and submit then leaves a stale
            # completed Future in _inflight forever.
            self._inflight[job_id] = None
            cancel_event = threading.Event()
            self._cancel_events[job_id] = cancel_event
        try:
            fut = self._exec.submit(self._run_job, job_id, job_type, payload, handler, cancel_event)
        except Exception:
            with self._lock:
                self._inflight.pop(job_id, None)
                self._progress.pop(job_id, None)
                self._cancel_events.pop(job_id, None)
            raise
        with self._lock:
            if job_id in self._inflight:
                self._inflight[job_id] = fut

        self._log.info("job_started", extra={"jobId": job_id, "jobType": job_type})

    def _run_job(
        self,
        job_id: str,
        job_type: str,
        payload: dict[str, Any],
        handler: Callable[[dict[str, Any], Callable[[int, str, Optional[dict[str, Any]]], None], threading.Event], dict[str, Any]],
        cancel_event: threading.Event,
    ) -> None:
        cleanup_dirs: list[str] = []
        try:
            def report(progress: int, message: str, metrics: Optional[dict[str, Any]] = None) -> None:
                p = max(0, min(int(progress), 100))
                with self._lock:
                    self._progress[job_id] = p
                body: dict[str, Any] = {"progress": p, "message": message}
                if metrics is not None:
                    body["metrics"] = metrics
                try:
                    self._http.post_json(f"/v1/jobs/{job_id}/progress", body)
                except Exception as e:
                    # best effort; job continues
                    self._log.warning("progress_report_failed", extra={"jobId": job_id, "error": str(e)})

            with self._lock:
                cancel_event = self._cancel_events.get(job_id, threading.Event())

            # Combined stop: global shutdown OR per-job cancel
            combined_stop = _CombinedEvent(self._stop_event, cancel_event)

            # Inject job_id so handlers can tag their outputs (e.g. annotations).
            payload = dict(payload)
            payload["jobId"] = job_id

            result = handler(payload, report, combined_stop)

            # If cancelled mid-run, report as failed
            if cancel_event.is_set():
                self._log.info("job_cancelled", extra={"jobId": job_id})
                self._report_complete(job_id, status="failed", artifacts=[], error="cancelled")
                return
            # Several handlers stop early on shutdown by breaking out of their
            # loop and returning normally - that is a partial run, not a success.
            # Release it (no report) so the expired lease requeues it.
            if self._stop_event.is_set():
                self._log.info("job_released_on_shutdown", extra={"jobId": job_id, "jobType": job_type})
                return

            cleanup_dirs = result.get("cleanup_dirs") or []
            artifacts = result.get("artifacts") or []
            result_json = result.get("resultJson")
            artifacts = self._upload_artifacts(job_id, artifacts)
            self._report_complete(job_id, status="success", artifacts=artifacts, error=None, result_json=result_json)
            self._log.info("job_success", extra={"jobId": job_id, "jobType": job_type})

        except Exception as e:
            if self._cancel_events.get(job_id, threading.Event()).is_set():
                self._log.info("job_cancelled", extra={"jobId": job_id})
                self._report_complete(job_id, status="failed", artifacts=[], error="cancelled")
            elif self._stop_event.is_set():
                # This worker is shutting down (deploy/restart), the job did not
                # fail. Report nothing: its lease expires and the server requeues
                # it for the next worker instead of recording a failure.
                self._log.info("job_released_on_shutdown", extra={"jobId": job_id, "jobType": job_type})
            else:
                self._log.exception("job_failed", extra={"jobId": job_id, "jobType": job_type})
                self._report_complete(job_id, status="failed", artifacts=[], error=str(e))

        finally:
            for d in cleanup_dirs:
                try:
                    shutil.rmtree(d, ignore_errors=True)
                    self._log.info("cleanup_dir", extra={"jobId": job_id, "dir": d})
                except Exception as ex:
                    self._log.warning("cleanup_failed", extra={"jobId": job_id, "dir": d, "error": str(ex)})
            with self._lock:
                self._inflight.pop(job_id, None)
                self._progress.pop(job_id, None)
                self._cancel_events.pop(job_id, None)

    def _upload_artifacts(self, job_id: str, artifacts: list[dict[str, Any]]) -> list[dict[str, Any]]:
        """Upload artifact files to model-service. Returns artifacts with storageKey set.

        Raises on failure for required artifacts (best.pt, best.onnx) so the job is
        marked failed rather than completing with a missing model file in MinIO.
        """
        REQUIRED_NAMES = {"best.pt"}
        result = []
        for art in artifacts:
            path = art.get("path", "")
            name = art.get("name", "")
            content_type = art.get("contentType", "application/octet-stream")
            updated = dict(art)
            if path and name:
                try:
                    data = self._http.post_file(f"/v1/jobs/{job_id}/artifacts", path, name, content_type)
                    if isinstance(data, dict) and data.get("storageKey"):
                        updated["storageKey"] = data["storageKey"]
                        self._log.info("artifact_uploaded", extra={"jobId": job_id, "artifactName": name, "storageKey": data["storageKey"]})
                except Exception as e:
                    if name in REQUIRED_NAMES:
                        # Fail the job so it can be retried instead of creating a broken model version
                        raise RuntimeError(f"required artifact upload failed ({name}): {e}") from e
                    self._log.warning("artifact_upload_failed", extra={"jobId": job_id, "artifactName": name, "error": str(e)})
            result.append(updated)
        return result

    def _report_complete(self, job_id: str, status: str, artifacts: list[dict[str, Any]], error: str | None, result_json: dict[str, Any] | None = None) -> None:
        body: dict[str, Any] = {"status": status, "artifacts": artifacts}
        if error:
            body["error"] = error
        if result_json is not None:
            body["resultJson"] = result_json
        try:
            self._http.post_json(f"/v1/jobs/{job_id}/complete", body)
        except Exception as e:
            self._log.warning("complete_report_failed", extra={"jobId": job_id, "error": str(e)})

    def shutdown(self) -> None:
        # Stop accepting new jobs
        self._stop_event.set()

        # Wait for inflight jobs to finish (best effort). Do not hang forever.
        try:
            self._exec.shutdown(wait=True, cancel_futures=False)
        except Exception:
            pass

        try:
            self._http.close()
        except Exception:
            pass
