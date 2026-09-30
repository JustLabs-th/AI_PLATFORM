import base64
import contextlib
import io
import json
import logging
import os
import sys
import tempfile
import threading
import time
import types
import unittest
from unittest.mock import patch

import tools
from tools import configure_workflow, set_tool_configs

TOKEN_URL = "http://iam.test/oauth/token"
SECRET = "client-secret-value"

OAUTH_CONFIG = {
    "base_url": "http://api.test",
    "timeout_seconds": 5,
    "auth_type": "oauth2_client_credentials",
    "oauth_token_url": TOKEN_URL,
    "oauth_client_id": "station-1",
    "oauth_client_secret": SECRET,
    "oauth_audience": "THREADLINE",
}


class FakeResponse:
    def __init__(self, status_code, payload=None):
        self.status_code = status_code
        self.content = json.dumps(payload).encode() if payload is not None else b""

    def json(self):
        return json.loads(self.content)


class FakeHTTPX(types.ModuleType):
    """Stands in for httpx: records every request, answers from scripts."""

    def __init__(self):
        super().__init__("httpx")
        self.lock = threading.Lock()
        self.token_calls = []
        self.api_calls = []
        self.token_statuses = []   # consumed per token request; default 200
        self.api_statuses = []     # consumed per API request; default 200
        self.expires_in = 900
        self.token_delay = 0.0
        self.issued = 0

    def post(self, url, **kwargs):
        if url == TOKEN_URL:
            with self.lock:
                self.token_calls.append(kwargs)
                status = self.token_statuses.pop(0) if self.token_statuses else 200
                self.issued += 1
                number = self.issued
            if self.token_delay:
                time.sleep(self.token_delay)
            if status != 200:
                return FakeResponse(status, {"error": "invalid_client", "echo": SECRET})
            return FakeResponse(200, {"access_token": f"token-{number}", "token_type": "Bearer",
                                      "expires_in": self.expires_in})
        return self._api("POST", url, kwargs)

    def get(self, url, **kwargs):
        return self._api("GET", url, kwargs)

    def _api(self, method, url, kwargs):
        with self.lock:
            self.api_calls.append((method, url, dict(kwargs.get("headers") or {})))
            status = self.api_statuses.pop(0) if self.api_statuses else 200
        return FakeResponse(status, {"data": {"text_result": "OK"}})


class FakeClock:
    def __init__(self):
        self.now = 1000.0

    def __call__(self):
        return self.now


class OAuthTestCase(unittest.TestCase):
    def setUp(self):
        self.httpx = FakeHTTPX()
        self._httpx_saved = sys.modules.get("httpx", "__missing__")
        sys.modules["httpx"] = self.httpx
        self.clock = FakeClock()
        self._cache_saved = tools._oauth_tokens
        tools._oauth_tokens = tools._OAuthTokenCache(clock=self.clock)
        set_tool_configs({"threadline": dict(OAUTH_CONFIG)})

    def tearDown(self):
        tools._oauth_tokens = self._cache_saved
        if self._httpx_saved == "__missing__":
            sys.modules.pop("httpx", None)
        else:
            sys.modules["httpx"] = self._httpx_saved
        os.environ.pop("AI_TOOL_HEALTH_DIR", None)

    def auth_headers(self):
        return [headers.get("Authorization") for _, _, headers in self.httpx.api_calls]


