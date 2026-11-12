"""The candidate summary always returns the plain reasons; the AI part is a bonus."""

import uuid
from typing import Any

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from app.integrations.ai.base import AiProviderError
from tests.actors import Actor, make_actor
from tests.ai_helpers import AiEnv, ScriptedProvider
from tests.test_ai import error_code, usage_rows
from tests.test_ai_employer import agree, candidate, good_summary, make_job, send, summary_url


async def setup(
    client: httpx.AsyncClient, engine: AsyncEngine, consent: bool = True
) -> tuple[Actor, str, Actor]:
    boss = await make_actor(engine, "employer")
    job = await make_job(client, boss)
    cand = await candidate(engine)
    if consent:
        await agree(client, cand)
    return boss, job, cand


def assert_plain_reasons(body: dict[str, Any]) -> None:
    assert body["why"]["strengths"], "the rule-based reasons must always be there"
    assert body["summary"] is None and body["ai_summary_available"] is False
    assert body["usage"] is None and body["cached"] is False


async def ask(client: httpx.AsyncClient, boss: Actor, job: str, cand: Actor) -> httpx.Response:
    return await send(client, boss, summary_url(cand.user_id), {"job_id": job})


async def used_ok(engine: AsyncEngine) -> int:
    async with engine.connect() as conn:
        return int(
            (
                await conn.execute(text("SELECT count(*) FROM ai_usage WHERE status = 'ok'"))
            ).scalar_one()
        )


# --- each reason ---------------------------------------------------------------------------


async def test_switched_off_still_gives_the_plain_reasons(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, ai: AiEnv
) -> None:
    boss, job, cand = await setup(client, owner_engine)
    ai.set(ai_enabled=False)
    r = await ask(client, boss, job, cand)
    assert r.status_code == 200, r.text
    body = r.json()
    assert_plain_reasons(body)
    assert body["ai_unavailable_reason"] == "off"
    assert body["unavailable_reason"] == "not_available"  # the older field
    assert ai.mock.requests == [] and await usage_rows(owner_engine) == []


async def test_over_budget_still_gives_the_plain_reasons(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, ai: AiEnv
) -> None:
    boss, job, cand = await setup(client, owner_engine)
    ai.set(ai_monthly_budget_usd=0)
    r = await ask(client, boss, job, cand)
    assert r.status_code == 200, r.text
    assert_plain_reasons(r.json())
    assert r.json()["ai_unavailable_reason"] == "budget"
    assert r.json()["unavailable_reason"] == "not_available"
    assert ai.mock.requests == []


async def test_the_candidate_not_agreeing_is_no_consent(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, ai: AiEnv
) -> None:
    boss, job, cand = await setup(client, owner_engine, consent=False)
    r = await ask(client, boss, job, cand)
    assert r.status_code == 200
    assert_plain_reasons(r.json())
    assert r.json()["ai_unavailable_reason"] == "no_consent"
    assert r.json()["unavailable_reason"] == "candidate_has_not_agreed"  # old contract
    assert ai.mock.requests == []


@pytest.mark.parametrize(
    "failure",
    [
        AiProviderError("unavailable", "timeout"),  # was 503 ai_unavailable
        AiProviderError("failed", "http_401"),  # was 502 ai_error
        RuntimeError("boom"),  # a provider bug
        good_summary(text="Score: strong fit, hire them."),  # was 502 ai_bad_output (twice)
    ],
)
async def test_a_provider_failure_still_gives_the_plain_reasons(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, ai: AiEnv, failure: Any
) -> None:
    boss, job, cand = await setup(client, owner_engine)
    ai.use(ScriptedProvider(failure, failure))
    r = await ask(client, boss, job, cand)
    assert r.status_code == 200, r.text
    assert_plain_reasons(r.json())
    assert r.json()["ai_unavailable_reason"] == "error"
    assert r.json()["unavailable_reason"] == "not_available"
    async with owner_engine.connect() as conn:
        assert (await conn.execute(text("SELECT count(*) FROM ai_summary_cache"))).scalar_one() == 0


async def test_a_working_summary_has_no_unavailable_reason(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, ai: AiEnv
) -> None:
    boss, job, cand = await setup(client, owner_engine)
    body = (await ask(client, boss, job, cand)).json()
    assert body["ai_summary_available"] is True and body["summary"] is not None
    assert body["ai_unavailable_reason"] is None and body["unavailable_reason"] is None


