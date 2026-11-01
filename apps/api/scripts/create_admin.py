"""Creates the first admin. This is the only way an admin account is made.

Run from apps/api:  python -m scripts.create_admin
It asks for the email, name, phone and password (typed, not shown). For automation set
ADMIN_EMAIL, ADMIN_NAME, ADMIN_PHONE and ADMIN_PASSWORD instead. It connects as
lily_migrator, so it needs MIGRATOR_DATABASE_URL.
"""

import asyncio
import getpass
import os
import sys

from pydantic import EmailStr, TypeAdapter
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

from app.config import get_settings
from app.schemas.auth import check_phone
from app.security import hash_email, hash_password, normalise_email


def _ask(name: str, prompt: str, secret: bool = False) -> str:
    value = os.environ.get(name)
    if value:
        return value
    return getpass.getpass(prompt) if secret else input(prompt)


async def create_admin(email: str, full_name: str, phone: str, password: str) -> str:
    """Returns "created", or "exists" when the email already has an account."""
    email = normalise_email(TypeAdapter(EmailStr).validate_python(email.strip()))
    full_name = full_name.strip()
    if not full_name:
        raise ValueError("The name cannot be empty.")
    check_phone(phone)
    if len(password) < 12:
        raise ValueError("Admin passwords must be at least 12 characters.")
    engine = create_async_engine(get_settings().migrator_database_url)
    try:
        async with engine.begin() as conn:
            exists = await conn.execute(
                text("SELECT 1 FROM users WHERE email_hash = :h"), {"h": hash_email(email)}
            )
            if exists.first():
                return "exists"
            admin_id = (
                await conn.execute(
                    text(
                        "INSERT INTO users (email_hash, email, phone, password_hash, full_name, "
                        "role, email_verified) VALUES (:h, :e, :p, :pw, :n, 'admin', true) "
                        "RETURNING id"
                    ),
                    {
                        "h": hash_email(email),
                        "e": email,
                        "p": phone,
                        "pw": hash_password(password),
                        "n": full_name,
                    },
                )
            ).scalar_one()
            await conn.execute(
                text(
                    "INSERT INTO audit_log (actor_id, action, target_type, target_id) "
                    "VALUES (:id, 'admin.create', 'user', :tid)"
                ),
                {"id": admin_id, "tid": str(admin_id)},
            )
        return "created"
    finally:
        await engine.dispose()


def main() -> int:
    email = _ask("ADMIN_EMAIL", "Admin email: ")
    name = _ask("ADMIN_NAME", "Full name: ")
    phone = _ask("ADMIN_PHONE", "Phone (254XXXXXXXXX): ")
    password = _ask("ADMIN_PASSWORD", "Password (12+ characters): ", secret=True)
    try:
        result = asyncio.run(create_admin(email, name, phone, password))
    except ValueError as exc:
        print(f"Not created: {exc}")
        return 1
    print("Admin created." if result == "created" else "An account with that email already exists.")
    return 0 if result == "created" else 1


if __name__ == "__main__":
    sys.exit(main())
