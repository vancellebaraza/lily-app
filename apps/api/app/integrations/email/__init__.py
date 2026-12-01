from functools import lru_cache

from app.config import get_settings
from app.integrations.email.base import EmailSender
from app.integrations.email.mock import MockEmail
from app.integrations.email.resend import ResendEmailProvider


@lru_cache
def get_email() -> EmailSender:
    settings = get_settings()
    if settings.email_provider == "mock":
        return MockEmail()
    if not settings.resend_api_key or not settings.email_from:
        raise RuntimeError("EMAIL_PROVIDER=resend needs RESEND_API_KEY and EMAIL_FROM")
    return ResendEmailProvider(
        settings.resend_api_key, settings.email_from, settings.email_reply_to
    )
