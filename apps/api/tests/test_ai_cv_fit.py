"""The AI CV output is built to be saved on the seeker profile: ISO dates, the profile's own limits,
no invented months, no invented skill years, and a headline suggestion that follows the same
no-invention rule. Nothing here calls a real AI service."""

from typing import Any

import httpx
import pytest
from pydantic import ValidationError
from sqlalchemy.ext.asyncio import AsyncEngine

from app.integrations.ai.mock import parse_dates
from app.integrations.ai.prompts import load_prompt
from app.integrations.storage.mock import MemoryStorage
from app.schemas.ai import (
    MAX_BULLET,
    MAX_BULLETS,
    ModelCv,
    ModelJob,
    ModelSchool,
    dates_in_order,
    join_bullets,
)
from app.schemas.profile import (
    MAX_DESCRIPTION,
    MAX_EDUCATION,
    MAX_EXPERIENCE,
    MAX_HEADLINE,
    MAX_SHORT,
    MAX_SKILL_NAME,
    MAX_SKILLS,
    MAX_SUMMARY,
    ProfileIn,
)
from app.services.ai_cv import display_dates, invented_facts
from tests.ai_helpers import AiEnv, ScriptedProvider, good_cv
from tests.test_ai import CREATE, REWRITE, post, ready


def job(**over: Any) -> dict[str, Any]:
    base: dict[str, Any] = {"title": "Cook", "company": "Hotel", "bullets": ["Cooked."]}
    return {**base, **over}


def cv_with(**over: Any) -> ModelCv:
    return ModelCv.model_validate_json(good_cv(**over))


def as_profile(cv: dict[str, Any]) -> ProfileIn:
    """What the screen does with an AI CV before saving: the documented rule, YYYY-MM -> the 1st of
    the month and YYYY -> 1 January (nothing without a start date can be saved)."""

    def day(value: str) -> str:
        return value + "-01" * (3 - len(value.split("-")))

    return ProfileIn.model_validate(
        {
            "headline": cv["headline_suggestion"] or "Job seeker",
            "summary": cv["summary"],
            "location": "Nairobi",
            "availability": "now",
            "skills": [{"name": s, "years": 1} for s in cv["skills"]],
            "experience": [
                {
                    "company": j["company"],
                    "title": j["title"],
                    "start": day(j["start"]),
                    "end": day(j["end"]) if j["end"] else None,
                    "description": j["description"],
                }
                for j in cv["experience"]
            ],
            "education": [
                {
                    "school": e["school"],
                    "qualification": e["qualification"],
                    "start": day(e["start"]) if e["start"] else None,
                    "end": day(e["end"]) if e["end"] else None,
                }
                for e in cv["education"]
            ],
        }
    )


# ---- the limits are the profile's own ------------------------------------------------------------
def test_the_limits_are_read_from_the_profile_schema() -> None:
    def cap(model: Any, field: str) -> int:
        meta = model.model_fields[field].metadata
        return int(next(m.max_length for m in meta if getattr(m, "max_length", None) is not None))

    assert cap(ModelCv, "summary") == MAX_SUMMARY
    assert cap(ModelCv, "skills") == MAX_SKILLS
    assert cap(ModelCv, "experience") == MAX_EXPERIENCE
    assert cap(ModelCv, "education") == MAX_EDUCATION
    assert cap(ModelJob, "bullets") == MAX_BULLETS
    assert MAX_HEADLINE == MAX_SHORT == 200 and MAX_SKILL_NAME == 80
    # ten of the longest bullets, joined, still fit one experience description
    longest = join_bullets(["x" * MAX_BULLET] * MAX_BULLETS)
    assert len(longest) <= MAX_DESCRIPTION
    assert len(join_bullets(["x" * (MAX_BULLET + 1)] * MAX_BULLETS)) > MAX_DESCRIPTION


def test_the_largest_possible_ai_cv_can_be_saved_on_the_profile() -> None:
    biggest = ModelCv(
        summary="s" * MAX_SUMMARY,
        headline_suggestion="h" * MAX_HEADLINE,
        experience=[
            ModelJob(
                title="t" * MAX_SHORT,
                company="c" * MAX_SHORT,
                start="2010-01",
                end="2020-12",
                bullets=["b" * MAX_BULLET] * MAX_BULLETS,
            )
        ]
        * MAX_EXPERIENCE,
        education=[
            ModelSchool(
                qualification="q" * MAX_SHORT, school="s" * MAX_SHORT, start="2000", end="2004"
            )
        ]
        * MAX_EDUCATION,
        skills=[f"{i:03d}".ljust(MAX_SKILL_NAME, "k") for i in range(MAX_SKILLS)],
    )
    out = biggest.model_dump()
    out["experience"] = [
        {**j, "description": join_bullets(j["bullets"])} for j in out["experience"]
    ]
    assert as_profile(out)  # raises if any field is over the profile's limit


