"""Employer AI features: job post drafts and candidate summaries. No real AI is called."""

import json
import uuid
from typing import Any

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from tests.actors import Actor, make_actor
from tests.ai_helpers import AiEnv, ScriptedProvider
from tests.search_helpers import make_candidate
from tests.test_ai import error_code, usage_rows

DRAFT = "/api/ai/jobs/draft"
CONSENT = "/api/ai/consent"
NOTES = {
    "role": "Shop assistant",
    "location": "Kisumu",
    "duties": "Serve customers\nKeep the shelves stocked",
    "must_haves": "Good customer service, 2 years experience, can use M-Pesa",
    "pay": "Up to 25,000 a month",
}


def summary_url(candidate_id: uuid.UUID) -> str:
    return f"/api/ai/candidates/{candidate_id}/summary"


async def send(
    client: httpx.AsyncClient, who: Actor, path: str, body: Any = None
) -> httpx.Response:
    return await client.post(path, json=body, headers=who.headers())


def good_draft(**over: Any) -> str:
    draft: dict[str, Any] = {
        "title": "Shop assistant",
        "description": "Duties:\n- Serve customers\n\nRequirements:\n- 2 years experience",
        "location": "Kisumu",
        "min_experience_years": 2,
        "salary_max": 25000,
        "skills": [{"name": "customer service", "min_years": 0}],
    }
    draft.update(over)
    return json.dumps(draft)


def good_summary(**over: Any) -> str:
    out: dict[str, Any] = {
        "text": "The candidate lists customer service, which the job asks for.",
        "strongest_points": ["Has customer service."],
        "gaps": [],
    }
    out.update(over)
    return json.dumps(out)


# ======================================================================== job drafts
async def test_job_draft_fits_the_job_form_and_is_logged_with_the_role(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, ai: AiEnv
) -> None:
    boss = await make_actor(owner_engine, "employer")
    r = await send(client, boss, DRAFT, NOTES)
    assert r.status_code == 200, r.text
    draft = r.json()
    assert set(draft) == {
        "title", "description", "location", "min_experience_years", "salary_max",
        "skills", "placeholders", "usage",
    }  # fmt: skip
    assert draft["title"] == "Shop assistant" and draft["location"] == "Kisumu"
    assert draft["salary_max"] == 25000 and draft["min_experience_years"] == 2
    assert "Serve customers" in draft["description"] and "Requirements:" in draft["description"]
    assert draft["placeholders"] == [] and draft["usage"]["limit_per_month"] == 20

    # exactly the job create body: the employer can save it as it is
    body = {
        k: draft[k]
        for k in (
            "title",
            "description",
            "location",
            "min_experience_years",
            "salary_max",
            "skills",
        )
    }
    created = await client.post("/api/employers/me/jobs", json=body, headers=boss.headers())
    assert created.status_code == 201, created.text

    [row] = await usage_rows(owner_engine)
    assert row["user_role"] == "employer" and row["feature"] == "job_draft"
    assert row["model"] == ai.settings.ai_model_small and row["prompt_version"] == "job_draft-1"
    assert row["status"] == "ok" and row["user_id"] == boss.user_id


async def test_job_draft_leaves_placeholders_and_invents_no_pay(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, ai: AiEnv
) -> None:
    boss = await make_actor(owner_engine, "employer")
    r = await send(client, boss, DRAFT, {"role": "Driver", "duties": "Deliver goods"})
    assert r.status_code == 200, r.text
    draft = r.json()
    assert draft["salary_max"] is None and draft["min_experience_years"] == 0
    assert draft["location"] == "[add detail]" and draft["skills"] == []
    assert "[add detail]" in draft["description"]  # no requirements were given
    assert set(draft["placeholders"]) == {"location", "description"}
    assert "salary" not in draft["description"].lower() and "KES" not in draft["description"]


@pytest.mark.parametrize(
    "answer",
    [
        good_draft(salary_max=50000),  # pay not given
        good_draft(description="Duties:\n- Serve customers\n\nBenefits: medical insurance"),
        good_draft(min_experience_years=7),
        good_draft(skills=[{"name": "forklift", "min_years": 0}]),
        good_draft(description="Earn 30000 plus commission"),
    ],
)
async def test_invented_pay_benefits_years_or_skills_are_rejected_then_retried(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, ai: AiEnv, answer: str
) -> None:
    boss = await make_actor(owner_engine, "employer")
    notes = {"role": "Shop assistant", "location": "Kisumu", "duties": "Serve customers"}
    spy = ai.use(
        ScriptedProvider(
            answer,
            good_draft(
                salary_max=None,
                min_experience_years=0,
                skills=[],
                description="Duties:\n- Serve customers",
            ),
        )
    )
    r = await send(client, boss, DRAFT, notes)
    assert r.status_code == 200, r.text
    assert r.json()["salary_max"] is None and r.json()["skills"] == []
    assert isinstance(spy, ScriptedProvider) and len(spy.requests) == 2
    assert "not in the input" in spy.requests[1].user
    [row] = await usage_rows(owner_engine)
    assert row["attempts"] == 2 and row["status"] == "ok"


