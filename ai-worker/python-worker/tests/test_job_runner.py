import logging
import threading
import unittest

from worker.job_runner import JobRunner


class JobRunnerLifecycleTests(unittest.TestCase):
    def test_cancel_sets_existing_job_event(self):
        runner = JobRunner.__new__(JobRunner)
        runner._lock = threading.Lock()
        runner._inflight = {"job-1": None}
        event = threading.Event()
        runner._cancel_events = {"job-1": event}
        runner._log = logging.getLogger("test_job_runner")

        runner.cancel_jobs(["job-1"])

        self.assertTrue(event.is_set())

    def test_available_capacity_counts_reserved_jobs(self):
        runner = JobRunner.__new__(JobRunner)
        runner._lock = threading.Lock()
        runner._max = 2
        runner._inflight = {"job-1": None}

        self.assertEqual(runner.available_capacity(), 1)


if __name__ == "__main__":
    unittest.main()
