from datetime import date
from typing import Any

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from app.schemas.profile import ProfileIn
from app.services.profile import completeness, years_of_experience
from tests.actors import Actor, make_actor

URL = "/api/seekers/me"

FULL: dict[str, Any] = {
    "headline": "Backend developer",
    "summary": "Five years building APIs.",
    "location": "Nairobi",
    "expected_salary": 150000,
    "availability": "1_month",
    "skills": [{"name": "Python", "years": 5}, {"name": " SQL ", "years": 3.26}],
    "experience": [
        {
            "company": "Acme",
            "title": "Developer",
            "start": "2019-01-01",
            "end": "2022-12-31",
            "description": "APIs",
        },
        {"company": "Beta", "title": "Lead", "start": "2023-01-01", "end": None, "description": ""},
    ],
    "education": [{"school": "UoN", "qualification": "BSc", "start": "2014-09-01", "end": None}],
}


async def seeker(engine: AsyncEngine) -> Actor:
    return await make_actor(engine, "seeker")


async def save(client: httpx.AsyncClient, actor: Actor, body: dict[str, Any]) -> httpx.Response:
    return await client.put(URL, json=body, headers=actor.headers())


async def read(client: httpx.AsyncClient, actor: Actor) -> httpx.Response:
    return await client.get(URL, headers=actor.headers())


# --- first save and update ---------------------------------------------------------------


