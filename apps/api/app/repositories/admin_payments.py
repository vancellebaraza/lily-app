"""The admin payments list, and the writes an admin makes on a held payment.

Every method takes the acting user and refuses anyone who is not an admin, on top of the route's
own role check. The full phone number is never selected: only its last 3 digits leave the database.
The caller (PaymentService.resolve_held) owns the transaction.
"""

import uuid
from typing import Any, cast

from sqlalchemy import RowMapping, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.errors import forbidden, not_found
from app.pagination import decode_cursor, encode_cursor
from app.principal import Principal
from app.schemas.admin_payments import AdminPaymentItem, AdminPaymentPage, AdminPaymentStatus

_SELECT = """
SELECT p.id, p.user_id, u.full_name, p.target_type, p.target_id, p.amount_kes,
       right(p.phone, 3) AS phone_last3, p.status, p.mpesa_receipt, p.failure_reason,
       p.review_reason, p.reported_amount_kes, p.reported_receipt, p.phone_flag,
       substring(p.reported_phone from '[0-9]{3}$') AS reported_phone_last3,
       p.created_at, p.expires_at, p.paid_at, p.last_queried_at,
       p.resolution, p.resolution_note, p.resolved_by, p.resolved_at,
       ru.full_name AS resolved_by_name
FROM payments p JOIN users u ON u.id = p.user_id
LEFT JOIN users ru ON ru.id = p.resolved_by
"""


_STORED = {"succeeded": "paid"}  # the database says "paid"; the API says "succeeded"
_SHOWN = {"paid": "succeeded"}


def mask_phone_tail(last3: str) -> str:
    """Show only the last 3 digits of a (12 digit) phone number."""
    return "*" * 9 + last3


def _item(r: RowMapping) -> AdminPaymentItem:
    return AdminPaymentItem(
        id=r["id"],
        employer_id=r["user_id"],
        employer_name=r["full_name"],
        target_type=cast(Any, r["target_type"]),
        target_id=r["target_id"],
        amount_kes=r["amount_kes"],
        phone=mask_phone_tail(r["phone_last3"]),
        status=cast(AdminPaymentStatus, _SHOWN.get(r["status"], r["status"])),
        mpesa_receipt=r["mpesa_receipt"],
        failure_reason=r["failure_reason"],
        review_reason=r["review_reason"],
        reported_amount_kes=r["reported_amount_kes"],
        reported_receipt=r["reported_receipt"],
        phone_flag=cast(Any, r["phone_flag"]),
        reported_phone=(
            None
            if r["reported_phone_last3"] is None or r["phone_flag"] == "hashed"
            else mask_phone_tail(r["reported_phone_last3"])
        ),
        created_at=r["created_at"],
        expires_at=r["expires_at"],
        paid_at=r["paid_at"],
        last_queried_at=r["last_queried_at"],
        resolution=cast(Any, r["resolution"]),
        resolution_note=r["resolution_note"],
        resolved_by=r["resolved_by"],
        resolved_by_name=r["resolved_by_name"],
        resolved_at=r["resolved_at"],
        money_may_need_returning=r["resolution"] == "rejected",
    )


class AdminPaymentRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    @staticmethod
    def _require_admin(actor: Principal) -> None:
        if actor.role != "admin":
            raise forbidden()

    @staticmethod
    def _require_reader(actor: Principal) -> None:
        """Reading: admins and superadmins. Resolving stays with admins."""
        if not actor.can_read_admin_data:
            raise forbidden()

    async def get_item(self, actor: Principal, payment_id: uuid.UUID) -> AdminPaymentItem:
        self._require_reader(actor)
        row = (
            (await self.db.execute(text(f"{_SELECT} WHERE p.id = :id"), {"id": payment_id}))  # noqa: S608
            .mappings()
            .first()
        )
        if row is None:
            raise not_found("Payment not found.")
        return _item(row)

    async def lock_for_resolution(self, actor: Principal, payment_id: uuid.UUID) -> RowMapping:
        """The payment row, locked until the caller commits: two admins resolving at once take
        turns, and the second sees what the first did."""
        self._require_admin(actor)
        row = (
            (
                await self.db.execute(
                    text(
                        "SELECT id, user_id, target_type, status, amount_kes, resolution, "
                        "review_reason, reported_amount_kes, reported_receipt, "
                        "checkout_request_id FROM payments WHERE id = :id FOR UPDATE"
                    ),
                    {"id": payment_id},
                )
            )
            .mappings()
            .first()
        )
        if row is None:
            raise not_found("Payment not found.")
        return row

    async def mark_resolved(
        self, actor: Principal, payment_id: uuid.UUID, resolution: str, note: str
    ) -> None:
        """Record who decided and why. A rejection also settles the payment as failed; a
        confirmation leaves the status for the payment service to move to paid."""
        self._require_admin(actor)
        reject = resolution == "rejected"
        await self.db.execute(
            text(
                "UPDATE payments SET resolution = :r, resolved_by = :a, resolved_at = now(), "
                "resolution_note = :n, updated_at = now(), "
                "status = CASE WHEN :rej THEN 'failed' ELSE status END, "
                "failure_reason = CASE WHEN :rej THEN 'rejected_by_admin' ELSE failure_reason END "
                "WHERE id = :id AND status = 'needs_review'"
            ),
            {"r": resolution, "a": actor.user_id, "n": note, "rej": reject, "id": payment_id},
        )

    async def list(
        self, actor: Principal, status: AdminPaymentStatus | None, limit: int, cursor: str | None
    ) -> AdminPaymentPage:
        """Newest first, keyset paged on (created_at, id), optionally one status."""
        self._require_reader(actor)
        where: list[str] = []
        params: dict[str, Any] = {"n": limit + 1}
        if status is not None:
            where.append("p.status = :status")
            params["status"] = _STORED.get(status, status)
        if cursor is not None:
            when, last_id = decode_cursor(cursor)
            where.append("(p.created_at, p.id) < (:when, :last_id)")
            params["when"], params["last_id"] = when, last_id
        clause = f"WHERE {' AND '.join(where)}" if where else ""
        rows = (
            (
                await self.db.execute(
                    text(  # clause holds only the two fixed fragments above; values are bound
                        f"{_SELECT} {clause} ORDER BY p.created_at DESC, p.id DESC LIMIT :n"  # noqa: S608
                    ),
                    params,
                )
            )
            .mappings()
            .all()
        )
        page = rows[:limit]
        next_cursor = (
            encode_cursor(page[-1]["created_at"], page[-1]["id"]) if len(rows) > limit else None
        )
        waiting = (
            await self.db.execute(
                text("SELECT count(*) FROM payments WHERE status = 'needs_review'")
            )
        ).scalar_one()
        return AdminPaymentPage(
            items=[_item(r) for r in page],
            next_cursor=next_cursor,
            needs_review_count=int(waiting),
        )
