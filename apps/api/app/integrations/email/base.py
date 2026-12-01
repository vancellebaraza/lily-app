"""Email sending interface."""

from abc import ABC, abstractmethod
from dataclasses import dataclass


@dataclass(frozen=True)
class EmailMessage:
    to: str
    subject: str
    text: str
    html: str
    # The same key on every attempt at one email, so a retry cannot send it twice.
    idempotency_key: str = ""
    template: str = ""  # which kind of email: safe to log


class EmailError(Exception):
    """The email was not sent; trying again later may work. The text holds no secrets, address
    or message content."""


class EmailRejected(EmailError):
    """The provider refused the email; trying the same one again cannot work."""


class EmailSender(ABC):
    @abstractmethod
    async def send(self, message: EmailMessage) -> None:
        """Send one email, once. Raise EmailError or EmailRejected when it was not sent."""
