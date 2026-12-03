"""The signed-in user as seen by routes and repositories."""

import uuid
from dataclasses import dataclass


@dataclass(frozen=True)
class Principal:
    user_id: uuid.UUID
    role: str  # seeker | employer | admin | superadmin
    approval_status: str | None
    email_verified: bool
    full_name: str
    session_id: uuid.UUID
    session_token: str

    @property
    def can_read_admin_data(self) -> bool:
        """Admins and superadmins: admin reads and employer approvals."""
        return self.role in ("admin", "superadmin")

    @property
    def is_approved_employer(self) -> bool:
        return self.role == "employer" and self.approval_status == "approved"
