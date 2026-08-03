import os
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlparse


def _getenv(key: str, default: str | None = None) -> str | None:
    v = os.getenv(key)
    if v is None or v.strip() == "":
        return default
    return v.strip()


def _getenv_int(key: str, default: int) -> int:
    v = _getenv(key)
    if v is None:
        return default
    try:
        return int(v)
    except ValueError as exc:
        raise RuntimeError(f"{key} must be an integer") from exc


def _getenv_float(key: str, default: float) -> float:
    v = _getenv(key)
    if v is None:
        return default
    try:
        return float(v)
    except ValueError as exc:
        raise RuntimeError(f"{key} must be a number") from exc


def _getenv_bool(key: str, default: bool) -> bool:
    v = _getenv(key)
    if v is None:
        return default
    normalized = v.lower()
    if normalized in {"1", "true", "yes", "on"}:
        return True
    if normalized in {"0", "false", "no", "off"}:
        return False
    raise RuntimeError(f"{key} must be true or false")


def _validate_url(name: str, value: str) -> str:
    parsed = urlparse(value)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc or parsed.username or parsed.password:
        raise RuntimeError(f"{name} must be an http(s) URL without embedded credentials")
    return value.rstrip("/")


@dataclass(frozen=True)
class Config:
    worker_key: str
    worker_type: str
    server_base_url: str
    service_token: str

    heartbeat_sec: int = 30
    job_poll_sec: int = 5
    max_concurrent_jobs: int = 1

    work_dir: str = "/work"
    artifact_dir: str = "/artifacts"

    http_timeout_sec: float = 20.0
    http_max_retries: int = 5
    http_backoff_base_sec: float = 0.5
    http_backoff_max_sec: float = 10.0
    tls_verify: bool = True
    tls_ca_bundle: str = ""
    startup_retry_sec: int = 5
    max_download_bytes: int = 100 * 1024 * 1024

    # Grace period for cancel/stop (best-effort cooperative)
    job_cancel_grace_sec: int = 30

    # Media-service (internal auth for dataset download)
    media_service_url: str = ""
    internal_secret: str = ""


def load_config() -> Config:
    worker_key = _getenv("WORKER_KEY")
    worker_type = _getenv("WORKER_TYPE")
    server_base_url = _getenv("SERVER_BASE_URL")
    service_token = _getenv("SERVICE_TOKEN")

    missing = [k for k, v in {
        "WORKER_KEY": worker_key,
        "WORKER_TYPE": worker_type,
        "SERVER_BASE_URL": server_base_url,
        "SERVICE_TOKEN": service_token,
    }.items() if not v]

    if missing:
        raise RuntimeError(f"missing required env vars: {', '.join(missing)}")

    worker_type_val = str(worker_type)
    if worker_type_val not in {"training", "export", "verify"}:
        raise RuntimeError("WORKER_TYPE must be one of: training|export|verify")

    server_url = _validate_url("SERVER_BASE_URL", str(server_base_url))
    heartbeat_sec = _getenv_int("HEARTBEAT_SEC", 30)
    job_poll_sec = _getenv_int("JOB_POLL_SEC", 5)
    max_jobs = _getenv_int("MAX_CONCURRENT_JOBS", 1)
    timeout = _getenv_float("HTTP_TIMEOUT_SEC", 20.0)
    retries = _getenv_int("HTTP_MAX_RETRIES", 5)
    backoff_base = _getenv_float("HTTP_BACKOFF_BASE_SEC", 0.5)
    backoff_max = _getenv_float("HTTP_BACKOFF_MAX_SEC", 10.0)
    cancel_grace = _getenv_int("JOB_CANCEL_GRACE_SEC", 30)
    startup_retry = _getenv_int("STARTUP_RETRY_SEC", 5)
    max_download_bytes = _getenv_int("MAX_DOWNLOAD_BYTES", 100 * 1024 * 1024)
    numeric = {
        "HEARTBEAT_SEC": heartbeat_sec, "JOB_POLL_SEC": job_poll_sec,
        "MAX_CONCURRENT_JOBS": max_jobs, "HTTP_TIMEOUT_SEC": timeout,
        "HTTP_MAX_RETRIES": retries, "HTTP_BACKOFF_BASE_SEC": backoff_base,
        "HTTP_BACKOFF_MAX_SEC": backoff_max, "JOB_CANCEL_GRACE_SEC": cancel_grace,
        "STARTUP_RETRY_SEC": startup_retry,
        "MAX_DOWNLOAD_BYTES": max_download_bytes,
    }
    invalid = [name for name, value in numeric.items() if value <= 0]
    if invalid:
        raise RuntimeError(f"configuration values must be greater than zero: {', '.join(invalid)}")

    tls_ca_bundle = _getenv("TLS_CA_BUNDLE", "") or ""
    if tls_ca_bundle and not Path(tls_ca_bundle).is_file():
        raise RuntimeError("TLS_CA_BUNDLE must point to a readable CA bundle file")

    # MEDIA_SERVICE_URL is optional — defaults to SERVER_BASE_URL (monolith mode)
    media_service_url = _validate_url("MEDIA_SERVICE_URL", _getenv("MEDIA_SERVICE_URL") or server_url)

    return Config(
        worker_key=str(worker_key),
        worker_type=worker_type_val,
        server_base_url=server_url,
        service_token=str(service_token),
        heartbeat_sec=heartbeat_sec,
        job_poll_sec=job_poll_sec,
        max_concurrent_jobs=max_jobs,
        work_dir=_getenv("WORK_DIR", "/work") or "/work",
        artifact_dir=_getenv("ARTIFACT_DIR", "/artifacts") or "/artifacts",
        http_timeout_sec=timeout,
        http_max_retries=retries,
        http_backoff_base_sec=backoff_base,
        http_backoff_max_sec=backoff_max,
        tls_verify=_getenv_bool("TLS_VERIFY", True),
        tls_ca_bundle=tls_ca_bundle,
        startup_retry_sec=startup_retry,
        max_download_bytes=max_download_bytes,
        job_cancel_grace_sec=cancel_grace,
        media_service_url=media_service_url,
        internal_secret=_getenv("INTERNAL_SECRET") or _getenv("SERVICE_TOKEN", "") or "",
    )
