import uuid
from datetime import UTC, datetime, timedelta
from typing import Annotated, Any

import httpx
import pytest
from fastapi import Depends, FastAPI
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from app.access import employer_approved
from app.errors import install_error_handlers
from app.principal import Principal
from app.route_check import LilyRouter
from tests.actors import Actor, make_actor

LIST = "/api/admin/approvals"
BASE = datetime(2026, 1, 1, tzinfo=UTC)


def approve_url(user_id: uuid.UUID | str) -> str:
    return f"{LIST}/{user_id}/approve"


def reject_url(user_id: uuid.UUID | str) -> str:
    return f"{LIST}/{user_id}/reject"


async def admin(engine: AsyncEngine) -> Actor:
    return await make_actor(engine, "admin")


async def employer(
    engine: AsyncEngine, approval: str = "pending", minutes: int = 0, company: str = ""
) -> Actor:
    """An employer whose signup time is BASE + minutes."""
    actor = await make_actor(engine, "employer", approval=approval)
    async with engine.begin() as conn:
        await conn.execute(
            text("UPDATE users SET created_at = :t, full_name = :n WHERE id = :u"),
            {"t": BASE + timedelta(minutes=minutes), "n": f"Owner {minutes}", "u": actor.user_id},
        )
        if company:
            await conn.execute(
                text("UPDATE employer_profiles SET company_name = :c WHERE user_id = :u"),
                {"c": company, "u": actor.user_id},
            )
    return actor


async def audit_rows(engine: AsyncEngine) -> list[Any]:
    async with engine.connect() as conn:
        return list(
            (
                await conn.execute(
                    text(
                        "SELECT actor_id, action, target_type, target_id, meta "
                        "FROM audit_log ORDER BY id"
                    )
                )
            ).all()
        )


async def user_row(engine: AsyncEngine, user_id: uuid.UUID) -> Any:
    async with engine.connect() as conn:
        return (
            await conn.execute(
                text(
                    "SELECT approval_status, approval_reason, approval_decided_by, "
                    "approval_decided_at FROM users WHERE id = :u"
                ),
                {"u": user_id},
            )
        ).one()


# --- list --------------------------------------------------------------------------------


