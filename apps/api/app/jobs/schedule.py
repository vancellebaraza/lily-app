"""Queue background jobs: the 30-second re-check of a new payment, the reconcile that follows a
provider callback, and every email."""

import asyncio
import importlib
import logging
import uuid
from typing import Any

log = logging.getLogger(__name__)

RECHECK_DELAY_SECONDS = 30
QUEUE_TIMEOUT_SECONDS = 2.0  # the callback must answer fast, even when the queue is down


def enqueue_recheck(payment_id: uuid.UUID) -> None:
    from app.jobs.payments import recheck_payment

    recheck_payment.apply_async(args=(str(payment_id),), countdown=RECHECK_DELAY_SECONDS)


def enqueue_reconcile(payment_id: uuid.UUID) -> None:
    from app.jobs.payments import reconcile_payment

    reconcile_payment.apply_async(
        args=(str(payment_id),),
        retry_policy={"max_retries": 1, "interval_start": 0, "interval_max": 0.2},
    )


def enqueue_email(payload: dict[str, Any]) -> None:
    from app.jobs.emails import HIDDEN, send_email

    send_email.apply_async(
        args=(payload,),
        retry_policy={"max_retries": 1, "interval_start": 0, "interval_max": 0.2},
        **HIDDEN,
    )


async def schedule_email(to: str, template: str, data: dict[str, str] | None = None) -> bool:
    """Queue one email. Never raises and never waits long: a failure here must not fail the request
    or the payment that caused it. Returns whether it is known to be queued. After an error the
    email is lost; after a timeout the publish carries on and may still succeed."""
    payload = {"to": to, "template": template, "data": data or {}, "key": uuid.uuid4().hex}
    try:
        # Loading the task code is slow the first time, so it is not on the queue's time limit.
        await asyncio.to_thread(importlib.import_module, "app.jobs.emails")
        await asyncio.wait_for(
            asyncio.to_thread(enqueue_email, payload), timeout=QUEUE_TIMEOUT_SECONDS
        )
    except TimeoutError:
        log.warning(
            "queueing an email is slow; it may still be sent",
            extra={"ctx": {"template": template}},
        )
        return False
    except Exception as exc:
        log.warning(
            "could not queue an email",
            extra={"ctx": {"template": template, "type": type(exc).__name__}},
        )
        return False
    return True


async def schedule_reconcile(payment_id: uuid.UUID) -> bool:
    """Queue the job that asks the provider about this payment. Never raises and never waits long:
    if the queue is down or slow, the once-a-minute sweep still finds the payment. Returns whether
    it was queued."""
    try:
        await asyncio.wait_for(
            asyncio.to_thread(enqueue_reconcile, payment_id), timeout=QUEUE_TIMEOUT_SECONDS
        )
    except Exception as exc:  # includes the timeout
        log.warning(
            "could not queue the payment reconcile; the sweep will pick it up",
            extra={"ctx": {"payment_id": str(payment_id), "type": type(exc).__name__}},
        )
        return False
    return True


async def schedule_recheck(payment_id: uuid.UUID) -> None:
    """Never fails the request: if the queue is down, the once-a-minute sweep still finds it."""
    try:
        await asyncio.to_thread(enqueue_recheck, payment_id)  # sync Redis call, off the loop
    except Exception as exc:
        log.warning(
            "could not queue the payment re-check",
            extra={"ctx": {"payment_id": str(payment_id), "type": type(exc).__name__}},
        )
