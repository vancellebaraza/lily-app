"""Payment rows.

PaymentRepository takes the acting employer and only touches that employer's own payments.
PaymentWorkerRepository is for the callback handler and background jobs, which run with no user;
only the payment service and the jobs use it. Neither ever marks a payment paid: that is done by
the payment service's single call to the database's payment function.
"""

import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import Any

from sqlalchemy import Row, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.errors import forbidden, not_found
from app.principal import Principal

_COLUMNS = (
    "id, user_id, target_id, amount_kes, phone, status, checkout_request_id, failure_reason, "
    "created_at, expires_at, last_queried_at"
)
PENDING_PREFIX = "pending:"  # checkout id of a payment whose push has not been confirmed yet


@dataclass(frozen=True)
class PaymentRow:
    id: uuid.UUID
    user_id: uuid.UUID
    target_id: uuid.UUID
    amount_kes: int
    phone: str
    status: str  # pending | paid | failed | expired | needs_review
    checkout_request_id: str
    failure_reason: str | None
    created_at: datetime
    expires_at: datetime
    last_queried_at: datetime | None


def _row(r: Row[Any]) -> PaymentRow:
    return PaymentRow(*r)


def _require_employer(actor: Principal) -> None:
    if not actor.is_approved_employer:
        raise forbidden()


class PaymentRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def candidate_is_viewable(self, actor: Principal, seeker_id: uuid.UUID) -> bool:
        """Rule of GET /api/candidates/{id}: searchable, or applied to one of the caller's jobs."""
        _require_employer(actor)
        return bool(
            (
                await self.db.execute(
                    text(
                        "SELECT EXISTS (SELECT 1 FROM seeker_profiles p WHERE p.user_id = :s AND ("
                        "p.status = 'approved' OR EXISTS (SELECT 1 FROM applications a "
                        "JOIN jobs j ON j.id = a.job_id "
                        "WHERE a.seeker_id = p.user_id AND j.employer_id = :e)))"
                    ),
                    {"s": seeker_id, "e": actor.user_id},
                )
            ).scalar_one()
        )

    async def is_unlocked(self, actor: Principal, seeker_id: uuid.UUID) -> bool:
        _require_employer(actor)
        return bool(
            (
                await self.db.execute(
                    text(
                        "SELECT EXISTS (SELECT 1 FROM unlocks "
                        "WHERE employer_id = :e AND seeker_id = :s)"
                    ),
                    {"e": actor.user_id, "s": seeker_id},
                )
            ).scalar_one()
        )

    async def has_needs_review(self, actor: Principal, seeker_id: uuid.UUID) -> bool:
        """Money we hold for this pair is being reviewed: do not take a second payment."""
        _require_employer(actor)
        return bool(
            (
                await self.db.execute(
                    text(
                        "SELECT EXISTS (SELECT 1 FROM payments WHERE user_id = :e "
                        "AND target_type = 'unlock' AND target_id = :s "
                        "AND status = 'needs_review')"
                    ),
                    {"e": actor.user_id, "s": seeker_id},
                )
            ).scalar_one()
        )

    async def lock_start(self, actor: Principal, seeker_id: uuid.UUID) -> None:
        """Serialise starts for one employer and candidate until the transaction ends."""
        _require_employer(actor)
        await self.db.execute(
            text("SELECT pg_advisory_xact_lock(hashtextextended(:k, 0))"),
            {"k": f"pay-start:{actor.user_id}:{seeker_id}"},
        )

    async def expire_stale_pending(self, actor: Principal, seeker_id: uuid.UUID) -> None:
        """Close pending payments past their time. One whose push was never confirmed may have
        taken money we cannot ask about, so it goes to a person instead of expiring."""
        _require_employer(actor)
        await self.db.execute(
            text(
                "UPDATE payments SET status = 'needs_review', "
                "review_reason = 'push_unconfirmed', updated_at = now() "
                "WHERE user_id = :e AND target_type = 'unlock' AND target_id = :s "
                "AND status = 'pending' AND expires_at <= now() "
                "AND starts_with(checkout_request_id, :prefix)"
            ),
            {"e": actor.user_id, "s": seeker_id, "prefix": PENDING_PREFIX},
        )
        # One with a success callback stays pending until the provider's query settles it.
        await self.db.execute(
            text(
                "UPDATE payments SET status = 'expired', updated_at = now() "
                "WHERE user_id = :e AND target_type = 'unlock' AND target_id = :s "
                "AND status = 'pending' AND expires_at <= now() "
                "AND NOT EXISTS (SELECT 1 FROM payment_callbacks c "
                "WHERE c.payment_id = payments.id AND c.claims_success)"
            ),
            {"e": actor.user_id, "s": seeker_id},
        )

    async def find_pending(self, actor: Principal, seeker_id: uuid.UUID) -> PaymentRow | None:
        _require_employer(actor)
        row = (
            await self.db.execute(
                text(
                    f"SELECT {_COLUMNS} FROM payments WHERE user_id = :e "  # noqa: S608
                    "AND target_type = 'unlock' AND target_id = :s AND status = 'pending'"
                ),
                {"e": actor.user_id, "s": seeker_id},
            )
        ).first()
        return None if row is None else _row(row)

    async def insert_pending(
        self, actor: Principal, seeker_id: uuid.UUID, phone: str, amount_kes: int
    ) -> PaymentRow:
        _require_employer(actor)
        payment_id = uuid.uuid4()
        row = (
            await self.db.execute(
                text(
                    "INSERT INTO payments (id, user_id, target_type, target_id, amount_kes, phone, "  # noqa: S608
                    "checkout_request_id, expires_at) VALUES (:id, :u, 'unlock', :t, :a, :p, "
                    ":c, now() + interval '15 minutes') "
                    f"RETURNING {_COLUMNS}"
                ),
                {
                    "id": payment_id,
                    "u": actor.user_id,
                    "t": seeker_id,
                    "a": amount_kes,
                    "p": phone,
                    "c": f"{PENDING_PREFIX}{payment_id}",
                },
            )
        ).one()
        return _row(row)

    async def set_checkout_id(
        self, actor: Principal, payment_id: uuid.UUID, request_id: str
    ) -> None:
        _require_employer(actor)
        await self.db.execute(
            text(
                "UPDATE payments SET checkout_request_id = :c, updated_at = now() "
                "WHERE id = :id AND user_id = :u AND status = 'pending'"
            ),
            {"c": request_id, "id": payment_id, "u": actor.user_id},
        )

    async def mark_failed(self, actor: Principal, payment_id: uuid.UUID, code: str) -> None:
        _require_employer(actor)
        await self.db.execute(
            text(
                "UPDATE payments SET status = 'failed', failure_reason = :c, updated_at = now() "
                "WHERE id = :id AND user_id = :u AND status = 'pending'"
            ),
            {"c": code, "id": payment_id, "u": actor.user_id},
        )

    async def get_owned(self, actor: Principal, payment_id: uuid.UUID) -> PaymentRow:
        """Another employer's payment is a 404, the same as one that does not exist."""
        _require_employer(actor)
        row = (
            await self.db.execute(
                text(f"SELECT {_COLUMNS} FROM payments WHERE id = :id AND user_id = :u"),  # noqa: S608
                {"id": payment_id, "u": actor.user_id},
            )
        ).first()
        if row is None:
            raise not_found("Payment not found.")
        return _row(row)


