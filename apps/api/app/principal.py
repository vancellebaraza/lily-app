"""The signed-in user as seen by routes and repositories."""

import uuid
from dataclasses import dataclass


@dataclass(frozen=True)
class Principal:
    user_id: uuid.UUID
    role: str  # seeker | employer | admin
    approval_status: str | None
    email_verified: bool
    full_name: str
    session_id: uuid.UUID
    session_token: str

    @property
    def is_approved_employer(self) -> bool:
        return self.role == "employer" and self.approval_status == "approved"
