import json
import uuid
from typing import Any

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from tests.actors import Actor, make_actor
from tests.search_helpers import make_candidate, make_unlock
from tests.test_role_matrix import operations

CONTACT_KEYS = {"email", "phone", "contact", "contacts", "full_name", "user_id", "cv_url"}


def detail_url(who: Actor | uuid.UUID | str) -> str:
    return f"/api/candidates/{who.user_id if isinstance(who, Actor) else who}"


def contact_url(who: Actor | uuid.UUID | str) -> str:
    return detail_url(who) + "/contact"


async def employer(engine: AsyncEngine, approval: str = "approved") -> Actor:
    return await make_actor(engine, "employer", approval=approval)


async def full_candidate(engine: AsyncEngine, **over: Any) -> Actor:
    who = await make_candidate(
        engine, headline="Backend dev", location="Nairobi", years=4.5, salary=120000,
        availability="1_month", completeness=85, skills={"python": 4, "sql": 2.5},
        summary="Builds APIs.", **over,
    )  # fmt: skip
    async with engine.begin() as conn:
        await conn.execute(
            text(
                "INSERT INTO experiences (seeker_id, company, title, start_date, end_date, description) "
                "VALUES (:u, 'Old Co', 'Junior', '2018-01-01', '2020-12-31', 'First job'), "
                "(:u, 'Acme', 'Developer', '2021-01-01', NULL, 'Current job')"
            ),
            {"u": who.user_id},
        )
        await conn.execute(
            text(
                "INSERT INTO education (seeker_id, school, qualification, start_date, end_date) "
                "VALUES (:u, 'UoN', 'BSc', '2014-09-01', '2018-06-30')"
            ),
            {"u": who.user_id},
        )
    return who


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


async def contact_audit_rows(engine: AsyncEngine) -> list[Any]:
    async with engine.connect() as conn:
        return list(
            (
                await conn.execute(
                    text(
                        "SELECT actor_id, target_type, target_id FROM audit_log "
                        "WHERE action = 'contact.view' ORDER BY id"
                    )
                )
            ).all()
        )


# --- detail --------------------------------------------------------------------------------


