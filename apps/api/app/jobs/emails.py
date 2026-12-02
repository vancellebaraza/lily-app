"""Sending email in the background worker, with retries.

The job reads no database: everything it needs is in the queued payload (strings only). The payload
can hold a one-time link token; it stays in Redis only until the email is sent or given up. It is
never logged, and the task's arguments are hidden from Celery's own output.
"""

import logging
from typing import Any

from app.celery_app import celery_app
from app.config import get_settings
from app.email_templates import render
from app.integrations.email import get_email
from app.integrations.email.base import EmailError, EmailMessage, EmailRejected
from app.jobs.payments import run_async

log = logging.getLogger(__name__)

# Seconds before each further attempt: about 40 minutes in all, inside a reset link's hour.
RETRY_DELAYS = (30, 60, 120, 300, 600, 1200)
HIDDEN: dict[str, Any] = {"argsrepr": "(hidden)", "kwargsrepr": "{}"}
STAGING_SUBJECT_PREFIX = "[STAGING] "


def outgoing_subject(subject: str) -> str:
    """Every email from staging says so in its subject, so nobody takes it for a real one."""
    return STAGING_SUBJECT_PREFIX + subject if get_settings().is_staging else subject


async def send_email_job(payload: dict[str, Any]) -> None:
    rendered = render(payload["template"], payload["data"])
    await get_email().send(
        EmailMessage(
            to=payload["to"],
            subject=outgoing_subject(rendered.subject),
            text=rendered.text,
            html=rendered.html,
            idempotency_key=payload["key"],
            template=payload["template"],
        )
    )


@celery_app.task(name="email.send", bind=True, max_retries=len(RETRY_DELAYS))
def send_email(self: Any, payload: dict[str, Any]) -> None:
    ctx = {"template": payload.get("template"), "email_id": payload.get("key")}
    try:
        run_async(send_email_job(payload))
    except EmailRejected as exc:
        log.error("email refused, not retried", extra={"ctx": {**ctx, "why": str(exc)}})
    except Exception as exc:
        # Only our own errors are quoted: another one could carry the address or the content.
        why = str(exc) if isinstance(exc, EmailError) else type(exc).__name__
        attempt = self.request.retries
        if attempt >= len(RETRY_DELAYS):
            log.error("email given up", extra={"ctx": {**ctx, "why": why}})
            return
        log.warning("email not sent, will retry", extra={"ctx": {**ctx, "why": why}})
        raise self.retry(countdown=RETRY_DELAYS[attempt], exc=EmailError(why), **HIDDEN) from None
    else:
        log.info("email sent", extra={"ctx": ctx})
