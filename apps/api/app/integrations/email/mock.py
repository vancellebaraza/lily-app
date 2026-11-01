"""Mock email: keeps messages in memory (tests) and writes files in development.

Nothing is sent anywhere. In development, open the newest file in apps/api/.dev-outbox/
to find the verification or reset link. Message text is never written to the logs.
"""

import json
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path

from app.config import get_settings
from app.integrations.email.base import EmailSender

OUTBOX_DIR = Path(__file__).resolve().parents[3] / ".dev-outbox"


@dataclass(frozen=True)
class SentEmail:
    to: str
    subject: str
    body: str


class MockEmail(EmailSender):
    def __init__(self) -> None:
        self.outbox: list[SentEmail] = []

    async def send(self, to: str, subject: str, body: str) -> None:
        self.outbox.append(SentEmail(to, subject, body))
        if get_settings().app_env == "development":
            OUTBOX_DIR.mkdir(exist_ok=True)
            stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%S%f")
            (OUTBOX_DIR / f"{stamp}.json").write_text(
                json.dumps({"to": to, "subject": subject, "body": body}, indent=2)
            )