async def test_detail_shows_the_full_profile_without_contact_data(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    who = await full_candidate(owner_engine)
    async with owner_engine.connect() as conn:
        email, phone = (
            await conn.execute(
                text("SELECT email, phone FROM seeker_contacts WHERE seeker_id = :u"),
                {"u": who.user_id},
            )
        ).one()
    r = await client.get(detail_url(who), headers=boss.headers())
    assert r.status_code == 200
    body = r.json()
    assert set(body) == {
        "candidate_id", "headline", "summary", "location", "expected_salary", "availability",
        "years_experience", "completeness", "skills", "experience", "education", "has_cv",
        "unlocked", "unlock_status",
    }  # fmt: skip
    assert body["candidate_id"] == str(who.user_id) and body["headline"] == "Backend dev"
    assert body["summary"] == "Builds APIs." and body["location"] == "Nairobi"
    assert body["expected_salary"] == 120000 and body["availability"] == "1_month"
    assert body["years_experience"] == 4.5 and body["completeness"] == 85
    assert body["skills"] == [{"name": "python", "years": 4.0}, {"name": "sql", "years": 2.5}]
    assert [e["company"] for e in body["experience"]] == ["Acme", "Old Co"]  # newest first
    assert body["experience"][0] == {
        "company": "Acme", "title": "Developer", "start": "2021-01-01", "end": None,
        "description": "Current job",
    }  # fmt: skip
    assert body["education"] == [
        {"school": "UoN", "qualification": "BSc", "start": "2014-09-01", "end": "2018-06-30"}
    ]
    assert body["has_cv"] is False and body["unlocked"] is False
    assert body["unlock_status"] == "locked"
    assert keys_in(body) & CONTACT_KEYS == set()
    blob = json.dumps(body).lower()
    assert email.lower() not in blob and phone not in blob and "@" not in blob


async def test_has_cv_is_a_boolean_and_the_file_is_not_exposed(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    who = await full_candidate(owner_engine)
    fid = uuid.uuid4()
    async with owner_engine.begin() as conn:
        await conn.execute(
            text(
                "INSERT INTO files (id, owner_id, kind, object_key, filename, content_type, "
                "size_bytes, status) VALUES (:f, :u, 'cv', :k, 'secret-name.pdf', 'application/pdf', "
                "10, 'ready')"
            ),
            {"f": fid, "u": who.user_id, "k": f"cvs/{who.user_id}/x.pdf"},
        )
        await conn.execute(
            text("UPDATE seeker_profiles SET cv_file_id = :f WHERE user_id = :u"),
            {"f": fid, "u": who.user_id},
        )
    r = await client.get(detail_url(who), headers=boss.headers())
    assert r.json()["has_cv"] is True
    assert "secret-name" not in r.text and "cvs/" not in r.text
    # and there is no employer route that serves the file
    paths = {p for _, p, _ in operations()}
    assert not [p for p in paths if p.startswith("/api/candidates") and "cv" in p]


@pytest.mark.parametrize("status", ["draft", "hidden"])
async def test_draft_hidden_and_unknown_candidates_are_404(
    status: str, client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    who = await make_candidate(owner_engine, status=status)
    for target in (who, uuid.uuid4()):
        r = await client.get(detail_url(target), headers=boss.headers())
        assert r.status_code == 404 and r.json()["error"]["code"] == "not_found"
    other_employer = await employer(owner_engine)  # not a seeker id either
    assert (await client.get(detail_url(other_employer), headers=boss.headers())).status_code == 404
    assert (await client.get(detail_url("not-a-uuid"), headers=boss.headers())).status_code == 422


async def test_unlocked_flag_is_false_then_true_and_per_employer(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    a, b = await employer(owner_engine), await employer(owner_engine)
    who = await full_candidate(owner_engine)
    assert (await client.get(detail_url(who), headers=a.headers())).json()["unlocked"] is False
    await make_unlock(owner_engine, a, who)
    assert (await client.get(detail_url(who), headers=a.headers())).json()["unlocked"] is True
    assert (await client.get(detail_url(who), headers=b.headers())).json()["unlocked"] is False
    # even when unlocked, the detail still has no contact fields
    assert (
        keys_in((await client.get(detail_url(who), headers=a.headers())).json()) & CONTACT_KEYS
        == set()
    )


# --- contact -------------------------------------------------------------------------------


async def test_contact_is_403_not_unlocked_until_an_unlock_exists(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    who = await full_candidate(owner_engine)
    r = await client.get(contact_url(who), headers=boss.headers())
    assert r.status_code == 403 and r.json()["error"]["code"] == "not_unlocked"
    assert "@" not in r.text
    assert await contact_audit_rows(owner_engine) == []  # a refused view is not a contact view
    await make_unlock(owner_engine, boss, who)
    r = await client.get(contact_url(who), headers=boss.headers())
    assert r.status_code == 200
    async with owner_engine.connect() as conn:
        email, phone = (
            await conn.execute(
                text("SELECT email, phone FROM seeker_contacts WHERE seeker_id = :u"),
                {"u": who.user_id},
            )
        ).one()
    assert r.json() == {"email": email, "phone": phone}


async def test_unknown_candidate_contact_is_not_unlocked_not_a_hint(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    r = await client.get(contact_url(uuid.uuid4()), headers=boss.headers())
    assert r.status_code == 403 and r.json()["error"]["code"] == "not_unlocked"


async def test_every_contact_view_writes_an_audit_row(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    who = await full_candidate(owner_engine)
    await make_unlock(owner_engine, boss, who)
    for _ in range(3):
        assert (await client.get(contact_url(who), headers=boss.headers())).status_code == 200
    rows = await contact_audit_rows(owner_engine)
    assert len(rows) == 3
    assert {(r.actor_id, r.target_type, r.target_id) for r in rows} == {
        (boss.user_id, "seeker", str(who.user_id))
    }


async def test_one_employers_unlock_does_not_unlock_another(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    a, b = await employer(owner_engine), await employer(owner_engine)
    who, other = await full_candidate(owner_engine), await full_candidate(owner_engine)
    await make_unlock(owner_engine, a, who)
    assert (await client.get(contact_url(who), headers=a.headers())).status_code == 200
    r = await client.get(contact_url(who), headers=b.headers())
    assert r.status_code == 403 and r.json()["error"]["code"] == "not_unlocked"
    r = await client.get(contact_url(other), headers=a.headers())  # unlocked someone else only
    assert r.status_code == 403 and r.json()["error"]["code"] == "not_unlocked"
    rows = await contact_audit_rows(owner_engine)
    assert [(r.actor_id, r.target_id) for r in rows] == [(a.user_id, str(who.user_id))]


async def test_an_unlock_row_made_with_the_app_login_is_impossible(
    app_engine: AsyncEngine, owner_engine: AsyncEngine
) -> None:
    """The tests use the owner login for unlocks because the app cannot (payment lock)."""
    from sqlalchemy.exc import DBAPIError

    boss = await employer(owner_engine)
    who = await full_candidate(owner_engine)
    with pytest.raises(DBAPIError):
        async with app_engine.begin() as conn:
            await conn.execute(
                text(
                    "INSERT INTO unlocks (employer_id, seeker_id, payment_id) VALUES (:e, :s, :p)"
                ),
                {"e": boss.user_id, "s": who.user_id, "p": uuid.uuid4()},
            )


# --- who may call --------------------------------------------------------------------------


@pytest.mark.parametrize("approval", ["pending", "rejected"])
async def test_unapproved_employers_get_not_approved(
    approval: str, client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    who = await full_candidate(owner_engine)
    me = await employer(owner_engine, approval)
    for url in (detail_url(who), contact_url(who)):
        r = await client.get(url, headers=me.headers())
        assert r.status_code == 403 and r.json()["error"]["code"] == "not_approved"
    assert await contact_audit_rows(owner_engine) == []


@pytest.mark.parametrize("role", ["seeker", "admin"])
async def test_seekers_and_admins_get_forbidden(
    role: str, client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    who = await full_candidate(owner_engine)
    me = await make_actor(owner_engine, role)
    for url in (detail_url(who), contact_url(who)):
        r = await client.get(url, headers=me.headers())
        assert r.status_code == 403 and r.json()["error"]["code"] == "forbidden"
        assert (await client.get(url)).status_code == 401


def test_matrix_lists_the_candidate_routes_as_approved_employer_only() -> None:
    found = {(m, p): op for m, p, op in operations() if p.startswith("/api/candidates")}
    assert set(found) == {
        ("GET", "/api/candidates/{candidate_id}"),
        ("GET", "/api/candidates/{candidate_id}/contact"),
    }
    assert all(
        o["x-roles"] == ["employer"] and o["x-requires-approval"] is True for o in found.values()
    )
