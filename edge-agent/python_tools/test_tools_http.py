import io
import os
import sys
import unittest
import urllib.error
from unittest.mock import patch

from tools import HTTPTool, set_tool_configs


class HTTPToolInsecureTLSTest(unittest.TestCase):
    """The urllib fallback (used when httpx is not installed) must not silently
    disable TLS verification when a certificate fails to verify."""

    def setUp(self):
        set_tool_configs({"http-1": {"base_url": "https://platform.local", "timeout_seconds": 5}})
        # Force `import httpx` inside HTTPTool.post to raise ImportError so the
        # urllib branch under test runs.
        self._httpx_saved = sys.modules.get("httpx", "__missing__")
        sys.modules["httpx"] = None

    def tearDown(self):
        if self._httpx_saved == "__missing__":
            sys.modules.pop("httpx", None)
        else:
            sys.modules["httpx"] = self._httpx_saved
        os.environ.pop("AI_HTTP_TOOL_ALLOW_INSECURE_TLS", None)

    @staticmethod
    def _opener_factory(calls):
        """First build_opener() call is the CA-verified opener (raises a cert
        verify failure); any later call is the unverified opener."""
        state = {"n": 0}

        def factory(*handlers):
            state["n"] += 1
            kind = "verified" if state["n"] == 1 else "insecure"

            class _Opener:
                def open(self, *args, **kwargs):
                    calls.append(kind)
                    if kind == "verified":
                        raise urllib.error.URLError("CERTIFICATE_VERIFY_FAILED")
                    return io.BytesIO(b'{"ok":true}')

            return _Opener()

        return factory

    def test_cert_failure_raises_without_optin(self):
        calls = []
        with patch("urllib.request.build_opener", side_effect=self._opener_factory(calls)):
            with self.assertRaises(RuntimeError) as ctx:
                HTTPTool().post("http-1", "/ingest", json_data={"a": 1})
        self.assertIn("AI_HTTP_TOOL_ALLOW_INSECURE_TLS", str(ctx.exception))
        self.assertEqual(calls, ["verified"], "must not retry without verification")

    def test_cert_failure_optin_allows_insecure(self):
        os.environ["AI_HTTP_TOOL_ALLOW_INSECURE_TLS"] = "1"
        calls = []
        with patch("urllib.request.build_opener", side_effect=self._opener_factory(calls)):
            result = HTTPTool().post("http-1", "/ingest", json_data={"a": 1})
        self.assertEqual(calls, ["verified", "insecure"])
        self.assertEqual(result, b'{"ok":true}')


if __name__ == "__main__":
    unittest.main()
