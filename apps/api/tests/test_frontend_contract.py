"""Contract fixes asked for by the frontend: unlock_status, two 409 codes, one payment status word,
score maximums, and the rejection reason on /auth/me. No real payment or AI service is called."""

import uuid
from typing import Any

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from app.integrations.payments.base import ProviderStatus
from app.jobs.payments import recheck_payment_job
from tests.actors import Actor, make_actor
from tests.payment_helpers import candidate, employer, start
from tests.search_helpers import make_unlock, scoring_weights
from tests.test_payment_safety_net import answer_with, seed_payments

DETAIL = "/api/candidates/{}"
SEARCH = "/api/search/candidates"


async def detail(client: httpx.AsyncClient, who: Actor, cand: Actor) -> dict[str, Any]:
    r = await client.get(DETAIL.format(cand.user_id), headers=who.headers(False))
    assert r.status_code == 200, r.text
    body: dict[str, Any] = r.json()
    return body


async def in_search(client: httpx.AsyncClient, who: Actor, cand: Actor) -> dict[str, Any]:
    r = await client.get(SEARCH, params={"limit": 50}, headers=who.headers(False))
    assert r.status_code == 200, r.text
    found: dict[str, dict[str, Any]] = {i["candidate_id"]: i for i in r.json()["items"]}
    return found[str(cand.user_id)]


