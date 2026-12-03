"""Admin accounts, managed by a superadmin.

Every method refuses anyone who is not a superadmin, on top of the route's own check. Only rows
with role 'admin' that are not removed can be touched: a superadmin (theirs or another's) is
never found here, and the database trigger refuses the API's login changing one anyway.
Each change writes one audit_log row in the caller's transaction; the caller commits.
"""

import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import String, and_, delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from app.errors import conflict, forbidden, not_found
from app.models import AuditLog, SessionRow, User
from app.pagination import decode_id_cursor, encode_id_cursor
from app.principal import Principal
from app.schemas.superadmin import AuditEntryOut, AuditPage


class AdminAccountRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    @staticmethod
    def _require_superadmin(actor: Principal) -> None:
        if actor.role != "superadmin":
            raise forbidden()

    def _audit(self, actor: Principal, action: str, target: uuid.UUID, **meta: Any) -> None:
        self.db.add(
            AuditLog(
                actor_id=actor.user_id,
                action=action,
                target_type="user",
                target_id=str(target),
                meta=meta,
            )
        )

    async def list(self, actor: Principal) -> list[User]:
        """Every admin that is not removed, oldest first (there are only a few)."""
        self._require_superadmin(actor)
        rows = await self.db.execute(
            select(User)
            .where(User.role == "admin", User.removed_at.is_(None))
            .order_by(User.created_at, User.id)
        )
        return list(rows.scalars().all())

    async def create(
        self,
        actor: Principal,
        *,
        email_hash: str,
        email: str,
        full_name: str,
        phone: str,
        password_hash: str,
    ) -> User:
        self._require_superadmin(actor)
        taken = await self.db.execute(select(User.id).where(User.email_hash == email_hash))
        if taken.first() is not None:
            raise conflict("An account with that email already exists.", {"email": "taken"})
        user = User(
            email_hash=email_hash,
            email=email,
            phone=phone,
            password_hash=password_hash,
            full_name=full_name,
            role="admin",
            email_verified=True,
        )
        self.db.add(user)
        await self.db.flush()
        self._audit(actor, "admin.create", user.id)
        await self.db.flush()
        return user

    async def _locked_admin(self, user_id: uuid.UUID) -> User:
        user = (
            await self.db.execute(
                select(User)
                .where(User.id == user_id, User.role == "admin", User.removed_at.is_(None))
                .with_for_update()
            )
        ).scalar_one_or_none()
        if user is None:
            raise not_found("Admin not found.")
        return user

    async def set_active(self, actor: Principal, user_id: uuid.UUID, active: bool) -> User:
        """Disable (signs the admin out everywhere at once) or re-enable an admin."""
        self._require_superadmin(actor)
        user = await self._locked_admin(user_id)
        if user.is_active == active:
            raise conflict(f"This admin is already {'enabled' if active else 'disabled'}.")
        user.is_active = active
        user.updated_at = datetime.now(UTC)
        if not active:
            await self.db.execute(delete(SessionRow).where(SessionRow.user_id == user.id))
        self._audit(actor, "admin.enable" if active else "admin.disable", user.id)
        await self.db.flush()
        return user

    async def remove(self, actor: Principal, user_id: uuid.UUID) -> None:
        """Remove for good: the account stops working and leaves the list. The row is kept, so
        the approvals it decided and the audit log still name it; its email stays taken."""
        self._require_superadmin(actor)
        user = await self._locked_admin(user_id)
        now = datetime.now(UTC)
        was_active = user.is_active
        user.is_active = False
        user.removed_at = now
        user.updated_at = now
        await self.db.execute(delete(SessionRow).where(SessionRow.user_id == user.id))
        self._audit(actor, "admin.remove", user.id, was_active=was_active)
        await self.db.flush()


class AuditLogRepository:
    """The audit log, read by a superadmin only. Selects named columns, never meta."""

    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def list(
        self,
        actor: Principal,
        *,
        actor_id: uuid.UUID | None,
        target_id: str | None,
        action: str | None,
        limit: int,
        cursor: str | None,
    ) -> AuditPage:
        """Newest first (by id), keyset paged."""
        if actor.role != "superadmin":
            raise forbidden()
        who, whom = aliased(User), aliased(User)
        query = (
            select(
                AuditLog.id,
                AuditLog.action,
                AuditLog.actor_id,
                who.email,
                AuditLog.target_type,
                AuditLog.target_id,
                whom.email,
                AuditLog.created_at,
            )
            .outerjoin(who, who.id == AuditLog.actor_id)
            .outerjoin(
                whom,
                and_(
                    AuditLog.target_type == "user", AuditLog.target_id == func.cast(whom.id, String)
                ),
            )
            .order_by(AuditLog.id.desc())
            .limit(limit + 1)
        )
        if actor_id is not None:
            query = query.where(AuditLog.actor_id == actor_id)
        if target_id is not None:
            query = query.where(AuditLog.target_id == target_id)
        if action is not None:
            query = query.where(AuditLog.action == action)
        if cursor is not None:
            query = query.where(AuditLog.id < decode_id_cursor(cursor))
        rows = (await self.db.execute(query)).tuples().all()
        page = rows[:limit]
        items = [
            AuditEntryOut(
                id=r[0],
                action=r[1],
                actor_id=r[2],
                actor_email=r[3],
                target_type=r[4],
                target_id=r[5],
                target_email=r[6],
                created_at=r[7],
            )
            for r in page
        ]
        more = len(rows) > limit
        return AuditPage(items=items, next_cursor=encode_id_cursor(page[-1][0]) if more else None)
