"""Superadmin: manages admin accounts, reads what admins read, and can only be made by a script."""

import re
import uuid
from typing import Any

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncEngine

from app.main import app
from scripts import create_admin as admin_script
from tests.actors import Actor, make_actor

PASSWORD = "a long admin passphrase"
NEW_ADMIN = {
    "email": "New.Admin@Lily.example",
    "full_name": "New Admin",
    "phone": "254711000333",
    "password": PASSWORD,
}


def superadmin_routes() -> list[tuple[str, str]]:
    found = []
    for path, item in app.openapi()["paths"].items():
        for method, op in item.items():
            if method in ("get", "post", "put", "patch", "delete") and path.startswith(
                "/api/superadmin"
            ):
                assert op["x-roles"] == ["superadmin"], f"{method} {path}"
                found.append((method.upper(), path))
    return found


def filled(path: str) -> str:
    return re.sub(r"\{[^}]+\}", lambda _: str(uuid.uuid4()), path)


async def audit_rows(engine: AsyncEngine) -> list[Any]:
    async with engine.connect() as conn:
        return list(
            (
                await conn.execute(
                    text(
                        "SELECT actor_id, action, target_type, target_id, meta::text "
                        "FROM audit_log ORDER BY id"
                    )
                )
            ).all()
        )


async def create_via_api(client: httpx.AsyncClient, boss: Actor) -> str:
    r = await client.post("/api/superadmin/admins", json=NEW_ADMIN, headers=boss.headers())
    assert r.status_code == 201, r.text
    return str(r.json()["id"])


async def login(client: httpx.AsyncClient, email: str, password: str) -> httpx.Response:
    r = await client.post("/api/auth/login", json={"email": email, "password": password})
    client.cookies.clear()
    return r


# --- who may call the superadmin routes --------------------------------------------------------


def test_the_superadmin_routes_are_the_five_expected() -> None:
    assert set(superadmin_routes()) == {
        ("GET", "/api/superadmin/admins"),
        ("POST", "/api/superadmin/admins"),
        ("POST", "/api/superadmin/admins/{admin_id}/disable"),
        ("POST", "/api/superadmin/admins/{admin_id}/enable"),
        ("DELETE", "/api/superadmin/admins/{admin_id}"),
        ("GET", "/api/superadmin/audit-log"),
    }


