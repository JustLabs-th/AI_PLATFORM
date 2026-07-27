import json
import logging
from dataclasses import dataclass
from typing import Any, Optional

import requests
import urllib3

urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)

from worker.utils import backoff_sleep


class _NumpyEncoder(json.JSONEncoder):
    """Converts numpy scalars/arrays to native Python types for JSON serialization."""
    def default(self, obj: Any) -> Any:
        try:
            import numpy as np
            if isinstance(obj, np.integer):
                return int(obj)
            if isinstance(obj, np.floating):
                return float(obj)
            if isinstance(obj, np.ndarray):
                return obj.tolist()
            if isinstance(obj, np.bool_):
                return bool(obj)
        except ImportError:
            pass
        return super().default(obj)


@dataclass(frozen=True)
class HttpConfig:
    base_url: str
    service_token: str
    timeout_sec: float
    max_retries: int
    backoff_base_sec: float
    backoff_max_sec: float


class HttpError(RuntimeError):
    def __init__(self, status_code: int, message: str, body: Any | None = None):
        super().__init__(f"http {status_code}: {message}")
        self.status_code = status_code
        self.message = message
        self.body = body


class HttpClient:
    def __init__(self, cfg) -> None:  # cfg: worker.config.Config
        self._log = logging.getLogger("http_client")
        self._cfg = HttpConfig(
            base_url=cfg.server_base_url,
            service_token=cfg.service_token,
            timeout_sec=float(getattr(cfg, "http_timeout_sec", 20.0)),
            max_retries=int(getattr(cfg, "http_max_retries", 5)),
            backoff_base_sec=float(getattr(cfg, "http_backoff_base_sec", 0.5)),
            backoff_max_sec=float(getattr(cfg, "http_backoff_max_sec", 10.0)),
        )
        self._s = requests.Session()
        self._s.verify = False  # self-signed cert on LAN server

    def close(self) -> None:
        try:
            self._s.close()
        except Exception:
            return

    def post_json(self, path: str, payload: dict[str, Any]) -> Any:
        url = f"{self._cfg.base_url}{path}"
        headers = {
            "Content-Type": "application/json",
            "Accept": "application/json",
            "Authorization": f"Bearer {self._cfg.service_token}",
        }

        last_exc: Optional[Exception] = None
        for attempt in range(1, self._cfg.max_retries + 1):
            try:
                resp = self._s.post(
                    url,
                    data=json.dumps(payload, cls=_NumpyEncoder),
                    headers=headers,
                    timeout=self._cfg.timeout_sec,
                )

                # Retry on transient statuses
                if resp.status_code in {502, 503, 504}:
                    self._log.warning(
                        "http_transient",
                        extra={"url": url, "status": resp.status_code, "attempt": attempt},
                    )
                    backoff_sleep(attempt, self._cfg.backoff_base_sec, self._cfg.backoff_max_sec)
                    continue

                body_text = resp.text
                try:
                    body = resp.json() if body_text else None
                except Exception:
                    body = {"raw": body_text}

                if resp.status_code >= 400:
                    msg = "request_failed"
                    if isinstance(body, dict):
                        # Support global envelope error
                        err = body.get("error")
                        if isinstance(err, dict) and err.get("message"):
                            msg = str(err.get("message"))
                    raise HttpError(resp.status_code, msg, body)

                return self._unwrap_success(body)

            except (requests.Timeout, requests.ConnectionError) as e:
                last_exc = e
                self._log.warning(
                    "http_retry",
                    extra={"url": url, "attempt": attempt, "error": str(e)},
                )
                backoff_sleep(attempt, self._cfg.backoff_base_sec, self._cfg.backoff_max_sec)
                continue

            except HttpError:
                raise

            except Exception as e:
                last_exc = e
                self._log.exception("http_unexpected", extra={"url": url, "attempt": attempt})
                backoff_sleep(attempt, self._cfg.backoff_base_sec, self._cfg.backoff_max_sec)
                continue

        raise RuntimeError(f"http request failed after retries: {url}; last_error={last_exc}")

    def post_file(self, path: str, file_path: str, name: str, content_type: str = "application/octet-stream") -> Any:
        """Upload a file via multipart/form-data. Returns unwrapped response data.

        Uses a longer timeout (5 min) since model files can be large.
        Retries on transient errors same as post_json.
        """
        url = f"{self._cfg.base_url}{path}"
        headers = {
            "Accept": "application/json",
            "Authorization": f"Bearer {self._cfg.service_token}",
        }
        upload_timeout = max(self._cfg.timeout_sec, 300.0)  # at least 5 minutes for large files

        last_exc: Optional[Exception] = None
        for attempt in range(1, self._cfg.max_retries + 1):
            try:
                with open(file_path, "rb") as f:
                    resp = self._s.post(
                        url,
                        files={"file": (name, f, content_type)},
                        data={"name": name},
                        headers=headers,
                        timeout=upload_timeout,
                    )

                if resp.status_code in {502, 503, 504}:
                    self._log.warning(
                        "upload_transient",
                        extra={"url": url, "status": resp.status_code, "attempt": attempt},
                    )
                    backoff_sleep(attempt, self._cfg.backoff_base_sec, self._cfg.backoff_max_sec)
                    continue

                body_text = resp.text
                try:
                    body = resp.json() if body_text else None
                except Exception:
                    body = {"raw": body_text}
                if resp.status_code >= 400:
                    msg = "upload_failed"
                    if isinstance(body, dict):
                        err = body.get("error")
                        if isinstance(err, dict) and err.get("message"):
                            msg = str(err.get("message"))
                    raise HttpError(resp.status_code, msg, body)
                return self._unwrap_success(body)

            except (requests.Timeout, requests.ConnectionError) as e:
                last_exc = e
                self._log.warning(
                    "upload_retry",
                    extra={"url": url, "attempt": attempt, "error": str(e)},
                )
                backoff_sleep(attempt, self._cfg.backoff_base_sec, self._cfg.backoff_max_sec)
                continue

            except HttpError:
                raise

            except Exception as e:
                last_exc = e
                self._log.exception("upload_unexpected", extra={"url": url, "attempt": attempt})
                backoff_sleep(attempt, self._cfg.backoff_base_sec, self._cfg.backoff_max_sec)
                continue

        raise RuntimeError(f"file upload failed after retries: {url}; last_error={last_exc}")

    def _unwrap_success(self, body: Any) -> Any:
        # Control plane services use global success envelope.
        if isinstance(body, dict) and "success" in body:
            if body.get("success") is True:
                return body.get("data")
            err = body.get("error")
            if isinstance(err, dict):
                raise RuntimeError(f"server_error: {err.get('code')} {err.get('message')}")
            raise RuntimeError("server_error")
        return body
