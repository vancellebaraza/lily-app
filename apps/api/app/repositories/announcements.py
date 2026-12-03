"""Announcements: admins and superadmins write and remove them, job seekers read them.

Every method checks the caller's role on top of the route's own check. A removed announcement
(removed_at set) is gone for everyone: it is never listed or readable again. Writes add one
audit_log row in the caller's transaction; the caller commits.
"""

import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import and_, exists, func, literal, or_, select, text
from sqlalchemy.dialects.postgresql import UUID, insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.errors import AppError, forbidden, not_found
from app.models import Announcement, AnnouncementRead, AuditLog, User
from app.pagination import decode_cursor, encode_cursor
from app.principal import Principal
from app.schemas.announcements import (
    AnnouncementOut,
    AnnouncementPage,
    SeekerAnnouncementOut,
    SeekerAnnouncementPage,
)

STAFF = frozenset({"admin", "superadmin"})
DAILY_LIMIT = 10
DAY = timedelta(hours=24)


def _after_cursor(cursor: str | None):  # type: ignore[no-untyped-def]
    if cursor is None:
        return literal(True)
    when, last_id = decode_cursor(cursor)
    return or_(
        Announcement.created_at < when,
        and_(Announcement.created_at == when, Announcement.id < last_id),
    )


class AnnouncementRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    @staticmethod
    def _require(actor: Principal, roles: frozenset[str]) -> None:
        if actor.role not in roles:
            raise forbidden()

    def _audit(self, actor: Principal, action: str, target: uuid.UUID) -> None:
        self.db.add(
            AuditLog(
                actor_id=actor.user_id,
                action=action,
                target_type="announcement",
                target_id=str(target),
                meta={},
            )
        )

    # ---- admins and superadmins -------------------------------------------------------------

    async def create(self, actor: Principal, title: str, body: str) -> AnnouncementOut:
        """At most DAILY_LIMIT per author in any 24 hours, removed ones included (so removing
        does not make room). The lock makes two requests at once count one after the other."""
        self._require(actor, STAFF)
        await self.db.execute(
            text("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))"),
            {"key": f"announcements:{actor.user_id}"},
        )
        now = datetime.now(UTC)
        recent = (
            (
                await self.db.execute(
                    select(Announcement.created_at)
                    .where(
                        Announcement.author_id == actor.user_id, Announcement.created_at > now - DAY
                    )
                    .order_by(Announcement.created_at)
                )
            )
            .scalars()
            .all()
        )
        if len(recent) >= DAILY_LIMIT:
            raise self._limited(recent[0] + DAY - now)
        notice = Announcement(author_id=actor.user_id, title=title, body=body)
        self.db.add(notice)
        await self.db.flush()
        self._audit(actor, "announcement.create", notice.id)
        await self.db.flush()
        await self.db.refresh(notice)
        return AnnouncementOut(
            id=notice.id,
            title=notice.title,
            body=notice.body,
            author_id=notice.author_id,
            author_name=actor.full_name,
            created_at=notice.created_at,
            read_count=0,
        )

    @staticmethod
    def _limited(wait: timedelta) -> AppError:
        return AppError(
            429,
            "rate_limited",
            f"You can post {DAILY_LIMIT} announcements a day. Try again later.",
            headers={"Retry-After": str(max(int(wait.total_seconds()) + 1, 1))},
        )

    async def list_for_staff(
        self, actor: Principal, limit: int, cursor: str | None
    ) -> AnnouncementPage:
        """Live announcements, newest first, keyset paged by (created_at, id), each with how
        many job seekers have read it."""
        self._require(actor, STAFF)
        reads = (
            select(func.count())
            .select_from(AnnouncementRead)
            .where(AnnouncementRead.announcement_id == Announcement.id)
            .scalar_subquery()
        )
        rows = (
            (
                await self.db.execute(
                    select(Announcement, User.full_name, reads)
                    .join(User, User.id == Announcement.author_id)
                    .where(Announcement.removed_at.is_(None), _after_cursor(cursor))
                    .order_by(Announcement.created_at.desc(), Announcement.id.desc())
                    .limit(limit + 1)
                )
            )
            .tuples()
            .all()
        )
        page = rows[:limit]
        items = [
            AnnouncementOut(
                id=a.id,
                title=a.title,
                body=a.body,
                author_id=a.author_id,
                author_name=name,
                created_at=a.created_at,
                read_count=count,
            )
            for a, name, count in page
        ]
        more = len(rows) > limit
        return AnnouncementPage(
            items=items,
            next_cursor=encode_cursor(page[-1][0].created_at, page[-1][0].id) if more else None,
        )

    async def remove(self, actor: Principal, announcement_id: uuid.UUID) -> None:
        """Soft remove. 404 when it does not exist or is already removed."""
        self._require(actor, STAFF)
        notice = (
            await self.db.execute(
                select(Announcement)
                .where(Announcement.id == announcement_id, Announcement.removed_at.is_(None))
                .with_for_update()
            )
        ).scalar_one_or_none()
        if notice is None:
            raise not_found("Announcement not found.")
        notice.removed_at = datetime.now(UTC)
        self._audit(actor, "announcement.remove", notice.id)
        await self.db.flush()

    # ---- job seekers ------------------------------------------------------------------------

    def _read_by(self, actor: Principal):  # type: ignore[no-untyped-def]
        return exists().where(
            AnnouncementRead.announcement_id == Announcement.id,
            AnnouncementRead.user_id == actor.user_id,
        )

    async def list_for_seeker(
        self, actor: Principal, limit: int, cursor: str | None
    ) -> SeekerAnnouncementPage:
        self._require(actor, frozenset({"seeker"}))
        read = self._read_by(actor)
        rows = (
            (
                await self.db.execute(
                    select(Announcement, read)
                    .where(Announcement.removed_at.is_(None), _after_cursor(cursor))
                    .order_by(Announcement.created_at.desc(), Announcement.id.desc())
                    .limit(limit + 1)
                )
            )
            .tuples()
            .all()
        )
        unread = (
            await self.db.execute(
                select(func.count())
                .select_from(Announcement)
                .where(Announcement.removed_at.is_(None), ~read)
            )
        ).scalar_one()
        page = rows[:limit]
        items = [
            SeekerAnnouncementOut(
                id=a.id, title=a.title, body=a.body, created_at=a.created_at, read=bool(is_read)
            )
            for a, is_read in page
        ]
        more = len(rows) > limit
        return SeekerAnnouncementPage(
            items=items,
            next_cursor=encode_cursor(page[-1][0].created_at, page[-1][0].id) if more else None,
            unread_count=unread,
        )

    async def mark_read(self, actor: Principal, announcement_id: uuid.UUID) -> None:
        """404 for a removed or unknown announcement. Reading twice changes nothing."""
        self._require(actor, frozenset({"seeker"}))
        live = (
            await self.db.execute(
                select(Announcement.id).where(
                    Announcement.id == announcement_id, Announcement.removed_at.is_(None)
                )
            )
        ).first()
        if live is None:
            raise not_found("Announcement not found.")
        await self.db.execute(
            insert(AnnouncementRead)
            .values(announcement_id=announcement_id, user_id=actor.user_id)
            .on_conflict_do_nothing()
        )

    async def mark_all_read(self, actor: Principal) -> None:
        self._require(actor, frozenset({"seeker"}))
        await self.db.execute(
            insert(AnnouncementRead)
            .from_select(
                ["announcement_id", "user_id"],
                select(Announcement.id, literal(actor.user_id, UUID(as_uuid=True))).where(
                    Announcement.removed_at.is_(None), ~self._read_by(actor)
                ),
            )
            .on_conflict_do_nothing()
        )
