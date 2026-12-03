import logging
import uuid

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncEngine

from tests.actors import Actor, make_actor

BASE = "/api/staff-chat"


async def named(engine: AsyncEngine, role: str, name: str) -> Actor:
    actor = await make_actor(engine, role)
    async with engine.begin() as conn:
        await conn.execute(
            text("UPDATE users SET full_name = :n WHERE id = :i"), {"n": name, "i": actor.user_id}
        )
    return actor


async def threads(client: httpx.AsyncClient, who: Actor) -> list[dict]:  # type: ignore[type-arg]
    r = await client.get(f"{BASE}/threads", headers=who.headers(write=False))
    assert r.status_code == 200, r.text
    return r.json()["items"]  # type: ignore[no-any-return]


async def direct(client: httpx.AsyncClient, boss: Actor, admin: Actor, body: str) -> httpx.Response:
    return await client.post(
        f"{BASE}/direct/{admin.user_id}/messages", json={"body": body}, headers=boss.headers()
    )


async def send(client: httpx.AsyncClient, who: Actor, thread: str, body: str) -> httpx.Response:
    return await client.post(
        f"{BASE}/threads/{thread}/messages", json={"body": body}, headers=who.headers()
    )


async def unread(client: httpx.AsyncClient, who: Actor) -> int:
    r = await client.get(f"{BASE}/unread-count", headers=who.headers(write=False))
    assert r.status_code == 200
    return r.json()["unread_count"]  # type: ignore[no-any-return]


def everyone(items: list[dict]) -> dict:  # type: ignore[type-arg]
    return next(t for t in items if t["kind"] == "all_admins")


