import ast
import importlib
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

import requests

from worker.jobs import augment_detect, infer_test, predict, predict_video


class JobTLSTests(unittest.TestCase):
    def config(self, verify=True, ca=""):
        return SimpleNamespace(tls_verify=verify, tls_ca_bundle=ca,
                               media_service_url="https://control.example.test",
                               internal_secret="fixture-service-token")

    def response(self):
        response = Mock(status_code=200, content=b"fixture")
        response.iter_content.return_value = [b"fixture"]
        response.json.return_value = {"success": True, "data": {"imageId": "image-1"}}
        return response

    def operations(self, cfg, dest):
        url = "https://objects.example.test/fixture?X-Amz-Signature=private-fixture"
        return [
            (augment_detect, "get", lambda: augment_detect._download_bytes(cfg, url)),
            (infer_test, "get", lambda: infer_test._download_file(cfg, url, dest)),
            (predict, "get", lambda: predict._download_file(cfg, url, dest)),
            (predict_video, "get", lambda: predict_video._download_file(cfg, url, dest)),
            (augment_detect, "post", lambda: augment_detect._upload_image(cfg, "dataset-1", b"fixture", "image.jpg", "image/jpeg")),
            (augment_detect, "post", lambda: augment_detect._create_annotations(cfg, "image-1", [])),
            (predict, "post", lambda: predict._post_annotations(cfg, "image-1", [])),
        ]

    def test_all_job_transports_follow_config(self):
        # Preserve the explicit operator override, but never silently force it.
        for verify, ca, expected in [(True, "", True), (False, "", False),
                                     (True, "/fixture/ca.pem", "/fixture/ca.pem"),
                                     (False, "/fixture/ca.pem", "/fixture/ca.pem")]:
            with TemporaryDirectory() as tmp:
                cfg = self.config(verify, ca)
                dest = str(Path(tmp) / "download")
                for module, method, operation in self.operations(cfg, dest):
                    with self.subTest(module=module.__name__, method=method, verify=verify, ca=bool(ca)):
                        with patch.object(module.requests, method, return_value=self.response()) as request:
                            operation()
                        self.assertEqual(request.call_args.kwargs["verify"], expected)
                        if method == "post":
                            self.assertEqual(request.call_args.kwargs["headers"]["X-Internal-Secret"], cfg.internal_secret)

    def test_tls_failure_never_retries_without_verification(self):
        with TemporaryDirectory() as tmp:
            for module, method, operation in self.operations(self.config(), str(Path(tmp)/"download")):
                with self.subTest(module=module.__name__, method=method):
                    with patch.object(module.requests, method, side_effect=requests.exceptions.SSLError("untrusted certificate")) as request:
                        if module is predict and method == "post":
                            with self.assertLogs("predict_job", level="WARNING"):
                                operation()  # Existing annotation error-reporting contract.
                        else:
                            with self.assertRaises((requests.exceptions.SSLError, RuntimeError)):
                                operation()
                    self.assertEqual(request.call_count, 1)
                    self.assertIs(request.call_args.kwargs["verify"], True)

    def test_download_errors_do_not_expose_signed_urls(self):
        with TemporaryDirectory() as tmp:
            for module, method, operation in self.operations(self.config(), str(Path(tmp)/"download")):
                if method != "get":
                    continue
                with patch.object(module.requests, method, side_effect=requests.exceptions.SSLError("https://objects.example.test/?X-Amz-Signature=private-fixture")):
                    with self.assertRaises(RuntimeError) as error:
                        operation()
                    self.assertNotIn("private-fixture", str(error.exception))
                    self.assertNotIn("X-Amz", str(error.exception))

    def test_no_literal_tls_bypass_in_worker_source(self):
        root = Path(importlib.import_module("worker").__file__).parent
        for source in root.rglob("*.py"):
            for node in ast.walk(ast.parse(source.read_text(encoding="utf-8"))):
                if isinstance(node, ast.Call):
                    for arg in node.keywords:
                        if arg.arg == "verify" and isinstance(arg.value, ast.Constant):
                            self.assertNotEqual(arg.value.value, False, f"TLS bypass in {source.name}:{node.lineno}")


if __name__ == "__main__":
    unittest.main()
