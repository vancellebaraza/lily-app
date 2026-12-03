import uuid

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncEngine

from tests.actors import Actor, make_actor

STAFF_URL = "/api/admin/announcements"
SEEKER_URL = "/api/seekers/me/announcements"


async def post(
    client: httpx.AsyncClient, who: Actor, title: str = "Hello", body: str = "Body"
) -> httpx.Response:
    return await client.post(STAFF_URL, json={"title": title, "body": body}, headers=who.headers())


async def audit(engine: AsyncEngine) -> list[tuple[str, uuid.UUID, str, str]]:
    async with engine.connect() as conn:
        rows = await conn.execute(
            text(
                "SELECT action, actor_id, target_type, target_id FROM audit_log "
                "WHERE action LIKE 'announcement.%' ORDER BY id"
            )
        )
        return [(r[0], r[1], r[2], r[3]) for r in rows]


async def test_create_list_and_remove(client: httpx.AsyncClient, owner_engine: AsyncEngine) -> None:
    admin = await make_actor(owner_engine, "admin")
    boss = await make_actor(owner_engine, "superadmin")

    first = await post(client, admin, "  Site maintenance  ", "Down on Sunday 2 to 4 am.")
    assert first.status_code == 201
    made = first.json()
    assert made["title"] == "Site maintenance" and made["read_count"] == 0
    assert made["author_id"] == str(admin.user_id) and made["author_name"] == "Test User"
    second = await post(client, boss, "New courses", "Short courses start in January.")
    assert second.status_code == 201

    listed = await client.get(STAFF_URL, headers=boss.headers(write=False))
    assert listed.status_code == 200
    assert [a["title"] for a in listed.json()["items"]] == ["New courses", "Site maintenance"]
    assert listed.json()["next_cursor"] is None

    gone = await client.delete(f"{STAFF_URL}/{made['id']}", headers=boss.headers())
    assert gone.status_code == 204
    again = await client.delete(f"{STAFF_URL}/{made['id']}", headers=admin.headers())
    assert again.status_code == 404 and again.json()["error"]["code"] == "not_found"
    unknown = await client.delete(f"{STAFF_URL}/{uuid.uuid4()}", headers=admin.headers())
    assert unknown.status_code == 404

    listed = await client.get(STAFF_URL, headers=admin.headers(write=False))
    assert [a["title"] for a in listed.json()["items"]] == ["New courses"]
    assert await audit(owner_engine) == [
        ("announcement.create", admin.user_id, "announcement", made["id"]),
        ("announcement.create", boss.user_id, "announcement", second.json()["id"]),
        ("announcement.remove", boss.user_id, "announcement", made["id"]),
    ]


@pytest.mark.parametrize(
    "payload",
    [
        {"title": "Hi", "body": "Body", "author_id": str(uuid.uuid4())},
        {"title": "Hi", "body": "Body", "audience": "employers"},
        {"title": "   ", "body": "Body"},
        {"title": "x" * 121, "body": "Body"},
        {"title": "Hi", "body": "x" * 2001},
        {"title": "Hi"},
    ],
)
async def test_bad_input_is_a_422(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, payload: dict[str, str]
) -> None:
    admin = await make_actor(owner_engine, "admin")
    r = await client.post(STAFF_URL, json=payload, headers=admin.headers())
    assert r.status_code == 422 and r.json()["error"]["code"] == "validation_error"
    assert await audit(owner_engine) == []


async def test_ten_a_day_per_author(client: httpx.AsyncClient, owner_engine: AsyncEngine) -> None:
    admin = await make_actor(owner_engine, "admin")
    other = await make_actor(owner_engine, "admin")
    made = [(await post(client, admin, f"Notice {i}")).json()["id"] for i in range(10)]

    over = await post(client, admin, "Eleventh")
    assert over.status_code == 429 and over.json()["error"]["code"] == "rate_limited"
    assert 0 < int(over.headers["Retry-After"]) <= 24 * 3600

    # Removing one does not make room; another author has their own allowance.
    await client.delete(f"{STAFF_URL}/{made[0]}", headers=admin.headers())
    assert (await post(client, admin, "Still eleventh")).status_code == 429
    assert (await post(client, other, "Theirs")).status_code == 201

    # Once the oldest is more than a day old, there is room for one more.
    async with owner_engine.begin() as conn:
        await conn.execute(
            text("UPDATE announcements SET created_at = now() - interval '25 hours' WHERE id = :i"),
            {"i": made[0]},
        )
    assert (await post(client, admin, "Next day")).status_code == 201


