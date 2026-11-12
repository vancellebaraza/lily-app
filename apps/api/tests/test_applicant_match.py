"""Each applicant carries the match against the job they applied to, from the search scoring."""

from typing import Any

import httpx
import pytest
from sqlalchemy import event, text
from sqlalchemy.ext.asyncio import AsyncEngine

from app.db import get_engine
from app.repositories.candidate_search import match_label
from tests.actors import Actor, make_actor
from tests.search_helpers import make_candidate, scoring_weights
from tests.test_applications import (
    CONTACT_KEYS,
    applicants_url,
    apply_url,
    employer,
    job_for,
    keys_in,
)

SKILLS = [{"name": "python", "min_years": 4}, {"name": "sql", "min_years": 2}]


async def apply(client: httpx.AsyncClient, seeker: Actor, job_id: str) -> None:
    assert (await client.post(apply_url(job_id), headers=seeker.headers())).status_code == 201


async def applicants(client: httpx.AsyncClient, boss: Actor, job_id: str) -> list[dict[str, Any]]:
    r = await client.get(applicants_url(job_id), headers=boss.headers(False))
    assert r.status_code == 200, r.text
    items: list[dict[str, Any]] = r.json()["items"]
    return items


async def worked_example(
    client: httpx.AsyncClient, engine: AsyncEngine
) -> tuple[Actor, str, Actor]:
    """The example in the contract: python 2 of 4, sql 2 of 2, completeness 80 gives 88."""
    boss = await employer(engine)
    job_id = await job_for(client, boss, skills=SKILLS)
    cand = await make_candidate(
        engine, completeness=80, skills={"python": 2, "sql": 2}, location="Nairobi"
    )
    await apply(client, cand, job_id)
    return boss, job_id, cand


