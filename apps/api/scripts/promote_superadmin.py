"""Turns an existing account into a superadmin. Like create_superadmin, no API route can do this.

Run on the server from apps/api:  python -m scripts.promote_superadmin
It asks for the email, shows the account's name and role, and asks you to type PROMOTE. For
automation set SUPERADMIN_EMAIL, and SUPERADMIN_CONFIRM=yes to skip the question. It connects as
lily_migrator, so it needs MIGRATOR_DATABASE_URL. The audit log records superadmin.promote.

The account keeps its password and everything it owns (profile, CV, applications, payments). Two
fields must change because the users table requires them of every non-seeker, non-employer:
- a seeker's email and phone are copied onto the users row from seeker_contacts (the contact row
  stays as it is);
- an employer's approval_status is cleared (the old value goes into the audit row).
Its sessions are deleted, so the next login picks up the new role.
"""

import asyncio
import json
import os
import sys
import uuid
from collections.abc import Callable
from dataclasses import dataclass

from pydantic import EmailStr, TypeAdapter, ValidationError
from sqlalchemy import text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncConnection, create_async_engine

from app.config import get_settings
from app.security import hash_email, normalise_email
from scripts.create_admin import _ask

FIND = "SELECT id, full_name, role, approval_status FROM users WHERE email_hash = :h"
FIND_LOCKED = FIND + " FOR UPDATE"
# A seeker's email and phone come from seeker_contacts; anyone else keeps their own.
PROMOTE = (
    "UPDATE users SET role = 'superadmin', is_active = true, removed_at = NULL, "
    "email_verified = true, approval_status = NULL, updated_at = now(), "
    "email = COALESCE((SELECT email FROM seeker_contacts WHERE seeker_id = :id), email), "
    "phone = COALESCE((SELECT phone FROM seeker_contacts WHERE seeker_id = :id), phone) "
    "WHERE id = :id"
)


@dataclass(frozen=True)
class Account:
    id: uuid.UUID
    full_name: str
    role: str
    approval_status: str | None


def check_email(email: str) -> str:
    return normalise_email(TypeAdapter(EmailStr).validate_python(email.strip()))


async def _find(conn: AsyncConnection, email: str, lock: bool = False) -> Account | None:
    row = (
        await conn.execute(
            text(FIND_LOCKED if lock else FIND),
            {"h": hash_email(email)},
        )
    ).first()
    return Account(*row) if row else None


async def promote(email: str, confirm: Callable[[Account], bool]) -> str:
    """Returns "missing", "already", "cancelled" or "promoted". confirm sees the account first."""
    email = check_email(email)
    engine = create_async_engine(get_settings().migrator_database_url)
    try:
        async with engine.connect() as conn:
            account = await _find(conn, email)
        if account is None:
            return "missing"
        if account.role == "superadmin":
            return "already"
        if not confirm(account):
            return "cancelled"
        async with engine.begin() as conn:
            # Read again under a lock: nothing may change between the question and the update.
            locked = await _find(conn, email, lock=True)
            if locked is None:
                return "missing"
            if locked.role == "superadmin":
                return "already"
            if locked != account:
                raise ValueError("The account changed while you were confirming. Run it again.")
            await _promote(conn, locked)
        return "promoted"
    finally:
        await engine.dispose()


async def _promote(conn: AsyncConnection, account: Account) -> None:
    if account.role == "seeker":
        found = (
            await conn.execute(
                text("SELECT 1 FROM seeker_contacts WHERE seeker_id = :id"), {"id": account.id}
            )
        ).first()
        if found is None:
            raise ValueError("This job seeker has no saved email and phone to carry over.")
    await conn.execute(text(PROMOTE), {"id": account.id})
    await conn.execute(text("DELETE FROM sessions WHERE user_id = :id"), {"id": account.id})
    meta: dict[str, str] = {"old_role": account.role}
    if account.approval_status is not None:
        meta["old_approval_status"] = account.approval_status
    await conn.execute(
        text(
            "INSERT INTO audit_log (actor_id, action, target_type, target_id, meta) "
            "VALUES (:id, 'superadmin.promote', 'user', :tid, CAST(:meta AS jsonb))"
        ),
        {"id": account.id, "tid": str(account.id), "meta": json.dumps(meta)},
    )


def _confirm(account: Account) -> bool:
    print(f"Account: {account.full_name}, now {account.role}.")
    if os.environ.get("SUPERADMIN_CONFIRM") == "yes":
        return True
    return input("Type PROMOTE to make this account a superadmin: ").strip() == "PROMOTE"


def main() -> int:
    email = _ask("SUPERADMIN_EMAIL", "Email of the account to promote: ")
    try:
        result = asyncio.run(promote(email, _confirm))
    except (ValueError, ValidationError) as exc:
        print(f"Not promoted: {exc}")
        return 1
    except (SQLAlchemyError, OSError) as exc:
        # The message of a connection error can hold the address; print only the kind of error.
        print(f"Not promoted: the database refused or could not be reached ({type(exc).__name__}).")
        return 1
    messages = {
        "missing": "No account with that email",
        "already": "That account is already a superadmin. Nothing changed.",
        "cancelled": "Not promoted. Nothing changed.",
        "promoted": "Promoted to superadmin. Their sessions were ended; they sign in again.",
    }
    print(messages[result])
    return 0 if result in ("promoted", "already") else 1


if __name__ == "__main__":
    sys.exit(main())
