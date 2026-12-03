"""Tries every route in the OpenAPI schema as every kind of caller.

The routes and their allowed roles come from `x-roles` in the schema, which the app copies
from each route's access declaration. A new route is covered the moment it exists.
"""

import re
import uuid

import httpx
import pytest
from sqlalchemy.ext.asyncio import AsyncEngine

from app.main import app
from tests.actors import Actor, make_actor

METHODS = {"get", "post", "put", "patch", "delete"}
ACTORS = ["anonymous", "seeker", "employer_pending", "employer_approved", "admin", "superadmin"]


def operations() -> list[tuple[str, str, dict]]:  # type: ignore[type-arg]
    schema = app.openapi()
    found = []
    for path, item in schema["paths"].items():
        for method, op in item.items():
            if method in METHODS:
                found.append((method.upper(), path, op))
    return found


def filled(path: str) -> str:
    return re.sub(r"\{[^}]+\}", lambda _: str(uuid.uuid4()), path)


async def build_actor(engine: AsyncEngine, kind: str) -> Actor | None:
    return {
        "anonymous": None,
        "seeker": await make_actor(engine, "seeker") if kind == "seeker" else None,
        "employer_pending": (
            await make_actor(engine, "employer", approval="pending")
            if kind == "employer_pending"
            else None
        ),
        "employer_approved": (
            await make_actor(engine, "employer") if kind == "employer_approved" else None
        ),
        "admin": await make_actor(engine, "admin") if kind == "admin" else None,
        "superadmin": await make_actor(engine, "superadmin") if kind == "superadmin" else None,
    }[kind]


def expected_block(kind: str, roles: list[str], needs_approval: bool) -> tuple[int, str] | None:
    """The (status, code) a caller must get, or None when the caller may pass access checks."""
    if roles == ["public"]:
        return None
    if kind == "anonymous":
        return 401, "unauthenticated"
    role = {"employer_pending": "employer", "employer_approved": "employer"}.get(kind, kind)
    if roles != ["any"] and role not in roles:
        return 403, "forbidden"
    if needs_approval and kind == "employer_pending":
        return 403, "not_approved"
    return None


def test_every_api_route_declares_roles() -> None:
    ops = operations()
    assert ops, "no routes found"
    for method, path, op in ops:
        assert "x-roles" in op, f"{method} {path} has no access declaration"


@pytest.mark.parametrize("kind", ACTORS)
async def test_role_matrix(kind: str, client: httpx.AsyncClient, owner_engine: AsyncEngine) -> None:
    failures: list[str] = []
    for method, path, op in operations():
        roles = op["x-roles"]
        if roles == ["public"]:
            continue
        actor = await build_actor(owner_engine, kind)
        headers = actor.headers() if actor else {}
        r = await client.request(method, filled(path), headers=headers, json={})
        block = expected_block(kind, roles, op["x-requires-approval"])
        code = (
            r.json().get("error", {}).get("code")
            if r.headers.get("content-type", "").startswith("application/json")
            else None
        )
        if block is not None:
            if (r.status_code, code) != block:
                failures.append(f"{kind} {method} {path}: got {r.status_code}/{code}, want {block}")
        elif r.status_code in (401, 403) and code in (
            "unauthenticated",
            "forbidden",
            "not_approved",
        ):
            failures.append(f"{kind} {method} {path}: was blocked ({r.status_code}/{code})")
    assert failures == []


async def test_write_routes_need_csrf_for_every_signed_in_role(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    failures: list[str] = []
    for method, path, op in operations():
        if method == "GET" or op["x-roles"] == ["public"]:
            continue
        roles = op["x-roles"]
        role = "seeker" if roles == ["any"] else roles[0]
        actor = await make_actor(owner_engine, role)
        r = await client.request(method, filled(path), headers=actor.headers(write=False), json={})
        if r.status_code != 403 or r.json()["error"]["code"] != "forbidden":
            failures.append(f"{method} {path}: {r.status_code}")
    assert failures == []


def test_matrix_includes_the_seeker_profile_routes_as_seeker_only() -> None:
    found = {(m, p): op for m, p, op in operations() if p == "/api/seekers/me"}
    assert set(found) == {("GET", "/api/seekers/me"), ("PUT", "/api/seekers/me")}
    for op in found.values():
        assert op["x-roles"] == ["seeker"] and op["x-requires-approval"] is False


def test_matrix_includes_the_cv_routes_as_seeker_only() -> None:
    wanted = {
        ("POST", "/api/seekers/me/cv/upload-url"),
        ("POST", "/api/seekers/me/cv/confirm"),
        ("GET", "/api/seekers/me/cv/download-url"),
        ("DELETE", "/api/seekers/me/cv"),
    }
    found = {(m, p): op for m, p, op in operations() if p.startswith("/api/seekers/me/cv")}
    assert set(found) == wanted
    assert all(op["x-roles"] == ["seeker"] for op in found.values())


def test_matrix_includes_the_payment_routes() -> None:
    found = {(m, p): op for m, p, op in operations() if p.startswith("/api/payments")}
    employer_routes = {
        ("GET", "/api/payments/unlock-price"),
        ("POST", "/api/payments/stk"),
        ("GET", "/api/payments/{payment_id}/status"),
    }
    assert set(found) == employer_routes | {("POST", "/api/payments/callback/{secret}")}
    for key in employer_routes:
        assert found[key]["x-roles"] == ["employer"] and found[key]["x-requires-approval"] is True
    callback = found[("POST", "/api/payments/callback/{secret}")]
    assert callback["x-roles"] == ["public"]  # the provider has no login; the secret guards it
