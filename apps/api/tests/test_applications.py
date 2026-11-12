import json
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from tests.actors import Actor, make_actor

MINE = "/api/employers/me/jobs"
MY_APPS = "/api/seekers/me/applications"
BASE = datetime(2026, 1, 1, tzinfo=UTC)
JOB = {"title": "Backend Developer", "description": "Build APIs."}
CONTACT_KEYS = {"email", "phone", "contact", "contacts", "cv", "cv_url", "download_url", "user_id"}


def apply_url(job_id: str | uuid.UUID) -> str:
    return f"/api/jobs/{job_id}/apply"


def applicants_url(job_id: str | uuid.UUID) -> str:
    return f"{MINE}/{job_id}/applications"


async def employer(engine: AsyncEngine, approval: str = "approved") -> Actor:
    return await make_actor(engine, "employer", approval=approval)


async def job_for(client: httpx.AsyncClient, who: Actor, state: str = "open", **over: Any) -> str:
    r = await client.post(MINE, json={**JOB, **over}, headers=who.headers())
    job_id: str = r.json()["id"]
    if state in ("open", "closed"):
        await client.post(f"{MINE}/{job_id}/publish", headers=who.headers())
    if state == "closed":
        await client.post(f"{MINE}/{job_id}/close", headers=who.headers())
    return job_id


async def seeker_with_profile(
    client: httpx.AsyncClient, engine: AsyncEngine, headline: str = "Dev"
) -> Actor:
    s = await make_actor(engine, "seeker")
    r = await client.put(
        "/api/seekers/me",
        json={
            "headline": headline,
            "summary": "",
            "availability": "now",
            "education": [],
            "location": "Nairobi",
            "skills": [{"name": "Python", "years": 4}, {"name": "SQL", "years": 2}],
            "experience": [
                {"company": "Acme", "title": "Dev", "start": "2020-01-01", "end": "2022-01-01"}
            ],
        },
        headers=s.headers(),
    )
    assert r.status_code == 200, r.text
    return s


async def set_application_time(
    engine: AsyncEngine, job_id: str, seeker: Actor, minutes: int
) -> None:
    async with engine.begin() as conn:
        await conn.execute(
            text("UPDATE applications SET created_at = :t WHERE job_id = :j AND seeker_id = :s"),
            {"t": BASE + timedelta(minutes=minutes), "j": uuid.UUID(job_id), "s": seeker.user_id},
        )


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


# --- apply ----------------------------------------------------------------------------------


async def test_apply_to_an_open_job(client: httpx.AsyncClient, owner_engine: AsyncEngine) -> None:
    job_id = await job_for(client, await employer(owner_engine))
    me = await make_actor(owner_engine, "seeker")
    r = await client.post(apply_url(job_id), headers=me.headers())
    assert r.status_code == 201
    body = r.json()
    assert set(body) == {"id", "job_id", "status", "created_at"}
    assert body["job_id"] == job_id and body["status"] == "submitted"
    async with owner_engine.connect() as conn:
        row = (await conn.execute(text("SELECT seeker_id, job_id FROM applications"))).one()
    assert (row[0], str(row[1])) == (me.user_id, job_id)


