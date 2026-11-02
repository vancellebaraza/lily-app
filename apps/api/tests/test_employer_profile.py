from typing import Any

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from tests.actors import Actor, make_actor

URL = "/api/employers/me"

FULL: dict[str, Any] = {
    "company_name": "Acme Ltd",
    "industry": "Logistics",
    "size": "11-50",
    "location": "Nairobi",
    "website": "https://acme.example.com/about",
    "description": "We move boxes.",
}
BLANK = {k: "" for k in FULL}


async def employer(engine: AsyncEngine, approval: str = "approved") -> Actor:
    return await make_actor(engine, "employer", approval=approval)


async def test_new_employer_gets_blanks(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    r = await client.get(URL, headers=(await employer(owner_engine)).headers())
    assert r.status_code == 200 and r.json() == BLANK


async def test_employer_without_a_profile_row_gets_blanks_and_can_save(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await employer(owner_engine)
    async with owner_engine.begin() as conn:
        await conn.execute(
            text("DELETE FROM employer_profiles WHERE user_id = :u"), {"u": me.user_id}
        )
    assert (await client.get(URL, headers=me.headers())).json() == BLANK
    r = await client.put(URL, json=FULL, headers=me.headers())
    assert r.status_code == 200 and r.json() == FULL


@pytest.mark.parametrize("status", ["pending", "approved", "rejected"])
async def test_any_approval_status_can_save_and_read(
    status: str, client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await employer(owner_engine, status)
    r = await client.put(URL, json=FULL, headers=me.headers())
    assert r.status_code == 200 and r.json() == FULL
    assert (await client.get(URL, headers=me.headers())).json() == FULL


async def test_put_replaces_the_whole_profile(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await employer(owner_engine)
    await client.put(URL, json=FULL, headers=me.headers())
    r = await client.put(URL, json={"company_name": "New Name"}, headers=me.headers())
    assert r.json() == {**BLANK, "company_name": "New Name"}


async def test_text_is_trimmed(client: httpx.AsyncClient, owner_engine: AsyncEngine) -> None:
    me = await employer(owner_engine)
    r = await client.put(URL, json={"company_name": "  Acme  "}, headers=me.headers())
    assert r.json()["company_name"] == "Acme"


@pytest.mark.parametrize("field", ["email", "phone", "role", "user_id", "approval_status"])
async def test_unknown_fields_are_rejected(
    field: str, client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await employer(owner_engine)
    r = await client.put(URL, json={**FULL, field: "x"}, headers=me.headers())
    assert r.status_code == 422
    assert r.json()["error"]["code"] == "validation_error" and field in r.json()["error"]["fields"]


@pytest.mark.parametrize(
    ("field", "limit"),
    [
        ("company_name", 200),
        ("industry", 100),
        ("size", 50),
        ("location", 100),
        ("website", 300),
        ("description", 5000),
    ],
)
async def test_length_limits(
    field: str, limit: int, client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await employer(owner_engine)
    value = "a" * limit if field != "website" else "https://x.co/" + "a" * (limit - 13)
    assert len(value) == limit
    assert (await client.put(URL, json={field: value}, headers=me.headers())).status_code == 200
    r = await client.put(URL, json={field: value + "a"}, headers=me.headers())
    assert r.status_code == 422 and field in r.json()["error"]["fields"]


@pytest.mark.parametrize(
    "site",
    [
        "ftp://acme.com",
        "javascript:alert(1)",
        "acme.com",
        "http://",
        "https:///path",
        "//acme.com",
        "https://ac me.com",
        "data:text/html,hi",
        "http://[bad",
    ],
)
async def test_website_must_be_http_or_https(
    site: str, client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await employer(owner_engine)
    r = await client.put(URL, json={"website": site}, headers=me.headers())
    assert r.status_code == 422 and "website" in r.json()["error"]["fields"]


@pytest.mark.parametrize(
    "site", ["", "http://acme.com", "https://acme.co.ke/a?b=1", "HTTPS://Acme.com"]
)
async def test_valid_websites(
    site: str, client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await employer(owner_engine)
    r = await client.put(URL, json={"website": site}, headers=me.headers())
    assert r.status_code == 200 and r.json()["website"] == site


async def test_one_employer_cannot_read_or_change_another(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    a, b = await employer(owner_engine), await employer(owner_engine)
    await client.put(URL, json=FULL, headers=a.headers())
    assert (await client.get(URL, headers=b.headers())).json() == BLANK
    await client.put(URL, json={"company_name": "B Corp"}, headers=b.headers())
    assert (await client.get(URL, headers=a.headers())).json() == FULL
    assert (await client.get(URL, headers=b.headers())).json()["company_name"] == "B Corp"


async def test_put_ignores_any_target_in_the_request_and_writes_only_own_row(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    a, b = await employer(owner_engine), await employer(owner_engine)
    await client.put(f"{URL}?user_id={b.user_id}", json=FULL, headers=a.headers())
    async with owner_engine.connect() as conn:
        rows = (
            await conn.execute(text("SELECT user_id, company_name FROM employer_profiles"))
        ).all()
    assert {r[0]: r[1] for r in rows} == {a.user_id: "Acme Ltd", b.user_id: ""}


# --- role matrix -----------------------------------------------------------------------


@pytest.mark.parametrize("role", ["seeker", "admin"])
async def test_seekers_and_admins_get_403(
    role: str, client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    actor = await make_actor(owner_engine, role)
    for r in (
        await client.get(URL, headers=actor.headers()),
        await client.put(URL, json=FULL, headers=actor.headers()),
    ):
        assert r.status_code == 403 and r.json()["error"]["code"] == "forbidden"


async def test_anonymous_gets_401(client: httpx.AsyncClient) -> None:
    assert (await client.get(URL)).status_code == 401
    assert (await client.put(URL, json=FULL)).status_code == 401


async def test_put_needs_csrf(client: httpx.AsyncClient, owner_engine: AsyncEngine) -> None:
    me = await employer(owner_engine)
    r = await client.put(URL, json=FULL, headers=me.headers(write=False))
    assert r.status_code == 403
    assert (await client.get(URL, headers=me.headers())).json() == BLANK


def test_matrix_lists_the_employer_routes_as_employer_any() -> None:
    from tests.test_role_matrix import operations

    found = {(m, p): op for m, p, op in operations() if p == URL}
    assert set(found) == {("GET", URL), ("PUT", URL)}
    assert all(
        op["x-roles"] == ["employer"] and op["x-requires-approval"] is False
        for op in found.values()
    )
