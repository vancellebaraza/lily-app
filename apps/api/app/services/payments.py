"""Payments: start an unlock push, follow it, and fulfil it.

This is the only module that calls the database function fulfil_payment(), and the only place that
turns a successful payment into an unlock. The rules:

* The client never sends an amount. The fee comes from settings (UNLOCK_FEE_KES).
* A callback never delivers anything on its own. It is stored (once, and only for a request we
  created) and queues the job that asks the provider. The provider's answer to the status query
  decides the outcome.
* When that answer has no receipt or amount (Daraja), they are read from the stored callback and
  must match what we asked for: amount, receipt format, receipt never used before. A query success
  without a matching callback, or a query and a callback that disagree, is held for review. The
  payer's phone in the callback is only recorded and flagged for the admin; it holds nothing.
* While a success callback is stored and the query has not settled, a payment does not expire (so no
  second push can start). After 24 hours it is held for review.
* A success confirmed by the provider always fulfils, even after we marked the payment expired.
* fulfil_payment is idempotent, so a replayed callback, a poll and a job racing each other can
  never unlock twice.
"""

import hmac
import logging
import re
import uuid
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from typing import Literal

from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app import ratelimit
from app.config import get_settings
from app.db import get_sessionmaker
from app.errors import AppError, not_found
from app.integrations.payments.base import (
    FAILURE_CODES,
    CallbackEvidence,
    PaymentProvider,
    ProviderError,
    ProviderStatus,
    PushUnconfirmed,
)
from app.logging_setup import mask_phone
from app.models import AuditLog
from app.principal import Principal
from app.repositories.accounts import AccountRepository
from app.repositories.admin_payments import AdminPaymentRepository
from app.repositories.payments import (
    PENDING_PREFIX,
    PaymentRepository,
    PaymentRow,
    PaymentWorkerRepository,
)
from app.schemas.admin_payments import AdminPaymentItem
from app.schemas.payments import PaymentStatusOut, normalise_phone

log = logging.getLogger(__name__)

START_LIMIT = 3
START_WINDOW_SECONDS = 10 * 60
RECHECK_AFTER_SECONDS = 30
# How long after creation we keep asking the provider about a payment that did not settle: the
# status poll and the sweep use the same window, so a late success is found by either.
LATE_SUCCESS_WINDOW = timedelta(hours=24)
EXPIRED_REQUERY_SECONDS = 5 * 60  # the sweep asks about an expired payment this often
MAX_CALLBACK_BYTES = 64 * 1024
# A query success whose callback has still not arrived this long after the payment started is held.
CALLBACK_WAIT = timedelta(minutes=10)
_RECEIPT = re.compile(r"[A-Za-z0-9]{6,32}")

_STATUS_WORD = {
    "pending": "pending",
    "paid": "succeeded",
    "failed": "failed",
    "expired": "expired",
    "needs_review": "needs_review",
}


def is_checking(row: PaymentRow) -> bool:
    """A pending payment we cannot yet answer for: the push got no clear answer, or its time is up
    and the result is still not settled. The employer is told we are checking it."""
    return row.status == "pending" and (
        row.checkout_request_id.startswith(PENDING_PREFIX) or row.expires_at <= datetime.now(UTC)
    )