async def test_new_seeker_has_an_empty_profile(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    r = await read(client, await seeker(owner_engine))
    assert r.status_code == 200
    assert r.json() == {
        "headline": "",
        "summary": "",
        "location": "",
        "expected_salary": None,
        "availability": "now",
        "skills": [],
        "experience": [],
        "education": [],
        "completeness": 0,
        "cv": None,
    }


async def test_first_save_returns_the_profile_and_get_matches(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await seeker(owner_engine)
    r = await save(client, me, FULL)
    assert r.status_code == 200
    body = r.json()
    assert body["headline"] == "Backend developer" and body["availability"] == "1_month"
    assert body["skills"] == [{"name": "python", "years": 5.0}, {"name": "sql", "years": 3.3}]
    assert [e["company"] for e in body["experience"]] == ["Beta", "Acme"]  # newest first
    assert body["education"][0]["end"] is None
    assert body["completeness"] == 90  # everything except the CV
    assert (await read(client, me)).json() == body


async def test_put_replaces_the_whole_profile_and_keeps_the_search_column_in_step(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await seeker(owner_engine)
    await save(client, me, FULL)
    smaller = {
        **FULL,
        "skills": [{"name": "Go", "years": 1}],
        "experience": [],
        "education": [],
        "headline": "",
    }
    r = await save(client, me, smaller)
    assert r.status_code == 200
    body = r.json()
    assert body["skills"] == [{"name": "go", "years": 1.0}]
    assert body["experience"] == [] and body["education"] == []
    async with owner_engine.connect() as conn:
        names = (
            await conn.execute(
                text("SELECT skill_names FROM seeker_profiles WHERE user_id = :u"),
                {"u": me.user_id},
            )
        ).scalar_one()
        links = (await conn.execute(text("SELECT count(*) FROM seeker_skills"))).scalar_one()
        jobs = (await conn.execute(text("SELECT count(*) FROM experiences"))).scalar_one()
    assert names == ["go"] and links == 1 and jobs == 0


async def test_search_column_matches_skills_after_every_save(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await seeker(owner_engine)
    await save(client, me, FULL)
    async with owner_engine.connect() as conn:
        names = (
            await conn.execute(
                text("SELECT skill_names FROM seeker_profiles WHERE user_id = :u"),
                {"u": me.user_id},
            )
        ).scalar_one()
    assert names == ["python", "sql"]


async def test_years_of_experience_is_stored(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await seeker(owner_engine)
    body = {**FULL, "experience": [FULL["experience"][0]]}  # 2019-01-01 to 2022-12-31
    await save(client, me, body)
    async with owner_engine.connect() as conn:
        years = (
            await conn.execute(
                text("SELECT years_experience FROM seeker_profiles WHERE user_id = :u"),
                {"u": me.user_id},
            )
        ).scalar_one()
    assert float(years) == 4.0


def test_overlapping_jobs_are_not_counted_twice() -> None:
    data = ProfileIn.model_validate(
        {
            **FULL,
            "experience": [
                {"company": "A", "title": "x", "start": "2020-01-01", "end": "2021-12-31"},
                {"company": "B", "title": "y", "start": "2021-01-01", "end": "2022-12-31"},
            ],
        }
    )
    assert float(years_of_experience(data, date(2024, 1, 1))) == 3.0


# --- validation ---------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("change", "field"),
    [
        ({"availability": "tomorrow"}, "availability"),
        ({"headline": "x" * 201}, "headline"),
        ({"summary": "x" * 5001}, "summary"),
        ({"location": "x" * 101}, "location"),
        ({"expected_salary": -1}, "expected_salary"),
        ({"expected_salary": "5000"}, "expected_salary"),
        ({"skills": [{"name": "a", "years": 1}] * 2}, "skills"),
        ({"skills": [{"name": f"s{i}", "years": 1} for i in range(31)]}, "skills"),
        ({"skills": [{"name": "", "years": 1}]}, "skills.0.name"),
        ({"skills": [{"name": "a", "years": 61}]}, "skills.0.years"),
        ({"experience": [FULL["experience"][0]] * 21}, "experience"),
        (
            {
                "experience": [
                    {"company": "A", "title": "B", "start": "2022-05-01", "end": "2022-01-01"}
                ]
            },
            "experience.0",
        ),
        (
            {"experience": [{"company": "A", "title": "B", "start": "yesterday"}]},
            "experience.0.start",
        ),
        (
            {
                "experience": [
                    {"company": "A", "title": "B", "start": "2020-01-01", "description": "x" * 2001}
                ]
            },
            "experience.0.description",
        ),
        ({"education": [FULL["education"][0]] * 11}, "education"),
        ({"education": [{"school": "", "qualification": "BSc"}]}, "education.0.school"),
        ({"email": "a@b.com"}, "email"),
        ({"phone": "254712345678"}, "phone"),
    ],
)
async def test_invalid_profiles_use_the_contract_error_shape(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, change: dict[str, Any], field: str
) -> None:
    me = await seeker(owner_engine)
    r = await save(client, me, {**FULL, **change})
    assert r.status_code == 422
    error = r.json()["error"]
    assert error["code"] == "validation_error" and field in error["fields"]
    assert (await read(client, me)).json()["headline"] == ""  # nothing was saved


async def test_a_missing_field_is_rejected(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    body = {k: v for k, v in FULL.items() if k != "skills"}
    r = await save(client, await seeker(owner_engine), body)
    assert r.status_code == 422 and "skills" in r.json()["error"]["fields"]


async def test_a_client_sent_completeness_is_ignored(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    r = await save(client, await seeker(owner_engine), {**FULL, "completeness": 100})
    assert r.status_code == 200 and r.json()["completeness"] == 90


async def test_profile_carries_no_contact_details(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await seeker(owner_engine)
    text_body = (await save(client, me, FULL)).text
    assert "254712345678" not in text_body and "example.com" not in text_body
    assert set((await read(client, me)).json()) == set(FULL) | {"completeness", "cv"}


# --- who may call -------------------------------------------------------------------------


async def test_one_seeker_cannot_see_or_change_another(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    alice, bob = await seeker(owner_engine), await seeker(owner_engine)
    await save(client, alice, FULL)
    assert (await read(client, bob)).json()["headline"] == ""
    await save(client, bob, {**FULL, "headline": "Bob", "skills": [{"name": "rust", "years": 2}]})
    a = (await read(client, alice)).json()
    assert a["headline"] == "Backend developer"
    assert [s["name"] for s in a["skills"]] == ["python", "sql"]
    assert (await read(client, bob)).json()["skills"] == [{"name": "rust", "years": 2.0}]


async def test_two_seekers_can_share_a_skill_name(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    alice, bob = await seeker(owner_engine), await seeker(owner_engine)
    assert (await save(client, alice, FULL)).status_code == 200
    assert (await save(client, bob, FULL)).status_code == 200
    async with owner_engine.connect() as conn:
        assert (await conn.execute(text("SELECT count(*) FROM skills"))).scalar_one() == 2


@pytest.mark.parametrize("role", ["employer", "admin"])
async def test_employer_and_admin_get_403(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, role: str
) -> None:
    actor = await make_actor(owner_engine, role)
    for r in (await read(client, actor), await save(client, actor, FULL)):
        assert r.status_code == 403 and r.json()["error"]["code"] == "forbidden"


async def test_anonymous_gets_401_and_a_write_needs_csrf(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    assert (await client.get(URL)).status_code == 401
    me = await seeker(owner_engine)
    r = await client.put(URL, json=FULL, headers=me.headers(write=False))
    assert r.status_code == 403


async def test_signed_up_seeker_can_use_the_profile(client: httpx.AsyncClient) -> None:
    signup = await client.post(
        "/api/auth/signup",
        json={
            "email": "kim@example.com",
            "password": "a long password here",
            "full_name": "Kim",
            "phone": "254700111222",
            "role": "seeker",
        },
    )
    csrf = signup.json()["csrf_token"]
    assert (await client.get(URL)).json()["completeness"] == 0
    r = await client.put(URL, json=FULL, headers={"X-CSRF-Token": csrf})
    assert r.status_code == 200 and r.json()["completeness"] == 90


# --- completeness -------------------------------------------------------------------------


def profile(**change: Any) -> ProfileIn:
    base: dict[str, Any] = {
        "headline": "",
        "summary": "",
        "location": "",
        "expected_salary": None,
        "availability": "now",
        "skills": [],
        "experience": [],
        "education": [],
    }
    return ProfileIn.model_validate({**base, **change})


def test_completeness_formula_adds_to_100() -> None:
    assert completeness(profile(), has_cv=False) == 0
    assert completeness(profile(headline="Dev"), has_cv=False) == 10
    assert completeness(profile(headline="   "), has_cv=False) == 0
    assert completeness(profile(summary="Hi"), has_cv=False) == 15
    assert completeness(profile(location="Nairobi"), has_cv=False) == 10
    assert completeness(profile(expected_salary=0), has_cv=False) == 5
    assert completeness(profile(skills=[{"name": "a", "years": 1}]), has_cv=False) == 20
    assert completeness(profile(experience=FULL["experience"]), has_cv=False) == 20
    assert completeness(profile(education=FULL["education"]), has_cv=False) == 10
    assert completeness(profile(), has_cv=True) == 10
    assert completeness(ProfileIn.model_validate(FULL), has_cv=True) == 100


async def test_completeness_grows_as_the_profile_is_filled(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await seeker(owner_engine)
    body = {**FULL, "headline": "", "summary": "", "location": "", "expected_salary": None}
    body.update(skills=[], experience=[], education=[])
    scores = [(await save(client, me, body)).json()["completeness"]]
    for change in (
        {"headline": "Dev"},
        {"summary": "About me"},
        {"skills": FULL["skills"]},
        {"experience": FULL["experience"]},
        {"education": FULL["education"]},
        {"location": "Nairobi", "expected_salary": 100000},
    ):
        body.update(change)
        scores.append((await save(client, me, body)).json()["completeness"])
    assert scores == [0, 10, 25, 45, 65, 75, 90]
    body.update(headline="")
    assert (await save(client, me, body)).json()["completeness"] == 80  # it can also go down
