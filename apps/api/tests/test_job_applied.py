"""Job list and detail: `applied` for a signed-in seeker, cache safety, and closed jobs."""

from typing import Any

import httpx
import pytest
from sqlalchemy import event, text
from sqlalchemy.ext.asyncio import AsyncEngine

from app.db import get_engine
from tests.actors import Actor, make_actor
from tests.test_applications import apply_url, employer, job_for

BOARD = "/api/jobs"
PRIVATE = "private, no-store"


async def seeker(engine: AsyncEngine) -> Actor:
    return await make_actor(engine, "seeker")


async def apply(client: httpx.AsyncClient, who: Actor, job_id: str) -> None:
    assert (await client.post(apply_url(job_id), headers=who.headers())).status_code == 201


async def get(client: httpx.AsyncClient, path: str, who: Actor | None = None) -> httpx.Response:
    return await client.get(path, headers=who.headers(False) if who else None)


def vary_of(r: httpx.Response) -> set[str]:
    return {v.strip().lower() for v in r.headers.get("vary", "").split(",") if v.strip()}


async def close_job(client: httpx.AsyncClient, boss: Actor, job_id: str) -> None:
    r = await client.post(f"/api/employers/me/jobs/{job_id}/close", headers=boss.headers())
    assert r.status_code == 200


# --- (a) applied ------------------------------------------------------------------------------