async def test_a_model_that_keeps_inventing_gives_502_and_is_not_counted(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, ai: AiEnv
) -> None:
    boss = await make_actor(owner_engine, "employer")
    ai.set(ai_limit_job_draft_per_month=1)
    ai.use(ScriptedProvider(good_draft(salary_max=90000)))
    r = await send(client, boss, DRAFT, {"role": "Cook", "duties": "Cook meals"})
    assert r.status_code == 502 and error_code(r) == "ai_bad_output"
    [row] = await usage_rows(owner_engine)
    assert row["status"] == "failed" and row["attempts"] == 2
    clean = good_draft(
        title="Cook",
        description="Duties:\n- Cook meals",
        location="[add detail]",
        salary_max=None,
        min_experience_years=0,
        skills=[],
    )
    ai.use(ScriptedProvider(clean))
    assert (
        await send(client, boss, DRAFT, {"role": "Cook", "duties": "Cook meals"})
    ).status_code == 200


async def test_contact_details_in_the_notes_are_removed_before_sending(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, ai: AiEnv
) -> None:
    boss = await make_actor(owner_engine, "employer")
    notes = {
        "role": "Cashier",
        "duties": "Handle cash. Send CVs to hr@lakeview.co.ke or call 0722 111 222",
        "must_haves": "Honest",
    }
    r = await send(client, boss, DRAFT, notes)
    assert r.status_code == 200, r.text
    sent = ai.mock.requests[-1].user
    assert "[removed]" in sent and "lakeview" not in sent and "0722" not in sent
    assert "0722" not in r.text and "lakeview" not in r.text


async def test_job_draft_input_is_validated(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, ai: AiEnv
) -> None:
    boss = await make_actor(owner_engine, "employer")
    for bad in (
        {**NOTES, "role": ""},
        {"role": "x"},
        {**NOTES, "duties": "d" * 2501},
        {**NOTES, "extra": 1},
    ):
        assert (await send(client, boss, DRAFT, bad)).status_code == 422
    assert ai.mock.requests == [] and await usage_rows(owner_engine) == []


async def test_job_draft_is_for_approved_employers_only(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, ai: AiEnv
) -> None:
    pending = await make_actor(owner_engine, "employer", approval="pending")
    r = await send(client, pending, DRAFT, NOTES)
    assert r.status_code == 403 and error_code(r) == "not_approved"
    for role in ("seeker", "admin"):
        who = await make_actor(owner_engine, role)
        assert (await send(client, who, DRAFT, NOTES)).status_code == 403
    assert (await client.post(DRAFT, json=NOTES)).status_code in (401, 403)
    assert ai.mock.requests == []


async def test_employer_limits_budget_and_kill_switch(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, ai: AiEnv
) -> None:
    a = await make_actor(owner_engine, "employer")
    b = await make_actor(owner_engine, "employer")
    ai.set(ai_limit_job_draft_per_month=1)
    assert (await send(client, a, DRAFT, NOTES)).status_code == 200
    r = await send(client, a, DRAFT, NOTES)
    assert r.status_code == 429 and error_code(r) == "ai_limit_reached"
    assert "job post drafts" in r.json()["error"]["message"] and "Retry-After" in r.headers
    assert (await send(client, b, DRAFT, NOTES)).status_code == 200  # another employer

    ai.set(ai_limit_job_draft_per_month=5, ai_monthly_budget_usd=0.000001)
    r = await send(client, b, DRAFT, NOTES)
    assert r.status_code == 503 and error_code(r) == "ai_budget_reached"
    ai.set(ai_enabled=False)
    r = await send(client, b, DRAFT, NOTES)
    assert r.status_code == 503 and error_code(r) == "ai_disabled"