class TokenLifecycleTest(OAuthTestCase):
    def test_first_call_fetches_and_second_reuses(self):
        first = tools.http.get("threadline", "/api/v1/machines/01/sizemark-ocr")
        second = tools.http.get("threadline", "/api/v1/machines/01/sizemark-ocr")
        self.assertEqual((first.status_code, second.status_code), (200, 200))
        self.assertEqual(len(self.httpx.token_calls), 1)
        self.assertEqual(self.auth_headers(), ["Bearer token-1", "Bearer token-1"])
        call = self.httpx.token_calls[0]
        self.assertEqual(call["data"], {"grant_type": "client_credentials", "audience": "THREADLINE"})
        self.assertEqual(call["auth"], ("station-1", SECRET))
        self.assertEqual(call["timeout"], 5)
        self.assertEqual(self.httpx.api_calls[0][1], "http://api.test/api/v1/machines/01/sizemark-ocr")

    def test_renews_when_less_than_60s_remain_using_expires_in(self):
        self.httpx.expires_in = 900
        tools.http.get("threadline", "/a")
        self.clock.now += 839          # 61 s left: reuse
        tools.http.get("threadline", "/a")
        self.assertEqual(len(self.httpx.token_calls), 1)
        self.clock.now += 2            # 59 s left: renew
        tools.http.get("threadline", "/a")
        self.assertEqual(len(self.httpx.token_calls), 2)
        self.assertEqual(self.auth_headers()[-1], "Bearer token-2")

    def test_short_lifetime_is_not_hard_coded(self):
        self.httpx.expires_in = 100    # margin becomes 50 s
        tools.http.get("threadline", "/a")
        self.clock.now += 49
        tools.http.get("threadline", "/a")
        self.assertEqual(len(self.httpx.token_calls), 1)
        self.clock.now += 2
        tools.http.get("threadline", "/a")
        self.assertEqual(len(self.httpx.token_calls), 2)

    def test_post_uses_the_same_token(self):
        tools.http.get("threadline", "/a")
        tools.http.post("threadline", "/b", json={"x": 1})
        self.assertEqual(len(self.httpx.token_calls), 1)
        self.assertEqual(self.auth_headers(), ["Bearer token-1", "Bearer token-1"])


class UnauthorizedRetryTest(OAuthTestCase):
    def test_401_renews_and_retries_once(self):
        self.httpx.api_statuses = [401, 200]
        response = tools.http.get("threadline", "/a")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(self.httpx.token_calls), 2)
        self.assertEqual(self.auth_headers(), ["Bearer token-1", "Bearer token-2"])

    def test_second_401_is_returned_not_looped(self):
        self.httpx.api_statuses = [401, 401, 401]
        response = tools.http.get("threadline", "/a")
        self.assertEqual(response.status_code, 401)
        self.assertEqual(len(self.httpx.api_calls), 2)
        self.assertEqual(len(self.httpx.token_calls), 2)

    def test_403_404_500_do_not_renew(self):
        for status in (403, 404, 500):
            self.httpx.api_statuses = [status]
            response = tools.http.get("threadline", "/a")
            self.assertEqual(response.status_code, status)
        self.assertEqual(len(self.httpx.token_calls), 1)
        self.assertEqual(len(self.httpx.api_calls), 3)


