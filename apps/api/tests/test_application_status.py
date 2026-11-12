"""PATCH /api/employers/me/applications/{id}: an employer marks an applicant reviewed or rejected."""

import asyncio
import uuid
from typing import Any

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncEngine

from tests.actors import Actor, make_actor
from tests.test_applications import (
    CONTACT_KEYS,
    MY_APPS,
    applicants_url,
    apply_url,
    employer,
    job_for,
    keys_in,
    seeker_with_profile,
)

BASE = "/api/employers/me/applications"


async def applied(
    client: httpx.AsyncClient, engine: AsyncEngine, boss: Actor, state: str = "open"
) -> tuple[str, Actor, str]:
    """A job of `boss`, a seeker who applied to it, and the application id."""
    job_id = await job_for(client, boss, state="open")
    seeker = await seeker_with_profile(client, engine)
    r = await client.post(apply_url(job_id), headers=seeker.headers())
    assert r.status_code == 201, r.text
    application_id: str = r.json()["id"]
    if state == "closed":
        await client.post(f"/api/employers/me/jobs/{job_id}/close", headers=boss.headers())
    return job_id, seeker, application_id


async def patch(
    client: httpx.AsyncClient, who: Actor | None, application_id: str, status: Any
) -> httpx.Response:
    return await client.patch(
        f"{BASE}/{application_id}",
        json={"status": status},
        headers=who.headers() if who else None,
    )


async def row(engine: AsyncEngine, application_id: str) -> dict[str, Any]:
    async with engine.connect() as conn:
        found = (
            (
                await conn.execute(
                    text(
                        "SELECT status, status_changed_by, status_changed_at "
                        "FROM applications WHERE id = :id"
                    ),
                    {"id": uuid.UUID(application_id)},
                )
            )
            .mappings()
            .one()
        )
    return dict(found)


async def audit(engine: AsyncEngine) -> list[dict[str, Any]]:
    async with engine.connect() as conn:
        rows = (
            await conn.execute(
                text(
                    "SELECT actor_id, target_id, meta FROM audit_log "
                    "WHERE action = 'application.status' ORDER BY id"
                )
            )
        ).mappings()
        return [dict(r) for r in rows]


async def applicant_in_list(client: httpx.AsyncClient, boss: Actor, job_id: str) -> dict[str, Any]:
    body = (await client.get(applicants_url(job_id), headers=boss.headers(False))).json()
    item: dict[str, Any] = body["items"][0]
    return item


# --- the change itself -----------------------------------------------------------------------


@pytest.mark.parametrize("word", ["reviewed", "rejected"])
async def test_the_employer_can_set_a_status_and_everyone_sees_it(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, word: str
) -> None:
    boss = await employer(owner_engine)
    job_id, seeker, app_id = await applied(client, owner_engine, boss)
    before = await applicant_in_list(client, boss, job_id)
    assert before["status"] == "submitted" and before["status_changed_at"] is None

    r = await patch(client, boss, app_id, word)
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["id"] == app_id and body["job_id"] == job_id and body["status"] == word
    assert body["status_changed_at"] is not None
    assert set(body) == {"id", "job_id", "status", "created_at", "status_changed_at"}

    after = await applicant_in_list(client, boss, job_id)
    assert after["status"] == word and after["status_changed_at"] == body["status_changed_at"]
    mine = (await client.get(MY_APPS, headers=seeker.headers(False))).json()["items"]
    assert [a["status"] for a in mine] == [word]


