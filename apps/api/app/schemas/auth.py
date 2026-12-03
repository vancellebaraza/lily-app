import re
import uuid
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator

PHONE_RE = re.compile(r"^254[0-9]{9}$")


def check_phone(value: str) -> str:
    if not PHONE_RE.match(value):
        raise ValueError("Use 254 followed by 9 digits, for example 254712345678.")
    return value


class StrictModel(BaseModel):
    # Unknown fields are rejected, so a client cannot slip in role, approval_status and so on.
    model_config = ConfigDict(extra="forbid")


class UserOut(BaseModel):
    id: uuid.UUID
    email: str
    full_name: str
    phone: str
    role: Literal["seeker", "employer", "admin", "superadmin"]
    email_verified: bool
    approval_status: Literal["pending", "approved", "rejected"] | None
    # Why the account was rejected: set only for a rejected employer, null for everyone else.
    approval_reason: str | None


class SessionOut(BaseModel):
    user: UserOut
    csrf_token: str


class SignupIn(StrictModel):
    email: EmailStr
    password: str = Field(min_length=10, max_length=128)
    full_name: str = Field(min_length=1, max_length=200)
    phone: str
    role: Literal["seeker", "employer"]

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


class LoginIn(StrictModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class TokenIn(StrictModel):
    token: str = Field(min_length=10, max_length=200)


class ResetRequestIn(StrictModel):
    email: EmailStr


class ResetIn(StrictModel):
    token: str = Field(min_length=10, max_length=200)
    new_password: str = Field(min_length=10, max_length=128)


class StatusOut(BaseModel):
    status: str