@pytest.mark.parametrize(
    "bad",
    [
        job(bullets=["x" * (MAX_BULLET + 1)]),
        job(bullets=["b"] * (MAX_BULLETS + 1)),
        job(title="t" * (MAX_SHORT + 1)),
        job(start="March 2019"),  # free text
        job(start="2019-13"),
        job(start="2019-3"),
        job(start="19"),
        job(start="2019 - 2022"),
        job(end="present"),
        job(start="2020", end="2019"),
        job(start="2020-05", end="2020-04"),
        job(current=True, end="2022"),  # a current job has no end date
    ],
)
def test_a_job_that_would_not_fit_the_profile_is_refused(bad: dict[str, Any]) -> None:
    with pytest.raises(ValidationError):
        ModelJob.model_validate(bad)


def test_good_dates_are_accepted() -> None:
    assert ModelJob.model_validate(job(start="2019-03", end="2020")).end == "2020"
    assert ModelJob.model_validate(job(start="2019", current=True)).end is None
    assert ModelJob.model_validate(job()).start is None  # not given is null, not a guess
    assert dates_in_order("2020", "2020-06") and dates_in_order(None, "2001")
    assert not dates_in_order("2021", "2020-12")


def test_skills_and_headline_limits() -> None:
    assert cv_with(skills=[f"s{i}" for i in range(MAX_SKILLS)])
    for bad in (
        {"skills": [f"s{i}" for i in range(MAX_SKILLS + 1)]},
        {"skills": ["k" * (MAX_SKILL_NAME + 1)]},
        {"headline_suggestion": "h" * (MAX_HEADLINE + 1)},
        {"skills": [{"name": "welding", "years": 3}]},  # no years from the model
    ):
        with pytest.raises(ValidationError):
            cv_with(**bad)
    assert cv_with(headline_suggestion=None).headline_suggestion is None


# ---- no invented dates, months or headline --------------------------------------------------------
SOURCE = "Cook at Hotel from March 2019 to 06/2021. Driver, Kenya Bus 2015 - 2016. Sales Assistant"


@pytest.mark.parametrize(
    ("start", "end", "ok"),
    [
        ("2019-03", "2021-06", True),  # month names and 06/2021 both count
        ("2019", "2021", True),  # years alone never need a month
        ("2019-04", None, False),  # April is not given
        ("2021-07", None, False),
        ("2018", None, False),  # the year is not in the material
        ("2015-01", "2016", False),  # a month added to a bare year
        (None, None, True),
    ],
)
def test_a_date_must_be_in_the_material_and_a_month_must_be_given(
    start: str | None, end: str | None, ok: bool
) -> None:
    cv = cv_with(
        experience=[job(title="Cook", company="Hotel", start=start, end=end)],
        education=[],
        headline_suggestion=None,
        summary="Cook.",
        skills=[],
    )
    assert (invented_facts(SOURCE, cv) == []) is ok


def test_the_date_fields_are_not_treated_as_stray_numbers() -> None:
    cv = cv_with(
        experience=[job(title="Cook", company="Hotel", start="2019-03")],
        education=[],
        headline_suggestion=None,
        summary="Cook.",
        skills=[],
    )
    assert invented_facts(SOURCE, cv) == []  # "03" is not a number the material lacks


def test_the_headline_follows_the_no_invention_rule() -> None:
    plain = {"experience": [], "education": [], "skills": [], "summary": "Cook."}
    assert invented_facts(SOURCE, cv_with(headline_suggestion="Sales Assistant", **plain)) == []
    assert invented_facts(SOURCE, cv_with(headline_suggestion=None, **plain)) == []
    fake = cv_with(headline_suggestion="Chief Executive Officer", **plain)
    assert invented_facts(SOURCE, fake)
    numbered = cv_with(headline_suggestion="Cook with 12 years", **plain)
    assert "number 12" in invented_facts(SOURCE, numbered)


def test_display_dates_are_only_for_showing() -> None:
    assert display_dates("2019-03", "2022-01") == "Mar 2019 - Jan 2022"
    assert display_dates("2019", None, True) == "2019 - present"
    assert display_dates(None, "2017") == "2017"
    assert display_dates(None, None) == ""


