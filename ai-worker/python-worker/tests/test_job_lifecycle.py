import logging
import tempfile
import threading
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from worker import dataset
from worker.heartbeat import HeartbeatLoop
from worker.job_poller import JobPoller
from worker.job_runner import JobRunner
from worker.jobs import predict


def bare_runner(stop: threading.Event) -> JobRunner:
    runner = JobRunner.__new__(JobRunner)
    runner._lock = threading.Lock()
    runner._stop_event = stop
    runner._log = logging.getLogger("test_job_lifecycle")
    runner._inflight = {"job-1": None}
    runner._progress = {"job-1": 0}
    runner._cancel_events = {"job-1": threading.Event()}
    runner._handlers = {"train_detect": None, "predict": None, "augment_detect": None}
    runner.reports = []
    runner._report_complete = lambda job_id, status, artifacts, error, result_json=None: runner.reports.append((status, error))
    runner._upload_artifacts = lambda job_id, artifacts: artifacts
    runner._http = SimpleNamespace(post_json=lambda *a, **k: None)
    return runner


class RunnerShutdownTests(unittest.TestCase):
    def run_job(self, runner, handler):
        runner._run_job("job-1", "train_detect", {}, handler, runner._cancel_events["job-1"])

    def test_job_interrupted_by_worker_shutdown_is_released_not_failed(self):
        stop = threading.Event()
        runner = bare_runner(stop)

        def handler(payload, report, stop_event):
            stop.set()
            raise RuntimeError("worker_stop_requested")

        self.run_job(runner, handler)
        self.assertEqual(runner.reports, [], "a shutdown must not be recorded as a job failure")
        self.assertNotIn("job-1", runner._inflight)

    def test_handler_that_breaks_out_on_shutdown_is_not_reported_as_success(self):
        stop = threading.Event()
        runner = bare_runner(stop)

        def handler(payload, report, stop_event):
            stop.set()  # predict/augment/video loops `break` and return normally
            return {"artifacts": []}

        self.run_job(runner, handler)
        self.assertEqual(runner.reports, [])

    def test_user_cancel_is_still_reported(self):
        runner = bare_runner(threading.Event())

        def handler(payload, report, stop_event):
            runner._cancel_events["job-1"].set()
            return {"artifacts": []}

        self.run_job(runner, handler)
        self.assertEqual(runner.reports, [("failed", "cancelled")])

    def test_real_failure_and_success_are_reported(self):
        runner = bare_runner(threading.Event())

        def boom(payload, report, stop_event):
            raise RuntimeError("bad dataset")

        self.run_job(runner, boom)
        runner._inflight["job-1"] = None
        runner._cancel_events["job-1"] = threading.Event()
        self.run_job(runner, lambda p, r, s: {"artifacts": []})
        self.assertEqual(runner.reports, [("failed", "bad dataset"), ("success", None)])


class PollAndHeartbeatTests(unittest.TestCase):
    def test_pull_carries_a_fresh_request_id_and_only_handled_types(self):
        runner = bare_runner(threading.Event())
        runner._max = 1
        runner._inflight = {}
        stop = threading.Event()
        poller = JobPoller.__new__(JobPoller)
        poller._cfg = SimpleNamespace(worker_type="training", job_poll_sec=1)
        poller._worker_id = "w"
        poller._runner = runner
        poller._stop_event = stop
        poller._stopped = threading.Event()
        poller._log = logging.getLogger("test")
        payloads = []

        def post_json(path, payload):
            payloads.append(payload)
            if len(payloads) == 2:
                stop.set()
            return {"jobs": []}

        poller._http = SimpleNamespace(post_json=post_json, close=lambda: None)
        with patch("worker.job_poller.time.sleep"):
            poller.run()
        self.assertEqual(len(payloads), 2)
        ids = [p["requestId"] for p in payloads]
        self.assertTrue(all(ids) and ids[0] != ids[1], ids)
        self.assertEqual(payloads[0]["supportedJobTypes"], ["train_detect", "predict", "augment_detect"])

    def test_export_worker_advertises_nothing_it_cannot_run(self):
        poller = JobPoller.__new__(JobPoller)
        poller._cfg = SimpleNamespace(worker_type="export")
        poller._runner = bare_runner(threading.Event())
        self.assertEqual(poller._supported_job_types(), [])

    def test_heartbeat_reports_running_job_ids(self):
        stop = threading.Event()
        runner = bare_runner(stop)
        hb = HeartbeatLoop.__new__(HeartbeatLoop)
        hb._cfg = SimpleNamespace(heartbeat_sec=1)
        hb._worker_id, hb._runner, hb._stop_event = "w", runner, stop
        hb._stopped = threading.Event()
        hb._log = logging.getLogger("test")
        sent = []

        def post_json(path, payload):
            sent.append(payload)
            stop.set()
            return {"cancelJobIds": []}

        hb._http = SimpleNamespace(post_json=post_json, close=lambda: None)
        hb.run()
        self.assertEqual(sent[0]["runningJobIds"], ["job-1"])


class HonestResultTests(unittest.TestCase):
    def test_annotation_save_failure_is_returned(self):
        cfg = SimpleNamespace(media_service_url="https://ai.example", internal_secret="x", tls_verify=True, tls_ca_bundle="")
        with patch("worker.jobs.predict.requests.post", return_value=SimpleNamespace(status_code=500, text="boom")):
            self.assertEqual(predict._post_annotations(cfg, "img", [{"a": 1}]), "HTTP 500")
        with patch("worker.jobs.predict.requests.post", side_effect=ConnectionError("down")):
            self.assertEqual(predict._post_annotations(cfg, "img", [{"a": 1}]), "ConnectionError")
        with patch("worker.jobs.predict.requests.post", return_value=SimpleNamespace(status_code=201, text="")):
            self.assertEqual(predict._post_annotations(cfg, "img", [{"a": 1}]), "")

    def test_training_refuses_a_dataset_that_mostly_failed_to_download(self):
        images = [{"id": f"i{n}", "storageKey": f"k{n}.jpg", "width": 10, "height": 10, "downloadUrl": "https://s/x"} for n in range(20)]
        export = {
            "labels": [{"id": "l1", "index": 0, "name": "screw"}],
            "images": images,
            "annotations": [{"imageId": f"i{n}", "labelId": "l1", "annotationType": "bounding_box",
                             "geometry": {"x": 0.5, "y": 0.5, "width": 0.2, "height": 0.2}} for n in range(20)],
        }
        calls = {"n": 0}

        def flaky_download(cfg, url, dest):
            calls["n"] += 1
            if calls["n"] % 2:
                raise RuntimeError("403")
            open(dest, "wb").close()

        with tempfile.TemporaryDirectory() as work:
            cfg = SimpleNamespace(work_dir=work)
            with patch.object(dataset, "_fetch_export", return_value=export), \
                    patch.object(dataset, "_download_image", side_effect=flaky_download):
                with self.assertRaisesRegex(RuntimeError, "10 of 20 dataset images failed"):
                    dataset.download_dataset(cfg, "ds", "run")


if __name__ == "__main__":
    unittest.main()
