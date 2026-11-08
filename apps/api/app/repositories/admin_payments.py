"""The admin payments list.

Every method takes the acting user and refuses anyone who is not an admin, on top of the route's
own role check. Read only. The full phone number is never selected: only its last 3 digits leave
the database.
"""

from typing import Any, cast

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.errors import forbidden
from app.pagination import decode_cursor, encode_cursor
from app.principal import Principal
from app.schemas.admin_payments import AdminPaymentItem, AdminPaymentPage, AdminPaymentStatus

_SELECT = """
SELECT p.id, p.user_id, u.full_name, p.target_type, p.target_id, p.amount_kes,
       right(p.phone, 3) AS phone_last3, p.status, p.mpesa_receipt, p.failure_reason,
       p.review_reason, p.reported_amount_kes, p.reported_receipt,
       p.created_at, p.expires_at, p.paid_at, p.last_queried_at
FROM payments p JOIN users u ON u.id = p.user_id
"""


_STORED = {"succeeded": "paid"}  # the database says "paid"; the API says "succeeded"
_SHOWN = {"paid": "succeeded"}


def mask_phone_tail(last3: str) -> str:
    """Show only the last 3 digits of a (12 digit) phone number."""
    return "*" * 9 + last3


class AdminPaymentRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    @staticmethod
    def _require_admin(actor: Principal) -> None:
        if actor.role != "admin":
            raise forbidden()

    async def list(
        self, actor: Principal, status: AdminPaymentStatus | None, limit: int, cursor: str | None
    ) -> AdminPaymentPage:
        """Newest first, keyset paged on (created_at, id), optionally one status."""
        self._require_admin(actor)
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
            items=[
                AdminPaymentItem(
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
                    created_at=r["created_at"],
                    expires_at=r["expires_at"],
                    paid_at=r["paid_at"],
                    last_queried_at=r["last_queried_at"],
                )
                for r in page
            ],
            next_cursor=next_cursor,
            needs_review_count=int(waiting),
        )