def phone_flag(reported: str | None, requested: str) -> str | None:
    """How the callback's payer phone compares with the one we pushed to; None when it matches."""
    if not reported or not reported.strip():
        return "missing"
    value = reported.strip()
    if re.fullmatch(r"[0-9a-fA-F]{32,}", value):
        return "hashed"
    try:
        return None if normalise_phone(value) == requested else "different"
    except ValueError:
        return "masked"  # stars, or anything else that is not a whole phone number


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
        await repo.expire_stale_pending(actor, candidate_id)
        if await repo.has_needs_review(actor, candidate_id):
            raise AppError(
                409,
                "payment_under_review",
                "A payment for this candidate is being reviewed. Please contact support "
                "instead of paying again.",
            )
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
        except PushUnconfirmed as exc:
            # The prompt may be on the phone. Keep the payment pending, which blocks a second push;
            # at expiry it is held for review because there is no request id to ask about.
            log.error(
                "payment push not confirmed; not retried",
                extra={"ctx": {"payment_id": str(payment.id), "problem": str(exc)}},
            )
            return payment, True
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
        payment = replace(payment, checkout_request_id=request_id)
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
            checking=is_checking(row),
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

        Wrong secret: 404, nothing stored. With the right secret, a body is stored only when it
        names a request we created, and only the first time; then a job is queued that asks the
        provider what really happened. Nothing slow runs here, so the provider gets its 200 at
        once. Nothing in the body delivers anything. If the job cannot be queued the sweep finds
        the payment, so the answer is still 200.
        """
        expected = get_settings().payment_callback_secret
        if not hmac.compare_digest(secret.encode(), expected.encode()):
            raise not_found()
        workers = PaymentWorkerRepository(self.db)
        request_id = self.provider.extract_request_id(raw_body)
        if not request_id or request_id.startswith(PENDING_PREFIX) or "\x00" in request_id:
            log.warning("callback names no payment request; ignored")
            return
        payment = await workers.find_by_checkout(request_id)
        if payment is None:
            log.warning(
                "callback for an unknown payment request; ignored",
                extra={"ctx": {"checkout_request_id": request_id[:100]}},
            )
            return
        body = raw_body[:MAX_CALLBACK_BYTES].decode("utf-8", errors="replace").replace("\x00", "")
        claim = self.provider.read_callback(body)
        success = claim is not None and claim.success
        first = await workers.record_callback(payment.id, request_id, body, success)
        if first and claim is not None and claim.success:
            flag = phone_flag(claim.phone, payment.phone)
            if flag is not None:  # for the admin to see; it decides nothing
                await workers.flag_payer_phone(payment.id, claim.phone, flag)
        await self.db.commit()
        if not first:
            return  # a repeat
        from app.jobs.schedule import schedule_reconcile

        await schedule_reconcile(payment.id)

    # --- shared by the callback, the status poll and the background jobs ---------------------

    async def reconcile(self, payment_id: uuid.UUID) -> str:
        """Ask the provider about one payment and act on its answer. Safe to repeat.

        Returns what happened: fulfilled, already_paid, failed, pending, skipped or an error word.
        """
        workers = PaymentWorkerRepository(self.db)
        row = await workers.get(payment_id)
        if row is None:
            return "skipped"
        if row.status == "paid":
            return "already_paid"
        if row.status == "needs_review":
            # Final until a person decides: no provider call, no unlock.
            await self._note_late_callback(workers, row)
            return "needs_review"
        if row.status == "failed":
            return await self._check_failed(workers, row)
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
            claim = await self._evidence(workers, row)
            if claim is not None and claim.success:
                return await self._hold(workers, row, "callback_conflict", claim)
            code = answer.failure_code if answer.failure_code in FAILURE_CODES else "failed"
            changed = await workers.mark_failed_if_pending(row.id, code)
            await self.db.commit()
            if changed:
                log.info("payment failed", extra={"ctx": {"payment_id": str(row.id), "code": code}})
            return "failed"

        # The provider says the money arrived. Check it is the money we asked for.
        claim = None
        if self.provider.evidence_from_callback:
            body = await workers.stored_callback(row.id, row.checkout_request_id)
            if body is None:
                if datetime.now(UTC) - row.created_at < CALLBACK_WAIT:
                    await self.db.commit()
                    return "pending"  # the callback may still be on its way
                return await self._hold(workers, row, "missing_callback", None)
            claim = self.provider.read_callback(body)
            if claim is None:
                return await self._hold(workers, row, "invalid_callback", None)
            if not claim.success:
                return await self._hold(workers, row, "callback_conflict", claim)
            answer = ProviderStatus("succeeded", claim.receipt, claim.amount_kes)
        reported = CallbackEvidence(True, answer.receipt, answer.amount_kes)
        reason = await self._mismatch(workers, row, answer)
        if reason is None and claim is not None:
            assert answer.receipt is not None  # _mismatch refuses a missing receipt
            if not self.provider.receipt_looks_valid(answer.receipt):
                reason = "invalid_receipt"
        if reason is not None:
            return await self._hold(workers, row, reason, reported)
        assert answer.receipt is not None  # _mismatch refuses a missing receipt
        try:
            result = await self._fulfil(row.checkout_request_id, answer.receipt)
        except IntegrityError:  # another payment took this receipt between the check and now
            await self.db.rollback()
            return await self._hold(workers, row, "receipt_reused", reported)
        if result == "fulfilled":
            await self._send_receipt(row.user_id, row.amount_kes, answer.receipt)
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

    async def _send_receipt(self, user_id: uuid.UUID, amount_kes: int, receipt: str) -> None:
        """Queue the "payment received" email. Called once, by whoever delivered the payment.
        Nothing here may fail it: the money is already recorded."""
        try:
            from app.jobs.schedule import schedule_email

            user = await AccountRepository(self.db).by_id(user_id)
            if user is not None and user.email:
                await schedule_email(
                    user.email,
                    "payment_received",
                    {
                        "amount_kes": str(amount_kes),
                        "receipt": receipt,
                        "paid_at": datetime.now(UTC).isoformat(),
                    },
                )
        except Exception as exc:
            log.warning(
                "could not prepare the payment email", extra={"ctx": {"type": type(exc).__name__}}
            )

    async def _evidence(
        self, workers: PaymentWorkerRepository, row: PaymentRow
    ) -> CallbackEvidence | None:
        """What the stored callback claims, for providers that rely on it. Otherwise None."""
        if not self.provider.evidence_from_callback:
            return None
        body = await workers.stored_callback(row.id, row.checkout_request_id)
        return None if body is None else self.provider.read_callback(body)

    async def _hold(
        self,
        workers: PaymentWorkerRepository,
        row: PaymentRow,
        reason: str,
        claim: CallbackEvidence | None,
    ) -> str:
        """Put an open payment aside for a person. Nothing is delivered."""
        amount = claim.amount_kes if claim else None
        changed = await workers.mark_needs_review(
            row.id, reason, amount, claim.receipt if claim else None
        )
        await self.db.commit()
        if changed:
            log.error(
                "payment held for review, nothing delivered",
                extra={
                    "ctx": {
                        "payment_id": str(row.id),
                        "reason": reason,
                        "expected_kes": row.amount_kes,
                        "got_kes": amount,
                    }
                },
            )
        return "needs_review"

    async def _note_late_callback(self, workers: PaymentWorkerRepository, row: PaymentRow) -> None:
        """Held because no callback came, and now one has: record its facts for the admin."""
        if await workers.review_reason(row.id) != "missing_callback":
            return
        claim = await self._evidence(workers, row)
        if claim is not None and claim.success:
            await workers.add_reported_facts(row.id, claim.amount_kes, claim.receipt)
            await self.db.commit()

    async def _check_failed(self, workers: PaymentWorkerRepository, row: PaymentRow) -> str:
        """A failed payment stays failed, unless a success callback contradicts it."""
        claim = await self._evidence(workers, row)
        if claim is None or not claim.success:
            return "failed"
        changed = await workers.hold_failed(
            row.id, "callback_conflict", claim.amount_kes, claim.receipt
        )
        await self.db.commit()
        if not changed:
            return "failed"  # an admin already settled it
        log.error(
            "success callback for a failed payment; held for review",
            extra={"ctx": {"payment_id": str(row.id)}},
        )
        return "needs_review"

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
        item = await repo.get_item(actor, payment_id)
        if action == "confirm":  # amount_kes is the fee; the admin checked the statement
            await self._send_receipt(row["user_id"], row["amount_kes"], row["reported_receipt"])
        return item

    async def give_up(self, payment_id: uuid.UUID) -> str:
        """For a payment with a success callback that is a day old: ask one last time, and if the
        query still settles nothing, hold it for review. It is never left to expire."""
        outcome = await self.reconcile(payment_id)
        if outcome not in ("pending", "provider_error"):
            return outcome
        workers = PaymentWorkerRepository(self.db)
        row = await workers.get(payment_id)
        if row is None or datetime.now(UTC) - row.created_at < LATE_SUCCESS_WINDOW:
            return outcome
        claim = await self._evidence(workers, row)
        if claim is None or not claim.success:
            return outcome
        return await self._hold(workers, row, "query_unsettled", claim)

    async def expire(self, payment_id: uuid.UUID) -> str:
        """Pending past its 15 minutes: ask the provider one last time, then mark it expired."""
        workers = PaymentWorkerRepository(self.db)
        row = await workers.get(payment_id)
        if (
            row is not None
            and row.status == "pending"
            and row.checkout_request_id.startswith(PENDING_PREFIX)
            and row.expires_at <= datetime.now(UTC)
        ):
            return await self._hold(workers, row, "push_unconfirmed", None)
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
