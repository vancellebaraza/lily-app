"""Staff chat: the superadmin and the admins. Polling only; there is no websocket."""

import uuid
from typing import Annotated

from fastapi import Depends, Query, Response

from app.access import DB, staff, superadmin_only
from app.principal import Principal
from app.repositories.staff_chat import StaffChatRepository
from app.route_check import LilyRouter
from app.schemas.staff_chat import (
    ChatMessageIn,
    ChatMessageOut,
    ChatMessagePage,
    ChatThreadList,
    UnreadCount,
)

router = LilyRouter(prefix="/staff-chat", tags=["staff-chat"])

Staff = Annotated[Principal, Depends(staff)]
Superadmin = Annotated[Principal, Depends(superadmin_only)]


@router.get("/threads", response_model=ChatThreadList)
async def list_threads(me: Staff, db: DB) -> ChatThreadList:
    """The superadmin: all admins, plus one direct thread per active admin. An admin: all admins,
    plus their own direct thread once the superadmin has started it. Newest activity first."""
    out = await StaffChatRepository(db).list_threads(me)
    await db.commit()  # keeps the all_admins thread if this call had to put it back
    return out


@router.get("/unread-count", response_model=UnreadCount)
async def unread_count(me: Staff, db: DB) -> UnreadCount:
    total = await StaffChatRepository(db).unread_total(me)
    await db.commit()  # as above
    return UnreadCount(unread_count=total)


@router.get("/threads/{thread_id}/messages", response_model=ChatMessagePage)
async def thread_messages(
    thread_id: uuid.UUID,
    me: Staff,
    db: DB,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    cursor: Annotated[str | None, Query(max_length=200)] = None,
) -> ChatMessagePage:
    """Newest first. 404 for a thread the caller may not see."""
    return await StaffChatRepository(db).messages(me, thread_id, limit, cursor)


@router.post("/threads/{thread_id}/messages", status_code=201, response_model=ChatMessageOut)
async def send_message(
    thread_id: uuid.UUID, data: ChatMessageIn, me: Staff, db: DB
) -> ChatMessageOut:
    """An admin writing to the all_admins thread is a 403. 30 per sender per 10 minutes."""
    out = await StaffChatRepository(db).send(me, thread_id, data.body)
    await db.commit()
    return out


@router.post("/threads/{thread_id}/read", status_code=204)
async def mark_read(thread_id: uuid.UUID, me: Staff, db: DB) -> Response:
    await StaffChatRepository(db).mark_read(me, thread_id)
    await db.commit()
    return Response(status_code=204)


@router.post("/direct/{admin_id}/messages", status_code=201, response_model=ChatMessageOut)
async def send_direct(
    admin_id: uuid.UUID, data: ChatMessageIn, me: Superadmin, db: DB
) -> ChatMessageOut:
    """Superadmin only. Starts the admin's direct thread on the first message. 404 unless the
    admin is an active admin."""
    out = await StaffChatRepository(db).send_direct(me, admin_id, data.body)
    await db.commit()
    return out