async def test_cannot_apply_to_draft_closed_or_missing_jobs(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    me = await make_actor(owner_engine, "seeker")
    for job_id in (
        await job_for(client, boss, "draft"),
        await job_for(client, boss, "closed"),
        str(uuid.uuid4()),
    ):
        r = await client.post(apply_url(job_id), headers=me.headers())
        assert r.status_code == 404 and r.json()["error"]["code"] == "not_found"
    assert (await client.post(apply_url("not-a-uuid"), headers=me.headers())).status_code == 422
    async with owner_engine.connect() as conn:
        assert (await conn.execute(text("SELECT count(*) FROM applications"))).scalar() == 0


async def test_cannot_apply_to_a_job_of_an_employer_who_is_no_longer_approved(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    job_id = await job_for(client, boss)
    async with owner_engine.begin() as conn:
        await conn.execute(
            text("UPDATE users SET approval_status = 'rejected' WHERE id = :u"), {"u": boss.user_id}
        )
    me = await make_actor(owner_engine, "seeker")
    assert (await client.post(apply_url(job_id), headers=me.headers())).status_code == 404


async def test_second_application_is_a_conflict(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    job_id = await job_for(client, await employer(owner_engine))
    me = await make_actor(owner_engine, "seeker")
    other = await make_actor(owner_engine, "seeker")
    assert (await client.post(apply_url(job_id), headers=me.headers())).status_code == 201
    r = await client.post(apply_url(job_id), headers=me.headers())
    assert r.status_code == 409 and r.json()["error"]["code"] == "conflict"
    assert (await client.post(apply_url(job_id), headers=other.headers())).status_code == 201
    async with owner_engine.connect() as conn:
        assert (await conn.execute(text("SELECT count(*) FROM applications"))).scalar() == 2


async def test_apply_needs_a_seeker_and_csrf(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    job_id = await job_for(client, await employer(owner_engine))
    for role in ("employer", "admin"):
        who = await make_actor(owner_engine, role)
        r = await client.post(apply_url(job_id), headers=who.headers())
        assert r.status_code == 403 and r.json()["error"]["code"] == "forbidden"
    assert (await client.post(apply_url(job_id))).status_code == 401
    me = await make_actor(owner_engine, "seeker")
    r = await client.post(apply_url(job_id), headers=me.headers(write=False))
    assert r.status_code == 403
    async with owner_engine.connect() as conn:
        assert (await conn.execute(text("SELECT count(*) FROM applications"))).scalar() == 0


# --- my applications ------------------------------------------------------------------------


async def test_my_applications_shape_and_closed_job_status(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    await client.put("/api/employers/me", json={"company_name": "Acme Ltd"}, headers=boss.headers())
    job_id = await job_for(client, boss, title="Cook")
    me = await make_actor(owner_engine, "seeker")
    applied = (await client.post(apply_url(job_id), headers=me.headers())).json()
    await client.post(f"{MINE}/{job_id}/close", headers=boss.headers())
    r = await client.get(MY_APPS, headers=me.headers())
    assert r.status_code == 200 and r.json()["next_cursor"] is None
    item = r.json()["items"][0]
    assert set(item) == {
        "id", "job_id", "status", "created_at", "job_title", "company_name", "job_status",
    }  # fmt: skip
    assert item["id"] == applied["id"] and item["job_title"] == "Cook"
    assert item["company_name"] == "Acme Ltd" and item["job_status"] == "closed"
    assert item["status"] == "submitted"


async def test_my_applications_are_private_newest_first_and_paged(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    me, other = await make_actor(owner_engine, "seeker"), await make_actor(owner_engine, "seeker")
    jobs = [await job_for(client, boss, title=f"J{i}") for i in range(5)]
    for i, job_id in enumerate(jobs):
        await client.post(apply_url(job_id), headers=me.headers())
        await set_application_time(owner_engine, job_id, me, i // 2)  # pairs tie
    await client.post(apply_url(jobs[0]), headers=other.headers())

    async with owner_engine.connect() as conn:
        want = [
            str(r[0])
            for r in await conn.execute(
                text(
                    "SELECT id FROM applications WHERE seeker_id = :s "
                    "ORDER BY created_at DESC, id DESC"
                ),
                {"s": me.user_id},
            )
        ]
    seen: list[str] = []
    cursor: str | None = None
    while True:
        params: dict[str, Any] = {"limit": 2}
        if cursor:
            params["cursor"] = cursor
        body = (await client.get(MY_APPS, params=params, headers=me.headers())).json()
        seen += [i["id"] for i in body["items"]]
        cursor = body["next_cursor"]
        if cursor is None:
            break
    assert seen == want and len(seen) == 5
    theirs = (await client.get(MY_APPS, headers=other.headers())).json()["items"]
    assert len(theirs) == 1 and theirs[0]["id"] not in seen
    for params in ({"limit": 0}, {"limit": 101}, {"cursor": "junk"}):
        r = await client.get(MY_APPS, params=params, headers=me.headers())
        assert r.status_code == 422


async def test_my_applications_other_roles_and_anonymous(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    for role in ("employer", "admin"):
        who = await make_actor(owner_engine, role)
        r = await client.get(MY_APPS, headers=who.headers())
        assert r.status_code == 403 and r.json()["error"]["code"] == "forbidden"
    assert (await client.get(MY_APPS)).status_code == 401


# --- applicants (employer side) -------------------------------------------------------------


async def test_applicants_shape_order_and_paging(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    job_id = await job_for(client, boss)
    people = [await seeker_with_profile(client, owner_engine, f"Dev {i}") for i in range(5)]
    for i, s in enumerate(people):
        await client.post(apply_url(job_id), headers=s.headers())
        await set_application_time(owner_engine, job_id, s, i // 2)
    async with owner_engine.connect() as conn:
        want = [
            str(r[0])
            for r in await conn.execute(
                text("SELECT id FROM applications ORDER BY created_at DESC, id DESC")
            )
        ]
    seen: list[dict[str, Any]] = []
    cursor: str | None = None
    while True:
        params: dict[str, Any] = {"limit": 2}
        if cursor:
            params["cursor"] = cursor
        r = await client.get(applicants_url(job_id), params=params, headers=boss.headers())
        assert r.status_code == 200
        seen += r.json()["items"]
        cursor = r.json()["next_cursor"]
        if cursor is None:
            break
    assert [a["id"] for a in seen] == want
    first = seen[0]
    assert set(first) == {"id", "status", "created_at", "status_changed_at", "match", "candidate"}
    assert set(first["candidate"]) == {
        "seeker_id", "headline", "location", "years_experience", "skills", "completeness",
    }  # fmt: skip
    cand = first["candidate"]
    assert cand["location"] == "Nairobi" and cand["years_experience"] == 2.0
    assert cand["skills"] == [{"name": "python", "years": 4.0}, {"name": "sql", "years": 2.0}]
    assert cand["completeness"] == 10 + 10 + 20 + 20  # headline, location, skills, experience
    assert {a["candidate"]["seeker_id"] for a in seen} == {str(s.user_id) for s in people}
    for params in ({"limit": 0}, {"limit": 101}, {"cursor": "junk"}):
        r = await client.get(applicants_url(job_id), params=params, headers=boss.headers())
        assert r.status_code == 422


async def test_applicants_response_never_contains_contact_fields(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    """Leak test: no contact key, and none of the seekers' real email or phone values."""
    boss = await employer(owner_engine)
    job_id = await job_for(client, boss)
    people = [await seeker_with_profile(client, owner_engine) for _ in range(3)]
    for s in people:
        await client.post(apply_url(job_id), headers=s.headers())
    async with owner_engine.connect() as conn:
        contacts = (await conn.execute(text("SELECT email, phone FROM seeker_contacts"))).all()
    assert len(contacts) == 3
    r = await client.get(applicants_url(job_id), headers=boss.headers())
    assert r.status_code == 200 and len(r.json()["items"]) == 3
    assert keys_in(r.json()) & CONTACT_KEYS == set()
    blob = json.dumps(r.json()).lower()
    for email, phone in contacts:
        assert email.lower() not in blob and phone not in blob
    # the employer's own listing and a candidate's profile text are the only free text in there
    assert "@" not in blob


async def test_employer_cannot_read_applicants_of_another_employers_job(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    a, b = await employer(owner_engine), await employer(owner_engine)
    job_id = await job_for(client, a)
    s = await seeker_with_profile(client, owner_engine)
    await client.post(apply_url(job_id), headers=s.headers())
    r = await client.get(applicants_url(job_id), headers=b.headers())
    assert r.status_code == 404 and r.json()["error"]["code"] == "not_found"
    assert (await client.get(applicants_url(uuid.uuid4()), headers=a.headers())).status_code == 404
    assert len((await client.get(applicants_url(job_id), headers=a.headers())).json()["items"]) == 1


async def test_applicants_of_a_closed_job_are_still_readable_and_counted(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    job_id = await job_for(client, boss)
    s = await seeker_with_profile(client, owner_engine)
    await client.post(apply_url(job_id), headers=s.headers())
    await client.post(f"{MINE}/{job_id}/close", headers=boss.headers())
    assert (
        len((await client.get(applicants_url(job_id), headers=boss.headers())).json()["items"]) == 1
    )
    assert (await client.get(f"{MINE}/{job_id}", headers=boss.headers())).json()[
        "applicant_count"
    ] == 1


@pytest.mark.parametrize("approval", ["pending", "rejected"])
async def test_unapproved_employers_get_not_approved_on_applicants(
    approval: str, client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    job_id = await job_for(client, await employer(owner_engine))
    me = await employer(owner_engine, approval)
    r = await client.get(applicants_url(job_id), headers=me.headers())
    assert r.status_code == 403 and r.json()["error"]["code"] == "not_approved"


async def test_applicants_other_roles_and_anonymous(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    job_id = await job_for(client, await employer(owner_engine))
    for role in ("seeker", "admin"):
        who = await make_actor(owner_engine, role)
        r = await client.get(applicants_url(job_id), headers=who.headers())
        assert r.status_code == 403 and r.json()["error"]["code"] == "forbidden"
    assert (await client.get(applicants_url(job_id))).status_code == 401


def test_matrix_lists_the_application_routes_with_the_right_roles() -> None:
    from tests.test_role_matrix import operations

    found = {(m, p): op for m, p, op in operations()}
    apply_op = found[("POST", "/api/jobs/{job_id}/apply")]
    assert apply_op["x-roles"] == ["seeker"] and apply_op["x-requires-approval"] is False
    mine = found[("GET", MY_APPS)]
    assert mine["x-roles"] == ["seeker"]
    applicants = found[("GET", f"{MINE}/{{job_id}}/applications")]
    assert applicants["x-roles"] == ["employer"] and applicants["x-requires-approval"] is True
