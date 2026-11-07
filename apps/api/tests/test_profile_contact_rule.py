"""PUT /api/seekers/me refuses contact details in free text, and scripts/scan_profiles.py finds the
existing profiles that would now be refused without changing anything."""

import ast
import copy
import re
import subprocess
import sys
import uuid
from pathlib import Path
from typing import Any

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncEngine, create_async_engine

from scripts.scan_profiles import report, scan_profiles
from tests.actors import make_actor
from tests.test_seeker_profile import FULL, read, save, seeker

API_DIR = Path(__file__).resolve().parent.parent
NUMBER = "0712 345 678"


def with_field(path: str, value: str) -> dict[str, Any]:
    body = copy.deepcopy(FULL)
    target: Any = body
    parts = path.split(".")
    for part in parts[:-1]:
        target = target[int(part)] if part.isdigit() else target[part]
    target[parts[-1]] = value
    return body


# --- the route --------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("path", "label"),
    [
        ("headline", "headline"),
        ("summary", "summary"),
        ("location", "location"),
        ("skills.1.name", "skill 2"),
        ("experience.0.company", "experience 1, company"),
        ("experience.1.title", "experience 2, job title"),
        ("experience.1.description", "experience 2, description"),
        ("education.0.school", "education 1, school"),
        ("education.0.qualification", "education 1, qualification"),
    ],
)
async def test_every_free_text_field_is_checked_and_named(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, path: str, label: str
) -> None:
    me = await seeker(owner_engine)
    r = await save(client, me, with_field(path, f"Reach me on {NUMBER}"))
    assert r.status_code == 422
    error = r.json()["error"]
    assert error["code"] == "validation_error"
    assert error["message"].startswith(f"Your {label} contains a phone number.")
    assert list(error["fields"]) == [path]
    assert NUMBER not in r.text and "345" not in r.text  # the number is not echoed back


