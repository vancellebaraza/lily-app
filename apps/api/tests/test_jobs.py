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
BOARD = "/api/jobs"
BASE = datetime(2026, 1, 1, tzinfo=UTC)

JOB: dict[str, Any] = {
    "title": "Backend Developer",
    "description": "Build APIs.",
    "location": "Nairobi",
    "min_experience_years": 2.5,
    "salary_max": 200000,
    "skills": [{"name": " Python ", "min_years": 3}, {"name": "SQL", "min_years": 1.26}],
}


async def employer(engine: AsyncEngine, approval: str = "approved") -> Actor:
    return await make_actor(engine, "employer", approval=approval)


async def new_job(client: httpx.AsyncClient, who: Actor, publish: bool = False, **over: Any) -> str:
    r = await client.post(MINE, json={**JOB, **over}, headers=who.headers())
    assert r.status_code == 201, r.text
    job_id: str = r.json()["id"]
    if publish:
        assert (
            await client.post(f"{MINE}/{job_id}/publish", headers=who.headers())
        ).status_code == 200
    return job_id


async def set_created(engine: AsyncEngine, job_id: str, minutes: int) -> None:
    async with engine.begin() as conn:
        await conn.execute(
            text("UPDATE jobs SET created_at = :t WHERE id = :j"),
            {"t": BASE + timedelta(minutes=minutes), "j": uuid.UUID(job_id)},
        )


# --- create and read -----------------------------------------------------------------------