async def test_the_four_cases_can_be_told_apart(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, ai: AiEnv
) -> None:
    boss, job, cand = await setup(client, owner_engine)
    other = await candidate(owner_engine)  # has not agreed
    seen = {"no_consent": (await ask(client, boss, job, other)).json()["ai_unavailable_reason"]}
    ai.set(ai_enabled=False)
    seen["off"] = (await ask(client, boss, job, cand)).json()["ai_unavailable_reason"]
    ai.set(ai_enabled=True, ai_monthly_budget_usd=0)
    seen["budget"] = (await ask(client, boss, job, cand)).json()["ai_unavailable_reason"]
    ai.set(ai_monthly_budget_usd=100)
    ai.use(ScriptedProvider(AiProviderError("failed", "http_500"), AiProviderError("failed", "x")))
    seen["error"] = (await ask(client, boss, job, cand)).json()["ai_unavailable_reason"]
    assert seen == {k: k for k in ("no_consent", "off", "budget", "error")}


# --- the allowance ---------------------------------------------------------------------------


async def test_a_provider_failure_does_not_use_up_the_employers_allowance(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, ai: AiEnv
) -> None:
    boss, job, cand = await setup(client, owner_engine)
    ai.set(ai_limit_candidate_summary_per_month=1)
    bad = AiProviderError("unavailable", "timeout")
    ai.use(ScriptedProvider(bad, bad, bad, bad, bad, bad))
    for _ in range(3):
        r = await ask(client, boss, job, cand)
        assert r.status_code == 200 and r.json()["ai_unavailable_reason"] == "error"
    assert await used_ok(owner_engine) == 0  # failed attempts are logged but never counted
    ai.use(ScriptedProvider(good_summary()))  # the provider is back: the one allowed summary works
    ok = await ask(client, boss, job, cand)
    assert ok.status_code == 200 and ok.json()["ai_summary_available"] is True
    assert ok.json()["usage"]["used_this_month"] == 1
    assert await used_ok(owner_engine) == 1


async def test_the_employers_own_monthly_limit_is_still_a_429(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, ai: AiEnv
) -> None:
    boss, job, cand = await setup(client, owner_engine)
    ai.set(ai_limit_candidate_summary_per_month=1)
    assert (await ask(client, boss, job, cand)).json()["ai_summary_available"] is True
    async with owner_engine.begin() as conn:  # a changed profile needs a new summary
        await conn.execute(text("UPDATE seeker_profiles SET headline = 'Changed'"))
    r = await ask(client, boss, job, cand)
    assert r.status_code == 429 and error_code(r) == "ai_limit_reached"
    assert "candidate summaries" in r.json()["error"]["message"]


async def test_a_cached_summary_is_not_lost_when_the_provider_later_fails(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, ai: AiEnv
) -> None:
    boss, job, cand = await setup(client, owner_engine)
    first = (await ask(client, boss, job, cand)).json()
    ai.use(ScriptedProvider(AiProviderError("failed", "x")))
    again = (await ask(client, boss, job, cand)).json()
    assert again["cached"] is True and again["summary"] == first["summary"]


# --- what is unchanged -----------------------------------------------------------------------


async def test_not_found_and_access_rules_are_unchanged_even_when_ai_is_off(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, ai: AiEnv
) -> None:
    boss, job, cand = await setup(client, owner_engine)
    rival_job = await make_job(client, await make_actor(owner_engine, "employer"))
    ai.set(ai_enabled=False)
    url = summary_url(cand.user_id)
    r = await send(client, boss, url, {"job_id": rival_job})
    assert r.status_code == 404 and error_code(r) == "not_found"
    unknown = await send(client, boss, summary_url(uuid.uuid4()), {"job_id": job})
    assert unknown.status_code == 404  # used to be 503 while the switch was off
    assert (await send(client, boss, url, {"job_id": str(uuid.uuid4())})).status_code == 404
    pending = await make_actor(owner_engine, "employer", approval="pending")
    r = await send(client, pending, url, {"job_id": job})
    assert r.status_code == 403 and error_code(r) == "not_approved"
    assert (await send(client, cand, url, {"job_id": job})).status_code == 403
    assert (await client.post(url, json={"job_id": job})).status_code == 401


async def test_the_other_ai_routes_keep_their_503s(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, ai: AiEnv
) -> None:
    boss = await make_actor(owner_engine, "employer")
    ai.set(ai_enabled=False)
    r = await send(client, boss, "/api/ai/jobs/draft", {"role": "Cook", "duties": "Cook food"})
    assert r.status_code == 503 and error_code(r) == "ai_disabled"
