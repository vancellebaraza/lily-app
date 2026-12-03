"""Who may call a route.

Every route under /api declares its access with one of the helpers below. The app refuses to
start if a route has none (see app/route_check.py), and the declaration is copied into the
OpenAPI file as x-roles so the role-matrix test can try every route as every role.
"""

import logging
import uuid
from datetime import UTC, datetime, timedelta
from typing import Annotated

from fastapi import Depends, Request
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.db import get_session
from app.errors import forbidden, not_approved, unauthenticated
from app.models import SessionRow, User
from app.principal import Principal
from app.security import csrf_for_session, hash_token, tokens_equal

log = logging.getLogger(__name__)

COOKIE_NAME = "lily_session"
CSRF_HEADER = "X-CSRF-Token"
SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}
TOUCH_AFTER = timedelta(minutes=5)

DB = Annotated[AsyncSession, Depends(get_session)]


async def load_principal(db: AsyncSession, token: str) -> Principal | None:
    """Look up a live session by the hash of its token."""
    row = (
        await db.execute(
            select(SessionRow, User)
            .join(User, User.id == SessionRow.user_id)
            .where(
                SessionRow.token_hash == hash_token(token),
                SessionRow.expires_at > datetime.now(UTC),
                User.is_active.is_(True),
            )
        )
    ).first()
    if row is None:
        return None
    session, user = row
    if datetime.now(UTC) - session.last_seen_at > TOUCH_AFTER:
        await db.execute(
            update(SessionRow)
            .where(SessionRow.id == session.id)
            .values(last_seen_at=datetime.now(UTC))
        )
        await db.commit()
    return Principal(
        user_id=user.id,
        role=user.role,
        approval_status=user.approval_status,
        email_verified=user.email_verified,
        full_name=user.full_name,
        session_id=session.id,
        session_token=token,
    )


async def optional_seeker(request: Request, db: AsyncSession) -> Principal | None:
    """The signed-in seeker making a public request, or None (signed out, other role, bad cookie).

    Public routes use this only to personalise the answer for a seeker. It never refuses.
    """
    token = request.cookies.get(COOKIE_NAME)
    if not token:
        return None
    principal = await load_principal(db, token)
    return principal if principal is not None and principal.role == "seeker" else None


class PublicAccess:
    """No login needed (signup, login, health, provider callbacks)."""

    roles: frozenset[str] = frozenset()
    requires_approval = False

    async def __call__(self) -> None:
        return None


class Access:
    """Needs a signed-in user with one of `roles` (any role when empty)."""

    def __init__(self, *roles: str, approved: bool = False) -> None:
        self.roles = frozenset(roles)
        self.requires_approval = approved

    async def __call__(self, request: Request, db: DB) -> Principal:
        token = request.cookies.get(COOKIE_NAME)
        if not token:
            raise unauthenticated()
        principal = await load_principal(db, token)
        if principal is None:
            raise unauthenticated()
        if self.roles and principal.role not in self.roles:
            raise forbidden()
        if request.method not in SAFE_METHODS:
            sent = request.headers.get(CSRF_HEADER, "")
            if not sent or not tokens_equal(sent, csrf_for_session(token)):
                raise forbidden("CSRF token missing or invalid.")
        if self.requires_approval and not principal.is_approved_employer:
            raise not_approved()
        request.state.principal = principal
        return principal


AccessDeclaration = PublicAccess | Access

# Ready-made declarations. Routes use these through Depends(...).
public = PublicAccess()
any_user = Access()
seeker_only = Access("seeker")
employer_any = Access("employer")  # employers still waiting for approval may call these
employer_approved = Access("employer", approved=True)
admin_only = Access("admin")  # resolve payments, AI employer summaries
# What admins read, and employer approvals: superadmin may do these too.
admin_read = Access("admin", "superadmin")
superadmin_only = Access("superadmin")  # managing admin accounts
staff = Access("admin", "superadmin")  # announcements: writing and removing them
seeker_or_employer = Access("seeker", "employer", approved=False)


def new_session_expiry(hours: int) -> datetime:
    return datetime.now(UTC) + timedelta(hours=hours)


def as_uuid(value: str) -> uuid.UUID | None:
    try:
        return uuid.UUID(value)
    except ValueError:
        return None
