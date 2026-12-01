"""Signup, login, email verification and password reset."""

import logging
import uuid
from dataclasses import dataclass

from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app import ratelimit
from app.access import new_session_expiry
from app.config import get_settings
from app.errors import AppError, conflict, rate_limited, unauthenticated, validation_error
from app.models import User
from app.principal import Principal
from app.repositories.accounts import AccountRepository
from app.repositories.contacts import ContactRepository
from app.schemas.auth import LoginIn, ResetIn, SignupIn, UserOut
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
EMAIL_TAKEN = "An account with this email already exists."


def email_taken() -> AppError:
    return conflict(EMAIL_TAKEN, {"email": EMAIL_TAKEN})


@dataclass(frozen=True)
class Outgoing:
    """An email for the route to queue after the response: see app/email_templates.py."""

    to: str
    template: str
    data: dict[str, str]


@dataclass(frozen=True)
class NewSession:
    user: User
    token: str  # the raw cookie value; only its hash is stored
    email: Outgoing | None = None  # to send afterwards (signup: confirm your email)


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
            approval_reason=user.approval_reason
            if user.role == "employer" and user.approval_status == "rejected"
            else None,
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
            raise email_taken()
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
            verify_token = new_token()
            await self.accounts.add_email_verification(user.id, hash_token(verify_token))
            token = await self._open_session(user, user_agent)
            await self.db.commit()
        except IntegrityError:
            await self.db.rollback()
            raise email_taken() from None
        return NewSession(user, token, Outgoing(email, "verify_email", {"token": verify_token}))

    async def resend_verification(self, actor: Principal) -> Outgoing | None:
        """A fresh verification link for the signed-in user; older links stop working.

        Returns None (nothing to send) when the email is already verified.
        """
        user = await self.accounts.get_self(actor)
        if user is None or user.email_verified:
            return None
        if user.role == "seeker":
            contact = await self.contacts.get_own(actor)
            address = contact.email if contact else None
        else:
            address = user.email
        if not address:
            return None
        token = new_token()
        await self.accounts.add_email_verification(user.id, hash_token(token))
        await self.db.commit()
        return Outgoing(address, "verify_email", {"token": token})

    async def verify_email(self, token: str) -> None:
        user_id = await self.accounts.consume_email_verification(hash_token(token))
        if user_id is None:
            raise validation_error("This link is invalid or has expired.", {"token": "invalid"})
        await self.accounts.mark_email_verified(user_id)
        await self.db.commit()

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

    async def request_reset(self, email: str) -> Outgoing | None:
        """Prepare a reset link; the caller sends the email after the response is on its way.

        An unknown address does the same database work as a known one (the same lookups, a
        write and a commit), and the email is sent outside the request in both cases, so the
        response time does not show whether an account exists.
        """
        user = await self.accounts.by_email_hash(hash_email(email))
        account = user if user is not None and user.is_active else None
        # A seeker's address is only in the private contact row. The lookup runs for every
        # request (with a throwaway id when there is no account) so the work stays alike.
        contact = await self.contacts.get_for_user_id(account.id if account else uuid.uuid4())
        if account is None:
            address = None
        else:
            address = contact.email if account.role == "seeker" and contact else account.email
        user_id = account.id if account else uuid.uuid4()
        known = account is not None
        token = new_token()
        await self.accounts.add_password_reset(user_id, hash_token(token), store=known)
        await self.db.commit()
        if not known or not address:
            return None
        return Outgoing(address, "reset_password", {"token": token})

    async def reset_password(self, data: ResetIn) -> Outgoing | None:
        """Change the password and end every session. Returns the "password changed" notice."""
        user_id = await self.accounts.consume_password_reset(hash_token(data.token))
        if user_id is None:
            raise validation_error("This link is invalid or has expired.", {"token": "invalid"})
        await self.accounts.set_password(user_id, hash_password(data.new_password))
        await self.accounts.delete_all_sessions(user_id)  # everyone is signed out
        user = await self.accounts.by_id(user_id)
        address = user.email if user is not None else None
        if user is not None and user.role == "seeker":
            contact = await self.contacts.get_for_user_id(user_id)
            address = contact.email if contact else None
        await self.db.commit()
        # The lockout lives in Redis, so it cannot share the database transaction. It is
        # cleared right after the commit, so a person who just reset is not locked out.
        if user is not None:
            await ratelimit.clear_lockout(user.email_hash)
        return Outgoing(address, "password_changed", {}) if address else None


__all__ = ["AppError", "AuthService", "NewSession", "Outgoing"]
