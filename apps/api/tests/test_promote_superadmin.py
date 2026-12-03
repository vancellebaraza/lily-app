import asyncio
import uuid

import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncEngine

from app.security import hash_email
from scripts import promote_superadmin as script
from tests.helpers import make_seeker_with_contact, make_user

SEEKER = "Seeker@Lily.example"
EMPLOYER = "boss@company.example"


def yes(_: script.Account) -> bool:
    return True


async def _seeker(engine: AsyncEngine) -> uuid.UUID:
    async with engine.begin() as conn:
        uid = await make_seeker_with_contact(conn, "seeker@lily.example", "254712345678")
        await conn.execute(
            text("UPDATE users SET email_hash = :h WHERE id = :id"),
            {"h": hash_email(SEEKER), "id": uid},
        )
    return uid


async def _employer(engine: AsyncEngine) -> uuid.UUID:
    async with engine.begin() as conn:
        uid = await make_user(conn, "employer", name="Company Boss", approval="approved")
        await conn.execute(text("INSERT INTO employer_profiles (user_id) VALUES (:u)"), {"u": uid})
        await conn.execute(
            text("UPDATE users SET email_hash = :h, email = :e, is_active = false WHERE id = :id"),
            {"h": hash_email(EMPLOYER), "e": EMPLOYER, "id": uid},
        )
    return uid


async def _sign_in(engine: AsyncEngine, uid: uuid.UUID) -> None:
    async with engine.begin() as conn:
        await conn.execute(
            text(
                "INSERT INTO sessions (user_id, token_hash, expires_at) "
                "VALUES (:u, :h, now() + interval '1 day')"
            ),
            {"u": uid, "h": uuid.uuid4().hex * 2},
        )


async def _state(engine: AsyncEngine, uid: uuid.UUID) -> dict[str, object]:
    async with engine.connect() as conn:
        user = (
            (
                await conn.execute(
                    text(
                        "SELECT role, is_active, removed_at, email_verified, approval_status, email, "
                        "phone FROM users WHERE id = :id"
                    ),
                    {"id": uid},
                )
            )
            .one()
            ._asdict()
        )
        sessions = (
            await conn.execute(
                text("SELECT count(*) FROM sessions WHERE user_id = :id"), {"id": uid}
            )
        ).scalar_one()
        audit = (
            await conn.execute(
                text(
                    "SELECT actor_id, target_type, target_id, meta FROM audit_log "
                    "WHERE action = 'superadmin.promote'"
                )
            )
        ).all()
    return {**user, "sessions": sessions, "audit": audit}


async def test_promotes_a_seeker_keeping_their_data(owner_engine: AsyncEngine) -> None:
    uid = await _seeker(owner_engine)
    await _sign_in(owner_engine, uid)
    assert await script.promote("SEEKER@lily.example", yes) == "promoted"

    state = await _state(owner_engine, uid)
    assert state["role"] == "superadmin" and state["is_active"] and state["email_verified"]
    assert state["removed_at"] is None and state["sessions"] == 0
    # The users row needs contact details for a non-seeker; they come from seeker_contacts.
    assert (state["email"], state["phone"]) == ("seeker@lily.example", "254712345678")
    assert state["audit"] == [(uid, "user", str(uid), {"old_role": "seeker"})]
    async with owner_engine.connect() as conn:
        kept = (
            await conn.execute(
                text(
                    "SELECT (SELECT count(*) FROM seeker_profiles WHERE user_id = :id) + "
                    "(SELECT count(*) FROM seeker_contacts WHERE seeker_id = :id)"
                ),
                {"id": uid},
            )
        ).scalar_one()
    assert kept == 2


async def test_promotes_a_disabled_employer(owner_engine: AsyncEngine) -> None:
    uid = await _employer(owner_engine)
    await _sign_in(owner_engine, uid)
    await _sign_in(owner_engine, uid)
    assert await script.promote(EMPLOYER, yes) == "promoted"

    state = await _state(owner_engine, uid)
    assert state["role"] == "superadmin" and state["is_active"] and state["email_verified"]
    assert state["approval_status"] is None and state["sessions"] == 0
    assert state["audit"] == [
        (uid, "user", str(uid), {"old_role": "employer", "old_approval_status": "approved"})
    ]
    async with owner_engine.connect() as conn:
        profile = (
            await conn.execute(
                text("SELECT count(*) FROM employer_profiles WHERE user_id = :id"), {"id": uid}
            )
        ).scalar_one()
    assert profile == 1


async def test_unknown_email_exits_1(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv("SUPERADMIN_EMAIL", "nobody@lily.example")
    monkeypatch.setenv("SUPERADMIN_CONFIRM", "yes")
    assert await asyncio.to_thread(script.main) == 1
    assert "No account with that email" in capsys.readouterr().out


async def test_second_run_changes_nothing(owner_engine: AsyncEngine) -> None:
    uid = await _seeker(owner_engine)
    assert await script.promote(SEEKER, yes) == "promoted"
    await _sign_in(owner_engine, uid)
    before = await _state(owner_engine, uid)

    def never(_: script.Account) -> bool:
        raise AssertionError("an existing superadmin needs no confirmation")

    assert await script.promote(SEEKER, never) == "already"
    assert await _state(owner_engine, uid) == before  # the new session survives, one audit row


async def test_without_promote_typed_nothing_changes(
    owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    uid = await _seeker(owner_engine)
    monkeypatch.setenv("SUPERADMIN_EMAIL", SEEKER)
    monkeypatch.delenv("SUPERADMIN_CONFIRM", raising=False)
    monkeypatch.setattr("builtins.input", lambda _prompt: "yes")
    assert await asyncio.to_thread(script.main) == 1
    out = capsys.readouterr().out
    assert "now seeker" in out and "Nothing changed" in out
    assert (await _state(owner_engine, uid))["role"] == "seeker"

    monkeypatch.setattr("builtins.input", lambda _prompt: "PROMOTE")
    assert await asyncio.to_thread(script.main) == 0
    out = capsys.readouterr().out
    assert (await _state(owner_engine, uid))["role"] == "superadmin"
    assert "postgresql" not in out and "lily_migrator" not in out


async def test_the_api_login_cannot_promote(
    app_engine: AsyncEngine, owner_engine: AsyncEngine
) -> None:
    """The same update, run as lily_app, is refused by the database trigger."""
    uid = await _employer(owner_engine)
    async with app_engine.connect() as conn:
        with pytest.raises(DBAPIError, match="managed only by the server script"):
            await conn.execute(
                text(
                    "UPDATE users SET role = 'superadmin', is_active = true, removed_at = NULL, "
                    "email_verified = true, approval_status = NULL WHERE id = :id"
                ),
                {"id": uid},
            )
        await conn.rollback()
    assert (await _state(owner_engine, uid))["role"] == "employer"
