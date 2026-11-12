"""An employer can always open the profile of someone who applied to one of THEIR jobs."""

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from tests.actors import Actor, make_actor
from tests.ai_helpers import AiEnv
from tests.test_applications import (
    CONTACT_KEYS,
    apply_url,
    employer,
    job_for,
    keys_in,
    seeker_with_profile,
)

DETAIL_KEYS = {
    "candidate_id", "headline", "summary", "location", "expected_salary", "availability",
    "years_experience", "completeness", "skills", "experience", "education", "has_cv",
    "unlocked", "unlock_status",
}  # fmt: skip


async def set_status(engine: AsyncEngine, seeker: Actor, status: str) -> None:
    async with engine.begin() as conn:
        await conn.execute(
            text("UPDATE seeker_profiles SET status = :s WHERE user_id = :u"),
            {"s": status, "u": seeker.user_id},
        )


async def applicant(
    client: httpx.AsyncClient, engine: AsyncEngine, boss: Actor
) -> tuple[str, Actor]:
    """A seeker who applied to a job of `boss`."""
    job_id = await job_for(client, boss)
    seeker = await seeker_with_profile(client, engine)
    assert (await client.post(apply_url(job_id), headers=seeker.headers())).status_code == 201
    return job_id, seeker


async def detail(client: httpx.AsyncClient, who: Actor | None, seeker: Actor) -> httpx.Response:
    return await client.get(
        f"/api/candidates/{seeker.user_id}", headers=who.headers(False) if who else None
    )


@pytest.mark.parametrize("status", ["draft", "hidden"])
async def test_my_applicant_opens_even_when_not_searchable(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, status: str
) -> None:
    boss = await employer(owner_engine)
    _, seeker = await applicant(client, owner_engine, boss)
    await set_status(owner_engine, seeker, status)
    r = await detail(client, boss, seeker)
    assert r.status_code == 200, r.text
    body = r.json()
    assert set(body) == DETAIL_KEYS and body["candidate_id"] == str(seeker.user_id)
    assert body["unlocked"] is False and body["unlock_status"] == "locked"
    assert not keys_in(body) & CONTACT_KEYS


async def test_the_opened_profile_still_needs_the_paid_unlock_for_contact(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    _, seeker = await applicant(client, owner_engine, boss)
    await set_status(owner_engine, seeker, "draft")
    assert (await detail(client, boss, seeker)).status_code == 200
    contact = await client.get(
        f"/api/candidates/{seeker.user_id}/contact", headers=boss.headers(False)
    )
    assert contact.status_code == 403 and contact.json()["error"]["code"] == "not_unlocked"


async def test_it_does_not_appear_in_search(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    _, seeker = await applicant(client, owner_engine, boss)
    await set_status(owner_engine, seeker, "draft")
    found = (await client.get("/api/search/candidates", headers=boss.headers(False))).json()
    assert str(seeker.user_id) not in {i["candidate_id"] for i in found["items"]}


async def test_another_employer_still_gets_404_for_a_non_searchable_profile(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    owner, other = await employer(owner_engine), await employer(owner_engine)
    _, seeker = await applicant(client, owner_engine, owner)
    await job_for(client, other)  # the other employer has a job, but nobody applied to it
    await set_status(owner_engine, seeker, "draft")
    r = await detail(client, other, seeker)
    assert r.status_code == 404 and r.json()["error"]["code"] == "not_found"


async def test_applying_to_someone_elses_job_does_not_open_it_for_me(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me, other = await employer(owner_engine), await employer(owner_engine)
    await job_for(client, me)
    _, seeker = await applicant(client, owner_engine, other)  # applied to the OTHER's job
    await set_status(owner_engine, seeker, "draft")
    assert (await detail(client, me, seeker)).status_code == 404
    assert (await detail(client, other, seeker)).status_code == 200


async def test_a_seeker_who_did_not_apply_stays_hidden(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    await job_for(client, boss)
    stranger = await seeker_with_profile(client, owner_engine)
    await set_status(owner_engine, stranger, "draft")
    assert (await detail(client, boss, stranger)).status_code == 404


async def test_a_closed_job_application_still_counts(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    job_id, seeker = await applicant(client, owner_engine, boss)
    await client.post(f"/api/employers/me/jobs/{job_id}/close", headers=boss.headers())
    await set_status(owner_engine, seeker, "draft")
    assert (await detail(client, boss, seeker)).status_code == 200


async def test_searchable_profiles_are_open_to_every_approved_employer(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, other = await employer(owner_engine), await employer(owner_engine)
    _, seeker = await applicant(client, owner_engine, boss)
    await set_status(owner_engine, seeker, "approved")
    assert (await detail(client, other, seeker)).status_code == 200


async def test_roles_and_signed_out_are_still_refused(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    _, seeker = await applicant(client, owner_engine, boss)
    await set_status(owner_engine, seeker, "draft")
    assert (await detail(client, None, seeker)).status_code == 401
    assert (await detail(client, seeker, seeker)).status_code == 403
    assert (
        await detail(client, await make_actor(owner_engine, "admin"), seeker)
    ).status_code == 403
    pending = await employer(owner_engine, "pending")
    r = await detail(client, pending, seeker)
    assert r.status_code == 403 and r.json()["error"]["code"] == "not_approved"


async def test_the_ai_match_summary_follows_the_same_rule(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, ai: AiEnv
) -> None:
    owner, other = await employer(owner_engine), await employer(owner_engine)
    job_id, seeker = await applicant(client, owner_engine, owner)
    other_job = await job_for(client, other)
    await set_status(owner_engine, seeker, "draft")
    url = f"/api/ai/candidates/{seeker.user_id}/summary"

    mine = await client.post(url, json={"job_id": job_id}, headers=owner.headers())
    assert mine.status_code == 200, mine.text
    assert mine.json()["ai_summary_available"] is False  # the candidate has not agreed
    assert not keys_in(mine.json()) & CONTACT_KEYS

    theirs = await client.post(url, json={"job_id": other_job}, headers=other.headers())
    assert theirs.status_code == 404 and theirs.json()["error"]["code"] == "not_found"
    assert ai.mock.requests == []


async def test_unlocking_an_applicant_works_and_a_stranger_still_gets_404(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    from tests.payment_helpers import start

    owner, other = await employer(owner_engine), await employer(owner_engine)
    _, seeker = await applicant(client, owner_engine, owner)
    await set_status(owner_engine, seeker, "draft")
    ok = await start(client, owner, seeker)
    assert ok.status_code == 201, ok.text
    no = await start(client, other, seeker)
    assert no.status_code == 404 and no.json()["error"]["code"] == "not_found"