async def test_provider_failure_is_plain_and_not_counted_for_employers(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, ai: AiEnv
) -> None:
    from app.integrations.ai.base import AiProviderError

    boss = await make_actor(owner_engine, "employer")
    ai.set(ai_limit_job_draft_per_month=1)
    ai.use(ScriptedProvider(AiProviderError("unavailable", "timeout")))
    r = await send(client, boss, DRAFT, NOTES)
    assert r.status_code == 503 and error_code(r) == "ai_unavailable"
    [row] = await usage_rows(owner_engine)
    assert row["status"] == "failed" and row["user_role"] == "employer"
    ai.use(ScriptedProvider(good_draft()))
    assert (await send(client, boss, DRAFT, NOTES)).status_code == 200


# ======================================================================== candidate summaries
async def make_job(client: httpx.AsyncClient, boss: Actor, **over: Any) -> str:
    body = {
        "title": "Python developer",
        "description": "Build services.",
        "location": "Nairobi",
        "min_experience_years": 2,
        "salary_max": 120000,
        "skills": [{"name": "python", "min_years": 2}, {"name": "sql", "min_years": 1}],
    }
    body.update(over)
    r = await client.post("/api/employers/me/jobs", json=body, headers=boss.headers())
    assert r.status_code == 201, r.text
    return str(r.json()["id"])


async def agree(client: httpx.AsyncClient, seeker: Actor) -> None:
    r = await client.post(CONSENT, json={"agree": True}, headers=seeker.headers())
    assert r.status_code == 200


async def candidate(engine: AsyncEngine, **over: Any) -> Actor:
    options: dict[str, Any] = {
        "headline": "Backend developer",
        "location": "Nairobi",
        "years": 4.5,
        "salary": 100000,
        "skills": {"python": 3.0, "django": 2.0},
        "summary": "I build APIs. Call me on 0722 111 222 or write to dev@gmail.com",
    }
    options.update(over)
    return await make_candidate(engine, **options)


async def test_summary_without_the_candidates_agreement_sends_nothing(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, ai: AiEnv
) -> None:
    boss = await make_actor(owner_engine, "employer")
    job = await make_job(client, boss)
    cand = await candidate(owner_engine)
    r = await send(client, boss, summary_url(cand.user_id), {"job_id": job})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["ai_summary_available"] is False and body["summary"] is None
    assert body["unavailable_reason"] == "candidate_has_not_agreed" and body["usage"] is None
    # the rule-based explanation is still there
    assert "Has python (3 years)." in body["why"]["strengths"]
    assert "No sql on the profile." in body["why"]["gaps"]
    assert any(
        "4.5 years of experience" in g for g in body["why"]["gaps"] + body["why"]["strengths"]
    )
    assert ai.mock.requests == [] and await usage_rows(owner_engine) == []

    # a seeker who agreed to the OLD wording counts as not agreed for summaries
    async with owner_engine.begin() as conn:
        await conn.execute(
            text(
                "UPDATE seeker_profiles SET ai_consent_at = now(), "
                "ai_consent_version = '2026-11-v1' WHERE user_id = :u"
            ),
            {"u": cand.user_id},
        )
    r = await send(client, boss, summary_url(cand.user_id), {"job_id": job})
    assert r.json()["unavailable_reason"] == "candidate_has_not_agreed"
    assert ai.mock.requests == []

    await agree(client, cand)  # current wording
    r = await send(client, boss, summary_url(cand.user_id), {"job_id": job})
    assert r.json()["ai_summary_available"] is True and len(ai.mock.requests) == 1


async def test_summary_with_the_mock_uses_only_what_the_employer_may_see(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, ai: AiEnv
) -> None:
    boss = await make_actor(owner_engine, "employer")
    job = await make_job(client, boss)
    cand = await candidate(owner_engine)
    async with owner_engine.begin() as conn:  # an old profile that already holds contact details
        await conn.execute(
            text(
                "INSERT INTO experiences (seeker_id, company, title, start_date, description) "
                "VALUES (:u, 'Acme Ltd', 'Developer', '2020-01-01', 'Mail jobs@acme.co.ke today')"
            ),
            {"u": cand.user_id},
        )
    await agree(client, cand)
    r = await send(client, boss, summary_url(cand.user_id), {"job_id": job})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["ai_summary_available"] is True and body["cached"] is False
    assert body["summary"]["text"] and "python" in body["summary"]["text"]
    assert body["usage"] == {"used_this_month": 1, "limit_per_month": 100, "remaining": 99}

    sent = ai.mock.requests[0].user
    assert "<candidate>" in sent and "<job>" in sent and "Backend developer" in sent
    assert "Acme Ltd" in sent  # employers may see employment history before unlocking
    for secret in ("0722", "gmail", "acme.co.ke", "254712345678", "example.com", str(cand.user_id)):
        assert secret not in sent, secret
    assert "[removed]" in sent
    assert "0722" not in r.text and "gmail" not in r.text

    [row] = await usage_rows(owner_engine)
    assert row["user_role"] == "employer" and row["feature"] == "candidate_summary"
    assert row["prompt_version"] == "candidate_summary-1" and row["status"] == "ok"
    assert row["model"] == ai.settings.ai_model_small