class ConcurrencyTest(OAuthTestCase):
    def test_concurrent_calls_make_one_token_request(self):
        self.httpx.token_delay = 0.2
        barrier = threading.Barrier(12)
        errors = []

        def call():
            try:
                barrier.wait()
                tools.http.get("threadline", "/a")
            except Exception as error:  # surfaced below
                errors.append(error)

        threads = [threading.Thread(target=call) for _ in range(12)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(5)
        self.assertEqual(errors, [])
        self.assertEqual(len(self.httpx.token_calls), 1)
        self.assertEqual(set(self.auth_headers()), {"Bearer token-1"})


class FailureTest(OAuthTestCase):
    def test_token_failure_is_clear_and_leaks_nothing(self):
        self.httpx.token_statuses = [401]
        stdout = io.StringIO()
        log_stream = io.StringIO()
        handler = logging.StreamHandler(log_stream)
        tools.logger.addHandler(handler)
        try:
            with contextlib.redirect_stdout(stdout):
                with self.assertRaises(RuntimeError) as ctx:
                    tools.http.get("threadline", "/a")
        finally:
            tools.logger.removeHandler(handler)
        message = str(ctx.exception)
        self.assertIn("threadline", message)
        self.assertIn("HTTP 401", message)
        self.assertNotIn(SECRET, message)
        self.assertNotIn(SECRET, log_stream.getvalue())
        self.assertEqual(stdout.getvalue(), "", "stdout is reserved for the NDJSON runner protocol")
        self.assertEqual(self.httpx.api_calls, [], "no API call without a token")

    def test_failure_cooldown_protects_the_rate_limited_endpoint(self):
        self.httpx.token_statuses = [500]
        for _ in range(3):
            with self.assertRaises(RuntimeError):
                tools.http.get("threadline", "/a")
        self.assertEqual(len(self.httpx.token_calls), 1)
        self.clock.now += tools._OAUTH_FAILURE_COOLDOWN_SECONDS + 0.1
        tools.http.get("threadline", "/a")
        self.assertEqual(len(self.httpx.token_calls), 2)

    def test_network_error_names_type_only(self):
        def boom(url, **kwargs):
            raise ConnectionError(f"cannot reach {url} with {kwargs.get('auth')}")
        self.httpx.post = boom
        with self.assertRaises(RuntimeError) as ctx:
            tools.http.get("threadline", "/a")
        self.assertIn("ConnectionError", str(ctx.exception))
        self.assertNotIn(SECRET, str(ctx.exception))
        self.assertIsNone(ctx.exception.__cause__)

    def test_missing_and_unresolved_config_fail_before_any_request(self):
        set_tool_configs({"threadline": {**OAUTH_CONFIG, "oauth_client_secret": ""}})
        with self.assertRaisesRegex(RuntimeError, "oauth_client_secret"):
            tools.http.get("threadline", "/a")
        tools._oauth_tokens = tools._OAuthTokenCache(clock=self.clock)
        set_tool_configs({"threadline": {**OAUTH_CONFIG, "oauth_client_secret": "${IAM_SECRET}"}})
        with self.assertRaisesRegex(RuntimeError, "unresolved secret binding"):
            tools.http.get("threadline", "/a")
        self.assertEqual(self.httpx.token_calls, [])

    def test_response_without_expires_in_is_rejected(self):
        self.httpx.expires_in = None
        with self.assertRaisesRegex(RuntimeError, "expires_in"):
            tools.http.get("threadline", "/a")


class HealthTest(OAuthTestCase):
    def test_health_loop_authenticates_with_the_same_provider(self):
        set_tool_configs({"threadline": {**OAUTH_CONFIG, "health_check_path": "/health"}})
        tools.http.get("threadline", "/a")

        class StopLoop(Exception):
            pass

        with patch.object(tools.time, "sleep", side_effect=StopLoop):
            with self.assertRaises(StopLoop):
                tools._http_health_loop("threadline")
        self.assertEqual(len(self.httpx.token_calls), 1)
        self.assertEqual(self.httpx.api_calls[-1][1], "http://api.test/health")
        self.assertEqual(self.auth_headers()[-1], "Bearer token-1")

    def test_health_files_hold_no_token_or_secret(self):
        with tempfile.TemporaryDirectory() as root:
            os.environ["AI_TOOL_HEALTH_DIR"] = root
            tools.http.get("threadline", "/a")
            self.httpx.token_statuses = [401]
            self.clock.now += 10_000
            with self.assertRaises(RuntimeError):
                tools.http.get("threadline", "/a")
            contents = "".join(open(os.path.join(root, name), encoding="utf-8").read()
                               for name in os.listdir(root))
        self.assertTrue(contents)
        for forbidden in (SECRET, "token-1", "Bearer"):
            self.assertNotIn(forbidden, contents)


class HeaderModeRegressionTest(OAuthTestCase):
    def test_absent_and_header_auth_type_send_auth_header_unchanged(self):
        for auth_type in (None, "header"):
            config = {"base_url": "http://api.test", "auth_header": "Bearer static-token"}
            if auth_type:
                config["auth_type"] = auth_type
            set_tool_configs({"legacy": config})
            tools.http.get("legacy", "/a")
            tools.http.post("legacy", "/b", json={"x": 1})
        self.assertEqual(self.httpx.token_calls, [])
        self.assertEqual(self.auth_headers(), ["Bearer static-token"] * 4)

    def test_header_mode_does_not_retry_401(self):
        set_tool_configs({"legacy": {"base_url": "http://api.test", "auth_header": "Bearer static"}})
        self.httpx.api_statuses = [401]
        self.assertEqual(tools.http.get("legacy", "/a").status_code, 401)
        self.assertEqual(len(self.httpx.api_calls), 1)

    def test_unknown_auth_type_is_rejected(self):
        set_tool_configs({"odd": {"base_url": "http://api.test", "auth_type": "basic"}})
        with self.assertRaisesRegex(ValueError, "auth_type"):
            tools.http.get("odd", "/a")


class UrllibFallbackTest(unittest.TestCase):
    """Without httpx, the token request and the API call both go through the
    tool's urllib opener (no proxy, verified TLS)."""

    def setUp(self):
        self._httpx_saved = sys.modules.get("httpx", "__missing__")
        sys.modules["httpx"] = None
        self._cache_saved = tools._oauth_tokens
        tools._oauth_tokens = tools._OAuthTokenCache(clock=FakeClock())
        set_tool_configs({"threadline": dict(OAUTH_CONFIG)})

    def tearDown(self):
        tools._oauth_tokens = self._cache_saved
        if self._httpx_saved == "__missing__":
            sys.modules.pop("httpx", None)
        else:
            sys.modules["httpx"] = self._httpx_saved

    def test_post_fetches_token_with_basic_auth_then_sends_bearer(self):
        requests = []

        class Opener:
            def open(self, request, timeout=None):
                requests.append(request)
                if request.full_url == TOKEN_URL:
                    body = {"access_token": "urllib-token", "token_type": "Bearer", "expires_in": 900}
                    return io.BytesIO(json.dumps(body).encode())
                return io.BytesIO(b'{"ok":true}')

        with patch("urllib.request.build_opener", side_effect=lambda *handlers: Opener()):
            result = tools.http.post("threadline", "/ingest", json={"a": 1})
        self.assertEqual(result, b'{"ok":true}')
        token_request, api_request = requests
        expected_basic = base64.b64encode(f"station-1:{SECRET}".encode()).decode()
        self.assertEqual(token_request.get_header("Authorization"), f"Basic {expected_basic}")
        self.assertEqual(token_request.data, b"grant_type=client_credentials&audience=THREADLINE")
        self.assertEqual(api_request.get_header("Authorization"), "Bearer urllib-token")


class SecretBindingTest(unittest.TestCase):
    def setUp(self):
        tools._workflow_secrets = None

    def tearDown(self):
        tools._workflow_secrets = None
        os.environ.pop(tools._WORKFLOW_SECRETS_ENV, None)

    @staticmethod
    def definition(config):
        return {"nodes": [
            {"id": "n1", "type": "tool", "data": {"toolType": "http", "tool_key": "threadline", "config": config}},
        ]}

    def test_configure_workflow_substitutes_and_removes_the_variable(self):
        os.environ[tools._WORKFLOW_SECRETS_ENV] = base64.b64encode(
            json.dumps({"IAM_SECRET": SECRET, "HOST": "api.test"}).encode()).decode()
        configure_workflow(self.definition({
            "oauth_client_secret": "${IAM_SECRET}",
            "base_url": "http://${HOST}/v1",
            "nested": {"items": ["${IAM_SECRET}", "${lower}", 3]},
        }), {})
        config = tools._tool_configs["threadline"]
        self.assertEqual(config["oauth_client_secret"], SECRET)
        self.assertEqual(config["base_url"], "http://api.test/v1")
        self.assertEqual(config["nested"]["items"], [SECRET, "${lower}", 3])
        self.assertNotIn(tools._WORKFLOW_SECRETS_ENV, os.environ,
                         "secrets must not stay in the environment user code inherits")

    def test_unresolved_reference_warns_with_key_only(self):
        with self.assertLogs(tools.logger, level="WARNING") as logs:
            configure_workflow(self.definition({"oauth_client_secret": "${IAM_SECRET}"}), {})
        self.assertIn("IAM_SECRET", "\n".join(logs.output))
        self.assertEqual(tools._tool_configs["threadline"]["oauth_client_secret"], "${IAM_SECRET}")

    def test_malformed_variable_fails_without_echoing_it(self):
        os.environ[tools._WORKFLOW_SECRETS_ENV] = "not-base64-" + SECRET
        with self.assertRaises(RuntimeError) as ctx:
            configure_workflow(self.definition({}), {})
        self.assertNotIn(SECRET, str(ctx.exception))


if __name__ == "__main__":
    unittest.main()