class PaymentWorkerRepository:
    """No acting user: the provider's callback and the background jobs."""

    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def get(self, payment_id: uuid.UUID) -> PaymentRow | None:
        row = (
            await self.db.execute(
                text(f"SELECT {_COLUMNS} FROM payments WHERE id = :id"),  # noqa: S608
                {"id": payment_id},
            )
        ).first()
        return None if row is None else _row(row)

    async def find_by_checkout(self, request_id: str) -> PaymentRow | None:
        row = (
            await self.db.execute(
                text(f"SELECT {_COLUMNS} FROM payments WHERE checkout_request_id = :c"),  # noqa: S608
                {"c": request_id},
            )
        ).first()
        return None if row is None else _row(row)

    async def record_callback(
        self, payment_id: uuid.UUID, request_id: str, raw_body: str, claims_success: bool
    ) -> bool:
        """Keep the first callback for a request. False for a repeat, which is not stored.
        `claims_success` only ever keeps a payment from expiring; it never delivers anything."""
        result = await self.db.execute(
            text(
                "INSERT INTO payment_callbacks "
                "(payment_id, checkout_request_id, raw_body, accepted, claims_success) "
                "VALUES (:p, :c, :b, true, :s) "
                "ON CONFLICT (checkout_request_id) WHERE accepted DO NOTHING"
            ),
            {"p": payment_id, "c": request_id, "b": raw_body, "s": claims_success},
        )
        return bool(result.rowcount)  # type: ignore[attr-defined]

    async def flag_payer_phone(
        self, payment_id: uuid.UUID, reported_phone: str | None, flag: str
    ) -> None:
        """Note for the admin that the callback's payer phone is not the one we pushed to."""
        await self.db.execute(
            text(
                "UPDATE payments SET reported_phone = :p, phone_flag = :f, updated_at = now() "
                "WHERE id = :id"
            ),
            {"p": reported_phone, "f": flag, "id": payment_id},
        )

    async def stored_callback(self, payment_id: uuid.UUID, request_id: str) -> str | None:
        """The body of the accepted callback for this payment's request, if one arrived."""
        body = (
            await self.db.execute(
                text(
                    "SELECT raw_body FROM payment_callbacks WHERE payment_id = :p "
                    "AND checkout_request_id = :c AND accepted"
                ),
                {"p": payment_id, "c": request_id},
            )
        ).scalar_one_or_none()
        return None if body is None else str(body)

    async def review_reason(self, payment_id: uuid.UUID) -> str | None:
        value = (
            await self.db.execute(
                text("SELECT review_reason FROM payments WHERE id = :id"), {"id": payment_id}
            )
        ).scalar_one_or_none()
        return None if value is None else str(value)

    async def add_reported_facts(
        self, payment_id: uuid.UUID, reported_amount_kes: int | None, reported_receipt: str | None
    ) -> bool:
        """A callback that arrived after a payment was held: show the admin what it says."""
        result = await self.db.execute(
            text(
                "UPDATE payments SET reported_amount_kes = :a, reported_receipt = :c, "
                "updated_at = now() WHERE id = :id AND status = 'needs_review' "
                "AND review_reason = 'missing_callback' AND resolution IS NULL "
                "AND reported_receipt IS NULL"
            ),
            {"a": reported_amount_kes, "c": reported_receipt, "id": payment_id},
        )
        return bool(result.rowcount)  # type: ignore[attr-defined]

    async def hold_failed(
        self,
        payment_id: uuid.UUID,
        reason: str,
        reported_amount_kes: int | None,
        reported_receipt: str | None,
    ) -> bool:
        """A payment we marked failed for which a success callback exists: a person must look."""
        result = await self.db.execute(
            text(
                "UPDATE payments SET status = 'needs_review', review_reason = :r, "
                "reported_amount_kes = :a, reported_receipt = :c, failure_reason = NULL, "
                "updated_at = now() WHERE id = :id AND status = 'failed' AND resolution IS NULL"
            ),
            {"r": reason, "a": reported_amount_kes, "c": reported_receipt, "id": payment_id},
        )
        return bool(result.rowcount)  # type: ignore[attr-defined]

    async def mark_queried(self, payment_id: uuid.UUID) -> None:
        await self.db.execute(
            text("UPDATE payments SET last_queried_at = now() WHERE id = :id"), {"id": payment_id}
        )

    async def mark_failed_if_pending(self, payment_id: uuid.UUID, code: str) -> bool:
        result = await self.db.execute(
            text(
                "UPDATE payments SET status = 'failed', failure_reason = :c, updated_at = now() "
                "WHERE id = :id AND status = 'pending'"
            ),
            {"c": code, "id": payment_id},
        )
        return bool(result.rowcount)  # type: ignore[attr-defined]

    async def expire_if_pending(self, payment_id: uuid.UUID) -> bool:
        result = await self.db.execute(
            text(
                "UPDATE payments SET status = 'expired', updated_at = now() "
                "WHERE id = :id AND status = 'pending' AND expires_at <= now() "
                "AND NOT EXISTS (SELECT 1 FROM payment_callbacks c "
                "WHERE c.payment_id = payments.id AND c.claims_success)"
            ),
            {"id": payment_id},
        )
        return bool(result.rowcount)  # type: ignore[attr-defined]

    async def unresolved_ids(
        self,
        pending_older_than: int,
        expired_requery_every: int,
        window_seconds: int,
        limit: int = 200,
    ) -> list[uuid.UUID]:
        """Payments the sweep should ask the provider about.

        Pending ones older than `pending_older_than` seconds, and expired ones not asked about for
        `expired_requery_every` seconds. Both only while the payment is younger than the window
        (24 hours after creation). The least recently asked come first, so a long list cannot
        starve the older entries.
        """
        rows = await self.db.execute(
            text(
                "SELECT id FROM payments "
                "WHERE created_at > now() - make_interval(secs => :w) AND ("
                "  (status = 'pending' AND created_at <= now() - make_interval(secs => :p))"
                "  OR (status = 'expired' AND "
                "      coalesce(last_queried_at, created_at) <= now() - make_interval(secs => :e))"
                ") ORDER BY coalesce(last_queried_at, created_at) LIMIT :n"
            ),
            {"w": window_seconds, "p": pending_older_than, "e": expired_requery_every, "n": limit},
        )
        return [r[0] for r in rows]

    async def receipt_in_use(self, payment_id: uuid.UUID, receipt: str) -> bool:
        """Has this provider receipt already paid for a different payment?"""
        return bool(
            (
                await self.db.execute(
                    text(
                        "SELECT EXISTS (SELECT 1 FROM payments "
                        "WHERE mpesa_receipt = :r AND id <> :id)"
                    ),
                    {"r": receipt, "id": payment_id},
                )
            ).scalar_one()
        )

    async def mark_needs_review(
        self,
        payment_id: uuid.UUID,
        reason: str,
        reported_amount_kes: int | None,
        reported_receipt: str | None,
    ) -> bool:
        """The provider says money arrived but it does not match. Nothing is delivered."""
        result = await self.db.execute(
            text(
                "UPDATE payments SET status = 'needs_review', review_reason = :r, "
                "reported_amount_kes = :a, reported_receipt = :c, updated_at = now() "
                "WHERE id = :id AND status IN ('pending', 'expired')"
            ),
            {"r": reason, "a": reported_amount_kes, "c": reported_receipt, "id": payment_id},
        )
        return bool(result.rowcount)  # type: ignore[attr-defined]

    async def due_for_expiry_ids(self, limit: int = 200) -> list[uuid.UUID]:
        rows = await self.db.execute(
            text(
                "SELECT id FROM payments WHERE status = 'pending' AND expires_at <= now() "
                "AND NOT EXISTS (SELECT 1 FROM payment_callbacks c "
                "WHERE c.payment_id = payments.id AND c.claims_success) "
                "ORDER BY expires_at LIMIT :n"
            ),
            {"n": limit},
        )
        return [r[0] for r in rows]

    async def unsettled_overdue_ids(self, window_seconds: int, limit: int = 200) -> list[uuid.UUID]:
        """Payments older than the window that have a success callback and were never settled."""
        rows = await self.db.execute(
            text(
                "SELECT id FROM payments WHERE status IN ('pending', 'expired') "
                "AND created_at <= now() - make_interval(secs => :w) "
                "AND EXISTS (SELECT 1 FROM payment_callbacks c "
                "WHERE c.payment_id = payments.id AND c.claims_success) "
                "ORDER BY created_at LIMIT :n"
            ),
            {"w": window_seconds, "n": limit},
        )
        return [r[0] for r in rows]
