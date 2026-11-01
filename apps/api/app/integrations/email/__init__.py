from functools import lru_cache

from app.integrations.email.base import EmailSender
from app.integrations.email.mock import MockEmail


@lru_cache
def get_email() -> EmailSender:
    # Only the mock exists for now; real.py is not wired in.
    return MockEmail()
