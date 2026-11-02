"""Admin approval queue payloads."""

import uuid
from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, StringConstraints

from app.schemas.employer import EmployerProfileOut

ApprovalStatus = Literal["pending", "approved", "rejected"]
Reason = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]
OptionalReason = Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)]


class ApproveIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reason: OptionalReason | None = None


class RejectIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reason: Reason


class ApprovalItem(BaseModel):
    user_id: uuid.UUID
    full_name: str
    email: str | None
    phone: str | None
    status: ApprovalStatus
    company: EmployerProfileOut
    created_at: datetime
    decided_at: datetime | None
    reason: str | None


class ApprovalPage(BaseModel):
    items: list[ApprovalItem]
    next_cursor: str | None