async def test_default_list_is_pending_with_the_documented_fields(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await admin(owner_engine)
    waiting = await employer(owner_engine, "pending", 1, company="Acme")
    await employer(owner_engine, "approved", 2)
    await employer(owner_engine, "rejected", 3)
    await make_actor(owner_engine, "seeker")

    r = await client.get(LIST, headers=boss.headers())
    assert r.status_code == 200
    body = r.json()
    assert body["next_cursor"] is None and len(body["items"]) == 1
    item = body["items"][0]
    assert set(item) == {
        "user_id", "full_name", "email", "phone", "status", "company",
        "created_at", "decided_at", "reason",
    }  # fmt: skip
    assert item["user_id"] == str(waiting.user_id)
    assert item["status"] == "pending" and item["full_name"] == "Owner 1"
    assert item["email"].endswith("@example.com") and item["phone"] == "254700000001"
    assert item["company"] == {
        "company_name": "Acme",
        "industry": "",
        "size": "",
        "location": "",
        "website": "",
        "description": "",
    }
    assert item["decided_at"] is None and item["reason"] is None
    assert item["created_at"].startswith("2026-01-01T00:01:00")


async def test_employer_without_a_profile_row_is_listed_with_blank_company(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, emp = await admin(owner_engine), await employer(owner_engine)
    async with owner_engine.begin() as conn:
        await conn.execute(
            text("DELETE FROM employer_profiles WHERE user_id = :u"), {"u": emp.user_id}
        )
    item = (await client.get(LIST, headers=boss.headers())).json()["items"][0]
    assert item["company"]["company_name"] == ""


@pytest.mark.parametrize("status", ["pending", "approved", "rejected"])
async def test_status_filter(
    status: str, client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await admin(owner_engine)
    ids = {
        s: (await employer(owner_engine, s, i)).user_id
        for i, s in enumerate(["pending", "approved", "rejected"])
    }
    r = await client.get(LIST, params={"status": status}, headers=boss.headers())
    assert [i["user_id"] for i in r.json()["items"]] == [str(ids[status])]
    assert r.json()["items"][0]["status"] == status


async def test_bad_status_limit_and_cursor_are_422(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    h = (await admin(owner_engine)).headers()
    for params in (
        {"status": "maybe"},
        {"limit": 0},
        {"limit": 101},
        {"cursor": "not-a-cursor"},
        {"cursor": "bm9wZXxub3Bl"},  # "nope|nope"
    ):
        r = await client.get(LIST, params=params, headers=h)
        assert r.status_code == 422, params
        assert r.json()["error"]["code"] == "validation_error"


async def test_keyset_paging_walks_every_item_once_in_order(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await admin(owner_engine)
    # Five employers, two of them with exactly the same signup time (the id breaks the tie).
    for m in (5, 1, 3, 3, 2):
        await employer(owner_engine, "pending", m)
    async with owner_engine.connect() as conn:
        rows = (
            await conn.execute(
                text("SELECT id FROM users WHERE role='employer' ORDER BY created_at, id")
            )
        ).all()
    want = [str(r[0]) for r in rows]

    seen: list[str] = []
    cursor: str | None = None
    pages = 0
    while True:
        params: dict[str, Any] = {"limit": 2}
        if cursor:
            params["cursor"] = cursor
        body = (await client.get(LIST, params=params, headers=boss.headers())).json()
        seen += [i["user_id"] for i in body["items"]]
        pages += 1
        cursor = body["next_cursor"]
        if cursor is None:
            break
        assert len(body["items"]) == 2
    assert seen == want and pages == 3


async def test_decided_lists_are_newest_decision_first_and_page_correctly(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await admin(owner_engine)
    # Signup order a, b, c, d; decision times are in a different order, with a tie (c, d).
    people = [await employer(owner_engine, "pending", m) for m in (1, 2, 3, 4)]
    when = [3, 1, 2, 2]  # minutes after BASE
    for who, m in zip(people, when, strict=True):
        await client.post(approve_url(who.user_id), headers=boss.headers())
        async with owner_engine.begin() as conn:
            await conn.execute(
                text("UPDATE users SET approval_decided_at = :t WHERE id = :u"),
                {"t": BASE + timedelta(minutes=m), "u": who.user_id},
            )
    async with owner_engine.connect() as conn:
        want = [
            str(r[0])
            for r in await conn.execute(
                text(
                    "SELECT id FROM users WHERE approval_status='approved' "
                    "ORDER BY approval_decided_at DESC, id DESC"
                )
            )
        ]
    assert want[0] == str(people[0].user_id) and want[-1] == str(people[1].user_id)
    seen: list[str] = []
    cursor: str | None = None
    while True:
        params: dict[str, Any] = {"status": "approved", "limit": 3}
        if cursor:
            params["cursor"] = cursor
        body = (await client.get(LIST, params=params, headers=boss.headers())).json()
        seen += [i["user_id"] for i in body["items"]]
        cursor = body["next_cursor"]
        if cursor is None:
            break
    assert seen == want
    # rejected uses the same order
    await client.post(reject_url(people[0].user_id), json={"reason": "r"}, headers=boss.headers())
    later = (await client.get(LIST, params={"status": "rejected"}, headers=boss.headers())).json()
    assert [i["user_id"] for i in later["items"]] == [str(people[0].user_id)]


async def test_pending_stays_oldest_first(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await admin(owner_engine)
    late = await employer(owner_engine, "pending", 9)
    early = await employer(owner_engine, "pending", 1)
    items = (await client.get(LIST, headers=boss.headers())).json()["items"]
    assert [i["user_id"] for i in items] == [str(early.user_id), str(late.user_id)]


async def test_paging_is_stable_when_a_decision_happens_between_pages(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await admin(owner_engine)
    first, second, third = [await employer(owner_engine, "pending", m) for m in (1, 2, 3)]
    page1 = (await client.get(LIST, params={"limit": 1}, headers=boss.headers())).json()
    assert page1["items"][0]["user_id"] == str(first.user_id)
    await client.post(approve_url(first.user_id), json={}, headers=boss.headers())
    page2 = (
        await client.get(
            LIST, params={"limit": 5, "cursor": page1["next_cursor"]}, headers=boss.headers()
        )
    ).json()
    assert [i["user_id"] for i in page2["items"]] == [str(second.user_id), str(third.user_id)]


async def test_exact_page_size_has_no_next_cursor(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await admin(owner_engine)
    for m in (1, 2):
        await employer(owner_engine, "pending", m)
    body = (await client.get(LIST, params={"limit": 2}, headers=boss.headers())).json()
    assert len(body["items"]) == 2 and body["next_cursor"] is None


# --- approve and reject -----------------------------------------------------------------


async def test_approve_without_a_body(client: httpx.AsyncClient, owner_engine: AsyncEngine) -> None:
    boss, emp = await admin(owner_engine), await employer(owner_engine, company="Acme")
    r = await client.post(approve_url(emp.user_id), headers=boss.headers())
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "approved" and body["reason"] is None
    assert body["decided_at"] is not None and body["company"]["company_name"] == "Acme"
    row = await user_row(owner_engine, emp.user_id)
    assert row.approval_status == "approved" and row.approval_reason is None
    assert row.approval_decided_by == boss.user_id and row.approval_decided_at is not None


async def test_approve_with_a_reason_and_it_shows_in_the_list(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, emp = await admin(owner_engine), await employer(owner_engine)
    r = await client.post(
        approve_url(emp.user_id), json={"reason": "  Documents checked  "}, headers=boss.headers()
    )
    assert r.status_code == 200 and r.json()["reason"] == "Documents checked"
    listed = (await client.get(LIST, params={"status": "approved"}, headers=boss.headers())).json()
    assert listed["items"][0]["reason"] == "Documents checked"
    assert listed["items"][0]["decided_at"] is not None


async def test_reject_with_a_reason(client: httpx.AsyncClient, owner_engine: AsyncEngine) -> None:
    boss, emp = await admin(owner_engine), await employer(owner_engine)
    r = await client.post(
        reject_url(emp.user_id), json={"reason": "No licence"}, headers=boss.headers()
    )
    assert r.status_code == 200
    assert r.json()["status"] == "rejected" and r.json()["reason"] == "No licence"
    row = await user_row(owner_engine, emp.user_id)
    assert (row.approval_status, row.approval_reason) == ("rejected", "No licence")
    assert row.approval_decided_by == boss.user_id


@pytest.mark.parametrize(
    "body", [None, {}, {"reason": ""}, {"reason": "   "}, {"reason": "x" * 501}, {"reason": 5}]
)
async def test_reject_needs_a_reason_of_1_to_500_characters(
    body: Any, client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, emp = await admin(owner_engine), await employer(owner_engine)
    r = await client.post(reject_url(emp.user_id), json=body, headers=boss.headers())
    assert r.status_code == 422 and r.json()["error"]["code"] == "validation_error"
    assert (await user_row(owner_engine, emp.user_id)).approval_status == "pending"
    assert await audit_rows(owner_engine) == []


async def test_reason_length_limits_at_the_edge(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await admin(owner_engine)
    a = await employer(owner_engine)
    b = await employer(owner_engine)
    c = await employer(owner_engine)
    assert (
        await client.post(reject_url(a.user_id), json={"reason": "x"}, headers=boss.headers())
    ).status_code == 200
    assert (
        await client.post(reject_url(b.user_id), json={"reason": "x" * 500}, headers=boss.headers())
    ).status_code == 200
    r = await client.post(
        approve_url(c.user_id), json={"reason": "x" * 501}, headers=boss.headers()
    )
    assert r.status_code == 422


async def test_unknown_body_fields_are_rejected(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, emp = await admin(owner_engine), await employer(owner_engine)
    r = await client.post(
        approve_url(emp.user_id), json={"status": "approved"}, headers=boss.headers()
    )
    assert r.status_code == 422
    r = await client.post(
        reject_url(emp.user_id), json={"reason": "no", "role": "admin"}, headers=boss.headers()
    )
    assert r.status_code == 422


async def test_deciding_to_the_same_status_is_409_and_changes_nothing(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await admin(owner_engine)
    pending = await employer(owner_engine, "pending")
    approved = await employer(owner_engine, "approved")
    rejected = await employer(owner_engine, "rejected")
    for url, who in ((approve_url, approved), (reject_url, rejected)):
        r = await client.post(url(who.user_id), json={"reason": "again"}, headers=boss.headers())
        assert r.status_code == 409 and r.json()["error"]["code"] == "conflict"
        assert (await user_row(owner_engine, who.user_id)).approval_reason is None
    assert await audit_rows(owner_engine) == []
    # a first decision, then the same one again
    assert (
        await client.post(approve_url(pending.user_id), headers=boss.headers())
    ).status_code == 200
    assert (
        await client.post(approve_url(pending.user_id), headers=boss.headers())
    ).status_code == 409
    assert len(await audit_rows(owner_engine)) == 1


async def test_a_decision_can_be_changed_both_ways(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, emp = await admin(owner_engine), await employer(owner_engine)
    r = await client.post(
        reject_url(emp.user_id), json={"reason": "Missing docs"}, headers=boss.headers()
    )
    assert r.status_code == 200
    r = await client.post(approve_url(emp.user_id), headers=boss.headers())
    assert r.status_code == 200 and r.json()["status"] == "approved"
    assert r.json()["reason"] is None  # the old rejection reason does not stick to an approval
    r = await client.post(
        reject_url(emp.user_id), json={"reason": "Fraud report"}, headers=boss.headers()
    )
    assert r.status_code == 200 and r.json()["reason"] == "Fraud report"
    actions = [(a.action, a.meta["previous_status"]) for a in await audit_rows(owner_engine)]
    assert actions == [
        ("approval.reject", "pending"),
        ("approval.approve", "rejected"),
        ("approval.reject", "approved"),
    ]


async def test_not_found_for_missing_users_non_employers_and_bad_ids(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await admin(owner_engine)
    seeker = await make_actor(owner_engine, "seeker")
    other_admin = await admin(owner_engine)
    for target in (uuid.uuid4(), seeker.user_id, other_admin.user_id, boss.user_id):
        for url, body in ((approve_url, {}), (reject_url, {"reason": "no"})):
            r = await client.post(url(target), json=body, headers=boss.headers())
            assert r.status_code == 404 and r.json()["error"]["code"] == "not_found", target
    r = await client.post(approve_url("not-a-uuid"), json={}, headers=boss.headers())
    assert r.status_code == 422
    assert await audit_rows(owner_engine) == []


async def test_audit_row_is_written_with_the_decision(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await admin(owner_engine)
    a, b = await employer(owner_engine), await employer(owner_engine)
    await client.post(approve_url(a.user_id), json={"reason": "ok"}, headers=boss.headers())
    await client.post(reject_url(b.user_id), json={"reason": "no"}, headers=boss.headers())
    rows = await audit_rows(owner_engine)
    assert [(r.actor_id, r.action, r.target_type, r.target_id) for r in rows] == [
        (boss.user_id, "approval.approve", "user", str(a.user_id)),
        (boss.user_id, "approval.reject", "user", str(b.user_id)),
    ]
    assert rows[0].meta == {"previous_status": "pending", "reason": "ok"}
    assert rows[1].meta == {"previous_status": "pending", "reason": "no"}


async def test_decision_and_audit_row_are_one_transaction(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    """If the audit insert fails, the status change must roll back with it."""
    boss, emp = await admin(owner_engine), await employer(owner_engine)
    async with owner_engine.begin() as conn:
        await conn.execute(
            text("ALTER TABLE audit_log ADD CONSTRAINT no_audit CHECK (action = 'never')")
        )
    try:
        from app.main import app

        transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
            r = await c.post(approve_url(emp.user_id), headers=boss.headers())
        assert r.status_code == 500
    finally:
        async with owner_engine.begin() as conn:
            await conn.execute(text("ALTER TABLE audit_log DROP CONSTRAINT no_audit"))
    assert (await user_row(owner_engine, emp.user_id)).approval_status == "pending"
    assert await audit_rows(owner_engine) == []


# --- who may call -----------------------------------------------------------------------


async def test_non_admins_get_403_and_nothing_changes(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    emp = await employer(owner_engine)
    callers = [
        await make_actor(owner_engine, "seeker"),
        await make_actor(owner_engine, "employer", approval="pending"),
        await make_actor(owner_engine, "employer", approval="approved"),
        emp,  # an employer cannot approve itself
    ]
    for who in callers:
        for r in (
            await client.get(LIST, headers=who.headers()),
            await client.post(approve_url(emp.user_id), json={}, headers=who.headers()),
            await client.post(reject_url(emp.user_id), json={"reason": "x"}, headers=who.headers()),
        ):
            assert r.status_code == 403 and r.json()["error"]["code"] == "forbidden"
    assert (await user_row(owner_engine, emp.user_id)).approval_status == "pending"
    assert await audit_rows(owner_engine) == []


async def test_anonymous_gets_401(client: httpx.AsyncClient) -> None:
    some = uuid.uuid4()
    for r in (
        await client.get(LIST),
        await client.post(approve_url(some), json={}),
        await client.post(reject_url(some), json={"reason": "x"}),
    ):
        assert r.status_code == 401 and r.json()["error"]["code"] == "unauthenticated"


async def test_decisions_need_csrf(client: httpx.AsyncClient, owner_engine: AsyncEngine) -> None:
    boss, emp = await admin(owner_engine), await employer(owner_engine)
    h = boss.headers(write=False)
    for r in (
        await client.post(approve_url(emp.user_id), json={}, headers=h),
        await client.post(reject_url(emp.user_id), json={"reason": "x"}, headers=h),
        await client.post(
            approve_url(emp.user_id), json={}, headers={**h, "X-CSRF-Token": "wrong"}
        ),
    ):
        assert r.status_code == 403
    assert (await user_row(owner_engine, emp.user_id)).approval_status == "pending"
    assert (await client.get(LIST, headers=h)).status_code == 200  # GET needs no token


def test_matrix_lists_the_approval_routes_as_admin_only() -> None:
    from tests.test_role_matrix import operations

    found = {(m, p): op for m, p, op in operations() if p.startswith("/api/admin/approvals")}
    assert set(found) == {
        ("GET", "/api/admin/approvals"),
        ("POST", "/api/admin/approvals/{user_id}/approve"),
        ("POST", "/api/admin/approvals/{user_id}/reject"),
    }
    # A superadmin may read the queue and decide, like an admin.
    assert all(op["x-roles"] == ["admin", "superadmin"] for op in found.values())


# --- the decision actually changes what the employer may do -----------------------------


@pytest.fixture
async def guarded_client() -> Any:
    """A throwaway app with one route behind employer_approved. It is not part of the real app."""
    probe = FastAPI()
    router = LilyRouter()

    @router.get("/api/probe")
    async def probe_route(me: Annotated[Principal, Depends(employer_approved)]) -> dict[str, str]:
        return {"ok": str(me.user_id)}

    install_error_handlers(probe)
    probe.include_router(router)
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=probe), base_url="http://probe"
    ) as c:
        yield c


async def test_decisions_flip_the_approved_employer_check(
    client: httpx.AsyncClient, guarded_client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, emp = await admin(owner_engine), await employer(owner_engine)

    async def probe() -> tuple[int, str | None]:
        r = await guarded_client.get("/api/probe", headers=emp.headers(write=False))
        return r.status_code, None if r.status_code == 200 else r.json()["error"]["code"]

    assert await probe() == (403, "not_approved")  # pending
    await client.post(approve_url(emp.user_id), headers=boss.headers())
    assert await probe() == (200, None)  # approved, same session, no re-login needed
    await client.post(reject_url(emp.user_id), json={"reason": "Fraud"}, headers=boss.headers())
    assert await probe() == (403, "not_approved")  # rejected
    await client.post(approve_url(emp.user_id), headers=boss.headers())
    assert await probe() == (200, None)


async def test_probe_route_is_not_in_the_real_app() -> None:
    from app.main import app

    assert "/api/probe" not in app.openapi()["paths"]
