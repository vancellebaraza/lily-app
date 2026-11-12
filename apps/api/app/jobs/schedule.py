"""Queue payment jobs: the 30-second re-check of a new payment, and the reconcile that follows a
provider callback."""

import asyncio
import logging
import uuid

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