async def test_who_changed_it_and_when_is_recorded(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    _, _, app_id = await applied(client, owner_engine, boss)
    assert (await row(owner_engine, app_id))["status_changed_by"] is None
    await patch(client, boss, app_id, "reviewed")
    saved = await row(owner_engine, app_id)
    assert saved["status"] == "reviewed" and saved["status_changed_by"] == boss.user_id
    assert saved["status_changed_at"] is not None
    [entry] = await audit(owner_engine)
    assert entry["actor_id"] == boss.user_id and entry["target_id"] == app_id
    assert entry["meta"] == {"previous_status": "submitted", "status": "reviewed"}


async def test_repeating_the_same_status_is_safe_and_changes_nothing(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    _, _, app_id = await applied(client, owner_engine, boss)
    first = await patch(client, boss, app_id, "reviewed")
    saved = await row(owner_engine, app_id)
    for _ in range(3):
        again = await patch(client, boss, app_id, "reviewed")
        assert again.status_code == 200 and again.json() == first.json()
    assert await row(owner_engine, app_id) == saved  # same author, same time
    assert len(await audit(owner_engine)) == 1


async def test_many_identical_requests_at_once_change_it_once(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    _, _, app_id = await applied(client, owner_engine, boss)
    results = await asyncio.gather(*[patch(client, boss, app_id, "rejected") for _ in range(6)])
    assert {r.status_code for r in results} == {200}
    assert len({r.json()["status_changed_at"] for r in results}) == 1
    assert len(await audit(owner_engine)) == 1


async def test_the_employer_can_change_their_mind_between_the_two(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    _, seeker, app_id = await applied(client, owner_engine, boss)
    await patch(client, boss, app_id, "reviewed")
    r = await patch(client, boss, app_id, "rejected")
    assert r.status_code == 200 and r.json()["status"] == "rejected"
    await patch(client, boss, app_id, "reviewed")
    mine = (await client.get(MY_APPS, headers=seeker.headers(False))).json()["items"]
    assert mine[0]["status"] == "reviewed"
    assert [e["meta"]["previous_status"] for e in await audit(owner_engine)] == [
        "submitted",
        "reviewed",
        "rejected",
    ]


# --- no way back to new ----------------------------------------------------------------------


@pytest.mark.parametrize("word", ["submitted", "new", "not_selected", "", "REVIEWED", None, 3])
async def test_it_only_accepts_reviewed_or_rejected_and_never_submitted(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, word: Any
) -> None:
    boss = await employer(owner_engine)
    _, _, app_id = await applied(client, owner_engine, boss)
    await patch(client, boss, app_id, "reviewed")
    saved = await row(owner_engine, app_id)
    r = await patch(client, boss, app_id, word)
    assert r.status_code == 422 and r.json()["error"]["code"] == "validation_error"
    assert await row(owner_engine, app_id) == saved


@pytest.mark.parametrize("body", [{}, {"status": "reviewed", "seeker_id": "x"}, []])
async def test_a_missing_or_extra_field_is_422(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, body: Any
) -> None:
    boss = await employer(owner_engine)
    _, _, app_id = await applied(client, owner_engine, boss)
    r = await client.patch(f"{BASE}/{app_id}", json=body, headers=boss.headers())
    assert r.status_code == 422
    assert (await row(owner_engine, app_id))["status"] == "submitted"


async def test_the_database_refuses_a_half_recorded_change(owner_engine: AsyncEngine) -> None:
    async with owner_engine.begin() as conn:
        boss = await make_actor(owner_engine, "employer")
        seeker = await make_actor(owner_engine, "seeker")
        job = (
            await conn.execute(
                text("INSERT INTO jobs (employer_id, title) VALUES (:e, 'x') RETURNING id"),
                {"e": boss.user_id},
            )
        ).scalar_one()
        await conn.execute(
            text("INSERT INTO applications (job_id, seeker_id) VALUES (:j, :s)"),
            {"j": job, "s": seeker.user_id},
        )
    with pytest.raises(DBAPIError):
        async with owner_engine.begin() as conn:
            await conn.execute(
                text("UPDATE applications SET status_changed_by = :u"), {"u": boss.user_id}
            )


# --- who may do it ---------------------------------------------------------------------------


async def test_another_employer_cannot_touch_the_application(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    owner, other = await employer(owner_engine), await employer(owner_engine)
    job_id, _, app_id = await applied(client, owner_engine, owner)
    # The other employer even has a job and an applicant of their own.
    _, _, their_app = await applied(client, owner_engine, other)

    for word in ("reviewed", "rejected"):
        r = await patch(client, other, app_id, word)
        assert r.status_code == 404 and r.json()["error"]["code"] == "not_found"
    assert (await row(owner_engine, app_id))["status"] == "submitted"
    assert (await row(owner_engine, their_app))["status"] == "submitted"
    assert (await applicant_in_list(client, owner, job_id))["status"] == "submitted"
    assert await audit(owner_engine) == []
    # Same answer as for an id that does not exist, so ids cannot be probed.
    missing = await patch(client, other, str(uuid.uuid4()), "reviewed")
    assert missing.status_code == 404 and missing.json() == r.json()


@pytest.mark.parametrize("approval", ["pending", "rejected"])
async def test_an_employer_who_is_not_approved_is_refused(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, approval: str
) -> None:
    boss = await employer(owner_engine)
    _, _, app_id = await applied(client, owner_engine, boss)
    async with owner_engine.begin() as conn:
        await conn.execute(
            text("UPDATE users SET approval_status = :a WHERE id = :u"),
            {"a": approval, "u": boss.user_id},
        )
    r = await patch(client, boss, app_id, "reviewed")
    assert r.status_code == 403 and r.json()["error"]["code"] == "not_approved"
    assert (await row(owner_engine, app_id))["status"] == "submitted"


async def test_seekers_admins_and_strangers_are_refused(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    _, seeker, app_id = await applied(client, owner_engine, boss)
    for who in (seeker, await make_actor(owner_engine, "admin")):
        r = await patch(client, who, app_id, "reviewed")
        assert r.status_code == 403 and r.json()["error"]["code"] == "forbidden"
    anonymous = await patch(client, None, app_id, "reviewed")
    assert anonymous.status_code == 401
    no_csrf = await client.patch(
        f"{BASE}/{app_id}", json={"status": "reviewed"}, headers=boss.headers(write=False)
    )
    assert no_csrf.status_code == 403
    assert (await row(owner_engine, app_id))["status"] == "submitted"


async def test_an_id_that_is_not_a_uuid_is_422(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    r = await patch(client, boss, "not-a-uuid", "reviewed")
    assert r.status_code == 422


# --- around it -------------------------------------------------------------------------------


async def test_a_closed_job_application_can_still_be_reviewed(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    _, seeker, app_id = await applied(client, owner_engine, boss, state="closed")
    assert (await patch(client, boss, app_id, "rejected")).status_code == 200
    mine = (await client.get(MY_APPS, headers=seeker.headers(False))).json()["items"]
    assert mine[0]["status"] == "rejected" and mine[0]["job_status"] == "closed"


async def test_the_status_never_adds_contact_fields_or_leaks_to_the_seeker_view(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    job_id, seeker, app_id = await applied(client, owner_engine, boss)
    r = await patch(client, boss, app_id, "reviewed")
    assert not keys_in(r.json()) & CONTACT_KEYS
    listing = (await client.get(applicants_url(job_id), headers=boss.headers(False))).json()
    assert not keys_in(listing) & CONTACT_KEYS
    mine = (await client.get(MY_APPS, headers=seeker.headers(False))).json()
    assert not keys_in(mine) & {"status_changed_by", "status_changed_at", "employer_id"}


async def test_other_applicants_of_the_same_job_are_not_touched(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    job_id, _, first = await applied(client, owner_engine, boss)
    second_seeker = await seeker_with_profile(client, owner_engine, headline="Second")
    second = (await client.post(apply_url(job_id), headers=second_seeker.headers())).json()["id"]
    await patch(client, boss, first, "rejected")
    assert (await row(owner_engine, first))["status"] == "rejected"
    assert (await row(owner_engine, second))["status"] == "submitted"
