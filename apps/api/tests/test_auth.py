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
    assert r.json()["error"]["code"] == "conflict"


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
