"""Signup and login."""

import logging
from dataclasses import dataclass

from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app import ratelimit
from app.access import new_session_expiry
from app.config import get_settings
from app.errors import AppError, conflict, rate_limited, unauthenticated
from app.models import User
from app.repositories.accounts import AccountRepository
from app.repositories.contacts import ContactRepository
from app.schemas.auth import LoginIn, SignupIn, UserOut
from app.security import (
    hash_email,
    hash_password,
    hash_token,
    needs_rehash,
    new_token,
    normalise_email,
    verify_password,
)

log = logging.getLogger(__name__)

INVALID_LOGIN = "Invalid email or password."


@dataclass(frozen=True)
class NewSession:
    user: User
    token: str  # the raw cookie value; only its hash is stored


class AuthService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db
        self.accounts = AccountRepository(db)
        self.contacts = ContactRepository(db)

    async def user_out(self, user: User) -> UserOut:
        """The contract user object. Seeker email and phone come from the private contact row."""
        email, phone = user.email, user.phone
        if user.role == "seeker":
            contact = await self.contacts.get_for_user_id(user.id)
            email = contact.email if contact else ""
            phone = contact.phone if contact else ""
        return UserOut(
            id=user.id,
            email=email or "",
            full_name=user.full_name,
            phone=phone or "",
            role=user.role,
            email_verified=user.email_verified,
            approval_status=user.approval_status,
        )

    async def _open_session(self, user: User, user_agent: str | None) -> str:
        token = new_token()
        await self.accounts.create_session(
            user.id,
            hash_token(token),
            new_session_expiry(get_settings().session_ttl_hours),
            user_agent,
        )
        return token

    async def signup(self, data: SignupIn, user_agent: str | None) -> NewSession:
        email = normalise_email(data.email)
        email_hash = hash_email(email)
        if await self.accounts.by_email_hash(email_hash):
            raise conflict("An account with this email already exists.")
        seeker = data.role == "seeker"
        try:
            user = await self.accounts.create_user(
                email_hash=email_hash,
                email=None if seeker else email,
                phone=None if seeker else data.phone,
                password_hash=hash_password(data.password),
                full_name=data.full_name,
                role=data.role,
            )
            if seeker:
                await self.contacts.create_for_new_seeker(user.id, email, data.phone)
            token = await self._open_session(user, user_agent)
            await self.db.commit()
        except IntegrityError:
            await self.db.rollback()
            raise conflict("An account with this email already exists.") from None
        return NewSession(user, token)

    async def login(self, data: LoginIn, user_agent: str | None) -> NewSession:
        email_hash = hash_email(data.email)
        locked_for = await ratelimit.is_locked(email_hash)
        if locked_for:
            raise rate_limited(locked_for)
        user = await self.accounts.by_email_hash(email_hash)
        # verify_password also runs for unknown emails, so timing does not reveal them.
        ok = verify_password(user.password_hash if user else None, data.password)
        if not ok or user is None or not user.is_active:
            await ratelimit.record_login_failure(email_hash)
            raise unauthenticated(INVALID_LOGIN)
        await ratelimit.clear_login_failures(email_hash)
        if needs_rehash(user.password_hash):
            await self.accounts.set_password(user.id, hash_password(data.password))
        token = await self._open_session(user, user_agent)
        await self.db.commit()
        return NewSession(user, token)


__all__ = ["AppError", "AuthService", "NewSession"]
