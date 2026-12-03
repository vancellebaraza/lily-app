"""Create signed-in test users without going through the signup route."""

import uuid
from dataclasses import dataclass

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from app.security import csrf_for_session, hash_token, new_token
from tests.helpers import make_seeker_with_contact, make_user


@dataclass(frozen=True)
class Actor:
    user_id: uuid.UUID
    role: str
    token: str
    csrf: str

    def headers(self, write: bool = True) -> dict[str, str]:
        headers = {"Cookie": f"lily_session={self.token}"}
        if write:
            headers["X-CSRF-Token"] = self.csrf
        return headers


async def make_actor(engine: AsyncEngine, role: str, approval: str | None = None) -> Actor:
    """role is seeker, employer, admin or superadmin; approval applies to employers (default
    approved). Made through the owner login, which the superadmin guard allows."""
    async with engine.begin() as conn:
        if role == "seeker":
            uid = await make_seeker_with_contact(
                conn, f"{uuid.uuid4().hex[:8]}@example.com", "254712345678"
            )
        else:
            uid = await make_user(conn, role, approval=approval)
            if role == "employer":
                await conn.execute(
                    text("INSERT INTO employer_profiles (user_id) VALUES (:u)"), {"u": uid}
                )
        token = new_token()
        await conn.execute(
            text(
                "INSERT INTO sessions (user_id, token_hash, expires_at) "
                "VALUES (:u, :h, now() + interval '1 day')"
            ),
            {"u": uid, "h": hash_token(token)},
        )
    return Actor(uid, role, token, csrf_for_session(token))