@pytest.mark.parametrize("role", ["admin", "seeker", "employer"])
async def test_every_superadmin_route_is_403_for_other_roles(
    role: str, client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    actor = await make_actor(owner_engine, role)
    for method, path in superadmin_routes():
        r = await client.request(method, filled(path), headers=actor.headers(), json=NEW_ADMIN)
        assert (r.status_code, r.json()["error"]["code"]) == (403, "forbidden"), (method, path)
    assert await audit_rows(owner_engine) == []


async def test_signed_out_callers_get_401(client: httpx.AsyncClient) -> None:
    for method, path in superadmin_routes():
        r = await client.request(method, filled(path), json=NEW_ADMIN)
        assert r.status_code == 401, (method, path)


# --- nobody becomes a superadmin through the API -----------------------------------------------


@pytest.mark.parametrize("role", ["superadmin", "admin"])
async def test_signup_cannot_make_an_admin_or_superadmin(
    role: str, client: httpx.AsyncClient
) -> None:
    r = await client.post(
        "/api/auth/signup",
        json={**NEW_ADMIN, "role": role, "email": f"{role}@example.com"},
    )
    assert r.status_code == 422


async def test_create_admin_accepts_no_role_and_always_makes_an_admin(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await make_actor(owner_engine, "superadmin")
    r = await client.post(
        "/api/superadmin/admins", json={**NEW_ADMIN, "role": "superadmin"}, headers=boss.headers()
    )
    assert r.status_code == 422
    admin_id = await create_via_api(client, boss)
    async with owner_engine.connect() as conn:
        role = (
            await conn.execute(text("SELECT role FROM users WHERE id = :i"), {"i": admin_id})
        ).scalar_one()
        supers = (
            await conn.execute(text("SELECT count(*) FROM users WHERE role = 'superadmin'"))
        ).scalar_one()
    assert role == "admin" and supers == 1  # only the test's own superadmin


async def test_the_api_login_cannot_make_or_change_a_superadmin(
    app_engine: AsyncEngine, owner_engine: AsyncEngine
) -> None:
    """The database refuses it to lily_app (the API's login), whatever the code does."""
    admin = await make_actor(owner_engine, "admin")
    boss = await make_actor(owner_engine, "superadmin")
    statements = [
        ("UPDATE users SET role = 'superadmin' WHERE id = :i", admin.user_id),
        ("UPDATE users SET role = 'admin' WHERE id = :i", boss.user_id),
        ("UPDATE users SET is_active = false WHERE id = :i", boss.user_id),
        ("UPDATE users SET is_active = false, removed_at = now() WHERE id = :i", boss.user_id),
        (
            "INSERT INTO users (email_hash, email, phone, password_hash, full_name, role) "
            "VALUES (:i, 'x@example.com', '254700000009', 'x', 'X', 'superadmin')",
            uuid.uuid4().hex * 2,
        ),
    ]
    for sql, target in statements:
        async with app_engine.connect() as conn:
            with pytest.raises(DBAPIError, match="managed only by the server script"):
                await conn.execute(text(sql), {"i": target})
            await conn.rollback()


async def test_the_script_makes_a_superadmin_who_can_log_in(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    created = await admin_script.create_admin(
        "Top@Lily.example", "Top Boss", "254711000444", PASSWORD, role="superadmin"
    )
    assert created == "created"
    r = await login(client, "top@lily.example", PASSWORD)
    assert r.status_code == 200 and r.json()["user"]["role"] == "superadmin"
    assert [row[1] for row in await audit_rows(owner_engine)] == ["superadmin.create"]


async def test_the_script_refuses_any_other_role() -> None:
    with pytest.raises(ValueError, match="admin or superadmin"):
        await admin_script.create_admin(
            "x@lily.example",
            "X",
            "254711000444",
            PASSWORD,
            role="employer",  # type: ignore[arg-type]
        )


# --- managing admins ---------------------------------------------------------------------------


async def test_a_disabled_admin_is_locked_out_and_can_be_let_back_in(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await make_actor(owner_engine, "superadmin")
    admin_id = await create_via_api(client, boss)
    r = await login(client, "new.admin@lily.example", PASSWORD)
    assert r.status_code == 200 and r.json()["user"]["role"] == "admin"
    session = {"Cookie": f"lily_session={r.cookies['lily_session']}"}
    assert (await client.get("/api/admin/stats", headers=session)).status_code == 200

    r = await client.post(f"/api/superadmin/admins/{admin_id}/disable", headers=boss.headers())
    assert r.status_code == 200 and r.json()["is_active"] is False
    assert (await client.get("/api/admin/stats", headers=session)).status_code == 401
    assert (await login(client, "new.admin@lily.example", PASSWORD)).status_code == 401
    async with owner_engine.connect() as conn:
        sessions = (
            await conn.execute(
                text("SELECT count(*) FROM sessions WHERE user_id = :i"), {"i": admin_id}
            )
        ).scalar_one()
    assert sessions == 0

    again = await client.post(f"/api/superadmin/admins/{admin_id}/disable", headers=boss.headers())
    assert again.status_code == 409

    r = await client.post(f"/api/superadmin/admins/{admin_id}/enable", headers=boss.headers())
    assert r.status_code == 200 and r.json()["is_active"] is True
    assert (await login(client, "new.admin@lily.example", PASSWORD)).status_code == 200

    rows = await audit_rows(owner_engine)
    assert [(r[0], r[1], r[2], r[3]) for r in rows] == [
        (boss.user_id, "admin.create", "user", admin_id),
        (boss.user_id, "admin.disable", "user", admin_id),
        (boss.user_id, "admin.enable", "user", admin_id),
    ]  # the refused second disable wrote nothing
    assert all(PASSWORD not in r[4] for r in rows)


async def test_a_removed_admin_is_gone_for_good(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await make_actor(owner_engine, "superadmin")
    admin_id = await create_via_api(client, boss)
    listed = await client.get("/api/superadmin/admins", headers=boss.headers(False))
    assert [a["id"] for a in listed.json()["items"]] == [admin_id]

    r = await client.delete(f"/api/superadmin/admins/{admin_id}", headers=boss.headers())
    assert r.status_code == 204
    listed = await client.get("/api/superadmin/admins", headers=boss.headers(False))
    assert listed.json()["items"] == []
    assert (await login(client, "new.admin@lily.example", PASSWORD)).status_code == 401
    for action in ("enable", "disable"):
        r = await client.post(f"/api/superadmin/admins/{admin_id}/{action}", headers=boss.headers())
        assert r.status_code == 404
    again = await client.delete(f"/api/superadmin/admins/{admin_id}", headers=boss.headers())
    assert again.status_code == 404
    taken = await client.post("/api/superadmin/admins", json=NEW_ADMIN, headers=boss.headers())
    assert taken.status_code == 409  # the email of a removed admin stays taken
    assert [r[1] for r in await audit_rows(owner_engine)] == ["admin.create", "admin.remove"]


async def test_superadmins_and_other_roles_cannot_be_managed_as_admins(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await make_actor(owner_engine, "superadmin")
    other_boss = await make_actor(owner_engine, "superadmin")
    seeker = await make_actor(owner_engine, "seeker")
    for target in (boss.user_id, other_boss.user_id, seeker.user_id):
        r = await client.post(f"/api/superadmin/admins/{target}/disable", headers=boss.headers())
        assert r.status_code == 404
        r = await client.delete(f"/api/superadmin/admins/{target}", headers=boss.headers())
        assert r.status_code == 404
    assert await audit_rows(owner_engine) == []


# --- superadmin reads what admins read, and decides approvals ----------------------------------


async def test_superadmin_reads_admin_data_and_decides_approvals_only(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await make_actor(owner_engine, "superadmin")
    employer = await make_actor(owner_engine, "employer", approval="pending")
    for path in (
        "/api/admin/approvals",
        "/api/admin/approvals?status=approved",
        "/api/admin/stats",
        "/api/admin/payments",
    ):
        assert (await client.get(path, headers=boss.headers(False))).status_code == 200, path
    pending = await client.get("/api/admin/approvals", headers=boss.headers(False))
    assert str(employer.user_id) in [i["user_id"] for i in pending.json()["items"]]

    for path in (
        f"/api/admin/payments/{uuid.uuid4()}/resolve",
        f"/api/admin/ai/employers/{employer.user_id}/summary",
    ):
        r = await client.post(path, headers=boss.headers(), json={"action": "reject"})
        assert r.status_code == 403, path
    assert await audit_rows(owner_engine) == []

    r = await client.post(
        f"/api/admin/approvals/{employer.user_id}/approve", headers=boss.headers(), json={}
    )
    assert r.status_code == 200 and r.json()["status"] == "approved"
    r = await client.post(
        f"/api/admin/approvals/{employer.user_id}/reject",
        headers=boss.headers(),
        json={"reason": "Details do not match"},
    )
    assert r.status_code == 200 and r.json()["status"] == "rejected"
    assert [(r[0], r[1], r[3]) for r in await audit_rows(owner_engine)] == [
        (boss.user_id, "approval.approve", str(employer.user_id)),
        (boss.user_id, "approval.reject", str(employer.user_id)),
    ]


# --- the audit log -----------------------------------------------------------------------------


@pytest.mark.parametrize("role", ["admin", "seeker", "employer"])
async def test_the_audit_log_is_403_for_other_roles(
    role: str, client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    actor = await make_actor(owner_engine, role)
    r = await client.get("/api/superadmin/audit-log", headers=actor.headers(False))
    assert (r.status_code, r.json()["error"]["code"]) == (403, "forbidden")


async def test_the_audit_log_filters_pages_and_shows_no_secrets(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await make_actor(owner_engine, "superadmin")
    other = await make_actor(owner_engine, "superadmin")
    admin_id = await create_via_api(client, boss)  # admin.create by boss
    await client.post(f"/api/superadmin/admins/{admin_id}/disable", headers=boss.headers())
    await client.post(f"/api/superadmin/admins/{admin_id}/enable", headers=other.headers())
    employer = await make_actor(owner_engine, "employer", approval="pending")
    await client.post(
        f"/api/admin/approvals/{employer.user_id}/reject",
        headers=boss.headers(),
        json={"reason": "secret-ish note"},
    )
    log = "/api/superadmin/audit-log"
    h = boss.headers(False)

    everything = (await client.get(log, headers=h)).json()
    assert [i["action"] for i in everything["items"]] == [
        "approval.reject",
        "admin.enable",
        "admin.disable",
        "admin.create",
    ]  # newest first
    first = everything["items"][-1]
    assert first["target_email"] == "new.admin@lily.example" and first["actor_id"] == str(
        boss.user_id
    )
    assert first["actor_email"] and set(first) == {
        "id",
        "action",
        "actor_id",
        "actor_email",
        "target_type",
        "target_id",
        "target_email",
        "created_at",
    }
    text_out = str(everything)
    assert PASSWORD not in text_out and "secret-ish note" not in text_out
    assert "argon2" not in text_out

    by_actor = (await client.get(log, params={"actor_id": str(other.user_id)}, headers=h)).json()
    assert [i["action"] for i in by_actor["items"]] == ["admin.enable"]
    by_target = (await client.get(log, params={"target_id": admin_id}, headers=h)).json()
    assert [i["action"] for i in by_target["items"]] == [
        "admin.enable",
        "admin.disable",
        "admin.create",
    ]
    by_action = (await client.get(log, params={"action": "admin.disable"}, headers=h)).json()
    assert [i["target_id"] for i in by_action["items"]] == [admin_id]
    both = await client.get(
        log, params={"actor_id": str(boss.user_id), "action": "admin.enable"}, headers=h
    )
    assert both.json()["items"] == []

    page1 = (await client.get(log, params={"limit": 3}, headers=h)).json()
    assert len(page1["items"]) == 3 and page1["next_cursor"]
    page2 = (
        await client.get(log, params={"limit": 3, "cursor": page1["next_cursor"]}, headers=h)
    ).json()
    assert [i["action"] for i in page2["items"]] == ["admin.create"]
    assert page2["next_cursor"] is None
    bad = await client.get(log, params={"cursor": "not-a-cursor"}, headers=h)
    assert bad.status_code == 422
