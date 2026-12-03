"""The admin approval queue: employer accounts waiting for, or given, a decision.

Every method takes the acting user and refuses anyone who is not an admin, on top of the route's
own role check. A superadmin may read and decide too. A decision and its audit row (naming
who decided) are written in the caller's transaction.
"""

import uuid
from datetime import UTC, datetime
from typing import Literal, cast

from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.errors import conflict, forbidden, not_found
from app.models import AuditLog, EmployerProfile, User
from app.pagination import decode_cursor, encode_cursor
from app.principal import Principal
from app.schemas.approvals import ApprovalItem, ApprovalPage, ApprovalStatus
from app.schemas.employer import EmployerProfileOut

Decision = Literal["approved", "rejected"]
AUDIT_ACTION = {"approved": "approval.approve", "rejected": "approval.reject"}


class ApprovalRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    @staticmethod
    def _require_reader(actor: Principal) -> None:
        if not actor.can_read_admin_data:
            raise forbidden()

    @staticmethod
    def _item(user: User, profile: EmployerProfile | None) -> ApprovalItem:
        company = (
            EmployerProfileOut(
                company_name=profile.company_name,
                industry=profile.industry,
                size=profile.size,
                location=profile.location,
                website=profile.website,
                description=profile.description,
            )
            if profile
            else EmployerProfileOut()
        )
        return ApprovalItem(
            user_id=user.id,
            full_name=user.full_name,
            email=user.email,
            phone=user.phone,
            status=cast(ApprovalStatus, user.approval_status),
            company=company,
            created_at=user.created_at,
            decided_at=user.approval_decided_at,
            reason=user.approval_reason,
        )

    async def get_employer(self, actor: Principal, user_id: uuid.UUID) -> ApprovalItem:
        """One employer account with its company profile, in any approval state (read only)."""
        self._require_reader(actor)
        row = (
            await self.db.execute(
                select(User, EmployerProfile)
                .outerjoin(EmployerProfile, EmployerProfile.user_id == User.id)
                .where(User.id == user_id, User.role == "employer")
            )
        ).first()
        if row is None:
            raise not_found("Employer not found.")
        return self._item(row[0], row[1])

    async def list(
        self, actor: Principal, status: ApprovalStatus, limit: int, cursor: str | None
    ) -> ApprovalPage:
        """Pending: oldest signup first. Decided: newest decision first. Keyset paged."""
        self._require_reader(actor)
        query = (
            select(User, EmployerProfile)
            .outerjoin(EmployerProfile, EmployerProfile.user_id == User.id)
            .where(User.role == "employer", User.approval_status == status)
            .limit(limit + 1)
        )
        # The cursor holds the sort time of the last item: signup time for pending, decision
        # time otherwise (falling back to signup time for rows decided outside the API).
        sort_col = (
            User.created_at
            if status == "pending"
            else func.coalesce(User.approval_decided_at, User.created_at)
        )
        if status == "pending":
            query = query.order_by(sort_col, User.id)
        else:
            query = query.order_by(sort_col.desc(), User.id.desc())
        if cursor is not None:
            when, last_id = decode_cursor(cursor)
            after = (
                or_(sort_col > when, and_(sort_col == when, User.id > last_id))
                if status == "pending"
                else or_(sort_col < when, and_(sort_col == when, User.id < last_id))
            )
            query = query.where(after)
        rows = (await self.db.execute(query)).tuples().all()
        page = rows[:limit]
        next_cursor = None
        if len(rows) > limit:
            last = page[-1][0]
            stamp = last.created_at if status == "pending" else last.approval_decided_at
            stamp = stamp or last.created_at
            next_cursor = encode_cursor(stamp, last.id)
        return ApprovalPage(items=[self._item(u, p) for u, p in page], next_cursor=next_cursor)

    async def decide(
        self, actor: Principal, user_id: uuid.UUID, decision: Decision, reason: str | None
    ) -> ApprovalItem:
        """Record a decision and its audit row (the caller commits)."""
        self._require_reader(actor)
        user = (
            await self.db.execute(
                select(User)
                .where(User.id == user_id, User.role == "employer")
                .with_for_update()  # two admins deciding at once cannot both win
            )
        ).scalar_one_or_none()
        if user is None:
            raise not_found("Employer not found.")
        previous = user.approval_status
        if previous == decision:
            raise conflict(f"This employer is already {decision}.")
        now = datetime.now(UTC)
        user.approval_status = decision
        user.approval_reason = reason or None
        user.approval_decided_by = actor.user_id
        user.approval_decided_at = now
        user.updated_at = now
        self.db.add(
            AuditLog(
                actor_id=actor.user_id,
                action=AUDIT_ACTION[decision],
                target_type="user",
                target_id=str(user.id),
                meta={"previous_status": previous, "reason": reason or None},
            )
        )
        await self.db.flush()
        profile = (
            await self.db.execute(select(EmployerProfile).where(EmployerProfile.user_id == user.id))
        ).scalar_one_or_none()
        return self._item(user, profile)
