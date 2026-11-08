import json
import uuid
from typing import Any

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from tests.actors import Actor, make_actor
from tests.search_helpers import make_candidate, scoring_weights
from tests.test_role_matrix import operations

URL = "/api/search/candidates"
CONTACT_KEYS = {"email", "phone", "contact", "contacts", "full_name", "cv", "user_id"}


async def employer(engine: AsyncEngine, approval: str = "approved") -> Actor:
    return await make_actor(engine, "employer", approval=approval)


async def search(client: httpx.AsyncClient, who: Actor, **params: Any) -> list[dict[str, Any]]:
    r = await client.get(URL, params=params, headers=who.headers())
    assert r.status_code == 200, r.text
    items: list[dict[str, Any]] = r.json()["items"]
    return items


def ids(items: list[dict[str, Any]]) -> list[str]:
    return [i["candidate_id"] for i in items]


def keys_in(value: Any) -> set[str]:
    found: set[str] = set()
    if isinstance(value, dict):
        for k, v in value.items():
            found.add(k)
            found |= keys_in(v)
    elif isinstance(value, list):
        for v in value:
            found |= keys_in(v)
    return found


# --- who may call, validation, limits ---------------------------------------------------------


async def test_pending_and_rejected_employers_get_not_approved(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    for approval in ("pending", "rejected"):
        who = await employer(owner_engine, approval)
        r = await client.get(URL, headers=who.headers())
        assert r.status_code == 403 and r.json()["error"]["code"] == "not_approved"


async def test_seekers_admins_and_anonymous(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    for role in ("seeker", "admin"):
        who = await make_actor(owner_engine, role)
        r = await client.get(URL, headers=who.headers())
        assert r.status_code == 403 and r.json()["error"]["code"] == "forbidden"
    assert (await client.get(URL)).status_code == 401


def test_matrix_lists_search_as_approved_employer_only() -> None:
    op = {(m, p): o for m, p, o in operations()}[("GET", URL)]
    assert op["x-roles"] == ["employer"] and op["x-requires-approval"] is True


@pytest.mark.parametrize(
    "params",
    [
        {"availability": "next_year"},
        {"limit": 0},
        {"limit": 51},
        {"min_experience_years": -1},
        {"min_experience_years": 61},
        {"max_salary": -5},
        {"cursor": "junk"},
        {"cursor": "bm9wZXxub3Bl"},
        {"job_id": "not-a-uuid"},
        {"skills": [f"s{i}" for i in range(21)]},
    ],
)
async def test_bad_parameters_are_422_in_contract_shape(
    params: dict[str, Any], client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    r = await client.get(URL, params=params, headers=(await employer(owner_engine)).headers())
    assert r.status_code == 422 and r.json()["error"]["code"] == "validation_error"


async def test_rate_limit_is_per_user(client: httpx.AsyncClient, owner_engine: AsyncEngine) -> None:
    a, b = await employer(owner_engine), await employer(owner_engine)
    for _ in range(60):
        assert (await client.get(URL, headers=a.headers())).status_code == 200
    r = await client.get(URL, headers=a.headers())
    assert r.status_code == 429 and r.json()["error"]["code"] == "rate_limited"
    assert (await client.get(URL, headers=b.headers())).status_code == 200


# --- no contact data -----------------------------------------------------------------------


async def test_results_never_contain_contact_or_name_data(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    people = [
        await make_candidate(owner_engine, skills={"python": 3}, summary="x") for _ in range(3)
    ]
    async with owner_engine.begin() as conn:
        await conn.execute(
            text("UPDATE users SET full_name = 'Zed Secretname' WHERE role = 'seeker'")
        )
        contacts = (await conn.execute(text("SELECT email, phone FROM seeker_contacts"))).all()
    assert len(contacts) == 3
    r = await client.get(URL, params={"skills": "python"}, headers=boss.headers())
    assert len(r.json()["items"]) == 3
    assert keys_in(r.json()) & CONTACT_KEYS == set()
    blob = json.dumps(r.json()).lower()
    for email, phone in contacts:
        assert email.lower() not in blob and phone not in blob
    assert "secretname" not in blob and "@" not in blob
    assert {i["candidate_id"] for i in r.json()["items"]} == {str(p.user_id) for p in people}
    assert set(r.json()["items"][0]) == {
        "candidate_id", "headline", "location", "years_experience", "availability",
        "expected_salary", "completeness", "skills", "match", "unlock_status",
    }  # fmt: skip
    assert set(r.json()["items"][0]["match"]) == {
        "score", "skills", "experience", "location", "salary", "quality", "max", "matched_skills",
    }  # fmt: skip


def test_response_types_have_no_contact_fields() -> None:
    from app.schemas.search import CandidateDetail, CandidatePage

    def fields(model: Any, seen: set[str]) -> set[str]:
        out: set[str] = set()
        for name, info in model.model_fields.items():
            out.add(name)
            sub = info.annotation
            for arg in getattr(sub, "__args__", (sub,)):
                if hasattr(arg, "model_fields") and arg.__name__ not in seen:
                    seen.add(arg.__name__)
                    out |= fields(arg, seen)
        return out

    for model in (CandidatePage, CandidateDetail):
        assert (
            fields(model, set()) & {"email", "phone", "full_name", "contact", "contacts"} == set()
        )


# --- hard filters --------------------------------------------------------------------------


async def test_only_approved_profiles_appear(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    ok = await make_candidate(owner_engine)
    await make_candidate(owner_engine, status="draft")
    await make_candidate(owner_engine, status="hidden")
    assert ids(await search(client, boss)) == [str(ok.user_id)]


async def test_availability_filter_returns_those_available_by_then(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    now = await make_candidate(owner_engine, availability="now")
    month = await make_candidate(owner_engine, availability="1_month")
    three = await make_candidate(owner_engine, availability="3_months")
    got = {
        a: set(ids(await search(client, boss, availability=a)))
        for a in ("now", "1_month", "3_months")
    }
    assert got["now"] == {str(now.user_id)}
    assert got["1_month"] == {str(now.user_id), str(month.user_id)}
    assert got["3_months"] == {str(now.user_id), str(month.user_id), str(three.user_id)}
    assert len(await search(client, boss)) == 3


async def test_location_filter_is_a_case_insensitive_match(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    a = await make_candidate(owner_engine, location="Nairobi")
    b = await make_candidate(owner_engine, location="  NAIROBI ")
    await make_candidate(owner_engine, location="Mombasa")
    await make_candidate(owner_engine, location="")
    got = set(ids(await search(client, boss, location="nairobi")))
    assert got == {str(a.user_id), str(b.user_id)}
    assert set(ids(await search(client, boss, location="  Nairobi  "))) == got
    assert await search(client, boss, location="Nakuru") == []


async def test_salary_ceiling_removes_higher_expectations_but_keeps_null(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    low = await make_candidate(owner_engine, salary=90000)
    edge = await make_candidate(owner_engine, salary=100000)
    unknown = await make_candidate(owner_engine, salary=None)
    await make_candidate(owner_engine, salary=100001)
    got = set(ids(await search(client, boss, max_salary=100000)))
    assert got == {str(low.user_id), str(edge.user_id), str(unknown.user_id)}


async def test_skills_filter_needs_at_least_one_requested_skill(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    py = await make_candidate(owner_engine, skills={"python": 1})
    both = await make_candidate(owner_engine, skills={"python": 1, "sql": 1})
    sql = await make_candidate(owner_engine, skills={"sql": 1})
    await make_candidate(owner_engine, skills={"go": 5})
    await make_candidate(owner_engine)
    got = set(ids(await search(client, boss, skills=["Python", " SQL "])))
    assert got == {str(py.user_id), str(both.user_id), str(sql.user_id)}
    assert set(ids(await search(client, boss, skills="python"))) == {
        str(py.user_id),
        str(both.user_id),
    }
    assert await search(client, boss, skills="rust") == []
    assert len(await search(client, boss)) == 5  # no skills asked for: no skill filter


async def test_all_filters_combine(client: httpx.AsyncClient, owner_engine: AsyncEngine) -> None:
    boss = await employer(owner_engine)
    match = await make_candidate(
        owner_engine, location="Nairobi", availability="1_month", salary=80000, skills={"python": 2}
    )
    await make_candidate(owner_engine, location="Mombasa", availability="now", skills={"python": 2})
    await make_candidate(
        owner_engine, location="Nairobi", availability="3_months", skills={"python": 2}
    )
    await make_candidate(owner_engine, location="Nairobi", salary=500000, skills={"python": 2})
    await make_candidate(owner_engine, location="Nairobi", skills={"go": 2})
    got = await search(
        client, boss, skills="python", location="nairobi", availability="1_month", max_salary=100000
    )
    assert ids(got) == [str(match.user_id)]


# --- scoring: small worked examples (default weights 40/25/15/10/10) -----------------------------


async def test_skill_factor_full_ratio_or_zero_per_requested_skill(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    """Job wants python 4y and sql 2y. A: python 2y (0.5), sql 2y (1) -> 0.75 * 40 = 30."""
    boss = await employer(owner_engine)
    job = await client.post(
        "/api/employers/me/jobs",
        json={
            "title": "Dev",
            "skills": [{"name": "python", "min_years": 4}, {"name": "sql", "min_years": 2}],
        },
        headers=boss.headers(),
    )
    a = await make_candidate(owner_engine, completeness=80, skills={"python": 2, "sql": 2})
    b = await make_candidate(owner_engine, completeness=80, skills={"python": 9})
    full = await make_candidate(owner_engine, completeness=80, skills={"python": 4, "sql": 5})
    await make_candidate(owner_engine, completeness=80, skills={"go": 9})  # no match: filtered out
    got = {i["candidate_id"]: i for i in await search(client, boss, job_id=job.json()["id"])}
    assert set(got) == {str(a.user_id), str(b.user_id), str(full.user_id)}
    # rest of the score: experience 25 + location 15 + salary 10 + quality 80/100 * 10 = 58
    assert got[str(a.user_id)]["match"] == {
        "score": 88, "skills": 30.0, "experience": 25.0, "location": 15.0, "salary": 10.0,
        "quality": 8.0, "matched_skills": ["python", "sql"],
        "max": {"skills": 40.0, "experience": 25.0, "location": 15.0, "salary": 10.0,
                "quality": 10.0},
    }  # fmt: skip
    assert got[str(b.user_id)]["match"]["skills"] == 20.0  # python full, sql missing: 0.5
    assert got[str(b.user_id)]["match"]["score"] == 78
    assert got[str(b.user_id)]["match"]["matched_skills"] == ["python"]
    assert got[str(full.user_id)]["match"]["skills"] == 40.0
    assert got[str(full.user_id)]["match"]["score"] == 98
    order = [i["candidate_id"] for i in (await search(client, boss, job_id=job.json()["id"]))]
    assert order == [str(full.user_id), str(a.user_id), str(b.user_id)]


async def test_explicit_skills_need_no_years_so_having_the_skill_scores_full(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    await make_candidate(owner_engine, completeness=100, skills={"python": 0.5})
    (item,) = await search(client, boss, skills="python")
    assert item["match"]["skills"] == 40.0 and item["match"]["score"] == 100


async def test_experience_factor_is_years_over_minimum_capped_at_one(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    """Minimum 4y: 3y -> 0.75 * 25 = 18.75; 8y -> 25. Rest: 40 + 15 + 10 + 7 = 72."""
    boss = await employer(owner_engine)
    three = await make_candidate(owner_engine, years=3, completeness=70)
    eight = await make_candidate(owner_engine, years=8, completeness=70)
    got = {
        i["candidate_id"]: i["match"] for i in await search(client, boss, min_experience_years=4)
    }
    assert got[str(three.user_id)]["experience"] == 18.8 and got[str(three.user_id)]["score"] == 91
    assert got[str(eight.user_id)]["experience"] == 25.0 and got[str(eight.user_id)]["score"] == 97
    # not asked for: everyone gets the full experience weight
    plain = await search(client, boss)
    assert {i["match"]["experience"] for i in plain} == {25.0}
    zero = await search(client, boss, min_experience_years=0)
    assert {i["match"]["experience"] for i in zero} == {25.0}
    # it is a score, not a filter
    assert len(got) == 2


async def test_location_factor_is_full_when_matching_or_not_asked(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    await make_candidate(owner_engine, location="Nairobi", completeness=50)
    (asked,) = await search(client, boss, location="nairobi")
    (not_asked,) = await search(client, boss)
    assert asked["match"]["location"] == not_asked["match"]["location"] == 15.0
    assert asked["match"]["score"] == 40 + 25 + 15 + 10 + 5


async def test_salary_factor_full_at_or_below_ceiling_half_for_null(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    known = await make_candidate(owner_engine, salary=100000, completeness=0)
    unknown = await make_candidate(owner_engine, salary=None, completeness=0)
    got = {i["candidate_id"]: i["match"] for i in await search(client, boss, max_salary=100000)}
    assert got[str(known.user_id)]["salary"] == 10.0 and got[str(known.user_id)]["score"] == 90
    assert got[str(unknown.user_id)]["salary"] == 5.0 and got[str(unknown.user_id)]["score"] == 85
    free = {i["match"]["salary"] for i in await search(client, boss)}  # no ceiling given
    assert free == {10.0}


async def test_quality_factor_is_completeness_over_100(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    hi = await make_candidate(owner_engine, completeness=100)
    lo = await make_candidate(owner_engine, completeness=60)
    got = {i["candidate_id"]: i["match"] for i in await search(client, boss)}
    assert got[str(hi.user_id)]["quality"] == 10.0 and got[str(hi.user_id)]["score"] == 100
    assert got[str(lo.user_id)]["quality"] == 6.0 and got[str(lo.user_id)]["score"] == 96
    assert ids(await search(client, boss)) == [str(hi.user_id), str(lo.user_id)]


async def test_weights_in_settings_change_the_result(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    rich = await make_candidate(owner_engine, completeness=100, salary=None, skills={"python": 1})
    deep = await make_candidate(owner_engine, completeness=10, salary=1, skills={"python": 1})
    default = {
        i["candidate_id"]: i["match"]["score"]
        for i in await search(client, boss, skills="python", max_salary=5)
    }
    assert default[str(deep.user_id)] == 40 + 25 + 15 + 10 + 1  # 91
    assert default[str(rich.user_id)] == 40 + 25 + 15 + 5 + 10  # 95
    async with scoring_weights(
        owner_engine, {"skills": 0, "experience": 0, "location": 0, "salary": 100, "quality": 0}
    ):
        got = await search(client, boss, skills="python", max_salary=5)
        assert [i["match"]["score"] for i in got] == [100, 50]
        assert ids(got) == [str(deep.user_id), str(rich.user_id)]
    async with scoring_weights(owner_engine, {"quality": 200}):  # others fall back to defaults
        got = await search(client, boss)
        assert {i["candidate_id"]: i["match"]["quality"] for i in got} == {
            str(rich.user_id): 200.0,
            str(deep.user_id): 20.0,
        }
    # back to the defaults afterwards
    after = {
        i["candidate_id"]: i["match"]["score"]
        for i in await search(client, boss, skills="python", max_salary=5)
    }
    assert after == default


# --- ordering and paging -------------------------------------------------------------------


async def test_paging_walks_everyone_once_with_ties_in_stable_order(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    for completeness in (100, 100, 100, 90, 90, 80, 80, 80, 80, 50):  # many equal scores
        await make_candidate(owner_engine, completeness=completeness)
    seen: list[tuple[int, str]] = []
    cursor: str | None = None
    pages = 0
    while True:
        params: dict[str, Any] = {"limit": 3}
        if cursor:
            params["cursor"] = cursor
        body = (await client.get(URL, params=params, headers=boss.headers())).json()
        seen += [(i["match"]["score"], i["candidate_id"]) for i in body["items"]]
        pages += 1
        cursor = body["next_cursor"]
        if cursor is None:
            break
    assert pages == 4 and len(seen) == 10 and len({c for _, c in seen}) == 10
    assert seen == sorted(seen, key=lambda t: (-t[0], t[1]))
    again = [(i["match"]["score"], i["candidate_id"]) for i in await search(client, boss, limit=50)]
    assert again == seen  # same order with one big page


async def test_exact_page_has_no_next_cursor_and_limit_50_is_allowed(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    for _ in range(2):
        await make_candidate(owner_engine)
    body = (await client.get(URL, params={"limit": 2}, headers=boss.headers())).json()
    assert len(body["items"]) == 2 and body["next_cursor"] is None
    assert (await client.get(URL, params={"limit": 50}, headers=boss.headers())).status_code == 200


async def test_skills_of_a_result_are_listed_with_years(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    await make_candidate(owner_engine, skills={"sql": 2, "python": 4.5}, years=6.5, salary=70000)
    (item,) = await search(client, boss)
    assert item["skills"] == [{"name": "python", "years": 4.5}, {"name": "sql", "years": 2.0}]
    assert item["years_experience"] == 6.5 and item["expected_salary"] == 70000
    assert item["availability"] == "now" and item["completeness"] == 100


# --- job_id --------------------------------------------------------------------------------


async def test_job_supplies_defaults_and_explicit_parameters_override(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    job = (
        await client.post(
            "/api/employers/me/jobs",
            json={
                "title": "Dev", "location": "Nairobi", "min_experience_years": 4, "salary_max": 100000,
                "skills": [{"name": "python", "min_years": 2}],
            },
            headers=boss.headers(),
        )
    ).json()["id"]  # fmt: skip
    good = await make_candidate(
        owner_engine, location="Nairobi", years=4, salary=90000, skills={"python": 2}
    )
    await make_candidate(owner_engine, location="Mombasa", years=4, skills={"python": 2})
    await make_candidate(owner_engine, location="Nairobi", salary=200000, skills={"python": 2})
    await make_candidate(owner_engine, location="Nairobi", skills={"go": 2})
    assert ids(await search(client, boss, job_id=job)) == [str(good.user_id)]
    # explicit values win over the job's
    mombasa = set(ids(await search(client, boss, job_id=job, location="Mombasa")))
    assert len(mombasa) == 1 and str(good.user_id) not in mombasa
    assert len(await search(client, boss, job_id=job, max_salary=300000)) == 2
    assert len(await search(client, boss, job_id=job, skills="go")) == 1


async def test_job_id_of_another_employer_or_unknown_is_404(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    a, b = await employer(owner_engine), await employer(owner_engine)
    job = (
        await client.post("/api/employers/me/jobs", json={"title": "T"}, headers=a.headers())
    ).json()["id"]
    for who, job_id in ((b, job), (a, str(uuid.uuid4()))):
        r = await client.get(URL, params={"job_id": job_id}, headers=who.headers())
        assert r.status_code == 404 and r.json()["error"]["code"] == "not_found"
    assert (await client.get(URL, params={"job_id": job}, headers=a.headers())).status_code == 200
