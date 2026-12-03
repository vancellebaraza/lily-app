"""Staff chat: the superadmin and the admins."""

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator

from app.schemas.auth import StrictModel

BODY_MAX = 2000
PREVIEW_MAX = 120


class ChatMessageIn(StrictModel):
    body: str = Field(min_length=1, max_length=BODY_MAX)

    @field_validator("body")
    @classmethod
    def _not_blank(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("The message cannot be empty.")
        return v


class ChatMessageOut(BaseModel):
    id: uuid.UUID
    thread_id: uuid.UUID
    sender_id: uuid.UUID
    sender_name: str
    body: str
    created_at: datetime


class ChatMessagePage(BaseModel):
    items: list[ChatMessageOut]
    next_cursor: str | None


class ChatThreadOut(BaseModel):
    """`id` is null for an admin the superadmin has not written to yet: post to
    /staff-chat/direct/{admin_id}/messages to start it. `admin_id` and `admin_name` are null for
    the all_admins thread."""

    id: uuid.UUID | None
    kind: Literal["direct", "all_admins"]
    admin_id: uuid.UUID | None
    admin_name: str | None
    last_message_preview: str | None
    last_message_at: datetime | None
    unread_count: int


class ChatThreadList(BaseModel):
    items: list[ChatThreadOut]


class UnreadCount(BaseModel):
    unread_count: int