async def test_summary_never_changes_score_or_ranking(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, ai: AiEnv
) -> None:
    boss = await make_actor(owner_engine, "employer")
    job = await make_job(client, boss)
    a = await candidate(owner_engine, skills={"python": 3.0, "sql": 1.0})
    b = await candidate(owner_engine, skills={"python": 1.0})
    c = await candidate(owner_engine, skills={"python": 2.0, "sql": 2.0}, years=1)
    for who in (a, b, c):
        await agree(client, who)

    async def ranking() -> list[tuple[str, int]]:
        r = await client.get(f"/api/search/candidates?job_id={job}", headers=boss.headers(False))
        assert r.status_code == 200, r.text
        return [(i["candidate_id"], i["match"]["score"]) for i in r.json()["items"]]

    async def profiles() -> list[Any]:
        async with owner_engine.connect() as conn:
            rows = await conn.execute(
                text(
                    "SELECT user_id, completeness, status, updated_at FROM seeker_profiles ORDER BY 1"
                )
            )
            return [tuple(r) for r in rows]

    before, stored = await ranking(), await profiles()
    ai.use(ScriptedProvider(good_summary(text="Looks like a weak fit.", gaps=["Little python."])))
    for who in (a, b, c):
        r = await send(client, boss, summary_url(who.user_id), {"job_id": job})
        assert r.status_code == 200 and r.json()["ai_summary_available"] is True
    assert await ranking() == before
    assert await profiles() == stored


async def test_summary_is_cached_per_employer_candidate_and_job_until_something_changes(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, ai: AiEnv
) -> None:
    boss = await make_actor(owner_engine, "employer")
    rival = await make_actor(owner_engine, "employer")
    job = await make_job(client, boss)
    other_job = await make_job(client, boss, title="Data analyst")
    rival_job = await make_job(client, rival)
    cand = await candidate(owner_engine)
    await agree(client, cand)
    url = summary_url(cand.user_id)

    first = (await send(client, boss, url, {"job_id": job})).json()
    again = (await send(client, boss, url, {"job_id": job})).json()
    assert first["cached"] is False and again["cached"] is True
    assert again["summary"] == first["summary"] and again["usage"]["used_this_month"] == 1
    assert len(ai.mock.requests) == 1 and len(await usage_rows(owner_engine)) == 1  # paid once

    # another job of the same employer, and another employer, are their own entries
    assert (await send(client, boss, url, {"job_id": other_job})).json()["cached"] is False
    assert (await send(client, rival, url, {"job_id": rival_job})).json()["cached"] is False
    assert len(ai.mock.requests) == 3

    # the profile changes: refreshed once, then cached again
    async with owner_engine.begin() as conn:
        await conn.execute(
            text("UPDATE seeker_profiles SET headline = 'Lead engineer' WHERE user_id = :u"),
            {"u": cand.user_id},
        )
    assert (await send(client, boss, url, {"job_id": job})).json()["cached"] is False
    assert (await send(client, boss, url, {"job_id": job})).json()["cached"] is True
    assert len(ai.mock.requests) == 4

    # the job changes
    put = {
        "title": "Python developer", "description": "Build services.", "location": "Nairobi",
        "min_experience_years": 5, "salary_max": 120000,
        "skills": [{"name": "python", "min_years": 2}],
    }  # fmt: skip
    r = await client.put(f"/api/employers/me/jobs/{job}", json=put, headers=boss.headers())
    assert r.status_code == 200, r.text
    assert (await send(client, boss, url, {"job_id": job})).json()["cached"] is False
    assert len(ai.mock.requests) == 5
    async with owner_engine.connect() as conn:
        rows = (await conn.execute(text("SELECT count(*) FROM ai_summary_cache"))).scalar_one()
    assert rows == 3  # one row per employer, candidate and job: refreshed in place