async def test_seekers_see_live_notices_and_mark_them_read(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    admin = await make_actor(owner_engine, "admin")
    seeker = await make_actor(owner_engine, "seeker")
    other_seeker = await make_actor(owner_engine, "seeker")
    ids = [(await post(client, admin, f"Notice {i}")).json()["id"] for i in range(3)]
    await client.delete(f"{STAFF_URL}/{ids[0]}", headers=admin.headers())

    mine = (await client.get(SEEKER_URL, headers=seeker.headers(write=False))).json()
    assert [a["title"] for a in mine["items"]] == ["Notice 2", "Notice 1"]
    assert mine["unread_count"] == 2 and not any(a["read"] for a in mine["items"])
    assert "author_id" not in mine["items"][0] and "author_name" not in mine["items"][0]

    for _ in range(2):  # reading twice is harmless
        r = await client.post(f"{SEEKER_URL}/{ids[1]}/read", headers=seeker.headers())
        assert r.status_code == 204
    removed = await client.post(f"{SEEKER_URL}/{ids[0]}/read", headers=seeker.headers())
    assert removed.status_code == 404
    unknown = await client.post(f"{SEEKER_URL}/{uuid.uuid4()}/read", headers=seeker.headers())
    assert unknown.status_code == 404

    mine = (await client.get(SEEKER_URL, headers=seeker.headers(write=False))).json()
    assert {a["title"]: a["read"] for a in mine["items"]} == {"Notice 2": False, "Notice 1": True}
    assert mine["unread_count"] == 1
    # Another seeker's reads are their own.
    theirs = (await client.get(SEEKER_URL, headers=other_seeker.headers(write=False))).json()
    assert theirs["unread_count"] == 2

    assert (
        await client.post(f"{SEEKER_URL}/read-all", headers=seeker.headers())
    ).status_code == 204
    mine = (await client.get(SEEKER_URL, headers=seeker.headers(write=False))).json()
    assert mine["unread_count"] == 0 and all(a["read"] for a in mine["items"])

    staff = (await client.get(STAFF_URL, headers=admin.headers(write=False))).json()
    assert {a["title"]: a["read_count"] for a in staff["items"]} == {"Notice 2": 1, "Notice 1": 1}

    # A new notice after read-all is unread again.
    await post(client, admin, "Notice 3")
    mine = (await client.get(SEEKER_URL, headers=seeker.headers(write=False))).json()
    assert mine["unread_count"] == 1 and mine["items"][0]["read"] is False


async def test_paging_walks_every_notice_once(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    admin = await make_actor(owner_engine, "admin")
    seeker = await make_actor(owner_engine, "seeker")
    for i in range(5):
        await post(client, admin, f"Notice {i}")
    # Two notices with the same time: the id breaks the tie, so neither is skipped.
    async with owner_engine.begin() as conn:
        await conn.execute(
            text(
                "UPDATE announcements SET created_at = '2026-12-01T10:00:00Z' WHERE title IN ('Notice 1', 'Notice 2')"
            )
        )

    for url, who in ((STAFF_URL, admin), (SEEKER_URL, seeker)):
        seen: list[str] = []
        cursor = None
        while True:
            params = {"limit": "2", **({"cursor": cursor} if cursor else {})}
            page = (await client.get(url, params=params, headers=who.headers(write=False))).json()
            assert len(page["items"]) <= 2
            seen += [a["title"] for a in page["items"]]
            cursor = page["next_cursor"]
            if cursor is None:
                break
        assert len(seen) == 5 and set(seen) == {f"Notice {i}" for i in range(5)}
        assert seen[:3] == ["Notice 4", "Notice 3", "Notice 0"]

    bad = await client.get(STAFF_URL, params={"cursor": "nope"}, headers=admin.headers(write=False))
    assert bad.status_code == 422
    too_many = await client.get(
        SEEKER_URL, params={"limit": "101"}, headers=seeker.headers(write=False)
    )
    assert too_many.status_code == 422


@pytest.mark.parametrize(
    ("role", "method", "path"),
    [
        ("seeker", "GET", STAFF_URL),
        ("seeker", "POST", STAFF_URL),
        ("employer", "POST", STAFF_URL),
        ("employer", "DELETE", f"{STAFF_URL}/{uuid.uuid4()}"),
        ("admin", "GET", SEEKER_URL),
        ("superadmin", "POST", f"{SEEKER_URL}/read-all"),
        ("employer", "POST", f"{SEEKER_URL}/{uuid.uuid4()}/read"),
    ],
)
async def test_wrong_roles_are_refused(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, role: str, method: str, path: str
) -> None:
    who = await make_actor(owner_engine, role)
    r = await client.request(method, path, json={"title": "x", "body": "y"}, headers=who.headers())
    assert r.status_code == 403 and r.json()["error"]["code"] == "forbidden"


@pytest.mark.parametrize(
    ("role", "method", "path"),
    [
        ("admin", "POST", STAFF_URL),
        ("superadmin", "DELETE", f"{STAFF_URL}/{uuid.uuid4()}"),
        ("seeker", "POST", f"{SEEKER_URL}/read-all"),
        ("seeker", "POST", f"{SEEKER_URL}/{uuid.uuid4()}/read"),
    ],
)
async def test_anonymous_and_missing_csrf(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, role: str, method: str, path: str
) -> None:
    body = {"title": "x", "body": "y"}
    anon = await client.request(method, path, json=body)
    assert anon.status_code == 401 and anon.json()["error"]["code"] == "unauthenticated"
    who = await make_actor(owner_engine, role)
    r = await client.request(method, path, json=body, headers=who.headers(write=False))
    assert r.status_code == 403 and r.json()["error"]["message"] == "CSRF token missing or invalid."
    async with owner_engine.connect() as conn:
        assert (await conn.execute(text("SELECT count(*) FROM announcements"))).scalar_one() == 0


async def test_the_app_login_cannot_edit_or_delete(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, app_engine: AsyncEngine
) -> None:
    """lily_app may only soft-remove an announcement; reads can be added, never changed."""
    admin = await make_actor(owner_engine, "admin")
    seeker = await make_actor(owner_engine, "seeker")
    made = (await post(client, admin)).json()["id"]
    await client.post(f"{SEEKER_URL}/{made}/read", headers=seeker.headers())
    for sql in (
        "UPDATE announcements SET title = 'changed'",
        "DELETE FROM announcements",
        "UPDATE announcement_reads SET read_at = now()",
        "DELETE FROM announcement_reads",
    ):
        async with app_engine.connect() as conn:
            with pytest.raises(DBAPIError, match="permission denied"):
                await conn.execute(text(sql))
            await conn.rollback()
