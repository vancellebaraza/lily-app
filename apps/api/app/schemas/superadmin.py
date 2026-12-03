"""Superadmin payloads: managing admin accounts."""

import uuid
from datetime import datetime

from pydantic import BaseModel, EmailStr, Field, field_validator

from app.schemas.auth import StrictModel, check_phone


class AdminCreateIn(StrictModel):
    """No role field: this always makes an admin. Unknown fields (role included) are a 422."""

    email: EmailStr
    full_name: str = Field(min_length=1, max_length=200)
    phone: str
    password: str = Field(min_length=12, max_length=128)

    @field_validator("phone")
    @classmethod
    def _phone(cls, v: str) -> str:
        return check_phone(v)

    @field_validator("full_name")
    @classmethod
    def _name(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("Name cannot be empty.")
        return v


class AdminOut(BaseModel):
    id: uuid.UUID
    email: str
    full_name: str
    phone: str
    is_active: bool
    created_at: datetime


class AdminList(BaseModel):
    items: list[AdminOut]


class AuditEntryOut(BaseModel):
    """No meta: it can hold free text (approval reasons). Seekers' emails are not on users, so
    a seeker shows as null."""

    id: int
    action: str
    actor_id: uuid.UUID | None
    actor_email: str | None
    target_type: str | None
    target_id: str | None
    target_email: str | None
    created_at: datetime


class AuditPage(BaseModel):
    items: list[AuditEntryOut]
    next_cursor: str | None
