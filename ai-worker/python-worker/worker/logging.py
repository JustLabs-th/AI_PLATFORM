import json
import logging
import os
import sys
from datetime import datetime, timezone
from typing import Any


def _rfc3339_now() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        base: dict[str, Any] = {
            "time": _rfc3339_now(),
            "level": record.levelname,
            "msg": record.getMessage(),
            "logger": record.name,
        }

        # Merge extra fields
        extra = {
            k: v
            for k, v in record.__dict__.items()
            if k not in {
                "name",
                "msg",
                "args",
                "levelname",
                "levelno",
                "pathname",
                "filename",
                "module",
                "exc_info",
                "exc_text",
                "stack_info",
                "lineno",
                "funcName",
                "created",
                "msecs",
                "relativeCreated",
                "thread",
                "threadName",
                "processName",
                "process",
            }
        }
        if extra:
            base.update(extra)

        if record.exc_info:
            base["error"] = self.formatException(record.exc_info)

        return json.dumps(base, ensure_ascii=False)


def configure_logging(cfg) -> None:  # cfg: worker.config.Config
    level = os.getenv("LOG_LEVEL", "INFO").upper()
    root = logging.getLogger()
    root.setLevel(level)

    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(JsonFormatter())
    root.handlers.clear()
    root.addHandler(handler)

    # Reduce noisy libs
    logging.getLogger("urllib3").setLevel(max(logging.WARNING, root.level))
    logging.getLogger("requests").setLevel(max(logging.WARNING, root.level))


def get_logger(name: str) -> logging.Logger:
    return logging.getLogger(name)
