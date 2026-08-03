import signal
import sys
import threading
import time

from worker.config import load_config
from worker.logging import configure_logging, get_logger
from worker.registry import WorkerRegistry
from worker.heartbeat import HeartbeatLoop
from worker.job_poller import JobPoller
from worker.job_runner import JobRunner


class GracefulShutdown:
    def __init__(self) -> None:
        self._stop = threading.Event()

    def stop_event(self) -> threading.Event:
        return self._stop

    def _handle_signal(self, signum: int, frame) -> None:  # noqa: ARG002
        self._stop.set()

    def install(self) -> None:
        signal.signal(signal.SIGINT, self._handle_signal)
        signal.signal(signal.SIGTERM, self._handle_signal)


def main() -> int:
    cfg = load_config()
    configure_logging(cfg)
    log = get_logger("python-worker")

    shutdown = GracefulShutdown()
    shutdown.install()

    # Registration tolerates control-plane rollouts and temporary network loss.
    registry = WorkerRegistry(cfg)
    worker_id = ""
    while not shutdown.stop_event().is_set():
        try:
            worker_id = registry.register()
            break
        except Exception as exc:
            log.warning("registration_failed", extra={"error": str(exc)})
            shutdown.stop_event().wait(cfg.startup_retry_sec)
    registry.close()
    if not worker_id:
        log.info("shutdown_before_registration")
        return 0
    log.info("worker_registered", extra={"workerId": worker_id, "workerKey": cfg.worker_key, "workerType": cfg.worker_type})

    # Runner: bounded concurrency
    runner = JobRunner(cfg, worker_id=worker_id, stop_event=shutdown.stop_event())

    # Heartbeat loop: derived status from runner state
    hb = HeartbeatLoop(cfg, worker_id=worker_id, runner=runner, stop_event=shutdown.stop_event())

    # Poller: pull jobs and submit into runner
    poller = JobPoller(cfg, worker_id=worker_id, runner=runner, stop_event=shutdown.stop_event())

    threads = [
        threading.Thread(target=hb.run, name="heartbeat", daemon=True),
        threading.Thread(target=poller.run, name="job_poller", daemon=True),
    ]

    for t in threads:
        t.start()

    try:
        # Main thread waits for stop, then graceful shutdown
        while not shutdown.stop_event().is_set():
            time.sleep(0.2)
    except KeyboardInterrupt:
        shutdown.stop_event().set()

    log.info("shutdown_requested")

    # Stop poller/heartbeat loops
    poller.stop()
    hb.stop()

    # Wait in-flight jobs
    runner.shutdown()

    log.info("shutdown_complete")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