# ---- (a) unlock_status ----------------------------------------------------------------------------
async def test_unlock_status_follows_the_payment_in_detail_and_search(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    boss, rival = await employer(owner_engine), await employer(owner_engine)
    cand = await candidate(owner_engine)

    async def both(who: Actor) -> tuple[str, str, bool]:
        d, s = await detail(client, who, cand), await in_search(client, who, cand)
        return d["unlock_status"], s["unlock_status"], d["unlocked"]

    assert await both(boss) == ("locked", "locked", False)
    pid = (await start(client, boss, cand)).json()["payment_id"]
    assert await both(boss) == ("pending", "pending", False)
    assert await both(rival) == ("locked", "locked", False)  # per employer

    answer_with(monkeypatch, ProviderStatus("succeeded", receipt="MOCKSHORT1", amount_kes=1))
    await recheck_payment_job(uuid.UUID(pid))  # wrong amount: held for a person
    assert await both(boss) == ("under_review", "under_review", False)
    assert await both(rival) == ("locked", "locked", False)

    await make_unlock(owner_engine, boss, cand)
    assert await both(boss) == ("unlocked", "unlocked", True)  # unlocked wins over the rest
    assert await both(rival) == ("locked", "locked", False)


async def test_an_expired_payment_is_locked_again(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    pid = (await start(client, boss, cand)).json()["payment_id"]
    async with owner_engine.begin() as conn:  # not yet swept, but past its time
        await conn.execute(
            text("UPDATE payments SET expires_at = now() - interval '1 minute' WHERE id = :i"),
            {"i": uuid.UUID(pid)},
        )
    assert (await detail(client, boss, cand))["unlock_status"] == "locked"


async def test_search_gets_unlock_status_with_one_extra_query_per_page(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    from sqlalchemy import event

    boss = await employer(owner_engine)
    people = [await candidate(owner_engine) for _ in range(5)]
    await make_unlock(owner_engine, boss, people[0])
    statements: list[str] = []

    def spy(conn: Any, cursor: Any, statement: str, *rest: Any) -> None:
        statements.append(statement)

    from app.db import get_engine

    sync = get_engine().sync_engine
    event.listen(sync, "before_cursor_execute", spy)
    try:
        r = await client.get(SEARCH, params={"limit": 50}, headers=boss.headers(False))
    finally:
        event.remove(sync, "before_cursor_execute", spy)
    assert r.status_code == 200
    statuses = {i["candidate_id"]: i["unlock_status"] for i in r.json()["items"]}
    assert statuses[str(people[0].user_id)] == "unlocked"
    assert [s for s in statuses.values() if s == "locked"] == ["locked"] * 4
    assert len([s for s in statements if "unnest" in s and "unlock_status" in s]) == 1


# ---- (b) two 409 codes ----------------------------------------------------------------------------
async def test_starting_a_payment_has_two_distinct_409_codes(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    pid = (await start(client, boss, cand)).json()["payment_id"]
    answer_with(monkeypatch, ProviderStatus("succeeded", receipt="MOCKSHORT1", amount_kes=1))
    await recheck_payment_job(uuid.UUID(pid))
    r = await start(client, boss, cand)
    assert r.status_code == 409 and r.json()["error"]["code"] == "payment_under_review"
    assert "reviewed" in r.json()["error"]["message"]

    other, cand2 = await employer(owner_engine), await candidate(owner_engine)
    await make_unlock(owner_engine, other, cand2)
    r = await start(client, other, cand2)
    assert r.status_code == 409 and r.json()["error"]["code"] == "already_unlocked"
    assert "already unlocked" in r.json()["error"]["message"]

    # unlocked wins when both hold
    await make_unlock(owner_engine, boss, cand)
    assert (await start(client, boss, cand)).json()["error"]["code"] == "already_unlocked"


# ---- (c) one status word --------------------------------------------------------------------------
async def test_admin_payments_say_succeeded_like_the_employer_status(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    pid = (await start(client, boss, cand)).json()["payment_id"]
    from tests.payment_helpers import post_callback, provider, request_id_of, status

    rid = await request_id_of(owner_engine, pid)
    await provider().complete(rid)
    ack = await post_callback(client, rid)
    assert ack.status_code == 200
    mine = (await status(client, boss, pid)).json()["status"]
    adm = await make_actor(owner_engine, "admin")
    listed = await client.get("/api/admin/payments", headers=adm.headers(False))
    [row] = [i for i in listed.json()["items"] if i["id"] == pid]
    assert mine == "succeeded" and row["status"] == "succeeded"
    # the filter uses the same word; the old word is no longer accepted
    only = await client.get(
        "/api/admin/payments", params={"status": "succeeded"}, headers=adm.headers(False)
    )
    assert [i["id"] for i in only.json()["items"]] == [pid]
    assert (
        await client.get(
            "/api/admin/payments", params={"status": "paid"}, headers=adm.headers(False)
        )
    ).status_code == 422
    # stored data is unchanged
    async with owner_engine.connect() as conn:
        stored = (await conn.execute(text("SELECT status FROM payments"))).scalars().all()
    assert stored == ["paid"]


async def test_other_admin_payment_statuses_are_unchanged(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    adm = await make_actor(owner_engine, "admin")
    for word in ("failed", "needs_review"):
        await seed_payments(owner_engine, 1, word)
        got = await client.get(
            "/api/admin/payments", params={"status": word}, headers=adm.headers(False)
        )
        assert [i["status"] for i in got.json()["items"]] == [word]


# ---- (d) score maximums ---------------------------------------------------------------------------
async def test_match_carries_the_maximum_of_each_part_from_the_scoring_config(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    cand = await candidate(owner_engine)
    match = (await in_search(client, boss, cand))["match"]
    assert match["max"] == {
        "skills": 40.0, "experience": 25.0, "location": 15.0, "salary": 10.0, "quality": 10.0
    }  # fmt: skip
    for part, top in match["max"].items():
        assert 0 <= match[part] <= top

    async with scoring_weights(
        owner_engine,
        {"skills": 50, "experience": 20, "location": 10, "salary": 10, "quality": 10},
    ):  # change the config: the maximums follow it
        match = (await in_search(client, boss, cand))["match"]
        assert match["max"] == {
            "skills": 50.0, "experience": 20.0, "location": 10.0, "salary": 10.0, "quality": 10.0
        }  # fmt: skip

    async with scoring_weights(owner_engine, {}):  # nothing configured: the code defaults
        match = (await in_search(client, boss, cand))["match"]
        assert match["max"] == {
            "skills": 40.0, "experience": 25.0, "location": 15.0, "salary": 10.0, "quality": 10.0
        }  # fmt: skip


# ---- (e) rejection reason on /auth/me -------------------------------------------------------------
async def set_reason(engine: AsyncEngine, who: Actor, reason: str | None) -> None:
    async with engine.begin() as conn:
        await conn.execute(
            text("UPDATE users SET approval_reason = :r WHERE id = :u"),
            {"r": reason, "u": who.user_id},
        )


async def me(client: httpx.AsyncClient, who: Actor) -> dict[str, Any]:
    r = await client.get("/api/auth/me", headers=who.headers(False))
    assert r.status_code == 200, r.text
    user: dict[str, Any] = r.json()["user"]
    return user


async def test_only_a_rejected_employer_sees_the_rejection_reason(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    rejected = await employer(owner_engine, "rejected")
    await set_reason(owner_engine, rejected, "We could not verify your business.")
    user = await me(client, rejected)
    assert user["approval_status"] == "rejected"
    assert user["approval_reason"] == "We could not verify your business."

    no_reason = await employer(owner_engine, "rejected")
    assert (await me(client, no_reason))["approval_reason"] is None

    # a reason left on an account that is no longer rejected, or on another role, never shows
    approved = await employer(owner_engine)
    await set_reason(owner_engine, approved, "old reason")
    pending = await employer(owner_engine, "pending")
    await set_reason(owner_engine, pending, "old reason")
    seeker = await make_actor(owner_engine, "seeker")
    await set_reason(owner_engine, seeker, "old reason")
    for other in (approved, pending, seeker):
        user = await me(client, other)
        assert "approval_reason" in user and user["approval_reason"] is None, other.role
