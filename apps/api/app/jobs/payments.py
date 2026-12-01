"""Background payment jobs.

Each job is an async function (called directly by the tests) wrapped by a thin Celery task that
runs it on one long-lived event loop per worker process, so the shared database and Redis
connections stay valid between tasks. All jobs go through PaymentService.reconcile, so the rules
(provider is the truth, a confirmed success always unlocks, repeats are harmless) live in one place.
"""

import asyncio
import logging
import uuid
from collections.abc import Coroutine
from typing import Any

from app.celery_app import celery_app
from app.db import get_sessionmaker
from app.integrations.payments import get_payment_provider
from app.repositories.payments import PaymentWorkerRepository
from app.services.payments import (
    EXPIRED_REQUERY_SECONDS,
    LATE_SUCCESS_WINDOW,
    RECHECK_AFTER_SECONDS,
    PaymentService,
)

log = logging.getLogger(__name__)

_loop: asyncio.AbstractEventLoop | None = None


def run_async[T](coro: Coroutine[Any, Any, T]) -> T:
    """Run a coroutine to completion on this worker process's own event loop."""
    global _loop
    if _loop is None or _loop.is_closed():
        _loop = asyncio.new_event_loop()
    return _loop.run_until_complete(coro)


# --- the jobs -----------------------------------------------------------------------------


async def recheck_payment_job(payment_id: uuid.UUID) -> str:
    """Ask the provider about one payment (queued 30 seconds after it starts, and by a callback)."""
    async with get_sessionmaker()() as db:
        return await PaymentService(db, get_payment_provider()).reconcile(payment_id)


async def sweep_pending_job() -> int:
    """The safety net for a lost callback. Re-check every payment that is still unresolved:

    * pending for more than 30 seconds, and
    * expired but not asked about for 5 minutes,

    for 24 hours after it was created. Everything goes through PaymentService.reconcile, so a late
    success unlocks through the same single path as a callback. Returns how many were checked."""
    async with get_sessionmaker()() as db:
        ids = await PaymentWorkerRepository(db).unresolved_ids(
            pending_older_than=RECHECK_AFTER_SECONDS,
            expired_requery_every=EXPIRED_REQUERY_SECONDS,
            window_seconds=int(LATE_SUCCESS_WINDOW.total_seconds()),
        )
    for payment_id in ids:
        try:
            await recheck_payment_job(payment_id)
        except Exception as exc:  # one bad payment must not stop the rest
            log.error(
                "sweep could not check a payment",
                extra={"ctx": {"payment_id": str(payment_id), "type": type(exc).__name__}},
            )
    return len(ids)


async def expire_stale_job() -> int:
    """Expire pending payments past their 15 minutes, after one last question to the provider
    (a success found then unlocks instead of expiring). Payments with a success callback are not
    expired; those still unsettled after 24 hours are held for review here. Returns how many became
    expired."""
    async with get_sessionmaker()() as db:
        workers = PaymentWorkerRepository(db)
        ids = await workers.due_for_expiry_ids()
        overdue = await workers.unsettled_overdue_ids(int(LATE_SUCCESS_WINDOW.total_seconds()))
    expired = 0
    for payment_id in ids:
        try:
            async with get_sessionmaker()() as db:
                outcome = await PaymentService(db, get_payment_provider()).expire(payment_id)
            expired += outcome == "expired"
        except Exception as exc:
            log.error(
                "expiry could not process a payment",
                extra={"ctx": {"payment_id": str(payment_id), "type": type(exc).__name__}},
            )
    for payment_id in overdue:
        try:
            async with get_sessionmaker()() as db:
                await PaymentService(db, get_payment_provider()).give_up(payment_id)
        except Exception as exc:
            log.error(
                "could not close an unsettled payment",
                extra={"ctx": {"payment_id": str(payment_id), "type": type(exc).__name__}},
            )
    return expired


# --- Celery tasks (thin wrappers) ---------------------------------------------------------


@celery_app.task(name="payments.recheck")
def recheck_payment(payment_id: str) -> str:
    return run_async(recheck_payment_job(uuid.UUID(payment_id)))


@celery_app.task(name="payments.reconcile")
def reconcile_payment(payment_id: str) -> str:
    """Queued by the provider callback; the same work as the 30-second re-check."""
    return run_async(recheck_payment_job(uuid.UUID(payment_id)))


@celery_app.task(name="payments.sweep")
def sweep_pending() -> int:
    return run_async(sweep_pending_job())


@celery_app.task(name="payments.expire")
def expire_stale() -> int:
    return run_async(expire_stale_job())
