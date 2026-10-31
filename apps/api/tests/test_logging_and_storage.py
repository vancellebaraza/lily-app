import json
import logging

from app.integrations.storage import get_storage
from app.integrations.storage.mock import MemoryStorage
from app.logging_setup import JsonFormatter, scrub


def test_scrub_masks_phone_and_secrets() -> None:
    out = scrub("call 254712345678 password=hunter2 token: abc123")
    assert "254712345678" not in out
    assert "254712***678" in out
    assert "hunter2" not in out and "abc123" not in out


def test_json_formatter_redacts_sensitive_context() -> None:
    record = logging.LogRecord("t", logging.INFO, "f", 1, "login for 254799000111", None, None)
    record.ctx = {"password": "x", "phone": "254799000111", "ok": 1}
    data = json.loads(JsonFormatter().format(record))
    assert data["password"] == "[redacted]"
    assert data["phone"] == "254799***111"
    assert "254799000111" not in json.dumps(data)


def test_tests_use_memory_storage() -> None:
    storage = get_storage()
    assert isinstance(storage, MemoryStorage)
    storage.put("a/b.pdf", b"hello", "application/pdf")
    head = storage.head("a/b.pdf")
    assert head is not None and head.size == 5
    storage.delete("a/b.pdf")
    storage.delete("a/b.pdf")
    assert storage.head("a/b.pdf") is None
