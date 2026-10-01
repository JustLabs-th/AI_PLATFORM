import io
import json
import sys
import unittest
import urllib.error
from unittest.mock import patch

import tools
from tools import HTTPResponse, set_tool_configs


class _Body(io.BytesIO):
    """A urlopen() result: readable, usable with `with`, carrying a status."""

    def __init__(self, data: bytes, status: int = 200):
        super().__init__(data)
        self.status = status
        self.headers = {"Content-Type": "application/json"}


def _http_error(url: str, code: int, body: bytes = b""):
    return urllib.error.HTTPError(url, code, "error", {}, io.BytesIO(body))


class HTTPFallbackResponseTest(unittest.TestCase):
    """Without httpx (the Edge's system Python), tools.http must still return
    the response object generated logic is written against."""

    def setUp(self):
        self._httpx_saved = sys.modules.get("httpx", "__missing__")
        sys.modules["httpx"] = None
        set_tool_configs({"api": {"base_url": "http://api.test", "timeout_seconds": 5}})

    def tearDown(self):
        if self._httpx_saved == "__missing__":
            sys.modules.pop("httpx", None)
        else:
            sys.modules["httpx"] = self._httpx_saved

    def test_get_returns_status_and_json_and_still_equals_bytes(self):
        payload = {"success": True, "data": {"group1": "5D1"}}
        with patch("urllib.request.urlopen", return_value=_Body(json.dumps(payload).encode())):
            resp = tools.http.get("api", "/api/v1/machines/05/sizemark-ocr")
        self.assertIsInstance(resp, HTTPResponse)
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json(), payload)
        self.assertEqual(resp, json.dumps(payload).encode(), "old callers comparing bytes keep working")
        self.assertEqual(resp.text, json.dumps(payload))

    def test_http_error_status_is_returned_not_raised(self):
        def fail(*args, **kwargs):
            raise _http_error("http://api.test/x", 500, b'{"error":"boom"}')
        with patch("urllib.request.urlopen", side_effect=fail):
            resp = tools.http.get("api", "/x")
        self.assertEqual(resp.status_code, 500)
        self.assertEqual(resp.json(), {"error": "boom"})
        with self.assertRaises(RuntimeError):
            resp.raise_for_status()

    def test_post_returns_response_and_error_status(self):
        responses = [_Body(b'{"ok":true}', 200), "error"]

        class Opener:
            def open(self, request, timeout=None):
                item = responses.pop(0)
                if item == "error":
                    raise _http_error(request.full_url, 503)
                return item

        with patch("urllib.request.build_opener", side_effect=lambda *handlers: Opener()):
            ok = tools.http.post("api", "/iotgateway/write", json=[{"id": "BB_006.167.D5553", "v": 1}])
            down = tools.http.post("api", "/iotgateway/write", json=[{"id": "BB_006.167.D5553", "v": 2}])
        self.assertEqual((ok.status_code, ok.json()), (200, {"ok": True}))
        self.assertEqual(down.status_code, 503)

    def test_header_mode_get_and_post_send_auth_header(self):
        set_tool_configs({"api": {"base_url": "http://api.test", "auth_header": "ApiKey fk_test"}})
        sent = []

        def capture(request, timeout=None):
            sent.append(request.get_header("Authorization"))
            return _Body(b'{"success":true}')

        class Opener:
            def open(self, request, timeout=None):
                return capture(request, timeout)

        with patch("urllib.request.urlopen", side_effect=capture), \
                patch("urllib.request.build_opener", side_effect=lambda *h: Opener()):
            tools.http.get("api", "/x")
            tools.http.post("api", "/y", json={"a": 1})
        self.assertEqual(sent, ["ApiKey fk_test", "ApiKey fk_test"],
                         "GET without httpx must send auth_header like POST does")

    def test_network_errors_still_raise(self):
        with patch("urllib.request.urlopen", side_effect=urllib.error.URLError("connection refused")):
            with self.assertRaises(urllib.error.URLError):
                tools.http.get("api", "/x")

    def test_oauth_renews_once_on_401_through_the_fallback(self):
        cache_saved = tools._oauth_tokens
        tools._oauth_tokens = tools._OAuthTokenCache(clock=lambda: 1000.0)
        set_tool_configs({"api": {
            "base_url": "http://api.test", "timeout_seconds": 5, "auth_type": "oauth2_client_credentials",
            "oauth_token_url": "http://iam.test/oauth/token", "oauth_client_id": "c", "oauth_client_secret": "s",
        }})
        issued = []

        class TokenOpener:
            def open(self, request, timeout=None):
                issued.append(1)
                return _Body(json.dumps({"access_token": f"t{len(issued)}", "token_type": "Bearer",
                                         "expires_in": 900}).encode())

        seen = []

        def api(request, timeout=None):
            seen.append(request.get_header("Authorization"))
            if len(seen) == 1:
                raise _http_error(request.full_url, 401)
            return _Body(b'{"ok":true}')

        try:
            with patch("urllib.request.build_opener", side_effect=lambda *h: TokenOpener()), \
                    patch("urllib.request.urlopen", side_effect=api):
                resp = tools.http.get("api", "/x")
        finally:
            tools._oauth_tokens = cache_saved
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(seen, ["Bearer t1", "Bearer t2"])
        self.assertEqual(len(issued), 2)


if __name__ == "__main__":
    unittest.main()
