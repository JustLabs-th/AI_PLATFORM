import os
import tempfile
import unittest
from unittest.mock import patch

from worker.heartbeat import _find_base_model


class HeartbeatModelTests(unittest.TestCase):
    def test_reports_bundled_base_model_from_worker_job_directory(self):
        with tempfile.TemporaryDirectory() as model_dir:
            open(os.path.join(model_dir, "yolo26n.pt"), "wb").close()
            with patch.dict(os.environ, {"MODEL_DIR": model_dir}):
                self.assertEqual(_find_base_model(), "yolo26n.pt")

    def test_reports_missing_model_when_directory_is_empty(self):
        with tempfile.TemporaryDirectory() as model_dir:
            with patch.dict(os.environ, {"MODEL_DIR": model_dir}):
                self.assertEqual(_find_base_model(), "not found")


if __name__ == "__main__":
    unittest.main()