async def test_create_makes_a_draft_and_get_matches(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await employer(owner_engine)
    r = await client.post(MINE, json=JOB, headers=me.headers())
    assert r.status_code == 201
    body = r.json()
    assert body["status"] == "draft" and body["applicant_count"] == 0
    assert body["title"] == "Backend Developer" and body["min_experience_years"] == 2.5
    assert body["salary_max"] == 200000 and body["location"] == "Nairobi"
    assert body["skills"] == [
        {"name": "python", "min_years": 3.0},
        {"name": "sql", "min_years": 1.3},
    ]
    got = await client.get(f"{MINE}/{body['id']}", headers=me.headers())
    assert got.status_code == 200 and got.json() == body


async def test_minimal_job_uses_defaults(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await employer(owner_engine)
    r = await client.post(MINE, json={"title": "Driver"}, headers=me.headers())
    assert r.status_code == 201
    b = r.json()
    assert (b["description"], b["location"], b["salary_max"], b["skills"]) == ("", "", None, [])
    assert b["min_experience_years"] == 0


async def test_skills_reuse_the_shared_skills_table(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await employer(owner_engine)
    seeker = await make_actor(owner_engine, "seeker")
    await client.put(
        "/api/seekers/me",
        json={"skills": [{"name": "Python", "years": 2}]},
        headers=seeker.headers(),
    )
    await new_job(client, me)
    await new_job(client, me)
    async with owner_engine.connect() as conn:
        n = (await conn.execute(text("SELECT count(*) FROM skills WHERE name = 'python'"))).scalar()
    assert n == 1


@pytest.mark.parametrize(
    ("patch", "field"),
    [
        ({"title": ""}, "title"),
        ({"title": "   "}, "title"),
        ({"title": "t" * 201}, "title"),
        ({"description": "d" * 5001}, "description"),
        ({"location": "l" * 101}, "location"),
        ({"min_experience_years": -1}, "min_experience_years"),
        ({"min_experience_years": 60.1}, "min_experience_years"),
        ({"salary_max": -1}, "salary_max"),
        ({"salary_max": 1.5}, "salary_max"),
        ({"skills": [{"name": "a", "min_years": 61}]}, "skills.0.min_years"),
        ({"skills": [{"name": "", "min_years": 1}]}, "skills.0.name"),
        ({"skills": [{"name": "a"}] * 2}, "skills"),
        ({"skills": [{"name": "Python"}, {"name": " python "}]}, "skills"),
        ({"skills": [{"name": f"s{i}"} for i in range(21)]}, "skills"),
        ({"employer_id": str(uuid.uuid4())}, "employer_id"),
        ({"status": "open"}, "status"),
        ({"skills": [{"name": "a", "years": 1}]}, "skills.0.years"),
    ],
)
async def test_validation_errors_use_the_contract_shape(
    patch: dict[str, Any], field: str, client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await employer(owner_engine)
    job_id = await new_job(client, me)
    for r in (
        await client.post(MINE, json={**JOB, **patch}, headers=me.headers()),
        await client.put(f"{MINE}/{job_id}", json={**JOB, **patch}, headers=me.headers()),
    ):
        assert r.status_code == 422, patch
        err = r.json()["error"]
        assert err["code"] == "validation_error" and field in err["fields"]


async def test_limits_pass_at_the_edge(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await employer(owner_engine)
    edge = {
        "title": "t" * 200,
        "description": "d" * 5000,
        "min_experience_years": 60,
        "salary_max": 0,
        "skills": [{"name": f"s{i}", "min_years": 60} for i in range(20)],
    }
    r = await client.post(MINE, json=edge, headers=me.headers())
    assert r.status_code == 201 and len(r.json()["skills"]) == 20


# --- who may call --------------------------------------------------------------------------


def job_calls(job_id: str) -> list[tuple[str, str, dict[str, Any] | None]]:
    return [
        ("POST", MINE, JOB),
        ("GET", MINE, None),
        ("GET", f"{MINE}/{job_id}", None),
        ("PUT", f"{MINE}/{job_id}", JOB),
        ("POST", f"{MINE}/{job_id}/publish", None),
        ("POST", f"{MINE}/{job_id}/close", None),
    ]


@pytest.mark.parametrize("approval", ["pending", "rejected"])
async def test_unapproved_employers_get_not_approved(
    approval: str, client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    owner = await employer(owner_engine)
    job_id = await new_job(client, owner)
    me = await employer(owner_engine, approval)
    for method, url, body in job_calls(job_id):
        r = await client.request(method, url, json=body, headers=me.headers())
        assert r.status_code == 403, (method, url)
        assert r.json()["error"]["code"] == "not_approved", (method, url)
    async with owner_engine.connect() as conn:
        n = (await conn.execute(text("SELECT count(*) FROM jobs"))).scalar()
    assert n == 1


@pytest.mark.parametrize("role", ["seeker", "admin"])
async def test_other_roles_get_forbidden(
    role: str, client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    job_id = await new_job(client, await employer(owner_engine))
    who = await make_actor(owner_engine, role)
    for method, url, body in job_calls(job_id):
        r = await client.request(method, url, json=body, headers=who.headers())
        assert r.status_code == 403 and r.json()["error"]["code"] == "forbidden", (method, url)


async def test_anonymous_gets_401_and_writes_need_csrf(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await employer(owner_engine)
    job_id = await new_job(client, me)
    for method, url, body in job_calls(job_id):
        assert (await client.request(method, url, json=body)).status_code == 401
        if method != "GET":
            r = await client.request(method, url, json=body, headers=me.headers(write=False))
            assert r.status_code == 403 and r.json()["error"]["code"] == "forbidden", url
    got = await client.get(f"{MINE}/{job_id}", headers=me.headers())
    assert got.json()["status"] == "draft"


async def test_another_employers_job_is_404_everywhere(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    a, b = await employer(owner_engine), await employer(owner_engine)
    job_id = await new_job(client, a, publish=True)
    for method, url, body in job_calls(job_id)[2:]:
        r = await client.request(method, url, json=body, headers=b.headers())
        assert r.status_code == 404 and r.json()["error"]["code"] == "not_found", (method, url)
    assert (await client.get(MINE, headers=b.headers())).json()["items"] == []
    mine = (await client.get(f"{MINE}/{job_id}", headers=a.headers())).json()
    assert mine["status"] == "open" and mine["title"] == "Backend Developer"
    missing = await client.get(f"{MINE}/{uuid.uuid4()}", headers=a.headers())
    assert missing.status_code == 404


# --- state changes -------------------------------------------------------------------------


async def test_publish_and_close_walk_the_states(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await employer(owner_engine)
    job_id = await new_job(client, me)
    h = me.headers()
    r = await client.post(f"{MINE}/{job_id}/close", headers=h)
    assert r.status_code == 409 and r.json()["error"]["code"] == "conflict"  # draft cannot close
    r = await client.post(f"{MINE}/{job_id}/publish", headers=h)
    assert r.status_code == 200 and r.json()["status"] == "open"
    r = await client.post(f"{MINE}/{job_id}/publish", headers=h)
    assert r.status_code == 409
    r = await client.post(f"{MINE}/{job_id}/close", headers=h)
    assert r.status_code == 200 and r.json()["status"] == "closed"
    for url in ("publish", "close"):
        assert (await client.post(f"{MINE}/{job_id}/{url}", headers=h)).status_code == 409
    assert (await client.get(f"{MINE}/{job_id}", headers=h)).json()["status"] == "closed"


async def test_publish_needs_title_and_description(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await employer(owner_engine)
    job_id = await new_job(client, me, description="")
    r = await client.post(f"{MINE}/{job_id}/publish", headers=me.headers())
    assert r.status_code == 422 and "description" in r.json()["error"]["fields"]
    assert (await client.get(f"{MINE}/{job_id}", headers=me.headers())).json()["status"] == "draft"
    await client.put(f"{MINE}/{job_id}", json=JOB, headers=me.headers())
    assert (await client.post(f"{MINE}/{job_id}/publish", headers=me.headers())).status_code == 200


@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("title", "[add detail]"),
        ("title", "Cook at [Add Detail] Hotel"),
        ("description", "Duties:\n- Cook\n\nRequirements:\n[add detail]"),
        ("location", "[add detail]"),
        ("skills", [{"name": "[add detail]", "min_years": 0}]),
    ],
)
async def test_a_draft_with_a_leftover_placeholder_cannot_be_published(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, field: str, value: Any
) -> None:
    me = await employer(owner_engine)
    job_id = await new_job(client, me, **{field: value})  # saving a draft is still allowed
    r = await client.post(f"{MINE}/{job_id}/publish", headers=me.headers())
    assert r.status_code == 422, r.text
    error = r.json()["error"]
    assert set(error["fields"]) == {field}
    assert field in error["fields"][field] and "[add detail]" in error["fields"][field]
    assert (await client.get(f"{MINE}/{job_id}", headers=me.headers())).json()["status"] == "draft"
    assert (await client.get(BOARD)).json()["items"] == []  # nothing reached the board
    fixed = {**JOB, field: JOB[field]}
    assert (
        await client.put(f"{MINE}/{job_id}", json=fixed, headers=me.headers())
    ).status_code == 200
    assert (await client.post(f"{MINE}/{job_id}/publish", headers=me.headers())).status_code == 200


async def test_every_leftover_placeholder_is_named_at_once(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await employer(owner_engine)
    job_id = await new_job(client, me, title="[add detail]", location="[add detail]")
    r = await client.post(f"{MINE}/{job_id}/publish", headers=me.headers())
    assert r.status_code == 422 and set(r.json()["error"]["fields"]) == {"title", "location"}


async def test_placeholders_do_not_block_closing_or_editing(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await employer(owner_engine)
    job_id = await new_job(client, me, publish=True)
    edited = {**JOB, "description": "Build APIs. [add detail]"}  # editing an open job: as before
    assert (
        await client.put(f"{MINE}/{job_id}", json=edited, headers=me.headers())
    ).status_code == 200
    assert (await client.post(f"{MINE}/{job_id}/close", headers=me.headers())).status_code == 200


async def test_put_replaces_everything_including_skills(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await employer(owner_engine)
    job_id = await new_job(client, me)
    r = await client.put(f"{MINE}/{job_id}", json={"title": "Cook"}, headers=me.headers())
    assert r.status_code == 200
    b = r.json()
    assert b["title"] == "Cook" and b["skills"] == [] and b["salary_max"] is None
    assert b["description"] == "" and b["status"] == "draft"
    r = await client.put(
        f"{MINE}/{job_id}",
        json={**JOB, "skills": [{"name": "Go", "min_years": 2}]},
        headers=me.headers(),
    )
    assert r.json()["skills"] == [{"name": "go", "min_years": 2.0}]


async def test_open_job_can_be_edited_but_not_blanked(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await employer(owner_engine)
    job_id = await new_job(client, me, publish=True)
    r = await client.put(f"{MINE}/{job_id}", json={**JOB, "title": "Renamed"}, headers=me.headers())
    assert r.status_code == 200 and r.json()["status"] == "open" and r.json()["title"] == "Renamed"
    r = await client.put(f"{MINE}/{job_id}", json={**JOB, "description": ""}, headers=me.headers())
    assert r.status_code == 422 and "description" in r.json()["error"]["fields"]


async def test_closed_job_is_read_only(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await employer(owner_engine)
    job_id = await new_job(client, me, publish=True)
    await client.post(f"{MINE}/{job_id}/close", headers=me.headers())
    r = await client.put(f"{MINE}/{job_id}", json={**JOB, "title": "Nope"}, headers=me.headers())
    assert r.status_code == 409 and r.json()["error"]["code"] == "conflict"
    assert (await client.get(f"{MINE}/{job_id}", headers=me.headers())).json()["title"] == JOB[
        "title"
    ]


# --- own list ------------------------------------------------------------------------------


async def test_own_list_newest_first_with_counts_and_paging(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me, other = await employer(owner_engine), await employer(owner_engine)
    ids = [await new_job(client, me, title=f"Job {i}") for i in range(5)]
    for i, job_id in enumerate(ids):
        await set_created(owner_engine, job_id, i)
    await set_created(owner_engine, ids[1], 3)  # ties with ids[3]: the id breaks them
    await new_job(client, other)
    for _ in range(3):
        seeker = await make_actor(owner_engine, "seeker")
        async with owner_engine.begin() as conn:
            await conn.execute(
                text("INSERT INTO applications (job_id, seeker_id) VALUES (:j, :s)"),
                {"j": uuid.UUID(ids[2]), "s": seeker.user_id},
            )
    async with owner_engine.connect() as conn:
        want = [
            str(r[0])
            for r in await conn.execute(
                text(
                    "SELECT id FROM jobs WHERE employer_id = :e ORDER BY created_at DESC, id DESC"
                ),
                {"e": me.user_id},
            )
        ]
    seen: list[dict[str, Any]] = []
    cursor: str | None = None
    pages = 0
    while True:
        params: dict[str, Any] = {"limit": 2}
        if cursor:
            params["cursor"] = cursor
        body = (await client.get(MINE, params=params, headers=me.headers())).json()
        seen += body["items"]
        pages += 1
        cursor = body["next_cursor"]
        if cursor is None:
            break
    assert [i["id"] for i in seen] == want and pages == 3
    counts = {i["id"]: i["applicant_count"] for i in seen}
    assert counts[ids[2]] == 3 and sum(counts.values()) == 3
    assert set(seen[0]) == {
        "id", "title", "location", "min_experience_years", "salary_max", "status",
        "created_at", "applicant_count",
    }  # fmt: skip
    assert {i["status"] for i in seen} == {"draft"}


@pytest.mark.parametrize("params", [{"limit": 0}, {"limit": 101}, {"cursor": "junk"}])
async def test_own_list_rejects_bad_paging(
    params: dict[str, Any], client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await employer(owner_engine)
    r = await client.get(MINE, params=params, headers=me.headers())
    assert r.status_code == 422 and r.json()["error"]["code"] == "validation_error"


# --- public board --------------------------------------------------------------------------


async def test_board_shows_open_jobs_only(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await employer(owner_engine)
    await new_job(client, me, title="Draft one")
    open_id = await new_job(client, me, title="Open one", publish=True)
    closed_id = await new_job(client, me, title="Closed one", publish=True)
    await client.post(f"{MINE}/{closed_id}/close", headers=me.headers())
    r = await client.get(BOARD)  # no login
    assert r.status_code == 200
    assert [i["id"] for i in r.json()["items"]] == [open_id]
    assert r.json()["next_cursor"] is None


async def test_board_hides_jobs_of_employers_who_are_no_longer_approved(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await employer(owner_engine)
    job_id = await new_job(client, me, publish=True)
    assert len((await client.get(BOARD)).json()["items"]) == 1
    async with owner_engine.begin() as conn:
        await conn.execute(
            text("UPDATE users SET approval_status = 'rejected' WHERE id = :u"), {"u": me.user_id}
        )
    assert (await client.get(BOARD)).json()["items"] == []
    assert (await client.get(f"{BOARD}/{job_id}")).status_code == 404


async def test_board_item_shape_company_name_and_no_contact_fields(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await employer(owner_engine)
    await client.put("/api/employers/me", json={"company_name": "Acme Ltd"}, headers=me.headers())
    job_id = await new_job(client, me, publish=True)
    async with owner_engine.connect() as conn:
        email, phone = (
            await conn.execute(
                text("SELECT email, phone FROM users WHERE id = :u"), {"u": me.user_id}
            )
        ).one()
    listing = await client.get(BOARD)
    detail = await client.get(f"{BOARD}/{job_id}")
    item = listing.json()["items"][0]
    assert set(item) == {
        "id", "title", "location", "salary_max", "min_experience_years", "skills",
        "created_at", "company_name", "status", "applied",
    }  # fmt: skip
    assert item["status"] == "open" and item["applied"] is None  # signed out: same for everyone
    assert item["company_name"] == "Acme Ltd" and item["salary_max"] == 200000
    assert item["skills"][0] == {"name": "python", "min_years": 3.0}
    assert set(detail.json()) == set(item) | {"description"}
    assert detail.json()["description"] == "Build APIs."
    for response in (listing, detail):
        blob = json.dumps(response.json()).lower()
        for secret in (email, phone, str(me.user_id)):
            assert secret.lower() not in blob
        for key in ("email", "phone", "employer_id", "user_id", "contact"):
            assert f'"{key}"' not in blob


async def test_board_without_a_company_profile_gives_blank_company_name(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await employer(owner_engine)
    await new_job(client, me, publish=True)
    async with owner_engine.begin() as conn:
        await conn.execute(
            text("DELETE FROM employer_profiles WHERE user_id = :u"), {"u": me.user_id}
        )
    assert (await client.get(BOARD)).json()["items"][0]["company_name"] == ""


async def test_detail_of_draft_closed_and_unknown_job_is_404(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await employer(owner_engine)
    draft = await new_job(client, me)
    closed = await new_job(client, me, publish=True)
    await client.post(f"{MINE}/{closed}/close", headers=me.headers())
    for job_id in (draft, closed, str(uuid.uuid4())):
        r = await client.get(f"{BOARD}/{job_id}")
        assert r.status_code == 404 and r.json()["error"]["code"] == "not_found"
    assert (await client.get(f"{BOARD}/not-a-uuid")).status_code == 422


async def test_board_filters(client: httpx.AsyncClient, owner_engine: AsyncEngine) -> None:
    me = await employer(owner_engine)
    dev = await new_job(
        client, me, publish=True, title="Senior Python Developer", location="Nairobi, Kenya",
        skills=[{"name": "Python", "min_years": 3}],
    )  # fmt: skip
    cook = await new_job(
        client,
        me,
        publish=True,
        title="Head Cook",
        location="Mombasa",
        skills=[{"name": "cooking"}],
    )

    async def ids(**params: Any) -> list[str]:
        r = await client.get(BOARD, params=params)
        assert r.status_code == 200, r.text
        return sorted(i["id"] for i in r.json()["items"])

    assert await ids(q="python") == [dev]
    assert await ids(q="developers") == [dev]  # stemmed
    assert await ids(q="cook") == [cook]
    assert await ids(q="python cook") == []  # all words must match
    assert await ids(q="zzz") == []
    assert await ids(location="nairobi") == [dev]
    assert await ids(location="MOMBASA") == [cook]
    assert await ids(location="%") == []  # wildcard characters are literal
    assert await ids(skill="Python") == [dev]
    assert await ids(skill=" cooking ") == [cook]
    assert await ids(skill="java") == []
    assert await ids(q="python", location="mombasa") == []
    assert await ids(q="python", location="nairobi", skill="python") == [dev]
    assert sorted(await ids()) == sorted([dev, cook])


async def test_board_paging_newest_first(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await employer(owner_engine)
    ids = [await new_job(client, me, publish=True, title=f"Role {i}") for i in range(5)]
    for i, job_id in enumerate(ids):
        await set_created(owner_engine, job_id, i // 2)  # pairs share a time
    async with owner_engine.connect() as conn:
        want = [
            str(r[0])
            for r in await conn.execute(
                text("SELECT id FROM jobs ORDER BY created_at DESC, id DESC")
            )
        ]
    seen: list[str] = []
    cursor: str | None = None
    while True:
        params: dict[str, Any] = {"limit": 2}
        if cursor:
            params["cursor"] = cursor
        body = (await client.get(BOARD, params=params)).json()
        seen += [i["id"] for i in body["items"]]
        cursor = body["next_cursor"]
        if cursor is None:
            break
    assert seen == want
    for params in ({"limit": 0}, {"limit": 101}, {"cursor": "junk"}):
        assert (await client.get(BOARD, params=params)).status_code == 422


async def test_board_is_rate_limited_per_ip(client: httpx.AsyncClient) -> None:
    for _ in range(60):
        assert (await client.get(BOARD)).status_code == 200
    r = await client.get(BOARD)
    assert r.status_code == 429 and r.json()["error"]["code"] == "rate_limited"
    assert int(r.headers["Retry-After"]) >= 1
    assert (await client.get(f"{BOARD}/{uuid.uuid4()}")).status_code == 429  # same budget


def test_matrix_lists_the_job_routes_with_the_right_roles() -> None:
    from tests.test_role_matrix import operations

    found = {(m, p): op for m, p, op in operations() if p.startswith(("/api/jobs", MINE))}
    employer_routes = {k for k in found if k[1].startswith(MINE)}
    assert employer_routes == {
        ("POST", MINE),
        ("GET", MINE),
        ("GET", f"{MINE}/{{job_id}}"),
        ("PUT", f"{MINE}/{{job_id}}"),
        ("POST", f"{MINE}/{{job_id}}/publish"),
        ("POST", f"{MINE}/{{job_id}}/close"),
        ("GET", f"{MINE}/{{job_id}}/applications"),
    }
    assert all(
        found[k]["x-roles"] == ["employer"] and found[k]["x-requires-approval"] is True
        for k in employer_routes
    )
    assert found[("GET", "/api/jobs")]["x-roles"] == ["public"]
    assert found[("GET", "/api/jobs/{job_id}")]["x-roles"] == ["public"]