async def test_the_applicant_has_score_max_and_a_plain_label(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, job_id, _ = await worked_example(client, owner_engine)
    [item] = await applicants(client, boss, job_id)
    assert item["match"] == {"score": 88, "max": 100, "label": "Strong match"}
    assert set(item) == {"id", "status", "created_at", "status_changed_at", "match", "candidate"}


async def test_it_is_the_very_score_search_gives_for_that_job(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, job_id, cand = await worked_example(client, owner_engine)
    shapes: list[tuple[int, dict[str, float], float, str]] = [
        (100, {"python": 5, "sql": 3}, 6, "Nairobi"),
        (40, {"python": 1}, 0.5, "Kisumu"),
        (70, {"sql": 2}, 3, "Nairobi"),
    ]
    others = [
        await make_candidate(owner_engine, completeness=c, skills=s, years=y, location=loc)
        for c, s, y, loc in shapes
    ]
    for other in others:
        await apply(client, other, job_id)
    found = await client.get(
        "/api/search/candidates", params={"job_id": job_id}, headers=boss.headers(False)
    )
    in_search = {i["candidate_id"]: i["match"]["score"] for i in found.json()["items"]}
    items = await applicants(client, boss, job_id)
    assert len(items) == 4
    for item in items:
        assert item["match"]["score"] == in_search[item["candidate"]["seeker_id"]]
    assert str(cand.user_id) in in_search


async def test_it_uses_the_whole_job_not_only_skills(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    job_id = await job_for(
        client,
        boss,
        skills=[{"name": "python", "min_years": 2}],
        location="Mombasa",
        min_experience_years=4,
        salary_max=50000,
    )
    a = await make_candidate(
        owner_engine,
        completeness=100,
        skills={"python": 2},
        years=4,
        location="Mombasa",
        salary=40000,
    )
    b = await make_candidate(
        owner_engine, completeness=100, skills={"python": 2}, years=2, location="Nairobi"
    )
    await apply(client, a, job_id)
    await apply(client, b, job_id)
    by_id = {
        i["candidate"]["seeker_id"]: i["match"] for i in await applicants(client, boss, job_id)
    }
    assert by_id[str(a.user_id)]["score"] == 100
    # b: skills 40, experience 25 * 2/4 = 12.5, place 0, salary 5 (none given), quality 10
    assert by_id[str(b.user_id)]["score"] == round(40 + 12.5 + 0 + 5 + 10)


async def test_an_applicant_who_is_no_longer_searchable_is_still_scored(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, job_id, cand = await worked_example(client, owner_engine)
    async with owner_engine.begin() as conn:
        await conn.execute(
            text("UPDATE seeker_profiles SET status = 'draft' WHERE user_id = :u"),
            {"u": cand.user_id},
        )
    [item] = await applicants(client, boss, job_id)
    assert item["match"]["score"] == 88


async def test_the_same_person_scores_against_each_job_they_applied_to(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    easy = await job_for(client, boss, skills=[{"name": "sql", "min_years": 1}])
    hard = await job_for(client, boss, skills=[{"name": "go", "min_years": 3}])
    cand = await make_candidate(owner_engine, completeness=100, skills={"sql": 2})
    await apply(client, cand, easy)
    await apply(client, cand, hard)
    [on_easy] = await applicants(client, boss, easy)
    [on_hard] = await applicants(client, boss, hard)
    assert on_easy["match"]["score"] == 100 and on_hard["match"]["score"] == 60


async def test_max_and_label_follow_the_scoring_weights(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, job_id, _ = await worked_example(client, owner_engine)
    weights = {"skills": 80, "experience": 50, "location": 30, "salary": 20, "quality": 20}
    async with scoring_weights(owner_engine, weights):
        [item] = await applicants(client, boss, job_id)
    # skills 0.75 * 80 = 60, experience 50, place 30, salary 20, quality 0.8 * 20 = 16
    assert item["match"] == {"score": 176, "max": 200, "label": "Strong match"}


@pytest.mark.parametrize(
    ("score", "maximum", "label"),
    [
        (100, 100, "Strong match"), (80, 100, "Strong match"), (79, 100, "Good match"),
        (60, 100, "Good match"), (59, 100, "Some match"), (40, 100, "Some match"),
        (39, 100, "Weak match"), (0, 100, "Weak match"), (160, 200, "Strong match"),
        (119, 200, "Some match"), (5, 0, "Weak match"),
    ],
)  # fmt: skip
def test_the_label_words(score: int, maximum: int, label: str) -> None:
    assert match_label(score, maximum) == label


async def test_no_query_per_applicant(client: httpx.AsyncClient, owner_engine: AsyncEngine) -> None:
    boss = await employer(owner_engine)
    job_id = await job_for(client, boss, skills=SKILLS)

    async def statements_for_one_page() -> int:
        seen: list[str] = []

        def record(conn: Any, cursor: Any, statement: str, *rest: Any) -> None:
            seen.append(statement)

        sync_engine = get_engine().sync_engine
        event.listen(sync_engine, "before_cursor_execute", record)
        try:
            await applicants(client, boss, job_id)
        finally:
            event.remove(sync_engine, "before_cursor_execute", record)
        return len(seen)

    for _ in range(2):
        await apply(client, await make_candidate(owner_engine, skills={"python": 1}), job_id)
    few = await statements_for_one_page()
    for _ in range(6):
        await apply(client, await make_candidate(owner_engine, skills={"sql": 1}), job_id)
    many = await statements_for_one_page()
    assert few == many  # 8 applicants cost exactly what 2 did


async def test_no_name_or_contact_is_added(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, job_id, _ = await worked_example(client, owner_engine)
    [item] = await applicants(client, boss, job_id)
    assert set(item["candidate"]) == {
        "seeker_id", "headline", "location", "years_experience", "skills", "completeness",
    }  # fmt: skip
    assert not keys_in(item) & (CONTACT_KEYS - {"user_id"})
    person = set(item) | set(item["candidate"])  # skills are {name, years}: skill names, not people
    assert not person & {"name", "full_name", "first_name", "last_name"}


async def test_other_employers_seekers_and_signed_out_still_cannot_read_it(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, job_id, cand = await worked_example(client, owner_engine)
    other = await employer(owner_engine)
    r = await client.get(applicants_url(job_id), headers=other.headers(False))
    assert r.status_code == 404 and r.json()["error"]["code"] == "not_found"
    for who in (cand, await make_actor(owner_engine, "admin")):
        assert (
            await client.get(applicants_url(job_id), headers=who.headers(False))
        ).status_code == 403
    assert (await client.get(applicants_url(job_id))).status_code == 401
    pending = await employer(owner_engine, "pending")
    r = await client.get(applicants_url(job_id), headers=pending.headers(False))
    assert r.status_code == 403 and r.json()["error"]["code"] == "not_approved"


async def test_a_job_with_no_applicants_is_an_empty_page(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    job_id = await job_for(client, boss, skills=SKILLS)
    assert await applicants(client, boss, job_id) == []
