import os
from dataclasses import dataclass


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
    except ValueError:
        return default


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
    if worker_type_val not in {"training", "verify"}:
        raise RuntimeError("WORKER_TYPE must be one of: training|verify")

    # MEDIA_SERVICE_URL is optional — defaults to SERVER_BASE_URL (monolith mode)
    media_service_url = _getenv("MEDIA_SERVICE_URL") or str(server_base_url)

    return Config(
        worker_key=str(worker_key),
        worker_type=worker_type_val,
        server_base_url=str(server_base_url).rstrip("/"),
        service_token=str(service_token),
        heartbeat_sec=_getenv_int("HEARTBEAT_SEC", 30),
        job_poll_sec=_getenv_int("JOB_POLL_SEC", 5),
        max_concurrent_jobs=_getenv_int("MAX_CONCURRENT_JOBS", 1),
        work_dir=_getenv("WORK_DIR", "/work") or "/work",
        artifact_dir=_getenv("ARTIFACT_DIR", "/artifacts") or "/artifacts",
        job_cancel_grace_sec=_getenv_int("JOB_CANCEL_GRACE_SEC", 30),
        media_service_url=media_service_url.rstrip("/"),
        internal_secret=_getenv("INTERNAL_SECRET") or _getenv("SERVICE_TOKEN", "") or "",
    )