def test_the_mock_reads_dates_and_never_adds_a_month() -> None:
    assert parse_dates("2019 - 2022") == ("2019", "2022", False)
    assert parse_dates("March 2019 - Jan 2021") == ("2019-03", "2021-01", False)
    assert parse_dates("Sept 2018 to date") == ("2018-09", None, True)
    assert parse_dates("03/2019 - present") == ("2019-03", None, True)
    assert parse_dates("2016") == ("2016", None, False)
    assert parse_dates("2016", lone_year_is_end=True) == (None, "2016", False)
    assert parse_dates("13/2019") == ("2019", None, False)  # 13 is not a month
    assert parse_dates("") == (None, None, False)


def test_the_prompt_quotes_the_profile_limits_and_asks_for_iso_dates() -> None:
    prompt = load_prompt("cv_write")
    assert prompt.version == "cv_write-2" and "{{" not in prompt.text
    for number in (MAX_SKILLS, MAX_BULLET, MAX_BULLETS, MAX_HEADLINE, MAX_SUMMARY):
        assert str(number) in prompt.text
    assert "YYYY-MM" in prompt.text and "NEVER add a month" in prompt.text
    assert "headline_suggestion" in prompt.text and "no years" in prompt.text


# ---- through the API ------------------------------------------------------------------------------
async def test_the_answer_can_be_saved_as_a_profile(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, storage: MemoryStorage, ai: AiEnv
) -> None:
    me = await ready(client, owner_engine, storage)
    cv = (await post(client, me, REWRITE)).json()
    assert cv["headline_suggestion"] == "Sales Assistant"
    first = cv["experience"][0]
    assert first["description"] == join_bullets(first["bullets"])
    assert as_profile(cv)  # fits the profile as it is
    # old fields are still there for the existing screens
    assert {"title", "company", "dates", "bullets"} <= set(first)
    assert all(isinstance(s, str) for s in cv["skills"])


async def test_the_mock_gives_months_only_when_the_material_does(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, storage: MemoryStorage, ai: AiEnv
) -> None:
    me = await ready(client, owner_engine, storage, cv=False)
    details = {
        "name": "Amina Ali",
        "history": (
            "Tailor at Mama Fua Ltd (March 2019 - Present)\nMade uniforms\n\n"
            "Cashier at Quickmart (2017 - 2019)"
        ),
        "education": "KCSE, Maseno School, 2012",
        "skills": ["Sewing", "sewing", "Cash handling"],
    }
    cv = (await post(client, me, CREATE, details)).json()
    tailor, cashier = cv["experience"]
    assert (tailor["start"], tailor["end"], tailor["current"]) == ("2019-03", None, True)
    assert tailor["dates"] == "Mar 2019 - present"
    assert (cashier["start"], cashier["end"]) == ("2017", "2019")  # no month made up
    assert cv["education"][0]["end"] == "2012" and cv["education"][0]["start"] is None
    assert cv["skills"] == ["Sewing", "Cash handling"]  # each once, no years
    assert cv["headline_suggestion"] == "Tailor"


async def test_a_model_that_adds_a_month_is_refused_then_asked_again(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, storage: MemoryStorage, ai: AiEnv
) -> None:
    spy = ai.use(
        ScriptedProvider(
            good_cv(
                experience=[
                    job(title="Sales Assistant", company="Naivas Supermarket", start="2019-05")
                ]
            ),
            good_cv(),
        )
    )
    me = await ready(client, owner_engine, storage)
    r = await post(client, me, REWRITE)
    assert r.status_code == 200 and r.json()["experience"][0]["start"] == "2019"
    assert "date 2019-05" in spy.requests[1].user  # type: ignore[attr-defined]


async def test_an_invented_headline_is_refused(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, storage: MemoryStorage, ai: AiEnv
) -> None:
    ai.use(
        ScriptedProvider(
            good_cv(headline_suggestion="Senior Pilot"), good_cv(headline_suggestion="Senior Pilot")
        )
    )
    me = await ready(client, owner_engine, storage)
    r = await post(client, me, REWRITE)
    assert r.status_code == 502 and "Pilot" not in r.text


async def test_a_placeholder_headline_becomes_no_suggestion(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, storage: MemoryStorage, ai: AiEnv
) -> None:
    ai.use(ScriptedProvider(good_cv(headline_suggestion="[add detail]")))
    me = await ready(client, owner_engine, storage)
    r = await post(client, me, REWRITE)
    assert r.status_code == 200 and r.json()["headline_suggestion"] is None


async def test_the_old_answer_shape_from_the_model_is_not_accepted(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, storage: MemoryStorage, ai: AiEnv
) -> None:
    old = good_cv(
        experience=[
            {"title": "T", "company": "Naivas", "dates": "2019 - 2022", "bullets": ["Served."]}
        ]
    )
    ai.use(ScriptedProvider(old, old))
    me = await ready(client, owner_engine, storage)
    r = await post(client, me, REWRITE)
    assert r.status_code == 502  # free-text dates are refused, not passed on
