"""Small SQL helpers for tests that need rows before the API can create them."""

import uuid

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection


async def make_user(
    conn: AsyncConnection, role: str, name: str = "Test User", approval: str | None = None
) -> uuid.UUID:
    """Insert a user directly. Seekers get no email/phone on the users row."""
    uid = uuid.uuid4()
    approval = approval or ("approved" if role == "employer" else None)
    contact = role != "seeker"
    await conn.execute(
        text(
            "INSERT INTO users (id, email_hash, email, phone, password_hash, full_name, role, "
            "approval_status) VALUES (:id, :h, :email, :phone, 'x', :name, :role, :approval)"
        ),
        {
            "id": uid,
            "h": uid.hex + uid.hex,
            "email": f"{uid.hex[:8]}@example.com" if contact else None,
            "phone": "254700000001" if contact else None,
            "name": name,
            "role": role,
            "approval": approval,
        },
    )
    if role == "seeker":
        await conn.execute(text("INSERT INTO seeker_profiles (user_id) VALUES (:id)"), {"id": uid})
    return uid


async def make_seeker_with_contact(
    conn: AsyncConnection, email: str = "seeker@example.com", phone: str = "254712345678"
) -> uuid.UUID:
    sid = await make_user(conn, "seeker")
    await conn.execute(
        text("SELECT upsert_seeker_contact(:id, :e, :p)"), {"id": sid, "e": email, "p": phone}
    )
    return sid


async def make_payment(
    conn: AsyncConnection,
    user_id: uuid.UUID,
    target_type: str,
    target_id: uuid.UUID,
    checkout: str = "ws_CO_1",
    amount: int = 500,
) -> uuid.UUID:
    pid = uuid.uuid4()
    await conn.execute(
        text(
            "INSERT INTO payments (id, user_id, target_type, target_id, amount_kes, phone, "
            "checkout_request_id, expires_at) VALUES (:id, :u, :tt, :ti, :a, '254712345678', "
            ":c, now() + interval '15 minutes')"
        ),
        {"id": pid, "u": user_id, "tt": target_type, "ti": target_id, "a": amount, "c": checkout},
    )
    return pid