async def test_a_rejected_save_changes_nothing(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await seeker(owner_engine)
    assert (await save(client, me, FULL)).status_code == 200
    before = (await read(client, me)).json()
    r = await save(client, me, with_field("summary", "email me: jane@gmail.com"))
    assert r.status_code == 422
    assert (await read(client, me)).json() == before


async def test_several_bad_fields_are_all_named_at_once(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    body = with_field("headline", "IG: janedoe254")
    body["summary"] = "Find me at https://janedoe.com"
    me = await seeker(owner_engine)
    r = await save(client, me, body)
    assert r.status_code == 422
    error = r.json()["error"]
    assert set(error["fields"]) == {"headline", "summary"}
    assert "headline (a social media handle)" in error["message"]
    assert "summary (a web link)" in error["message"]


@pytest.mark.parametrize(
    "bad",
    [
        "0712345678",
        "+254 712 345 678",
        "zero seven one two three four five six seven eight",
        "jane at gmail dot com",
        "jane.doe@company.co.ke",
        "WhatsApp: jane_doe",
        "www.janedoe.com",
    ],
)
async def test_each_kind_of_contact_detail_is_refused_in_the_summary(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, bad: str
) -> None:
    me = await seeker(owner_engine)
    r = await save(client, me, with_field("summary", f"Experienced developer. {bad}"))
    assert r.status_code == 422 and "summary" in r.json()["error"]["fields"]


async def test_numbers_that_are_not_contact_details_save_fine(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    body = copy.deepcopy(FULL)
    body["expected_salary"] = 150000
    body["summary"] = (
        "Worked 2015 - 2019, then 03/2020 to 11/2023. Earned KES 120 000 - 150 000 a month. "
        "Led 12 people, 3 projects and 500+ users. ASP.NET and Node.js. P.O. Box 7010-00100."
    )
    body["experience"][0]["description"] = "Raised sales by 35% in 2021 and again in 2022."
    me = await seeker(owner_engine)
    r = await save(client, me, body)
    assert r.status_code == 200, r.text
    assert (await read(client, me)).json()["summary"] == body["summary"]


async def test_the_other_rules_still_come_first(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    """A malformed body is the usual 422 (field errors from validation), not a contact error."""
    me = await seeker(owner_engine)
    body = with_field("summary", f"call {NUMBER}")
    body["availability"] = "whenever"
    r = await save(client, me, body)
    assert r.status_code == 422 and "availability" in r.json()["error"]["fields"]
    assert "summary" not in r.json()["error"]["fields"]


async def test_reading_a_profile_that_already_has_a_number_still_works(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    """Old profiles are not hidden or broken; the rule applies when they are next saved."""
    me = await seeker(owner_engine)
    await save(client, me, FULL)
    async with owner_engine.begin() as conn:
        await conn.execute(
            text("UPDATE seeker_profiles SET summary = :s WHERE user_id = :u"),
            {"s": f"call {NUMBER}", "u": me.user_id},
        )
    r = await read(client, me)
    assert r.status_code == 200 and NUMBER in r.json()["summary"]
    assert (await save(client, me, {**FULL, "summary": f"call {NUMBER}"})).status_code == 422


# --- scripts/scan_profiles.py -----------------------------------------------------------------


async def plant(engine: AsyncEngine, summary: str = "", **extra: str) -> uuid.UUID:
    """A seeker whose stored profile is written straight to the tables, as old data would be."""
    actor = await make_actor(engine, "seeker")
    async with engine.begin() as conn:
        await conn.execute(
            text("UPDATE seeker_profiles SET summary = :s, headline = :h WHERE user_id = :u"),
            {"s": summary, "h": extra.get("headline", ""), "u": actor.user_id},
        )
        if "company" in extra:
            await conn.execute(
                text(
                    "INSERT INTO experiences (seeker_id, company, title, start_date, description) "
                    "VALUES (:u, :c, 'Dev', '2020-01-01', :d)"
                ),
                {"u": actor.user_id, "c": extra["company"], "d": extra.get("description", "")},
            )
        if "skill" in extra:
            sid = (
                await conn.execute(
                    text("INSERT INTO skills (name) VALUES (:n) RETURNING id"),
                    {"n": extra["skill"]},
                )
            ).scalar_one()
            await conn.execute(
                text("INSERT INTO seeker_skills (seeker_id, skill_id, years) VALUES (:u, :s, 1)"),
                {"u": actor.user_id, "s": sid},
            )
    return actor.user_id


async def snapshot(engine: AsyncEngine) -> dict[str, str]:
    tables = ("seeker_profiles", "experiences", "education", "seeker_skills", "skills", "users")
    async with engine.connect() as conn:
        return {
            t: str(
                (
                    await conn.execute(
                        text(f"SELECT md5(string_agg(x::text, '|' ORDER BY x::text)) FROM {t} x")  # noqa: S608
                    )
                ).scalar()
            )
            for t in tables
        }


async def test_the_scan_lists_exactly_the_profiles_that_would_be_refused(
    owner_engine: AsyncEngine, app_engine: AsyncEngine
) -> None:
    dirty_summary = await plant(owner_engine, summary="Call me on 0712 345 678")
    dirty_job = await plant(owner_engine, company="Acme", description="mail jane@gmail.com")
    dirty_skill = await plant(owner_engine, skill="ig: janedoe254")
    clean = await plant(owner_engine, summary="Five years in 2015 - 2020 earning KES 120 000")
    empty = (await make_actor(owner_engine, "seeker")).user_id

    result = await scan_profiles(app_engine)  # the same login the script uses
    assert result.scanned == 5
    found = dict(result.flagged)
    assert set(found) == {dirty_summary, dirty_job, dirty_skill}
    assert found[dirty_summary] == {"summary": ["phone"]}
    assert found[dirty_job] == {"experience.0.description": ["email"]}
    assert found[dirty_skill] == {"skills.0.name": ["handle"]}
    assert clean not in found and empty not in found


async def test_the_scan_prints_ids_and_fields_but_never_the_contact_details(
    owner_engine: AsyncEngine, app_engine: AsyncEngine
) -> None:
    uid = await plant(owner_engine, summary="Call me on 0712 345 678, jane@gmail.com")
    text_out = report(await scan_profiles(app_engine))
    assert str(uid) in text_out and "summary" in text_out
    assert "phone" in text_out and "email" in text_out
    assert "0712" not in text_out and "jane" not in text_out and "gmail" not in text_out
    assert "1 of 1 profiles would be rejected" in text_out


async def test_the_scan_changes_nothing(owner_engine: AsyncEngine, app_engine: AsyncEngine) -> None:
    await plant(owner_engine, summary="Call me on 0712 345 678")
    await plant(owner_engine, company="Acme", description="x@y.com", skill="python")
    before = await snapshot(owner_engine)
    await scan_profiles(app_engine)
    assert await snapshot(owner_engine) == before


async def test_the_scan_runs_in_a_read_only_transaction(owner_engine: AsyncEngine) -> None:
    """Even the owner login (which may write anything) cannot write inside the script's transaction,
    and the script's own connection setting refuses writes as well."""
    uid = await plant(owner_engine, summary="Call me on 0712 345 678")
    async with owner_engine.connect() as conn:
        await conn.execute(text("SET TRANSACTION READ ONLY"))
        with pytest.raises(DBAPIError, match="read-only"):
            await conn.execute(text("UPDATE seeker_profiles SET summary = ''"))
    from app.config import get_settings

    guarded = create_async_engine(
        get_settings().database_url,
        connect_args={"server_settings": {"default_transaction_read_only": "on"}},
    )
    try:
        async with guarded.connect() as conn:
            with pytest.raises(DBAPIError, match="read-only"):
                await conn.execute(text("UPDATE seeker_profiles SET summary = ''"))
    finally:
        await guarded.dispose()
    async with owner_engine.connect() as conn:
        stored = (
            await conn.execute(
                text("SELECT summary FROM seeker_profiles WHERE user_id = :u"), {"u": uid}
            )
        ).scalar_one()
    assert stored == "Call me on 0712 345 678"


def test_the_scan_script_contains_no_statement_that_writes() -> None:
    source = (API_DIR / "scripts" / "scan_profiles.py").read_text(encoding="utf-8")
    tree = ast.parse(source)
    docstrings = {
        ast.get_docstring(n, clean=False)
        for n in ast.walk(tree)
        if isinstance(n, ast.Module | ast.FunctionDef | ast.AsyncFunctionDef | ast.ClassDef)
    }
    sql = [
        n.value
        for n in ast.walk(tree)
        if isinstance(n, ast.Constant) and isinstance(n.value, str) and n.value not in docstrings
    ]
    writes = re.compile(
        r"(?i)\b(insert\s+into|update\s+\w+\s+set|delete\s+from|truncate|drop\s|alter\s|create\s"
        r"|grant\s|merge\s|copy\s)"
    )
    assert [s for s in sql if writes.search(s)] == []
    statements = [s for s in sql if re.match(r"(?i)\s*(select|set|insert|update|delete)\b", s)]
    assert statements, "the scan has no SQL?"
    allowed = ("SELECT", "SET TRANSACTION READ ONLY")
    assert all(s.lstrip().upper().startswith(allowed) for s in statements)


async def test_running_the_script_prints_the_report_and_exits_cleanly(
    owner_engine: AsyncEngine,
) -> None:
    await plant(owner_engine, summary="Call me on 0712 345 678")
    await plant(owner_engine, summary="A clean one")
    before = await snapshot(owner_engine)
    done = subprocess.run(  # noqa: S603, ASYNC221
        [sys.executable, "-m", "scripts.scan_profiles"],
        cwd=API_DIR,
        capture_output=True,
        text=True,
        check=False,
    )
    assert done.returncode == 0, done.stderr
    assert "1 of 2 profiles would be rejected on their next save." in done.stdout
    assert "summary" in done.stdout and "0712" not in done.stdout
    assert await snapshot(owner_engine) == before
