"""JSON logging with automatic removal of secrets and phone numbers."""

import json
import logging
import re
import sys
from contextvars import ContextVar

request_id_var: ContextVar[str] = ContextVar("request_id", default="-")

_PHONE = re.compile(r"\b254(\d{3})\d{3}(\d{3})\b")
_SECRET_KV = re.compile(
    r"(?i)(password|token|secret|authorization|cookie|csrf)(\"?\s*[:=]\s*\"?)([^\s\",&]+)"
)
_SENSITIVE_KEYS = {"password", "new_password", "token", "secret", "authorization", "cookie"}


def mask_phone(phone: str) -> str:
    """254712345678 -> 254712***678. Anything else is masked down to its last 3 characters."""
    if re.fullmatch(r"254\d{9}", phone):
        return f"{phone[:6]}***{phone[-3:]}"
    return "***" + phone[-3:] if len(phone) > 3 else "***"


def scrub(text: str) -> str:
    """Mask phone numbers (254712345678 -> 254712***678) and credential-looking values."""
    text = _PHONE.sub(lambda m: f"254{m.group(1)}***{m.group(2)}", text)
    return _SECRET_KV.sub(lambda m: f"{m.group(1)}{m.group(2)}[redacted]", text)


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, object] = {
            "ts": self.formatTime(record, "%Y-%m-%dT%H:%M:%S%z"),
            "level": record.levelname,
            "logger": record.name,
            "msg": scrub(record.getMessage()),
            "request_id": request_id_var.get(),
        }
        extra = getattr(record, "ctx", None)
        if isinstance(extra, dict):
            for key, value in extra.items():
                if key.lower() in _SENSITIVE_KEYS:
                    payload[key] = "[redacted]"
                else:
                    payload[key] = scrub(value) if isinstance(value, str) else value
        if record.exc_info:
            payload["exc"] = scrub(self.formatException(record.exc_info))
        return json.dumps(payload, default=str)


def configure_logging(level: str = "INFO") -> None:
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(JsonFormatter())
    root = logging.getLogger()
    root.handlers = [handler]
    root.setLevel(level.upper())
    # uvicorn's access log would print raw query strings; we log requests ourselves.
    logging.getLogger("uvicorn.access").disabled = True


_CALLBACK_PATH = re.compile(r"^(/api/payments/callback/).*$")


def loggable_path(path: str) -> str:
    """The callback address carries a secret in the URL; never log it."""
    return _CALLBACK_PATH.sub(r"\1[redacted]", path)
