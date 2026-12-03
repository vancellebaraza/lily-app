"""Announcements. Admins and superadmins write and remove them; job seekers read them."""

import uuid
from typing import Annotated

from fastapi import Depends, Query, Response

from app.access import DB, seeker_only, staff
from app.principal import Principal
from app.repositories.announcements import AnnouncementRepository
from app.route_check import LilyRouter
from app.schemas.announcements import (
    AnnouncementIn,
    AnnouncementOut,
    AnnouncementPage,
    SeekerAnnouncementPage,
)

staff_router = LilyRouter(prefix="/admin/announcements", tags=["announcements"])
seeker_router = LilyRouter(prefix="/seekers/me/announcements", tags=["announcements"])

Staff = Annotated[Principal, Depends(staff)]
Seeker = Annotated[Principal, Depends(seeker_only)]
Limit = Annotated[int, Query(ge=1, le=100)]
Cursor = Annotated[str | None, Query(max_length=200)]


@staff_router.post("", status_code=201, response_model=AnnouncementOut)
async def create_announcement(data: AnnouncementIn, me: Staff, db: DB) -> AnnouncementOut:
    """For every job seeker. 10 per author in any 24 hours, then 429."""
    out = await AnnouncementRepository(db).create(me, data.title, data.body)
    await db.commit()
    return out


@staff_router.get("", response_model=AnnouncementPage)
async def list_announcements(
    me: Staff, db: DB, limit: Limit = 20, cursor: Cursor = None
) -> AnnouncementPage:
    return await AnnouncementRepository(db).list_for_staff(me, limit, cursor)


@staff_router.delete("/{announcement_id}", status_code=204)
async def remove_announcement(announcement_id: uuid.UUID, me: Staff, db: DB) -> Response:
    await AnnouncementRepository(db).remove(me, announcement_id)
    await db.commit()
    return Response(status_code=204)


@seeker_router.get("", response_model=SeekerAnnouncementPage)
async def my_announcements(
    me: Seeker, db: DB, limit: Limit = 20, cursor: Cursor = None
) -> SeekerAnnouncementPage:
    return await AnnouncementRepository(db).list_for_seeker(me, limit, cursor)


@seeker_router.post("/read-all", status_code=204)
async def read_all_announcements(me: Seeker, db: DB) -> Response:
    await AnnouncementRepository(db).mark_all_read(me)
    await db.commit()
    return Response(status_code=204)


@seeker_router.post("/{announcement_id}/read", status_code=204)
async def read_announcement(announcement_id: uuid.UUID, me: Seeker, db: DB) -> Response:
    await AnnouncementRepository(db).mark_read(me, announcement_id)
    await db.commit()
    return Response(status_code=204)
