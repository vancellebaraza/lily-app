"""Announcements: written by admins and superadmins, read by job seekers."""

import uuid
from datetime import datetime

from pydantic import BaseModel, Field, field_validator

from app.schemas.auth import StrictModel

TITLE_MAX = 120
BODY_MAX = 2000


class AnnouncementIn(StrictModel):
    """Only title and body: the author, audience and dates are set by the server."""

    title: str = Field(min_length=1, max_length=TITLE_MAX)
    body: str = Field(min_length=1, max_length=BODY_MAX)

    @field_validator("title", "body")
    @classmethod
    def _not_blank(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("This cannot be empty.")
        return v


class AnnouncementOut(BaseModel):
    """What an admin sees."""

    id: uuid.UUID
    title: str
    body: str
    author_id: uuid.UUID
    author_name: str
    created_at: datetime
    read_count: int


class AnnouncementPage(BaseModel):
    items: list[AnnouncementOut]
    next_cursor: str | None


class SeekerAnnouncementOut(BaseModel):
    """What a job seeker sees: no author."""

    id: uuid.UUID
    title: str
    body: str
    created_at: datetime
    read: bool


class SeekerAnnouncementPage(BaseModel):
    items: list[SeekerAnnouncementOut]
    next_cursor: str | None
    unread_count: int
