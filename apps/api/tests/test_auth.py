import re

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from app.integrations.email import get_email
from app.integrations.email.mock import MockEmail
from app.security import hash_token
from tests.actors import make_actor

SEEKER = {
    "email": "Jane@Example.com",
    "password": "correct horse battery",
    "full_name": "Jane Doe",
    "phone": "254712345678",
    "role": "seeker",
}
EMPLOYER = {**SEEKER, "email": "hr@acme.example", "role": "employer", "phone": "254733000111"}


def outbox() -> MockEmail:
    sender = get_email()
    assert isinstance(sender, MockEmail)
    return sender


def token_from_email(index: int = -1) -> str:
    match = re.search(r"token=([\w-]+)", outbox().outbox[index].body)
    assert match
    return match.group(1)


async def signup(client: httpx.AsyncClient, payload: dict[str, str] = SEEKER) -> httpx.Response:
    return await client.post("/api/auth/signup", json=payload)


# --- signup ---------------------------------------------------------------------------


async def test_seeker_signup_returns_user_csrf_and_cookie(client: httpx.AsyncClient) -> None:
    r = await signup(client)
    assert r.status_code == 201
    body = r.json()
    assert body["user"]["email"] == "jane@example.com"
    assert body["user"]["phone"] == "254712345678"
    assert body["user"]["role"] == "seeker"
    assert body["user"]["approval_status"] is None
    assert body["user"]["email_verified"] is False
    assert len(body["csrf_token"]) == 64
    cookie = r.headers["set-cookie"].lower()
    assert "lily_session=" in cookie and "httponly" in cookie and "samesite=lax" in cookie
    assert "password" not in r.text


async def test_employer_signup_starts_pending(client: httpx.AsyncClient) -> None:
    r = await signup(client, EMPLOYER)
    assert r.status_code == 201
    assert r.json()["user"]["approval_status"] == "pending"
    assert r.json()["user"]["email"] == "hr@acme.example"


