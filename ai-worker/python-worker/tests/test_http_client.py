import threading
import unittest
from types import SimpleNamespace

from worker.http_client import HttpClient


def config(**overrides):
    values = {
        "server_base_url": "https://control.example.test",
        "service_token": "secret",
        "http_timeout_sec": 1,
        "http_max_retries": 1,
        "http_backoff_base_sec": 0.01,
        "http_backoff_max_sec": 0.01,
        "tls_verify": True,
        "tls_ca_bundle": "",
    }
    values.update(overrides)
    return SimpleNamespace(**values)


class HttpClientTests(unittest.TestCase):
    def test_tls_verification_enabled_by_default(self):
        client = HttpClient(config())
        try:
            self.assertIs(client._session().verify, True)
        finally:
            client.close()

    def test_ca_bundle_is_used(self):
        client = HttpClient(config(tls_ca_bundle="/run/secrets/ca.pem"))
        try:
            self.assertEqual(client._session().verify, "/run/secrets/ca.pem")
        finally:
            client.close()

    def test_sessions_are_isolated_per_thread(self):
        client = HttpClient(config())
        sessions = []
        threads = [threading.Thread(target=lambda: sessions.append(client._session())) for _ in range(2)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join()
        try:
            self.assertEqual(len(sessions), 2)
            self.assertIsNot(sessions[0], sessions[1])
        finally:
            client.close()


if __name__ == "__main__":
    unittest.main()
