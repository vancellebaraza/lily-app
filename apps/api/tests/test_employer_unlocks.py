"""GET /api/employers/me/unlocks: the calling employer's own unlocks, never contact details."""

from datetime import UTC, datetime, timedelta

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from tests.actors import Actor, make_actor
from tests.payment_helpers import employer, start
from tests.search_helpers import make_candidate, make_unlock

URL = "/api/employers/me/unlocks"
BASE = datetime(2026, 1, 1, tzinfo=UTC)
CONTACT_WORDS = ("email", "phone", "@", "254712345678", "cv")


async def unlock_at(engine: AsyncEngine, boss: Actor, cand: Actor, minutes: int) -> None:
    await make_unlock(engine, boss, cand)
    async with engine.begin() as conn:
        await conn.execute(
            text("UPDATE unlocks SET created_at = :t WHERE employer_id = :e AND seeker_id = :s"),
            {"t": BASE + timedelta(minutes=minutes), "e": boss.user_id, "s": cand.user_id},
        )


async def listing(client: httpx.AsyncClient, who: Actor, query: str = "") -> httpx.Response:
    return await client.get(f"{URL}{query}", headers=who.headers(False))


async def test_no_unlocks_is_an_empty_page(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    r = await listing(client, await employer(owner_engine))
    assert r.status_code == 200
    assert r.json() == {"items": [], "next_cursor": None}


async def test_lists_the_candidate_with_headline_place_and_date(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    cand = await make_candidate(owner_engine, headline="Data analyst", location="Mombasa")
    await unlock_at(owner_engine, boss, cand, 5)
    body = (await listing(client, boss)).json()
    assert body["next_cursor"] is None
    [item] = body["items"]
    assert set(item) == {"candidate_id", "headline", "location", "unlocked_at"}
    assert item["candidate_id"] == str(cand.user_id)
    assert item["headline"] == "Data analyst" and item["location"] == "Mombasa"
    assert datetime.fromisoformat(item["unlocked_at"]) == BASE + timedelta(minutes=5)


async def test_newest_first_and_paged_without_gaps_or_repeats(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    order: list[str] = []
    for minutes in (3, 1, 5, 2, 4):
        cand = await make_candidate(owner_engine)
        await unlock_at(owner_engine, boss, cand, minutes)
        order.append(str(cand.user_id))
    # Newest first means minute 5, 4, 3, 2, 1.
    expected = [order[2], order[4], order[0], order[3], order[1]]

    seen: list[str] = []
    cursor: str | None = None
    pages = 0
    while True:
        query = "?limit=2" + (f"&cursor={cursor}" if cursor else "")
        body = (await listing(client, boss, query)).json()
        seen += [i["candidate_id"] for i in body["items"]]
        pages += 1
        cursor = body["next_cursor"]
        if cursor is None:
            break
    assert pages == 3 and seen == expected


async def test_equal_unlock_times_still_page_cleanly(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    for _ in range(5):
        await unlock_at(owner_engine, boss, await make_candidate(owner_engine), 7)
    first = (await listing(client, boss, "?limit=3")).json()
    second = (await listing(client, boss, f"?limit=3&cursor={first['next_cursor']}")).json()
    ids = [i["candidate_id"] for i in first["items"] + second["items"]]
    assert len(ids) == 5 and len(set(ids)) == 5 and second["next_cursor"] is None


async def test_an_employer_never_sees_another_employers_unlocks(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    mine, theirs = await employer(owner_engine), await employer(owner_engine)
    shared = await make_candidate(owner_engine, headline="Shared")
    only_mine = await make_candidate(owner_engine, headline="Mine")
    only_theirs = await make_candidate(owner_engine, headline="Theirs")
    await unlock_at(owner_engine, mine, shared, 1)
    await unlock_at(owner_engine, mine, only_mine, 2)
    await unlock_at(owner_engine, theirs, shared, 3)
    await unlock_at(owner_engine, theirs, only_theirs, 4)

    mine_ids = {i["candidate_id"] for i in (await listing(client, mine)).json()["items"]}
    theirs_ids = {i["candidate_id"] for i in (await listing(client, theirs)).json()["items"]}
    assert mine_ids == {str(shared.user_id), str(only_mine.user_id)}
    assert theirs_ids == {str(shared.user_id), str(only_theirs.user_id)}


async def test_another_employers_cursor_cannot_pull_in_their_rows(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    mine, theirs = await employer(owner_engine), await employer(owner_engine)
    for minutes in (1, 2, 3):
        await unlock_at(owner_engine, theirs, await make_candidate(owner_engine), minutes)
    own = await make_candidate(owner_engine, headline="Own")
    await unlock_at(owner_engine, mine, own, 1)
    their_cursor = (await listing(client, theirs, "?limit=1")).json()["next_cursor"]
    assert their_cursor
    body = (await listing(client, mine, f"?cursor={their_cursor}")).json()
    assert {i["candidate_id"] for i in body["items"]} <= {str(own.user_id)}


async def test_a_payment_that_is_not_an_unlock_is_not_listed(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, cand = await employer(owner_engine), await make_candidate(owner_engine)
    assert (await start(client, boss, cand)).status_code == 201  # pending, not paid
    assert (await listing(client, boss)).json()["items"] == []


async def test_it_never_returns_contact_details_and_the_contact_route_still_does(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, cand = await employer(owner_engine), await make_candidate(owner_engine)
    await unlock_at(owner_engine, boss, cand, 1)
    r = await listing(client, boss)
    raw = r.text.lower()
    assert not any(word in raw for word in CONTACT_WORDS)
    contact = await client.get(
        f"/api/candidates/{cand.user_id}/contact", headers=boss.headers(False)
    )
    assert contact.status_code == 200 and contact.json()["email"]


async def test_another_employer_still_cannot_read_contact_by_the_listing(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, stranger = await employer(owner_engine), await employer(owner_engine)
    cand = await make_candidate(owner_engine)
    await unlock_at(owner_engine, boss, cand, 1)
    assert (await listing(client, stranger)).json()["items"] == []
    denied = await client.get(
        f"/api/candidates/{cand.user_id}/contact", headers=stranger.headers(False)
    )
    assert denied.status_code == 403 and denied.json()["error"]["code"] == "not_unlocked"


@pytest.mark.parametrize("approval", ["pending", "rejected"])
async def test_only_approved_employers(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, approval: str
) -> None:
    r = await listing(client, await employer(owner_engine, approval))
    assert r.status_code == 403 and r.json()["error"]["code"] == "not_approved"


@pytest.mark.parametrize("kind", ["seeker", "admin"])
async def test_seekers_and_admins_are_refused(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, kind: str
) -> None:
    r = await listing(client, await make_actor(owner_engine, kind))
    assert r.status_code == 403 and r.json()["error"]["code"] == "forbidden"


async def test_signed_out_is_401(client: httpx.AsyncClient) -> None:
    r = await client.get(URL)
    assert r.status_code == 401 and r.json()["error"]["code"] == "unauthenticated"


@pytest.mark.parametrize("query", ["?limit=0", "?limit=101", "?cursor=nonsense"])
async def test_bad_paging_input_is_422(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, query: str
) -> None:
    assert (await listing(client, await employer(owner_engine), query)).status_code == 422
