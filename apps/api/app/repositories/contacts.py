"""The only code that reads or writes private seeker contact details.

It calls two SQL functions. get_unlocked_contact() checks for an unlock itself and writes the
audit row; upsert_seeker_contact() is the only writer. The database login has no direct access
to the table behind them.
"""

import uuid
from dataclasses import dataclass

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.errors import forbidden, not_unlocked
from app.principal import Principal


@dataclass(frozen=True)
class Contact:
    email: str
    phone: str


class ContactRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def get_own(self, actor: Principal) -> Contact | None:
        """A seeker's own email and phone."""
        if actor.role != "seeker":
            raise forbidden()
        return await self._call(actor.user_id, actor.user_id)

    async def get_for_user_id(self, user_id: uuid.UUID) -> Contact | None:
        """Own contact for a user who has just authenticated or signed up (no Principal yet)."""
        return await self._call(user_id, user_id)

    async def get_unlocked(self, actor: Principal, seeker_id: uuid.UUID) -> Contact:
        """Contact of a candidate this employer has paid to unlock."""
        if actor.role != "employer" or not actor.is_approved_employer:
            raise forbidden()
        contact = await self._call(actor.user_id, seeker_id)
        if contact is None:
            raise not_unlocked()
        return contact

    async def set_own(self, actor: Principal, email: str, phone: str) -> None:
        if actor.role != "seeker":
            raise forbidden()
        await self.create_for_new_seeker(actor.user_id, email, phone)

    async def create_for_new_seeker(self, user_id: uuid.UUID, email: str, phone: str) -> None:
        await self.db.execute(
            text("SELECT upsert_seeker_contact(:id, :email, :phone)"),
            {"id": user_id, "email": email, "phone": phone},
        )

    async def _call(self, employer_id: uuid.UUID, seeker_id: uuid.UUID) -> Contact | None:
        row = (
            await self.db.execute(
                text("SELECT email, phone FROM get_unlocked_contact(:e, :s)"),
                {"e": employer_id, "s": seeker_id},
            )
        ).first()
        return None if row is None else Contact(email=row[0], phone=row[1])
