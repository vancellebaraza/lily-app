"""Payments: start an unlock push, follow it, and fulfil it.

This is the only module that calls the database function fulfil_payment(), and the only place that
turns a successful payment into an unlock. The rules:

* The client never sends an amount. The fee comes from settings (UNLOCK_FEE_KES).
* A callback is trusted for nothing except "go and ask the provider". The provider's own answer
  to a status query is the truth; amount and status in a callback body are never read.
* A success confirmed by the provider always fulfils, even after we marked the payment expired.
* fulfil_payment is idempotent, so a replayed callback, a poll and a job racing each other can
  never unlock twice.
"""

import hmac
import logging
import re
import uuid
from datetime import UTC, datetime, timedelta
from typing import Literal

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app import ratelimit
from app.config import get_settings
from app.db import get_sessionmaker
from app.errors import AppError, not_found
from app.integrations.payments.base import (
    FAILURE_CODES,
    PaymentProvider,
    ProviderError,
    ProviderStatus,
)
from app.logging_setup import mask_phone
from app.models import AuditLog
from app.principal import Principal
from app.repositories.admin_payments import AdminPaymentRepository
from app.repositories.payments import (
    PENDING_PREFIX,
    PaymentRepository,
    PaymentRow,
    PaymentWorkerRepository,
)
from app.schemas.admin_payments import AdminPaymentItem
from app.schemas.payments import PaymentStatusOut

log = logging.getLogger(__name__)

START_LIMIT = 3
START_WINDOW_SECONDS = 10 * 60
RECHECK_AFTER_SECONDS = 30
# How long after creation we keep asking the provider about a payment that did not settle: the
# status poll and the sweep use the same window, so a late success is found by either.
LATE_SUCCESS_WINDOW = timedelta(hours=24)
EXPIRED_REQUERY_SECONDS = 5 * 60  # the sweep asks about an expired payment this often
MAX_CALLBACK_BYTES = 64 * 1024
_RECEIPT = re.compile(r"[A-Za-z0-9]{6,32}")

_STATUS_WORD = {
    "pending": "pending",
    "paid": "succeeded",
    "failed": "failed",
    "expired": "expired",
    "needs_review": "needs_review",
}


def provider_unavailable() -> AppError:
    return AppError(502, "provider_unavailable", "Could not reach the payment provider. Try again.")


