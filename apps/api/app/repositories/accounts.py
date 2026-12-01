"""Account, session and token storage for the auth flows.

These flows run before anyone is signed in, so most methods have no acting user; each one is
scoped by the secret it is given (an email hash, a token hash or a user id the service has
just verified). Methods that act on behalf of a signed-in user take the Principal.
"""

import uuid
from datetime import UTC, datetime, timedelta

from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.errors import forbidden
from app.models import (
    EmailVerification,
    EmployerProfile,
    PasswordReset,
    SeekerProfile,
    SessionRow,
    User,
)
from app.principal import Principal

# How long the one-time links in emails work. The email text is written from these.
VERIFY_LINK_LIFETIME = timedelta(days=3)
RESET_LINK_LIFETIME = timedelta(hours=1)


class AccountRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def by_email_hash(self, email_hash: str) -> User | None:
        return (
            await self.db.execute(select(User).where(User.email_hash == email_hash))
        ).scalar_one_or_none()

    async def by_id(self, user_id: uuid.UUID) -> User | None:
        return (await self.db.execute(select(User).where(User.id == user_id))).scalar_one_or_none()

    async def get_self(self, actor: Principal) -> User | None:
        """The signed-in user's own row. Nobody can load another user through this."""
        return await self.by_id(actor.user_id)

    async def create_user(
        self,
        *,
        email_hash: str,
        email: str | None,
        phone: str | None,
        password_hash: str,
        full_name: str,
        role: str,
    ) -> User:
        user = User(
            email_hash=email_hash,
            email=email,
            phone=phone,
            password_hash=password_hash,
            full_name=full_name,
            role=role,
            approval_status="pending" if role == "employer" else None,
        )
        self.db.add(user)
        await self.db.flush()
        if role == "seeker":
            self.db.add(SeekerProfile(user_id=user.id))
        elif role == "employer":
            self.db.add(EmployerProfile(user_id=user.id))
        await self.db.flush()
        return user

    async def set_password(self, user_id: uuid.UUID, password_hash: str) -> None:
        await self.db.execute(
            update(User)
            .where(User.id == user_id)
            .values(password_hash=password_hash, updated_at=datetime.now(UTC))
        )

    async def mark_email_verified(self, user_id: uuid.UUID) -> None:
        await self.db.execute(
            update(User)
            .where(User.id == user_id)
            .values(email_verified=True, updated_at=datetime.now(UTC))
        )

    # --- sessions ---------------------------------------------------------------------

    async def create_session(
        self, user_id: uuid.UUID, token_hash: str, expires_at: datetime, user_agent: str | None
    ) -> None:
        self.db.add(
            SessionRow(
                user_id=user_id,
                token_hash=token_hash,
                expires_at=expires_at,
                user_agent=(user_agent or "")[:300] or None,
            )
        )
        await self.db.flush()

    async def delete_session(self, actor: Principal) -> None:
        """Log out: remove only the actor's current session."""
        await self.db.execute(
            delete(SessionRow).where(
                SessionRow.id == actor.session_id, SessionRow.user_id == actor.user_id
            )
        )

    async def delete_all_sessions(self, user_id: uuid.UUID) -> None:
        await self.db.execute(delete(SessionRow).where(SessionRow.user_id == user_id))

    # --- one-time tokens --------------------------------------------------------------

    async def add_email_verification(self, user_id: uuid.UUID, token_hash: str) -> None:
        """Retire the user's open verification links, then add the new one."""
        await self.db.execute(
            update(EmailVerification)
            .where(EmailVerification.user_id == user_id, EmailVerification.used_at.is_(None))
            .values(used_at=datetime.now(UTC))
        )
        self.db.add(
            EmailVerification(
                user_id=user_id,
                token_hash=token_hash,
                expires_at=datetime.now(UTC) + VERIFY_LINK_LIFETIME,
            )
        )
        await self.db.flush()

    async def consume_email_verification(self, token_hash: str) -> uuid.UUID | None:
        """Mark a valid, unused token used and return its user id (single use)."""
        row = (
            await self.db.execute(
                update(EmailVerification)
                .where(
                    EmailVerification.token_hash == token_hash,
                    EmailVerification.used_at.is_(None),
                    EmailVerification.expires_at > datetime.now(UTC),
                )
                .values(used_at=datetime.now(UTC))
                .returning(EmailVerification.user_id)
            )
        ).first()
        return None if row is None else row[0]

    async def add_password_reset(
        self, user_id: uuid.UUID, token_hash: str, *, store: bool = True
    ) -> None:
        """Retire the user's open reset tokens and, when `store` is true, add a new one.

        With store=False (an address that has no account) the same retire statement still runs
        but nothing is inserted, so the database work looks alike.
        """
        await self.db.execute(
            update(PasswordReset)
            .where(PasswordReset.user_id == user_id, PasswordReset.used_at.is_(None))
            .values(used_at=datetime.now(UTC))
        )
        if store:
            self.db.add(
                PasswordReset(
                    user_id=user_id,
                    token_hash=token_hash,
                    expires_at=datetime.now(UTC) + RESET_LINK_LIFETIME,
                )
            )
        await self.db.flush()

    async def consume_password_reset(self, token_hash: str) -> uuid.UUID | None:
        row = (
            await self.db.execute(
                update(PasswordReset)
                .where(
                    PasswordReset.token_hash == token_hash,
                    PasswordReset.used_at.is_(None),
                    PasswordReset.expires_at > datetime.now(UTC),
                )
                .values(used_at=datetime.now(UTC))
                .returning(PasswordReset.user_id)
            )
        ).first()
        return None if row is None else row[0]


def require_self(actor: Principal, user_id: uuid.UUID) -> None:
    if actor.user_id != user_id:
        raise forbidden()
