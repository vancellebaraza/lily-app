"""GET /api/admin/stats: totals counted in the database."""

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from app.integrations.payments.base import ProviderStatus
from tests.actors import Actor, make_actor
from tests.payment_helpers import (
    candidate,
    employer,
    pay_and_confirm,
    post_callback,
    provider,
    request_id_of,
    start,
)

URL = "/api/admin/stats"
ZERO = {
    "employers_pending": 0,
    "employers_approved": 0,
    "employers_rejected": 0,
    "seekers": 0,
    "unlocks": 0,
    "payments_needing_review": 0,
}


async def admin(engine: AsyncEngine) -> Actor:
    return await make_actor(engine, "admin")


async def get(client: httpx.AsyncClient, who: Actor) -> dict[str, int]:
    r = await client.get(URL, headers=who.headers(False))
    assert r.status_code == 200, r.text
    body: dict[str, int] = r.json()
    return body


async def test_an_empty_system_counts_zero(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    assert await get(client, await admin(owner_engine)) == ZERO


async def test_counts_employers_by_state_and_seekers(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await admin(owner_engine)
    for approval, n in (("pending", 2), ("approved", 3), ("rejected", 1)):
        for _ in range(n):
            await employer(owner_engine, approval)
    for _ in range(4):
        await candidate(owner_engine)
    stats = await get(client, boss)
    assert stats == {
        **ZERO,
        "employers_pending": 2,
        "employers_approved": 3,
        "employers_rejected": 1,
        "seekers": 4,
    }


async def test_admins_are_not_counted_as_employers_or_seekers(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await admin(owner_engine)
    await admin(owner_engine)
    assert await get(client, boss) == ZERO


async def test_unlocks_are_real_unlock_records_not_payments(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await admin(owner_engine)
    paying, other = await employer(owner_engine), await employer(owner_engine)
    first, second = await candidate(owner_engine), await candidate(owner_engine)
    await pay_and_confirm(client, owner_engine, paying, first)
    await pay_and_confirm(client, owner_engine, other, first)  # same candidate, other employer
    await start(client, paying, second)  # a payment that is still pending: not an unlock
    stats = await get(client, boss)
    assert stats["unlocks"] == 2
    async with owner_engine.connect() as conn:
        rows = (await conn.execute(text("SELECT count(*) FROM payments"))).scalar_one()
    assert rows == 3  # three payments, but only two unlock records


async def test_payments_needing_review_are_counted(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    boss = await admin(owner_engine)
    paying, cand = await employer(owner_engine), await candidate(owner_engine)
    pid = (await start(client, paying, cand)).json()["payment_id"]
    rid = await request_id_of(owner_engine, pid)

    async def wrong_amount(request_id: str) -> ProviderStatus:
        return ProviderStatus("succeeded", receipt="MOCKSHORT1", amount_kes=1)

    monkeypatch.setattr(provider(), "query_status", wrong_amount)
    assert (await post_callback(client, rid)).status_code == 200
    stats = await get(client, boss)
    assert stats["payments_needing_review"] == 1
    assert stats["unlocks"] == 0


async def test_matches_the_numbers_the_payments_list_reports(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await admin(owner_engine)
    r = await client.get("/api/admin/payments", headers=boss.headers(False))
    stats = await get(client, boss)
    assert stats["payments_needing_review"] == r.json()["needs_review_count"] == 0


@pytest.mark.parametrize("kind", ["seeker", "employer"])
async def test_only_an_admin_may_read_the_totals(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, kind: str
) -> None:
    who = await make_actor(owner_engine, kind)
    r = await client.get(URL, headers=who.headers(False))
    assert r.status_code == 403 and r.json()["error"]["code"] == "forbidden"


async def test_a_pending_employer_and_a_stranger_are_refused(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    pending = await make_actor(owner_engine, "employer", approval="pending")
    assert (await client.get(URL, headers=pending.headers(False))).status_code == 403
    anonymous = await client.get(URL)
    assert anonymous.status_code == 401 and anonymous.json()["error"]["code"] == "unauthenticated"


async def test_the_answer_carries_only_numbers(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await admin(owner_engine)
    await employer(owner_engine)
    await candidate(owner_engine)
    body = await get(client, boss)
    assert set(body) == set(ZERO)
    assert all(isinstance(v, int) for v in body.values())
