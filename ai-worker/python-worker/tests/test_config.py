import os
import tempfile
import unittest
from unittest.mock import patch

from worker.config import load_config


BASE_ENV = {
    "WORKER_KEY": "worker-1",
    "WORKER_TYPE": "training",
    "SERVER_BASE_URL": "https://control.example.test/api",
    "SERVICE_TOKEN": "secret",
}


class ConfigTests(unittest.TestCase):
    def load(self, **overrides):
        env = dict(BASE_ENV)
        env.update(overrides)
        with patch.dict(os.environ, env, clear=True):
            return load_config()

    def test_defaults_are_production_safe(self):
        cfg = self.load()
        self.assertTrue(cfg.tls_verify)
        self.assertEqual(cfg.http_max_retries, 5)
        self.assertEqual(cfg.server_base_url, "https://control.example.test/api")

    def test_export_worker_is_supported(self):
        self.assertEqual(self.load(WORKER_TYPE="export").worker_type, "export")

    def test_invalid_numeric_value_fails_fast(self):
        with self.assertRaisesRegex(RuntimeError, "MAX_CONCURRENT_JOBS"):
            self.load(MAX_CONCURRENT_JOBS="many")

    def test_non_positive_value_fails_fast(self):
        with self.assertRaisesRegex(RuntimeError, "greater than zero"):
            self.load(HTTP_MAX_RETRIES="0")

    def test_url_rejects_embedded_credentials(self):
        with self.assertRaisesRegex(RuntimeError, "without embedded credentials"):
            self.load(SERVER_BASE_URL="https://user:pass@example.test")

    def test_ca_bundle_must_exist(self):
        with self.assertRaisesRegex(RuntimeError, "TLS_CA_BUNDLE"):
            self.load(TLS_CA_BUNDLE="/missing/internal-ca.pem")
        with tempfile.NamedTemporaryFile() as ca:
            self.assertEqual(self.load(TLS_CA_BUNDLE=ca.name).tls_ca_bundle, ca.name)


if __name__ == "__main__":
    unittest.main()