async def test_the_list_says_which_jobs_the_seeker_already_applied_to(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, me = await employer(owner_engine), await seeker(owner_engine)
    jobs = [await job_for(client, boss, title=f"Job {i}") for i in range(3)]
    await apply(client, me, jobs[0])
    await apply(client, me, jobs[2])
    items = (await get(client, BOARD, me)).json()["items"]
    assert {i["id"]: i["applied"] for i in items} == {
        jobs[0]: True,
        jobs[1]: False,
        jobs[2]: True,
    }


async def test_the_detail_says_whether_the_seeker_applied(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, me, other = (
        await employer(owner_engine),
        await seeker(owner_engine),
        await seeker(owner_engine),
    )
    job_id = await job_for(client, boss)
    assert (await get(client, f"{BOARD}/{job_id}", me)).json()["applied"] is False
    await apply(client, me, job_id)
    assert (await get(client, f"{BOARD}/{job_id}", me)).json()["applied"] is True
    # another seeker's application is not mine
    assert (await get(client, f"{BOARD}/{job_id}", other)).json()["applied"] is False


async def test_applied_costs_one_extra_query_not_one_per_job(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, me = await employer(owner_engine), await seeker(owner_engine)

    async def statements() -> int:
        seen: list[str] = []

        def record(conn: Any, cursor: Any, statement: str, *rest: Any) -> None:
            seen.append(statement)

        sync_engine = get_engine().sync_engine
        event.listen(sync_engine, "before_cursor_execute", record)
        try:
            assert (await get(client, BOARD, me)).status_code == 200
        finally:
            event.remove(sync_engine, "before_cursor_execute", record)
        return len(seen)

    for i in range(2):
        await apply(client, me, await job_for(client, boss, title=f"A{i}"))
    few = await statements()
    for i in range(6):
        await apply(client, me, await job_for(client, boss, title=f"B{i}"))
    assert await statements() == few


async def test_employers_and_admins_get_no_applied_flag(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    job_id = await job_for(client, boss)
    for who in (boss, await make_actor(owner_engine, "admin")):
        assert (await get(client, f"{BOARD}/{job_id}", who)).json()["applied"] is None
        assert (await get(client, BOARD, who)).json()["items"][0]["applied"] is None


# --- (a) caching ------------------------------------------------------------------------------


async def test_a_signed_out_answer_is_the_same_for_everyone(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, me = await employer(owner_engine), await seeker(owner_engine)
    job_id = await job_for(client, boss)
    first = [await get(client, BOARD), await get(client, f"{BOARD}/{job_id}")]
    await apply(client, me, job_id)  # a seeker applying changes nothing for the signed-out
    second = [await get(client, BOARD), await get(client, f"{BOARD}/{job_id}")]
    for a, b in zip(first, second, strict=True):
        assert a.content == b.content and a.json() == b.json()
        for header in ("cache-control", "vary", "content-type"):
            assert a.headers.get(header) == b.headers.get(header)
        assert "private" not in a.headers.get("cache-control", "")
        assert "cookie" in vary_of(a)
    assert first[0].json()["items"][0]["applied"] is None
    assert first[1].json()["applied"] is None


@pytest.mark.parametrize("kind", ["seeker", "employer", "admin"])
async def test_any_request_with_a_session_is_private_and_not_stored(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, kind: str
) -> None:
    boss = await employer(owner_engine)
    job_id = await job_for(client, boss)
    who = boss if kind == "employer" else await make_actor(owner_engine, kind)
    for path in (BOARD, f"{BOARD}/{job_id}"):
        r = await get(client, path, who)
        assert r.status_code == 200
        assert r.headers["cache-control"] == PRIVATE
        assert "cookie" in vary_of(r)


async def test_errors_for_a_signed_in_caller_are_not_stored_either(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await seeker(owner_engine)
    for path in (
        "/api/jobs/00000000-0000-4000-8000-000000000000",
        "/api/jobs?limit=0",
    ):
        r = await get(client, path, me)
        assert r.status_code in (404, 422)
        assert r.headers["cache-control"] == PRIVATE and "cookie" in vary_of(r)


async def test_a_stale_or_bogus_cookie_is_still_treated_as_private(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    job_id = await job_for(client, boss)
    r = await client.get(f"{BOARD}/{job_id}", headers={"Cookie": "lily_session=not-a-session"})
    assert r.status_code == 200 and r.json()["applied"] is None
    assert r.headers["cache-control"] == PRIVATE and "cookie" in vary_of(r)


async def test_a_seeker_answer_never_equals_a_cacheable_one(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, me = await employer(owner_engine), await seeker(owner_engine)
    job_id = await job_for(client, boss)
    await apply(client, me, job_id)
    mine = await get(client, f"{BOARD}/{job_id}", me)
    anonymous = await get(client, f"{BOARD}/{job_id}")
    assert mine.json()["applied"] is True and anonymous.json()["applied"] is None
    assert mine.headers["cache-control"] == PRIVATE
    assert "no-store" not in anonymous.headers.get("cache-control", "")


async def test_other_routes_are_not_given_these_headers(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await seeker(owner_engine)
    r = await get(client, "/api/seekers/me/applications", me)
    assert r.status_code == 200 and "cache-control" not in r.headers
    health = await client.get("/api/health")
    assert "cookie" not in vary_of(health)


# --- (b) closed jobs --------------------------------------------------------------------------


async def test_a_seeker_who_applied_can_still_open_the_job_after_it_closed(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, me = await employer(owner_engine), await seeker(owner_engine)
    job_id = await job_for(client, boss, title="Closing soon")
    await apply(client, me, job_id)
    await close_job(client, boss, job_id)
    r = await get(client, f"{BOARD}/{job_id}", me)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["status"] == "closed" and body["applied"] is True
    assert body["title"] == "Closing soon" and "description" in body
    assert r.headers["cache-control"] == PRIVATE


async def test_everyone_else_still_gets_404_for_a_closed_job(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, applicant, stranger = (
        await employer(owner_engine),
        await seeker(owner_engine),
        await seeker(owner_engine),
    )
    job_id = await job_for(client, boss)
    await apply(client, applicant, job_id)
    await close_job(client, boss, job_id)
    callers = [
        None,
        stranger,
        boss,  # even its own employer: the employer routes are for that
        await employer(owner_engine),
        await make_actor(owner_engine, "admin"),
    ]
    for who in callers:
        r = await get(client, f"{BOARD}/{job_id}", who)
        assert r.status_code == 404 and r.json()["error"]["code"] == "not_found"


async def test_a_closed_job_is_not_on_the_board_even_for_the_applicant(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, me = await employer(owner_engine), await seeker(owner_engine)
    job_id = await job_for(client, boss)
    await apply(client, me, job_id)
    await close_job(client, boss, job_id)
    assert (await get(client, BOARD, me)).json()["items"] == []


async def test_an_open_job_is_marked_open(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    job_id = await job_for(client, boss)
    assert (await get(client, f"{BOARD}/{job_id}")).json()["status"] == "open"


async def test_a_job_of_an_employer_who_is_no_longer_approved_stays_hidden(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, me = await employer(owner_engine), await seeker(owner_engine)
    job_id = await job_for(client, boss)
    await apply(client, me, job_id)
    await close_job(client, boss, job_id)
    async with owner_engine.begin() as conn:
        await conn.execute(
            text("UPDATE users SET approval_status = 'rejected' WHERE id = :u"),
            {"u": boss.user_id},
        )
    assert (await get(client, f"{BOARD}/{job_id}", me)).status_code == 404


async def test_a_draft_job_is_never_visible(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, me = await employer(owner_engine), await seeker(owner_engine)
    draft = await job_for(client, boss, state="draft")
    assert (await get(client, f"{BOARD}/{draft}", me)).status_code == 404


async def test_applying_still_works_and_is_unchanged(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, me = await employer(owner_engine), await seeker(owner_engine)
    job_id = await job_for(client, boss)
    r = await client.post(apply_url(job_id), headers=me.headers())
    assert r.status_code == 201 and set(r.json()) == {"id", "job_id", "status", "created_at"}
    assert "cache-control" not in r.headers
