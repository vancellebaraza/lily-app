"""Mock email: keeps messages in memory (tests) and writes files in development.

Nothing is sent anywhere. In development, open the newest files in apps/api/.dev-outbox/ to find
the verification or reset link. Message text is never written to the logs.
"""

import json
import logging
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

from app.config import get_settings
from app.integrations.email.base import EmailMessage, EmailSender

log = logging.getLogger(__name__)

OUTBOX_DIR = Path(__file__).resolve().parents[3] / ".dev-outbox"


@dataclass(frozen=True)
class SentEmail:
    to: str
    subject: str
    body: str  # the plain-text version
    html: str
    template: str


class MockEmail(EmailSender):
    def __init__(self) -> None:
        self.outbox: list[SentEmail] = []

    async def send(self, message: EmailMessage) -> None:
        settings = get_settings()
        if settings.is_production:  # nothing is kept: it holds one-time links
            log.warning(
                "email not sent: the mock provider is on",
                extra={"ctx": {"template": message.template}},
            )
            return
        sent = SentEmail(message.to, message.subject, message.text, message.html, message.template)
        self.outbox.append(sent)
        if settings.app_env == "development":
            OUTBOX_DIR.mkdir(exist_ok=True)
            stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%S%f")
            (OUTBOX_DIR / f"{stamp}.json").write_text(
                json.dumps({"to": sent.to, "subject": sent.subject, "body": sent.body}, indent=2),
                encoding="utf-8",
            )
            (OUTBOX_DIR / f"{stamp}.html").write_text(sent.html, encoding="utf-8")