class PaymentService:
    def __init__(self, db: AsyncSession, provider: PaymentProvider) -> None:
        self.db = db
        self.provider = provider

    # --- employer-facing ------------------------------------------------------------------

    async def start(
        self, actor: Principal, candidate_id: uuid.UUID, phone: str
    ) -> tuple[PaymentRow, bool]:
        """Start (or return the already running) unlock payment. Second value: a new push."""
        repo = PaymentRepository(self.db)
        if not await repo.candidate_is_viewable(actor, candidate_id):
            raise not_found("Candidate not found.")
        # One employer + candidate at a time: a second request waits here, then sees the first.
        await repo.lock_start(actor, candidate_id)
        if await repo.is_unlocked(actor, candidate_id):
            raise AppError(409, "already_unlocked", "You have already unlocked this candidate.")
        if await repo.has_needs_review(actor, candidate_id):
            raise AppError(
                409,
                "payment_under_review",
                "A payment for this candidate is being reviewed. Please contact support "
                "instead of paying again.",
            )
        await repo.expire_stale_pending(actor, candidate_id)
        existing = await repo.find_pending(actor, candidate_id)
        if existing is not None:
            await self.db.commit()
            return existing, False

        await ratelimit.hit(f"pay-start:{actor.user_id}", START_LIMIT, START_WINDOW_SECONDS)
        amount = get_settings().unlock_fee_kes
        payment = await repo.insert_pending(actor, candidate_id, phone, amount)
        await self.db.commit()  # visible to a racing request before the slow provider call

        try:
            request_id = await self.provider.start_push(
                amount_kes=amount, phone=phone, reference=str(payment.id)
            )
        except Exception as exc:
            log.error(
                "payment push failed",
                extra={"ctx": {"payment_id": str(payment.id), "type": type(exc).__name__}},
            )
            await repo.mark_failed(actor, payment.id, "provider_error")
            await self.db.commit()
            raise provider_unavailable() from exc
        await repo.set_checkout_id(actor, payment.id, request_id)
        await self.db.commit()
        log.info(
            "payment started",
            extra={
                "ctx": {
                    "payment_id": str(payment.id),
                    "candidate_id": str(candidate_id),
                    "amount_kes": amount,
                    "phone": mask_phone(phone),
                }
            },
        )
        from app.jobs.schedule import schedule_recheck

        await schedule_recheck(payment.id)
        return payment, True

    async def status(self, actor: Principal, payment_id: uuid.UUID) -> PaymentStatusOut:
        repo = PaymentRepository(self.db)
        row = await repo.get_owned(actor, payment_id)  # 404 for anyone else's payment
        if self._poll_should_ask(row):
            await self.reconcile(row.id)
            row = await repo.get_owned(actor, payment_id)
        unlocked = await repo.is_unlocked(actor, row.target_id)
        return PaymentStatusOut(
            payment_id=row.id,
            status=_STATUS_WORD[row.status],
            failure_code=row.failure_reason if row.status == "failed" else None,
            unlocked=unlocked,
            expires_at=row.expires_at,
        )

    @staticmethod
    def _poll_should_ask(row: PaymentRow) -> bool:
        """A poll re-queries the provider at most every 30 seconds, for pending payments and for
        recently expired ones (a late success must still be delivered)."""
        now = datetime.now(UTC)
        if row.status == "pending":
            pass
        elif row.status == "expired" and now - row.created_at < LATE_SUCCESS_WINDOW:
            pass
        else:
            return False
        last = row.last_queried_at or row.created_at
        return now - last >= timedelta(seconds=RECHECK_AFTER_SECONDS)

    # --- provider-facing ------------------------------------------------------------------

    async def receive_callback(self, secret: str, raw_body: bytes) -> None:
        """The provider posted to our callback address.

        Wrong secret: 404, nothing stored. Right secret: store the body exactly, then go and ask
        the provider what really happened. Nothing in the body decides anything. Never raises
        after the secret check, so the provider always gets a quick 200 and can retry freely.
        """
        expected = get_settings().payment_callback_secret
        if not hmac.compare_digest(secret.encode(), expected.encode()):
            raise not_found()
        workers = PaymentWorkerRepository(self.db)
        request_id = self.provider.extract_request_id(raw_body)
        payment = await workers.find_by_checkout(request_id) if request_id else None
        stored = raw_body[:MAX_CALLBACK_BYTES].decode("utf-8", errors="replace").replace("\x00", "")
        await workers.record_callback(payment.id if payment else None, request_id, stored)
        await self.db.commit()
        if payment is None:
            log.warning("callback for an unknown payment request")  # the sweep will find it
            return
        try:
            await self.reconcile(payment.id)
        except Exception as exc:
            log.error(
                "callback reconcile failed",
                extra={"ctx": {"payment_id": str(payment.id), "type": type(exc).__name__}},
            )

    # --- shared by the callback, the status poll and the background jobs ---------------------

    async def reconcile(self, payment_id: uuid.UUID) -> str:
        """Ask the provider about one payment and act on its answer. Safe to repeat.

        Returns what happened: fulfilled, already_paid, failed, pending, skipped or an error word.
        """
        workers = PaymentWorkerRepository(self.db)
        row = await workers.get(payment_id)
        if row is None:
            return "skipped"
        if row.status in ("paid", "failed", "needs_review"):
            # needs_review is final until a person decides: no provider call, no unlock.
            return "already_paid" if row.status == "paid" else row.status
        if row.checkout_request_id.startswith(PENDING_PREFIX):
            return "skipped"  # the push has not been confirmed yet
        try:
            answer = await self.provider.query_status(row.checkout_request_id)
        except (ProviderError, OSError) as exc:
            log.warning(
                "provider query failed",
                extra={"ctx": {"payment_id": str(row.id), "type": type(exc).__name__}},
            )
            return "provider_error"
        await workers.mark_queried(row.id)

        if answer.state == "pending":
            await self.db.commit()
            return "pending"
        if answer.state == "failed":
            code = answer.failure_code if answer.failure_code in FAILURE_CODES else "failed"
            changed = await workers.mark_failed_if_pending(row.id, code)
            await self.db.commit()
            if changed:
                log.info("payment failed", extra={"ctx": {"payment_id": str(row.id), "code": code}})
            return "failed"

        # The provider says the money arrived. Check it is the money we asked for.
        reason = await self._mismatch(workers, row, answer)
        if reason is not None:
            changed = await workers.mark_needs_review(
                row.id, reason, answer.amount_kes, answer.receipt
            )
            await self.db.commit()
            if changed:
                log.error(
                    "provider success does not match the payment; held for review, not fulfilled",
                    extra={
                        "ctx": {
                            "payment_id": str(row.id),
                            "reason": reason,
                            "expected_kes": row.amount_kes,
                            "got_kes": answer.amount_kes,
                        }
                    },
                )
            return "needs_review"
        assert answer.receipt is not None  # _mismatch refuses a missing receipt
        result = await self._fulfil(row.checkout_request_id, answer.receipt)
        if result == "fulfilled":
            log.info(
                "payment fulfilled",
                extra={"ctx": {"payment_id": str(row.id), "was": row.status}},
            )
            if row.status == "expired":
                log.warning(
                    "late success: fulfilled a payment we had marked expired",
                    extra={"ctx": {"payment_id": str(row.id)}},
                )
        return result

    @staticmethod
    async def _mismatch(
        workers: PaymentWorkerRepository, row: PaymentRow, answer: ProviderStatus
    ) -> str | None:
        """Why a confirmed success cannot be trusted, or None when it is the money we expected."""
        if not answer.receipt:
            return "missing_receipt"
        if answer.amount_kes != row.amount_kes:
            return "amount_mismatch"
        if _RECEIPT.fullmatch(answer.receipt) is None:
            return "invalid_receipt"
        if await workers.receipt_in_use(row.id, answer.receipt):
            return "receipt_reused"  # one provider receipt can only pay once
        return None

    async def _fulfil(self, checkout_request_id: str, receipt: str, commit: bool = True) -> str:
        """The one call to the SQL function that marks a payment paid and creates the unlock."""
        result = (
            await self.db.execute(
                text("SELECT fulfil_payment(:c, :r)"), {"c": checkout_request_id, "r": receipt}
            )
        ).scalar_one()
        if commit:
            await self.db.commit()
        return str(result)

    # --- an admin settles a held payment --------------------------------------------------

    async def resolve_held(
        self,
        actor: Principal,
        payment_id: uuid.UUID,
        action: Literal["confirm", "reject"],
        note: str,
    ) -> AdminPaymentItem:
        """An admin decides a payment held in needs_review.

        confirm: the admin checked the M-Pesa statement. The payment is delivered through the same
        fulfil_payment() call as any success, whatever amount the provider reported.
        reject: the money is not accepted; no unlock. The payment becomes failed with
        resolution 'rejected' so the admin list shows the money may need returning by hand.
        Repeating the same action changes nothing; the opposite action is a 409."""
        repo = AdminPaymentRepository(self.db)
        wanted = "confirmed" if action == "confirm" else "rejected"
        row = await repo.lock_for_resolution(actor, payment_id)
        if row["resolution"] is not None:
            if row["resolution"] != wanted:
                raise AppError(
                    409,
                    "payment_already_resolved",
                    f"This payment was already {row['resolution']} by an admin and cannot be "
                    "changed.",
                )
            await self.db.commit()  # the same decision again: nothing to do
            return await repo.get_item(actor, payment_id)
        if row["status"] != "needs_review":
            raise AppError(
                409, "payment_not_under_review", "Only a payment held for review can be resolved."
            )
        if action == "confirm":
            receipt = row["reported_receipt"]
            if not receipt or _RECEIPT.fullmatch(receipt) is None:
                raise AppError(
                    409,
                    "payment_receipt_unusable",
                    "The provider gave no valid M-Pesa receipt for this payment, so it cannot be "
                    "confirmed. Reject it and return the money by hand if it arrived.",
                )
            if await PaymentWorkerRepository(self.db).receipt_in_use(payment_id, receipt):
                raise AppError(
                    409,
                    "payment_receipt_unusable",
                    "This M-Pesa receipt already paid for another payment, so it cannot be "
                    "confirmed again.",
                )
        await repo.mark_resolved(actor, payment_id, wanted, note)
        if action == "confirm":
            result = await self._fulfil(row["checkout_request_id"], row["reported_receipt"], False)
            if result != "fulfilled":  # cannot happen after the checks; never half-apply
                await self.db.rollback()
                raise AppError(409, "payment_not_under_review", "This payment could not be paid.")
        self.db.add(
            AuditLog(
                actor_id=actor.user_id,
                action=f"payment.{action}",
                target_type="payment",
                target_id=str(payment_id),
                meta={
                    "note": note,
                    "review_reason": row["review_reason"],
                    "expected_amount_kes": row["amount_kes"],
                    "reported_amount_kes": row["reported_amount_kes"],
                    "employer_id": str(row["user_id"]),
                },
            )
        )
        await self.db.commit()
        log.info(
            "held payment resolved",
            extra={"ctx": {"payment_id": str(payment_id), "resolution": wanted}},
        )
        return await repo.get_item(actor, payment_id)

    async def expire(self, payment_id: uuid.UUID) -> str:
        """Pending past its 15 minutes: ask the provider one last time, then mark it expired."""
        outcome = await self.reconcile(payment_id)
        if outcome != "pending" and outcome not in ("skipped", "provider_error"):
            return outcome  # settled by that last question
        changed = await PaymentWorkerRepository(self.db).expire_if_pending(payment_id)
        await self.db.commit()
        if changed:
            log.info("payment expired", extra={"ctx": {"payment_id": str(payment_id)}})
        return "expired" if changed else outcome


async def mock_callback_sink(raw_body: bytes) -> None:
    """Where the mock provider posts its callback: the same handler the real route uses."""
    from app.integrations.payments import get_payment_provider

    async with get_sessionmaker()() as db:
        await PaymentService(db, get_payment_provider()).receive_callback(
            get_settings().payment_callback_secret, raw_body
        )
