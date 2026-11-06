"""Queue the 30-second re-check of a new payment."""

import asyncio
import logging
import uuid

log = logging.getLogger(__name__)

RECHECK_DELAY_SECONDS = 30


def enqueue_recheck(payment_id: uuid.UUID) -> None:
    from app.jobs.payments import recheck_payment

    recheck_payment.apply_async(args=(str(payment_id),), countdown=RECHECK_DELAY_SECONDS)


async def schedule_recheck(payment_id: uuid.UUID) -> None:
    """Never fails the request: if the queue is down, the once-a-minute sweep still finds it."""
    try:
        await asyncio.to_thread(enqueue_recheck, payment_id)  # sync Redis call, off the loop
    except Exception as exc:
        log.warning(
            "could not queue the payment re-check",
            extra={"ctx": {"payment_id": str(payment_id), "type": type(exc).__name__}},
        )