async def test_seeker_contact_is_not_stored_on_the_users_row(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    await signup(client)
    async with owner_engine.connect() as conn:
        row = (await conn.execute(text("SELECT email, phone FROM users"))).one()
        assert tuple(row) == (None, None)
        contact = (await conn.execute(text("SELECT email, phone FROM seeker_contacts"))).one()
        assert tuple(contact) == ("jane@example.com", "254712345678")


async def test_passwords_are_argon2id_and_tokens_are_stored_hashed(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    r = await signup(client)
    raw = r.cookies["lily_session"]
    async with owner_engine.connect() as conn:
        pw = (await conn.execute(text("SELECT password_hash FROM users"))).scalar_one()
        stored = (await conn.execute(text("SELECT token_hash FROM sessions"))).scalar_one()
        verify = (
            await conn.execute(text("SELECT token_hash FROM email_verifications"))
        ).scalar_one()
    assert pw.startswith("$argon2id$")
    assert stored == hash_token(raw) and stored != raw
    assert verify != token_from_email()


async def test_duplicate_email_is_a_conflict_even_with_different_case(
    client: httpx.AsyncClient,
) -> None:
    await signup(client)
    r = await signup(client, {**SEEKER, "email": "JANE@example.com"})
    assert r.status_code == 409
    assert r.json()["error"] == {
        "code": "conflict",
        "message": "An account with this email already exists.",
        "fields": {"email": "An account with this email already exists."},
    }


async def test_signup_validation_uses_contract_error_shape(client: httpx.AsyncClient) -> None:
    r = await signup(client, {**SEEKER, "phone": "0712345678", "password": "short"})
    assert r.status_code == 422
    err = r.json()["error"]
    assert err["code"] == "validation_error"
    assert "phone" in err["fields"] and "password" in err["fields"]


async def test_cannot_sign_up_as_admin_or_set_approval(client: httpx.AsyncClient) -> None:
    assert (await signup(client, {**SEEKER, "role": "admin"})).status_code == 422
    r = await signup(client, {**EMPLOYER, "approval_status": "approved"})
    assert r.status_code == 422


async def test_signup_is_rate_limited(client: httpx.AsyncClient) -> None:
    codes = [
        (await signup(client, {**SEEKER, "email": f"u{i}@example.com"})).status_code
        for i in range(7)
    ]
    assert codes[:5] == [201] * 5
    assert codes[5] == 429


# --- me, csrf, logout ----------------------------------------------------------------


async def test_me_and_logout_flow(client: httpx.AsyncClient) -> None:
    r = await signup(client)
    csrf = r.json()["csrf_token"]
    me = await client.get("/api/auth/me")
    assert me.status_code == 200
    assert me.json()["csrf_token"] == csrf

    no_csrf = await client.post("/api/auth/logout")
    assert no_csrf.status_code == 403
    wrong = await client.post("/api/auth/logout", headers={"X-CSRF-Token": "nope"})
    assert wrong.status_code == 403

    out = await client.post("/api/auth/logout", headers={"X-CSRF-Token": csrf})
    assert out.status_code == 204
    assert (await client.get("/api/auth/me")).status_code == 401


async def test_me_without_cookie_is_unauthenticated(client: httpx.AsyncClient) -> None:
    r = await client.get("/api/auth/me")
    assert r.status_code == 401
    assert r.json()["error"]["code"] == "unauthenticated"


async def test_expired_session_is_rejected(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    actor = await make_actor(owner_engine, "seeker")
    async with owner_engine.begin() as conn:
        await conn.execute(
            text(
                "UPDATE sessions SET created_at = now() - interval '2 days', "
                "expires_at = now() - interval '1 day'"
            )
        )
    r = await client.get("/api/auth/me", headers=actor.headers(write=False))
    assert r.status_code == 401


# --- login ----------------------------------------------------------------------------


async def test_login_success_and_generic_failure(client: httpx.AsyncClient) -> None:
    await signup(client)
    client.cookies.clear()
    ok = await client.post(
        "/api/auth/login", json={"email": "jane@example.com", "password": SEEKER["password"]}
    )
    assert ok.status_code == 200 and ok.json()["user"]["full_name"] == "Jane Doe"

    bad_pw = await client.post(
        "/api/auth/login", json={"email": "jane@example.com", "password": "wrong password"}
    )
    unknown = await client.post(
        "/api/auth/login", json={"email": "nobody@example.com", "password": "wrong password"}
    )
    assert bad_pw.status_code == unknown.status_code == 401
    assert bad_pw.json() == unknown.json()  # does not reveal which emails exist


async def test_login_locks_after_repeated_failures(client: httpx.AsyncClient) -> None:
    await signup(client)
    client.cookies.clear()
    bad = {"email": "jane@example.com", "password": "wrong password"}
    codes = [(await client.post("/api/auth/login", json=bad)).status_code for _ in range(5)]
    assert codes == [401] * 5
    locked = await client.post("/api/auth/login", json=bad)
    assert locked.status_code == 429 and locked.json()["error"]["code"] == "rate_limited"
    # even the right password is refused while locked
    good = {"email": "jane@example.com", "password": SEEKER["password"]}
    assert (await client.post("/api/auth/login", json=good)).status_code == 429


# --- verify email ---------------------------------------------------------------------


async def test_verify_email_marks_user_and_token_is_single_use(client: httpx.AsyncClient) -> None:
    await signup(client)
    token = token_from_email()
    client.cookies.clear()
    assert (await client.post("/api/auth/verify-email", json={"token": token})).status_code == 200
    again = await client.post("/api/auth/verify-email", json={"token": token})
    assert again.status_code == 422
    login = await client.post(
        "/api/auth/login", json={"email": "jane@example.com", "password": SEEKER["password"]}
    )
    assert login.json()["user"]["email_verified"] is True


async def test_verify_email_rejects_garbage_token(client: httpx.AsyncClient) -> None:
    r = await client.post("/api/auth/verify-email", json={"token": "x" * 30})
    assert r.status_code == 422


# --- password reset -------------------------------------------------------------------


async def test_reset_flow_changes_password_and_ends_sessions(client: httpx.AsyncClient) -> None:
    first = await signup(client)
    assert first.status_code == 201
    outbox().outbox.clear()
    r = await client.post("/api/auth/reset-request", json={"email": "jane@example.com"})
    assert r.status_code == 202
    assert len(outbox().outbox) == 1 and outbox().outbox[0].to == "jane@example.com"
    token = token_from_email()

    done = await client.post(
        "/api/auth/reset", json={"token": token, "new_password": "a brand new password"}
    )
    assert done.status_code == 200
    assert (await client.get("/api/auth/me")).status_code == 401  # old session is gone
    assert (
        await client.post(
            "/api/auth/reset", json={"token": token, "new_password": "another one here"}
        )
    ).status_code == 422

    old = await client.post(
        "/api/auth/login", json={"email": "jane@example.com", "password": SEEKER["password"]}
    )
    new = await client.post(
        "/api/auth/login", json={"email": "jane@example.com", "password": "a brand new password"}
    )
    assert old.status_code == 401 and new.status_code == 200


async def test_reset_request_looks_the_same_for_unknown_email(client: httpx.AsyncClient) -> None:
    r = await client.post("/api/auth/reset-request", json={"email": "ghost@example.com"})
    assert r.status_code == 202 and r.json() == {"status": "accepted"}
    assert outbox().outbox == []


async def test_reset_request_is_rate_limited(client: httpx.AsyncClient) -> None:
    codes = [
        (
            await client.post("/api/auth/reset-request", json={"email": "ghost@example.com"})
        ).status_code
        for _ in range(5)
    ]
    assert codes == [202, 202, 202, 429, 429]


def test_session_cookie_is_secure_only_in_production(monkeypatch: pytest.MonkeyPatch) -> None:
    from types import SimpleNamespace

    from fastapi import Response

    from app.api import auth as auth_routes

    def cookie_for(env: str) -> str:
        fake = SimpleNamespace(is_production=env == "production", session_ttl_hours=1)
        monkeypatch.setattr(auth_routes, "get_settings", lambda: fake)
        response = Response()
        auth_routes._set_cookie(response, "token")
        return response.headers["set-cookie"].lower()

    assert "secure" not in cookie_for("development")
    production = cookie_for("production")
    assert "secure" in production and "httponly" in production and "samesite=lax" in production


# --- review of verify-email and reset ----------------------------------------------------


async def test_one_time_tokens_are_stored_only_as_hashes(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    await signup(client)
    verify_raw = token_from_email()
    await client.post("/api/auth/reset-request", json={"email": "jane@example.com"})
    reset_raw = token_from_email()
    async with owner_engine.connect() as conn:
        stored = set()
        for table in ("email_verifications", "password_resets"):
            query = text(f"SELECT token_hash FROM {table}")  # noqa: S608
            stored |= set((await conn.execute(query)).scalars())
    assert stored == {hash_token(verify_raw), hash_token(reset_raw)}
    assert verify_raw not in stored and reset_raw not in stored


async def test_expired_tokens_stop_working(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    await signup(client)
    verify_raw = token_from_email()
    await client.post("/api/auth/reset-request", json={"email": "jane@example.com"})
    reset_raw = token_from_email()
    async with owner_engine.begin() as conn:
        await conn.execute(
            text("UPDATE email_verifications SET expires_at = now() - interval '1 second'")
        )
        await conn.execute(
            text("UPDATE password_resets SET expires_at = now() - interval '1 second'")
        )
    assert (
        await client.post("/api/auth/verify-email", json={"token": verify_raw})
    ).status_code == 422
    done = await client.post(
        "/api/auth/reset", json={"token": reset_raw, "new_password": "a brand new password"}
    )
    assert done.status_code == 422


async def test_a_newer_reset_token_cancels_the_older_one(client: httpx.AsyncClient) -> None:
    await signup(client)
    await client.post("/api/auth/reset-request", json={"email": "jane@example.com"})
    older = token_from_email()
    await client.post("/api/auth/reset-request", json={"email": "jane@example.com"})
    newer = token_from_email()
    assert older != newer
    body = {"new_password": "a brand new password"}
    assert (await client.post("/api/auth/reset", json={"token": older, **body})).status_code == 422
    assert (await client.post("/api/auth/reset", json={"token": newer, **body})).status_code == 200


async def test_reset_signs_out_every_session(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    await signup(client)
    creds = {"email": "jane@example.com", "password": SEEKER["password"]}
    for _ in range(2):
        assert (await client.post("/api/auth/login", json=creds)).status_code == 200
    async with owner_engine.connect() as conn:
        assert (await conn.execute(text("SELECT count(*) FROM sessions"))).scalar_one() == 3
    await client.post("/api/auth/reset-request", json={"email": "jane@example.com"})
    done = await client.post(
        "/api/auth/reset",
        json={"token": token_from_email(), "new_password": "a brand new password"},
    )
    assert done.status_code == 200
    async with owner_engine.connect() as conn:
        assert (await conn.execute(text("SELECT count(*) FROM sessions"))).scalar_one() == 0


async def test_reset_request_does_the_same_database_work_for_unknown_emails(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    from sqlalchemy import event

    from app.db import get_engine

    await signup(client)

    def statements(email: str) -> list[str]:
        return seen[email]

    seen: dict[str, list[str]] = {}
    current: list[str] = []

    def record(conn, cursor, statement, *args):  # type: ignore[no-untyped-def]  # noqa: ANN001, ANN002, ANN202
        current.append(statement.split("(")[0].split(" WHERE")[0][:90])

    sync_engine = get_engine().sync_engine
    event.listen(sync_engine, "before_cursor_execute", record)
    try:
        for email in ("jane@example.com", "ghost@example.com"):
            current.clear()
            await client.post("/api/auth/reset-request", json={"email": email})
            seen[email] = [s for s in current if "password_resets" in s or "get_unlocked" in s]
    finally:
        event.remove(sync_engine, "before_cursor_execute", record)

    known, unknown = statements("jane@example.com"), statements("ghost@example.com")
    assert known and len(known) - len(unknown) <= 1  # the only difference is the insert
    assert any("UPDATE password_resets" in s for s in unknown)
    assert any("get_unlocked_contact" in s for s in unknown)
    assert outbox().outbox[-1].to == "jane@example.com" and len(outbox().outbox) == 2


# --- resend verification ------------------------------------------------------------------


async def test_resend_verification_sends_a_new_link_and_cancels_the_old_one(
    client: httpx.AsyncClient,
) -> None:
    first = await signup(client)
    csrf = first.json()["csrf_token"]
    old = token_from_email()
    r = await client.post("/api/auth/resend-verification", headers={"X-CSRF-Token": csrf})
    assert r.status_code == 202 and r.json() == {"status": "accepted"}
    assert len(outbox().outbox) == 2 and outbox().outbox[-1].to == "jane@example.com"
    new = token_from_email()
    assert new != old
    assert (await client.post("/api/auth/verify-email", json={"token": old})).status_code == 422
    assert (await client.post("/api/auth/verify-email", json={"token": new})).status_code == 200


async def test_resend_for_an_employer_goes_to_the_users_row_address(
    client: httpx.AsyncClient,
) -> None:
    csrf = (await signup(client, EMPLOYER)).json()["csrf_token"]
    await client.post("/api/auth/resend-verification", headers={"X-CSRF-Token": csrf})
    assert outbox().outbox[-1].to == "hr@acme.example"


async def test_resend_when_already_verified_sends_nothing(client: httpx.AsyncClient) -> None:
    csrf = (await signup(client)).json()["csrf_token"]
    await client.post("/api/auth/verify-email", json={"token": token_from_email()})
    before = len(outbox().outbox)
    r = await client.post("/api/auth/resend-verification", headers={"X-CSRF-Token": csrf})
    assert r.status_code == 202 and r.json() == {"status": "accepted"}
    assert len(outbox().outbox) == before


async def test_resend_needs_login_and_csrf(client: httpx.AsyncClient) -> None:
    assert (await client.post("/api/auth/resend-verification")).status_code == 401
    await signup(client)
    assert (await client.post("/api/auth/resend-verification")).status_code == 403


async def test_resend_is_limited_to_three_an_hour_per_user(client: httpx.AsyncClient) -> None:
    csrf = (await signup(client)).json()["csrf_token"]
    codes = [
        (
            await client.post("/api/auth/resend-verification", headers={"X-CSRF-Token": csrf})
        ).status_code
        for _ in range(4)
    ]
    assert codes == [202, 202, 202, 429]


async def test_resend_is_limited_to_ten_an_hour_per_address(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    codes = []
    for _ in range(11):
        actor = await make_actor(owner_engine, "employer")
        r = await client.post("/api/auth/resend-verification", headers=actor.headers())
        codes.append(r.status_code)
    assert codes == [202] * 10 + [429]


# --- reset clears the lockout -------------------------------------------------------------


async def test_a_successful_reset_clears_the_login_lockout(client: httpx.AsyncClient) -> None:
    await signup(client)
    client.cookies.clear()
    wrong = {"email": "jane@example.com", "password": "wrong password!"}
    for _ in range(5):
        await client.post("/api/auth/login", json=wrong)
    good = {"email": "jane@example.com", "password": SEEKER["password"]}
    assert (await client.post("/api/auth/login", json=good)).status_code == 429

    await client.post("/api/auth/reset-request", json={"email": "jane@example.com"})
    new = "a brand new password"
    done = await client.post(
        "/api/auth/reset", json={"token": token_from_email(), "new_password": new}
    )
    assert done.status_code == 200
    login = await client.post("/api/auth/login", json={**good, "password": new})
    assert login.status_code == 200


async def test_a_failed_reset_does_not_clear_the_lockout(client: httpx.AsyncClient) -> None:
    await signup(client)
    client.cookies.clear()
    for _ in range(5):
        await client.post(
            "/api/auth/login", json={"email": "jane@example.com", "password": "wrong password!"}
        )
    bad = await client.post(
        "/api/auth/reset", json={"token": "x" * 30, "new_password": "a brand new password"}
    )
    assert bad.status_code == 422
    good = {"email": "jane@example.com", "password": SEEKER["password"]}
    assert (await client.post("/api/auth/login", json=good)).status_code == 429
