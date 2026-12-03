"""Staff chat between the superadmin and the admins. Polling only.

Who sees what:
- a direct thread: the superadmin and that admin, while the admin is active (not disabled or
  removed). Anyone else gets 404, as if it did not exist.
- the all_admins thread: every admin reads it, only a superadmin writes to it (an admin gets 403).
A disabled or removed admin has no session at all (see app.access), and their direct thread is
hidden from the superadmin too.

Message text is never written to audit_log or the logs: sending writes chat.send with the thread
id and the sender only. Writes happen in the caller's transaction; the caller commits.
"""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import and_, func, or_, select, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.errors import AppError, forbidden, not_found
from app.models import AuditLog, ChatMessage, ChatRead, ChatThread, User
from app.pagination import decode_cursor, encode_cursor
from app.principal import Principal
from app.schemas.staff_chat import (
    PREVIEW_MAX,
    ChatMessageOut,
    ChatMessagePage,
    ChatThreadList,
    ChatThreadOut,
)

STAFF = frozenset({"admin", "superadmin"})
SEND_LIMIT = 30
SEND_WINDOW = timedelta(minutes=10)


def _active_admin() -> Any:
    return and_(User.role == "admin", User.is_active.is_(True), User.removed_at.is_(None))


def _preview(body: str | None) -> str | None:
    if body is None:
        return None
    return body if len(body) <= PREVIEW_MAX else body[: PREVIEW_MAX - 1].rstrip() + "…"


class StaffChatRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    @staticmethod
    def _require_staff(actor: Principal) -> None:
        if actor.role not in STAFF:
            raise forbidden()

    # ---- threads ----------------------------------------------------------------------------

    async def _all_admins_thread(self) -> ChatThread:
        """The one all_admins thread. The migration makes it; this puts it back if it is ever
        missing, safely when two requests try at once (the unique partial index)."""
        found = await self._find_all_admins()
        if found is None:
            await self.db.execute(
                insert(ChatThread)
                .values(kind="all_admins")
                .on_conflict_do_nothing(
                    index_elements=["kind"], index_where=text("kind = 'all_admins'")
                )
            )
            found = await self._find_all_admins()
        if found is None:  # pragma: no cover - the insert above makes it
            raise RuntimeError("the all_admins chat thread is missing")
        return found

    async def _find_all_admins(self) -> ChatThread | None:
        return (
            await self.db.execute(select(ChatThread).where(ChatThread.kind == "all_admins"))
        ).scalar_one_or_none()

    async def _visible(self, actor: Principal, thread_id: uuid.UUID) -> ChatThread:
        """The thread if this caller may read it, otherwise 404."""
        self._require_staff(actor)
        thread = await self.db.get(ChatThread, thread_id)
        if thread is None:
            raise not_found("Conversation not found.")
        if thread.kind == "all_admins":
            return thread
        if actor.role == "admin" and thread.admin_id != actor.user_id:
            raise not_found("Conversation not found.")
        active = (
            await self.db.execute(
                select(User.id).where(User.id == thread.admin_id, _active_admin())
            )
        ).first()
        if active is None:
            raise not_found("Conversation not found.")
        return thread

    async def _threads_for(self, actor: Principal) -> list[ChatThreadOut]:
        """Every thread the caller sees, with no message details yet."""
        self._require_staff(actor)
        everyone = await self._all_admins_thread()
        out = [
            ChatThreadOut(
                id=everyone.id,
                kind="all_admins",
                admin_id=None,
                admin_name=None,
                last_message_preview=None,
                last_message_at=None,
                unread_count=0,
            )
        ]
        query = (
            select(User.id, User.full_name, ChatThread.id)
            .outerjoin(
                ChatThread, and_(ChatThread.admin_id == User.id, ChatThread.kind == "direct")
            )
            .where(_active_admin())
        )
        if actor.role == "admin":
            # An admin's own direct thread appears once the superadmin has started it.
            query = query.where(User.id == actor.user_id, ChatThread.id.is_not(None))
        for admin_id, name, thread_id in (await self.db.execute(query)).tuples().all():
            out.append(
                ChatThreadOut(
                    id=thread_id,
                    kind="direct",
                    admin_id=admin_id,
                    admin_name=name,
                    last_message_preview=None,
                    last_message_at=None,
                    unread_count=0,
                )
            )
        return out

    async def _unread_by_thread(
        self, actor: Principal, ids: list[uuid.UUID]
    ) -> dict[uuid.UUID, int]:
        """Messages from others after this caller last read each thread."""
        if not ids:
            return {}
        rows = await self.db.execute(
            select(ChatMessage.thread_id, func.count())
            .outerjoin(
                ChatRead,
                and_(
                    ChatRead.thread_id == ChatMessage.thread_id, ChatRead.user_id == actor.user_id
                ),
            )
            .where(
                ChatMessage.thread_id.in_(ids),
                ChatMessage.sender_id != actor.user_id,
                or_(
                    ChatRead.last_read_at.is_(None), ChatMessage.created_at > ChatRead.last_read_at
                ),
            )
            .group_by(ChatMessage.thread_id)
        )
        return {thread_id: count for thread_id, count in rows.tuples().all()}

    async def list_threads(self, actor: Principal) -> ChatThreadList:
        """Newest activity first; threads not started yet come last, by admin name."""
        threads = await self._threads_for(actor)
        ids = [t.id for t in threads if t.id is not None]
        last: dict[uuid.UUID, tuple[str, datetime]] = {}
        if ids:
            rows = await self.db.execute(
                select(ChatMessage.thread_id, ChatMessage.body, ChatMessage.created_at)
                .where(ChatMessage.thread_id.in_(ids))
                .distinct(ChatMessage.thread_id)
                .order_by(
                    ChatMessage.thread_id, ChatMessage.created_at.desc(), ChatMessage.id.desc()
                )
            )
            last = {t: (body, at) for t, body, at in rows.tuples().all()}
        unread = await self._unread_by_thread(actor, ids)
        for t in threads:
            if t.id is not None and t.id in last:
                t.last_message_preview = _preview(last[t.id][0])
                t.last_message_at = last[t.id][1]
            t.unread_count = unread.get(t.id, 0) if t.id is not None else 0
        started = sorted(
            (t for t in threads if t.last_message_at is not None),
            key=lambda t: t.last_message_at or datetime.min,
            reverse=True,
        )
        quiet = sorted(
            (t for t in threads if t.last_message_at is None),
            key=lambda t: (t.kind != "all_admins", (t.admin_name or "").lower()),
        )
        return ChatThreadList(items=started + quiet)

    async def unread_total(self, actor: Principal) -> int:
        ids = [t.id for t in await self._threads_for(actor) if t.id is not None]
        return sum((await self._unread_by_thread(actor, ids)).values())

    # ---- messages ---------------------------------------------------------------------------

    async def messages(
        self, actor: Principal, thread_id: uuid.UUID, limit: int, cursor: str | None
    ) -> ChatMessagePage:
        """Newest first, keyset paged by (created_at, id)."""
        thread = await self._visible(actor, thread_id)
        query = (
            select(ChatMessage, User.full_name)
            .join(User, User.id == ChatMessage.sender_id)
            .where(ChatMessage.thread_id == thread.id)
            .order_by(ChatMessage.created_at.desc(), ChatMessage.id.desc())
            .limit(limit + 1)
        )
        if cursor is not None:
            when, last_id = decode_cursor(cursor)
            query = query.where(
                or_(
                    ChatMessage.created_at < when,
                    and_(ChatMessage.created_at == when, ChatMessage.id < last_id),
                )
            )
        rows = (await self.db.execute(query)).tuples().all()
        page = rows[:limit]
        more = len(rows) > limit
        return ChatMessagePage(
            items=[_message_out(m, name) for m, name in page],
            next_cursor=encode_cursor(page[-1][0].created_at, page[-1][0].id) if more else None,
        )

    async def send(self, actor: Principal, thread_id: uuid.UUID, body: str) -> ChatMessageOut:
        thread = await self._visible(actor, thread_id)
        if thread.kind == "all_admins" and actor.role != "superadmin":
            raise forbidden("Only the superadmin writes to all admins.")
        return await self._post(actor, thread, body)

    async def send_direct(self, actor: Principal, admin_id: uuid.UUID, body: str) -> ChatMessageOut:
        """Superadmin only: the admin's direct thread, made on the first message."""
        if actor.role != "superadmin":
            raise forbidden()
        admin = (
            await self.db.execute(select(User.id).where(User.id == admin_id, _active_admin()))
        ).first()
        if admin is None:
            raise not_found("Admin not found.")
        await self.db.execute(
            insert(ChatThread)
            .values(kind="direct", admin_id=admin_id)
            .on_conflict_do_nothing(index_elements=["admin_id"])
        )
        thread = (
            await self.db.execute(select(ChatThread).where(ChatThread.admin_id == admin_id))
        ).scalar_one()
        return await self._post(actor, thread, body)

    async def _post(self, actor: Principal, thread: ChatThread, body: str) -> ChatMessageOut:
        """At most SEND_LIMIT messages per sender in any SEND_WINDOW. The lock makes two sends at
        once count one after the other."""
        await self.db.execute(
            text("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))"),
            {"key": f"staff-chat:{actor.user_id}"},
        )
        now = datetime.now(UTC)
        recent = (
            (
                await self.db.execute(
                    select(ChatMessage.created_at)
                    .where(
                        ChatMessage.sender_id == actor.user_id,
                        ChatMessage.created_at > now - SEND_WINDOW,
                    )
                    .order_by(ChatMessage.created_at)
                )
            )
            .scalars()
            .all()
        )
        if len(recent) >= SEND_LIMIT:
            wait = recent[0] + SEND_WINDOW - now
            raise AppError(
                429,
                "rate_limited",
                "You are sending messages too quickly. Try again in a few minutes.",
                headers={"Retry-After": str(max(int(wait.total_seconds()) + 1, 1))},
            )
        message = ChatMessage(thread_id=thread.id, sender_id=actor.user_id, body=body)
        self.db.add(message)
        self.db.add(
            AuditLog(
                actor_id=actor.user_id,
                action="chat.send",
                target_type="chat_thread",
                target_id=str(thread.id),
                meta={},
            )
        )
        await self.db.flush()
        await self.db.refresh(message)
        return _message_out(message, actor.full_name)

    async def mark_read(self, actor: Principal, thread_id: uuid.UUID) -> None:
        thread = await self._visible(actor, thread_id)
        stmt = insert(ChatRead).values(thread_id=thread.id, user_id=actor.user_id)
        await self.db.execute(
            stmt.on_conflict_do_update(
                index_elements=["thread_id", "user_id"],
                set_={"last_read_at": func.greatest(ChatRead.last_read_at, func.now())},
            )
        )


def _message_out(message: ChatMessage, sender_name: str) -> ChatMessageOut:
    return ChatMessageOut(
        id=message.id,
        thread_id=message.thread_id,
        sender_id=message.sender_id,
        sender_name=sender_name,
        body=message.body,
        created_at=message.created_at,
    )