async def test_direct_thread_is_made_on_the_first_message(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await named(owner_engine, "superadmin", "Boss")
    amina = await named(owner_engine, "admin", "Amina")
    brian = await named(owner_engine, "admin", "Brian")

    before = await threads(client, boss)
    assert [(t["kind"], t["admin_name"], t["id"] is None) for t in before] == [
        ("all_admins", None, False),
        ("direct", "Amina", True),
        ("direct", "Brian", True),
    ]
    assert all(t["last_message_at"] is None and t["unread_count"] == 0 for t in before)
    # Not started yet, so an admin sees only the all_admins thread.
    assert [t["kind"] for t in await threads(client, amina)] == ["all_admins"]

    first = await direct(client, boss, amina, "Can you check the held payments today?")
    assert first.status_code == 201
    sent = first.json()
    assert sent["sender_id"] == str(boss.user_id) and sent["sender_name"] == "Boss"
    again = await direct(client, boss, amina, "Thanks")
    assert again.json()["thread_id"] == sent["thread_id"]  # the same thread, not a new one

    after = await threads(client, boss)
    assert after[0]["id"] == sent["thread_id"] and after[0]["admin_name"] == "Amina"
    assert after[0]["last_message_preview"] == "Thanks"
    assert [t["admin_name"] for t in after[1:]] == [None, "Brian"]
    assert [t["kind"] for t in await threads(client, amina)] == ["direct", "all_admins"]
    assert [t["kind"] for t in await threads(client, brian)] == ["all_admins"]


async def test_a_direct_thread_is_private_to_the_superadmin_and_that_admin(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await make_actor(owner_engine, "superadmin")
    amina = await make_actor(owner_engine, "admin")
    brian = await make_actor(owner_engine, "admin")
    thread = (await direct(client, boss, amina, "Private note")).json()["thread_id"]

    assert (await send(client, amina, thread, "Got it")).status_code == 201
    for who in (boss, amina):
        page = await client.get(f"{BASE}/threads/{thread}/messages", headers=who.headers(False))
        assert [m["body"] for m in page.json()["items"]] == ["Got it", "Private note"]

    for method, path in (
        ("GET", f"{BASE}/threads/{thread}/messages"),
        ("POST", f"{BASE}/threads/{thread}/messages"),
        ("POST", f"{BASE}/threads/{thread}/read"),
    ):
        r = await client.request(method, path, json={"body": "peek"}, headers=brian.headers())
        assert r.status_code == 404 and r.json()["error"]["code"] == "not_found", path
    unknown = await client.get(
        f"{BASE}/threads/{uuid.uuid4()}/messages", headers=boss.headers(False)
    )
    assert unknown.status_code == 404


async def test_admins_only_read_the_all_admins_thread(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await make_actor(owner_engine, "superadmin")
    amina = await make_actor(owner_engine, "admin")
    thread = everyone(await threads(client, boss))["id"]

    assert (await send(client, boss, thread, "Team meeting on Friday")).status_code == 201
    page = await client.get(f"{BASE}/threads/{thread}/messages", headers=amina.headers(False))
    assert [m["body"] for m in page.json()["items"]] == ["Team meeting on Friday"]

    refused = await send(client, amina, thread, "Reply all")
    assert refused.status_code == 403 and refused.json()["error"]["code"] == "forbidden"
    read = await client.post(f"{BASE}/threads/{thread}/read", headers=amina.headers())
    assert read.status_code == 204
    async with owner_engine.connect() as conn:
        count = (await conn.execute(text("SELECT count(*) FROM chat_messages"))).scalar_one()
    assert count == 1


@pytest.mark.parametrize("how", ["disabled", "removed"])
async def test_a_disabled_or_removed_admin_gets_nothing(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, how: str
) -> None:
    boss = await make_actor(owner_engine, "superadmin")
    amina = await make_actor(owner_engine, "admin")
    thread = (await direct(client, boss, amina, "Hello")).json()["thread_id"]
    async with owner_engine.begin() as conn:
        await conn.execute(
            text(
                "UPDATE users SET is_active = false, removed_at = now() WHERE id = :i"
                if how == "removed"
                else "UPDATE users SET is_active = false WHERE id = :i"
            ),
            {"i": amina.user_id},
        )

    # Their session no longer works (it is kept here to prove that).
    for path in ("/threads", "/unread-count", f"/threads/{thread}/messages"):
        r = await client.get(BASE + path, headers=amina.headers(False))
        assert r.status_code == 401, path
    # The superadmin no longer sees or reaches their thread.
    assert [t["kind"] for t in await threads(client, boss)] == ["all_admins"]
    assert (await direct(client, boss, amina, "Still there?")).status_code == 404
    assert (await send(client, boss, thread, "Still there?")).status_code == 404
    r = await client.get(f"{BASE}/threads/{thread}/messages", headers=boss.headers(False))
    assert r.status_code == 404


async def test_direct_needs_an_active_admin(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await make_actor(owner_engine, "superadmin")
    other_boss = await make_actor(owner_engine, "superadmin")
    seeker = await make_actor(owner_engine, "seeker")
    for target in (seeker, other_boss):
        assert (await direct(client, boss, target, "Hi")).status_code == 404
    r = await client.post(
        f"{BASE}/direct/{uuid.uuid4()}/messages", json={"body": "Hi"}, headers=boss.headers()
    )
    assert r.status_code == 404


async def test_paging_newest_first(client: httpx.AsyncClient, owner_engine: AsyncEngine) -> None:
    boss = await make_actor(owner_engine, "superadmin")
    amina = await make_actor(owner_engine, "admin")
    thread = ""
    for i in range(5):
        thread = (await direct(client, boss, amina, f"Message {i}")).json()["thread_id"]
    async with owner_engine.begin() as conn:  # a tie on time: the id decides, nothing is skipped
        await conn.execute(
            text(
                "UPDATE chat_messages SET created_at = '2026-12-01T09:00:00Z' "
                "WHERE body IN ('Message 0', 'Message 1')"
            )
        )

    seen: list[str] = []
    cursor = None
    while True:
        params = {"limit": "2", **({"cursor": cursor} if cursor else {})}
        r = await client.get(
            f"{BASE}/threads/{thread}/messages", params=params, headers=amina.headers(False)
        )
        page = r.json()
        assert len(page["items"]) <= 2
        seen += [m["body"] for m in page["items"]]
        cursor = page["next_cursor"]
        if cursor is None:
            break
    assert seen[:3] == ["Message 4", "Message 3", "Message 2"]
    assert sorted(seen) == [f"Message {i}" for i in range(5)]

    for params in ({"cursor": "nope"}, {"limit": "0"}, {"limit": "101"}):
        r = await client.get(
            f"{BASE}/threads/{thread}/messages", params=params, headers=amina.headers(False)
        )
        assert r.status_code == 422, params


async def test_unread_counts_and_marking_read(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await make_actor(owner_engine, "superadmin")
    amina = await make_actor(owner_engine, "admin")
    brian = await make_actor(owner_engine, "admin")
    mine = (await direct(client, boss, amina, "One")).json()["thread_id"]
    await direct(client, boss, amina, "Two")
    team = everyone(await threads(client, boss))["id"]
    await send(client, boss, team, "To everyone")

    assert await unread(client, amina) == 3
    assert await unread(client, brian) == 1
    assert await unread(client, boss) == 0  # your own messages are never unread
    assert {t["kind"]: t["unread_count"] for t in await threads(client, amina)} == {
        "direct": 2,
        "all_admins": 1,
    }

    assert (
        await client.post(f"{BASE}/threads/{mine}/read", headers=amina.headers())
    ).status_code == 204
    assert await unread(client, amina) == 1
    await send(client, amina, mine, "Reply")
    assert await unread(client, amina) == 1
    assert await unread(client, boss) == 1

    await client.post(f"{BASE}/threads/{team}/read", headers=amina.headers())
    await client.post(f"{BASE}/threads/{team}/read", headers=amina.headers())  # twice is fine
    assert await unread(client, amina) == 0
    await send(client, boss, team, "Later")
    assert await unread(client, amina) == 1  # a new message after reading is unread again


async def test_thirty_messages_per_ten_minutes(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await make_actor(owner_engine, "superadmin")
    amina = await make_actor(owner_engine, "admin")
    for i in range(30):
        assert (await direct(client, boss, amina, f"m{i}")).status_code == 201
    over = await direct(client, boss, amina, "one too many")
    assert over.status_code == 429 and over.json()["error"]["code"] == "rate_limited"
    assert 0 < int(over.headers["Retry-After"]) <= 600
    # The limit is per sender: the admin can still reply.
    reply_thread = (await threads(client, amina))[0]["id"]
    assert (await send(client, amina, reply_thread, "ok")).status_code == 201

    async with owner_engine.begin() as conn:
        await conn.execute(
            text(
                "UPDATE chat_messages SET created_at = now() - interval '11 minutes' "
                "WHERE body = 'm0'"
            )
        )
    assert (await direct(client, boss, amina, "room again")).status_code == 201


async def test_no_message_text_in_the_audit_log_or_logs(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, caplog: pytest.LogCaptureFixture
) -> None:
    secret = "the vault code is 4471-zebra"
    boss = await make_actor(owner_engine, "superadmin")
    amina = await make_actor(owner_engine, "admin")
    with caplog.at_level(logging.DEBUG):
        thread = (await direct(client, boss, amina, secret)).json()["thread_id"]
        await send(client, amina, thread, secret + " reply")
    async with owner_engine.connect() as conn:
        rows = (
            await conn.execute(
                text(
                    "SELECT action, actor_id, target_type, target_id, meta FROM audit_log "
                    "WHERE action LIKE 'chat.%' ORDER BY id"
                )
            )
        ).all()
        everything = (
            await conn.execute(text("SELECT row_to_json(a)::text FROM audit_log a"))
        ).all()
    assert [tuple(r) for r in rows] == [
        ("chat.send", boss.user_id, "chat_thread", thread, {}),
        ("chat.send", amina.user_id, "chat_thread", thread, {}),
    ]
    assert "4471" not in str(everything)
    assert "4471" not in caplog.text


@pytest.mark.parametrize(
    "payload",
    [{"body": "Hi", "thread_id": str(uuid.uuid4())}, {"body": "   "}, {"body": "x" * 2001}, {}],
)
async def test_bad_input_is_a_422(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, payload: dict[str, str]
) -> None:
    boss = await make_actor(owner_engine, "superadmin")
    amina = await make_actor(owner_engine, "admin")
    r = await client.post(
        f"{BASE}/direct/{amina.user_id}/messages", json=payload, headers=boss.headers()
    )
    assert r.status_code == 422 and r.json()["error"]["code"] == "validation_error"


@pytest.mark.parametrize(
    ("role", "method", "path"),
    [
        ("seeker", "GET", "/threads"),
        ("employer", "GET", "/unread-count"),
        ("seeker", "POST", f"/threads/{uuid.uuid4()}/messages"),
        ("employer", "POST", f"/threads/{uuid.uuid4()}/read"),
        ("admin", "POST", f"/direct/{uuid.uuid4()}/messages"),
    ],
)
async def test_wrong_roles_get_403(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, role: str, method: str, path: str
) -> None:
    who = await make_actor(owner_engine, role)
    r = await client.request(method, BASE + path, json={"body": "x"}, headers=who.headers())
    assert r.status_code == 403 and r.json()["error"]["code"] == "forbidden"


async def test_anonymous_and_missing_csrf(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await make_actor(owner_engine, "superadmin")
    amina = await make_actor(owner_engine, "admin")
    team = everyone(await threads(client, boss))["id"]
    for method, path in (
        ("GET", "/threads"),
        ("POST", f"/threads/{team}/messages"),
        ("POST", f"/direct/{amina.user_id}/messages"),
    ):
        r = await client.request(method, BASE + path, json={"body": "x"})
        assert r.status_code == 401 and r.json()["error"]["code"] == "unauthenticated"
    for method, path in (
        ("POST", f"/threads/{team}/messages"),
        ("POST", f"/threads/{team}/read"),
        ("POST", f"/direct/{amina.user_id}/messages"),
    ):
        r = await client.request(
            method, BASE + path, json={"body": "x"}, headers=boss.headers(False)
        )
        assert r.status_code == 403
        assert r.json()["error"]["message"] == "CSRF token missing or invalid."
    async with owner_engine.connect() as conn:
        assert (await conn.execute(text("SELECT count(*) FROM chat_messages"))).scalar_one() == 0


async def test_the_app_login_cannot_change_or_delete_messages(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, app_engine: AsyncEngine
) -> None:
    boss = await make_actor(owner_engine, "superadmin")
    amina = await make_actor(owner_engine, "admin")
    thread = (await direct(client, boss, amina, "Hello")).json()["thread_id"]
    await client.post(f"{BASE}/threads/{thread}/read", headers=amina.headers())
    for sql in (
        "UPDATE chat_messages SET body = 'changed'",
        "DELETE FROM chat_messages",
        "UPDATE chat_threads SET admin_id = NULL",
        "DELETE FROM chat_threads",
        "DELETE FROM chat_reads",
        "UPDATE chat_reads SET user_id = thread_id",
    ):
        async with app_engine.connect() as conn:
            with pytest.raises(DBAPIError, match="permission denied"):
                await conn.execute(text(sql))
            await conn.rollback()
    async with app_engine.connect() as conn:  # last_read_at is the one column it may change
        await conn.execute(text("UPDATE chat_reads SET last_read_at = now()"))
        await conn.rollback()