async def test_cached_views_do_not_use_the_employers_allowance(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, ai: AiEnv
) -> None:
    boss = await make_actor(owner_engine, "employer")
    job = await make_job(client, boss)
    cand = await candidate(owner_engine)
    await agree(client, cand)
    ai.set(ai_limit_candidate_summary_per_month=1)
    url = summary_url(cand.user_id)
    assert (await send(client, boss, url, {"job_id": job})).json()["cached"] is False
    for _ in range(3):
        r = await send(client, boss, url, {"job_id": job})
        assert r.status_code == 200 and r.json()["cached"] is True
    async with owner_engine.begin() as conn:
        await conn.execute(text("UPDATE seeker_profiles SET headline = 'Changed'"))
    r = await send(client, boss, url, {"job_id": job})  # needs a new summary: over the limit
    assert r.status_code == 429 and error_code(r) == "ai_limit_reached"
    assert "candidate summaries" in r.json()["error"]["message"]
    ai.set(ai_enabled=False)  # the switch applies to cached views too
    off = await send(client, boss, url, {"job_id": job})
    assert off.status_code == 200 and off.json()["ai_unavailable_reason"] == "off"
    assert off.json()["summary"] is None and off.json()["why"]["strengths"]


async def test_summary_budget_and_failures(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, ai: AiEnv
) -> None:
    from app.integrations.ai.base import AiProviderError

    boss = await make_actor(owner_engine, "employer")
    job = await make_job(client, boss)
    cand = await candidate(owner_engine)
    await agree(client, cand)
    url = summary_url(cand.user_id)

    # A provider failure no longer fails the request: the plain reasons still come back.
    ai.use(ScriptedProvider(AiProviderError("failed", "http_400")))
    r = await send(client, boss, url, {"job_id": job})
    assert r.status_code == 200 and r.json()["ai_unavailable_reason"] == "error"
    assert r.json()["ai_summary_available"] is False and r.json()["why"]["strengths"]
    async with owner_engine.connect() as conn:
        assert (await conn.execute(text("SELECT count(*) FROM ai_summary_cache"))).scalar_one() == 0

    ai.set(ai_monthly_budget_usd=0)
    r = await send(client, boss, url, {"job_id": job})
    assert r.status_code == 200 and r.json()["ai_unavailable_reason"] == "budget"


@pytest.mark.parametrize(
    "answer",
    [
        good_summary(text="Score: strong fit, hire them."),
        good_summary(text="They have 12 years of python."),
        good_summary(strongest_points=["Call 0733 444 555"]),
    ],
)
async def test_summary_answers_with_scores_invented_numbers_or_contacts_are_refused(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, ai: AiEnv, answer: str
) -> None:
    boss = await make_actor(owner_engine, "employer")
    job = await make_job(client, boss)
    cand = await candidate(owner_engine)
    await agree(client, cand)
    ai.use(ScriptedProvider(answer))
    r = await send(client, boss, summary_url(cand.user_id), {"job_id": job})
    assert r.status_code == 200 and r.json()["ai_unavailable_reason"] == "error"
    assert r.json()["summary"] is None and "0733" not in r.text


async def test_summary_access_and_input_rules(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, ai: AiEnv
) -> None:
    boss = await make_actor(owner_engine, "employer")
    rival = await make_actor(owner_engine, "employer")
    job = await make_job(client, boss)
    rival_job = await make_job(client, rival)
    cand = await candidate(owner_engine)
    draft = await candidate(owner_engine, status="draft")
    for who in (cand, draft):
        await agree(client, who)
    url = summary_url(cand.user_id)

    assert (await send(client, boss, url, {"job_id": rival_job})).status_code == 404  # not theirs
    assert (await send(client, boss, url, {"job_id": str(uuid.uuid4())})).status_code == 404
    assert (
        await send(client, boss, summary_url(draft.user_id), {"job_id": job})
    ).status_code == 404
    assert (await send(client, boss, summary_url(uuid.uuid4()), {"job_id": job})).status_code == 404
    for bad in ({}, {"job_id": "nope"}, {"job_id": job, "x": 1}):
        assert (await send(client, boss, url, bad)).status_code == 422
    pending = await make_actor(owner_engine, "employer", approval="pending")
    r = await send(client, pending, url, {"job_id": job})
    assert r.status_code == 403 and error_code(r) == "not_approved"
    assert (await send(client, cand, url, {"job_id": job})).status_code == 403
    assert ai.mock.requests == [] and await usage_rows(owner_engine) == []


async def test_switched_off_beats_the_no_consent_answer(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, ai: AiEnv
) -> None:
    boss = await make_actor(owner_engine, "employer")
    job = await make_job(client, boss)
    cand = await candidate(owner_engine)  # never agreed
    ai.set(ai_enabled=False)
    r = await send(client, boss, summary_url(cand.user_id), {"job_id": job})
    assert r.status_code == 200 and r.json()["ai_unavailable_reason"] == "off"  # off wins
    assert ai.mock.requests == []
