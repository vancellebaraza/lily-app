"""An admin settles a payment held in needs_review: confirm (unlock) or reject (no unlock)."""

import asyncio
import uuid
from typing import Any

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncEngine

from app.config import get_settings
from app.integrations.payments.base import ProviderStatus
from app.jobs.payments import recheck_payment_job
from tests.actors import Actor, make_actor
from tests.payment_helpers import (
    candidate,
    count,
    employer,
    payment_row,
    request_id_of,
    start,
    status,
)
from tests.test_frontend_contract import detail
from tests.test_payment_safety_net import answer_with

LIST = "/api/admin/payments"
NOTE = "Checked the M-Pesa statement for the day."
FEE = get_settings().unlock_fee_kes


def url(pid: str) -> str:
    return f"/api/admin/payments/{pid}/resolve"


async def resolve(
    client: httpx.AsyncClient, who: Actor, pid: str, action: str = "confirm", note: str = NOTE
) -> httpx.Response:
    return await client.post(url(pid), json={"action": action, "note": note}, headers=who.headers())


async def held(
    client: httpx.AsyncClient,
    engine: AsyncEngine,
    monkeypatch: pytest.MonkeyPatch,
    receipt: str | None = "MOCKSHORT1",
    amount: int = 1,
    boss: Actor | None = None,
    cand: Actor | None = None,
) -> tuple[str, Actor, Actor]:
    """A payment the provider confirmed with the wrong amount: held for a person."""
    boss = boss or await employer(engine)
    cand = cand or await candidate(engine)
    pid = str((await start(client, boss, cand)).json()["payment_id"])
    answer_with(monkeypatch, ProviderStatus("succeeded", receipt=receipt, amount_kes=amount))
    await recheck_payment_job(uuid.UUID(pid))
    assert (await payment_row(engine, pid))["status"] == "needs_review"
    return pid, boss, cand


async def audit_rows(engine: AsyncEngine, pid: str) -> list[dict[str, Any]]:
    async with engine.connect() as conn:
        rows = await conn.execute(
            text(
                "SELECT * FROM audit_log WHERE target_type = 'payment' AND target_id = :i "
                "ORDER BY id"
            ),
            {"i": pid},
        )
        return [dict(r._mapping) for r in rows]


# ---- who may call it, and what they may send -----------------------------------------------------
async def test_only_an_admin_with_a_csrf_token_may_resolve(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    pid, boss, _ = await held(client, owner_engine, monkeypatch)
    body = {"action": "confirm", "note": NOTE}
    assert (await client.post(url(pid), json=body)).status_code == 401
    for who in (boss, await make_actor(owner_engine, "seeker"), await employer(owner_engine)):
        assert (await client.post(url(pid), json=body, headers=who.headers())).status_code == 403
    admin = await make_actor(owner_engine, "admin")
    no_csrf = await client.post(url(pid), json=body, headers=admin.headers(False))
    assert no_csrf.status_code == 403
    assert (await payment_row(owner_engine, pid))["status"] == "needs_review"  # nothing happened
    assert await audit_rows(owner_engine, pid) == []


@pytest.mark.parametrize(
    "body",
    [
        {"action": "confirm"},
        {"note": NOTE},
        {"action": "approve", "note": NOTE},
        {"action": "confirm", "note": "1234"},  # under 5 characters
        {"action": "confirm", "note": "     "},
        {"action": "confirm", "note": "x" * 501},
        {"action": "confirm", "note": NOTE, "amount_kes": 1},
        {"action": "confirm", "note": 12345},
    ],
)
async def test_a_bad_body_is_a_422_and_changes_nothing(
    client: httpx.AsyncClient,
    owner_engine: AsyncEngine,
    monkeypatch: pytest.MonkeyPatch,
    body: dict[str, Any],
) -> None:
    pid, _, _ = await held(client, owner_engine, monkeypatch)
    admin = await make_actor(owner_engine, "admin")
    r = await client.post(url(pid), json=body, headers=admin.headers())
    assert r.status_code == 422
    assert (await payment_row(owner_engine, pid))["resolution"] is None


async def test_the_note_may_be_5_to_500_characters(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    admin = await make_actor(owner_engine, "admin")
    pid, _, _ = await held(client, owner_engine, monkeypatch)
    assert (await resolve(client, admin, pid, "reject", "x" * 500)).status_code == 200
    pid2, _, _ = await held(client, owner_engine, monkeypatch, receipt="MOCKSHORT2")
    assert (await resolve(client, admin, pid2, "reject", "  12345  ")).status_code == 200
    assert (await payment_row(owner_engine, pid2))["resolution_note"] == "12345"


async def test_an_unknown_payment_is_404(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    admin = await make_actor(owner_engine, "admin")
    assert (await resolve(client, admin, str(uuid.uuid4()))).status_code == 404


# ---- confirm -------------------------------------------------------------------------------------
async def test_confirm_unlocks_through_the_normal_fulfil_path(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    admin = await make_actor(owner_engine, "admin")
    pid, boss, cand = await held(client, owner_engine, monkeypatch, amount=FEE - 100)
    assert (await detail(client, boss, cand))["unlock_status"] == "under_review"
    r = await resolve(client, admin, pid)
    assert r.status_code == 200, r.text
    item = r.json()
    assert item["status"] == "succeeded" and item["resolution"] == "confirmed"
    assert item["resolution_note"] == NOTE and item["resolved_by"] == str(admin.user_id)
    assert item["resolved_by_name"] and item["resolved_at"] and not item["money_may_need_returning"]
    assert item["mpesa_receipt"] == "MOCKSHORT1" and item["reported_amount_kes"] == FEE - 100
    assert item["amount_kes"] == FEE  # what we asked for stays what we asked for
    assert item["phone"].startswith("*********") and len(item["phone"]) == 12

    row = await payment_row(owner_engine, pid)
    assert row["status"] == "paid" and row["paid_at"] is not None
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 1
    seen = await detail(client, boss, cand)
    assert seen["unlock_status"] == "unlocked" and seen["unlocked"] is True
    contact = await client.get(
        f"/api/candidates/{cand.user_id}/contact", headers=boss.headers(False)
    )
    assert contact.status_code == 200
    assert (await status(client, boss, pid)).json()["status"] == "succeeded"
    assert (await status(client, boss, pid)).json()["unlocked"] is True
    assert (
        await count(
            owner_engine,
            "SELECT count(*) FROM notifications WHERE user_id = :u AND type = 'payment_paid'",
            u=boss.user_id,
        )
        == 1
    )
    again = await start(client, boss, cand)  # nothing more to buy
    assert again.status_code == 409 and again.json()["error"]["code"] == "already_unlocked"


async def test_confirm_writes_one_audit_row(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    admin = await make_actor(owner_engine, "admin")
    pid, boss, _ = await held(client, owner_engine, monkeypatch)
    await resolve(client, admin, pid)
    [row] = await audit_rows(owner_engine, pid)
    assert row["action"] == "payment.confirm" and row["actor_id"] == admin.user_id
    meta = row["meta"]
    assert meta["note"] == NOTE and meta["review_reason"] == "amount_mismatch"
    assert meta["expected_amount_kes"] == FEE and meta["reported_amount_kes"] == 1
    assert meta["employer_id"] == str(boss.user_id)


async def test_confirm_without_a_usable_receipt_is_refused(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    admin = await make_actor(owner_engine, "admin")
    for receipt in (None, "bad receipt!"):
        pid, _, _ = await held(client, owner_engine, monkeypatch, receipt=receipt, amount=FEE)
        r = await resolve(client, admin, pid)
        assert r.status_code == 409 and r.json()["error"]["code"] == "payment_receipt_unusable"
        row = await payment_row(owner_engine, pid)
        assert row["status"] == "needs_review" and row["resolution"] is None
        assert await audit_rows(owner_engine, pid) == []
        assert (await resolve(client, admin, pid, "reject")).status_code == 200  # the way out
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 0


async def test_confirm_cannot_reuse_a_receipt_that_already_paid(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    admin = await make_actor(owner_engine, "admin")
    first, _, _ = await held(client, owner_engine, monkeypatch, receipt="SAMERECEIPT1")
    assert (await resolve(client, admin, first)).status_code == 200
    second, boss, cand = await held(client, owner_engine, monkeypatch, receipt="SAMERECEIPT1")
    r = await resolve(client, admin, second)
    assert r.status_code == 409 and r.json()["error"]["code"] == "payment_receipt_unusable"
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 1
    assert (await detail(client, boss, cand))["unlock_status"] == "under_review"


# ---- reject --------------------------------------------------------------------------------------
async def test_reject_gives_no_unlock_and_flags_the_money(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    admin = await make_actor(owner_engine, "admin")
    pid, boss, cand = await held(client, owner_engine, monkeypatch)
    r = await resolve(client, admin, pid, "reject", "Wrong amount, send the money back.")
    assert r.status_code == 200, r.text
    item = r.json()
    assert item["status"] == "failed" and item["failure_reason"] == "rejected_by_admin"
    assert item["resolution"] == "rejected" and item["money_may_need_returning"] is True
    assert item["resolution_note"] == "Wrong amount, send the money back."
    assert item["resolved_by"] == str(admin.user_id) and item["resolved_at"]
    assert item["reported_amount_kes"] == 1 and item["mpesa_receipt"] is None

    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 0
    assert (await detail(client, boss, cand))["unlock_status"] == "locked"
    contact = await client.get(
        f"/api/candidates/{cand.user_id}/contact", headers=boss.headers(False)
    )
    assert contact.status_code == 403
    seen = (await status(client, boss, pid)).json()
    assert seen["status"] == "failed" and seen["unlocked"] is False
    [row] = await audit_rows(owner_engine, pid)
    assert row["action"] == "payment.reject" and row["actor_id"] == admin.user_id
    assert row["meta"]["note"] == "Wrong amount, send the money back."


async def test_a_rejected_payment_never_unlocks_later(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    admin = await make_actor(owner_engine, "admin")
    pid, _, _ = await held(client, owner_engine, monkeypatch)
    await resolve(client, admin, pid, "reject")
    answer_with(monkeypatch, ProviderStatus("succeeded", receipt="MOCKOK1234", amount_kes=FEE))
    assert await recheck_payment_job(uuid.UUID(pid)) == "failed"  # not even asked again
    request_id = await request_id_of(owner_engine, pid)
    async with owner_engine.begin() as conn:
        result = (
            await conn.execute(text("SELECT fulfil_payment(:c, 'MOCKOK1234')"), {"c": request_id})
        ).scalar_one()
    assert result == "failed"
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 0


async def test_a_rejected_payment_no_longer_blocks_a_new_attempt(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    admin = await make_actor(owner_engine, "admin")
    pid, boss, cand = await held(client, owner_engine, monkeypatch)
    blocked = await start(client, boss, cand)
    assert blocked.status_code == 409 and blocked.json()["error"]["code"] == "payment_under_review"
    await resolve(client, admin, pid, "reject")
    fresh = await start(client, boss, cand)
    assert fresh.status_code == 201, fresh.text
    assert fresh.json()["payment_id"] != pid
    assert (await detail(client, boss, cand))["unlock_status"] == "pending"
    # and the new payment can be paid normally
    new_id = fresh.json()["payment_id"]
    answer_with(monkeypatch, ProviderStatus("succeeded", receipt="MOCKOK1234", amount_kes=FEE))
    await recheck_payment_job(uuid.UUID(new_id))
    assert (await detail(client, boss, cand))["unlock_status"] == "unlocked"


# ---- the rules -----------------------------------------------------------------------------------
async def test_repeating_the_same_action_changes_nothing(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    admin, other = await make_actor(owner_engine, "admin"), await make_actor(owner_engine, "admin")
    pid, _, _ = await held(client, owner_engine, monkeypatch)
    first = await resolve(client, admin, pid)
    second = await resolve(client, other, pid, "confirm", "A different note, second admin.")
    third = await resolve(client, admin, pid)
    assert first.status_code == second.status_code == third.status_code == 200
    assert first.json() == second.json() == third.json()  # the first decision stands
    assert (
        second.json()["resolved_by"] == str(admin.user_id)
        and second.json()["resolution_note"] == NOTE
    )
    assert len(await audit_rows(owner_engine, pid)) == 1
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 1
    assert (
        await count(owner_engine, "SELECT count(*) FROM notifications WHERE type = 'payment_paid'")
        == 1
    )


@pytest.mark.parametrize(("first", "second"), [("confirm", "reject"), ("reject", "confirm")])
async def test_the_opposite_action_after_a_resolve_is_409(
    client: httpx.AsyncClient,
    owner_engine: AsyncEngine,
    monkeypatch: pytest.MonkeyPatch,
    first: str,
    second: str,
) -> None:
    admin = await make_actor(owner_engine, "admin")
    pid, _, _ = await held(client, owner_engine, monkeypatch)
    assert (await resolve(client, admin, pid, first)).status_code == 200
    before = await payment_row(owner_engine, pid)
    r = await resolve(client, admin, pid, second)
    assert r.status_code == 409 and r.json()["error"]["code"] == "payment_already_resolved"
    assert await payment_row(owner_engine, pid) == before
    assert len(await audit_rows(owner_engine, pid)) == 1
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == (first == "confirm")


async def test_only_a_held_payment_can_be_resolved(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    admin = await make_actor(owner_engine, "admin")
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    pending = str((await start(client, boss, cand)).json()["payment_id"])
    r = await resolve(client, admin, pending)
    assert r.status_code == 409 and r.json()["error"]["code"] == "payment_not_under_review"
    for state in ("failed", "expired", "paid"):
        async with owner_engine.begin() as conn:
            if state == "paid":
                await conn.execute(text("SELECT set_config('lily.fulfilling', 'on', true)"))
            await conn.execute(
                text(
                    "UPDATE payments SET status = :s, mpesa_receipt = "
                    "CASE WHEN :s = 'paid' THEN 'PAIDRECEIPT1' END, paid_at = "
                    "CASE WHEN :s = 'paid' THEN now() END WHERE id = :i"
                ),
                {"s": state, "i": uuid.UUID(pending)},
            )
        r = await resolve(client, admin, pending, "reject")
        assert r.status_code == 409 and r.json()["error"]["code"] == "payment_not_under_review"
        assert (await payment_row(owner_engine, pending))["resolution"] is None
    assert await audit_rows(owner_engine, pending) == []


# ---- at the same time ----------------------------------------------------------------------------
async def test_a_double_click_resolves_once(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    admin = await make_actor(owner_engine, "admin")
    pid, _, _ = await held(client, owner_engine, monkeypatch)
    results = await asyncio.gather(*[resolve(client, admin, pid) for _ in range(4)])
    assert [r.status_code for r in results] == [200] * 4
    assert len({r.text for r in results}) == 1
    assert len(await audit_rows(owner_engine, pid)) == 1
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 1
    assert (
        await count(owner_engine, "SELECT count(*) FROM notifications WHERE type = 'payment_paid'")
        == 1
    )


async def test_two_admins_with_opposite_answers_cannot_both_win(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    for round_ in range(3):
        a, b = await make_actor(owner_engine, "admin"), await make_actor(owner_engine, "admin")
        pid, _, _ = await held(client, owner_engine, monkeypatch, receipt=f"RACERECEIPT{round_}")
        ra, rb = await asyncio.gather(
            resolve(client, a, pid, "confirm", "Admin A confirms."),
            resolve(client, b, pid, "reject", "Admin B rejects."),
        )
        assert sorted([ra.status_code, rb.status_code]) == [200, 409]
        loser = ra if ra.status_code == 409 else rb
        assert loser.json()["error"]["code"] == "payment_already_resolved"
        winner = "confirm" if ra.status_code == 200 else "reject"
        row = await payment_row(owner_engine, pid)
        assert row["resolution"] == ("confirmed" if winner == "confirm" else "rejected")
        assert row["status"] == ("paid" if winner == "confirm" else "failed")
        assert row["resolved_by"] == (a.user_id if winner == "confirm" else b.user_id)
        [audit] = await audit_rows(owner_engine, pid)
        assert audit["action"] == f"payment.{winner}"
        unlocked = await count(
            owner_engine, "SELECT count(*) FROM unlocks WHERE payment_id = :p", p=uuid.UUID(pid)
        )
        assert unlocked == (winner == "confirm")


async def test_two_admins_with_the_same_answer_both_get_200_and_one_unlock(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    a, b = await make_actor(owner_engine, "admin"), await make_actor(owner_engine, "admin")
    pid, _, _ = await held(client, owner_engine, monkeypatch)
    ra, rb = await asyncio.gather(resolve(client, a, pid), resolve(client, b, pid))
    assert ra.status_code == rb.status_code == 200
    assert len(await audit_rows(owner_engine, pid)) == 1
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 1


# ---- what the admin sees and what the database holds ------------------------------------------------
async def test_the_admin_list_shows_the_resolution_who_and_the_note(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    admin = await make_actor(owner_engine, "admin")
    confirmed, _, _ = await held(client, owner_engine, monkeypatch, receipt="LISTRECEIPT1")
    rejected, _, _ = await held(client, owner_engine, monkeypatch, receipt="LISTRECEIPT2")
    waiting, _, _ = await held(client, owner_engine, monkeypatch, receipt="LISTRECEIPT3")
    await resolve(client, admin, confirmed, "confirm", "Seen on the statement.")
    await resolve(client, admin, rejected, "reject", "Not on the statement.")
    page = (await client.get(LIST, headers=admin.headers(False))).json()
    items = {i["id"]: i for i in page["items"]}
    assert page["needs_review_count"] == 1  # only the one still waiting
    assert (
        items[confirmed]["resolution"] == "confirmed" and items[confirmed]["status"] == "succeeded"
    )
    assert items[confirmed]["resolution_note"] == "Seen on the statement."
    assert items[rejected]["resolution"] == "rejected" and items[rejected]["status"] == "failed"
    assert items[rejected]["money_may_need_returning"] is True
    assert items[rejected]["resolved_by"] == str(admin.user_id)
    assert items[rejected]["resolved_by_name"]
    assert items[waiting]["resolution"] is None and items[waiting]["resolved_by_name"] is None
    assert items[waiting]["money_may_need_returning"] is False
    for item in items.values():
        assert item["phone"].startswith("*********") and "7123" not in item["phone"]
    waiting_only = (
        await client.get(LIST, params={"status": "needs_review"}, headers=admin.headers(False))
    ).json()
    assert [i["id"] for i in waiting_only["items"]] == [waiting]


async def test_the_database_keeps_the_resolution_fields_together(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    pid, _, _ = await held(client, owner_engine, monkeypatch)
    admin = await make_actor(owner_engine, "admin")
    bad_updates = [
        "SET resolution = 'confirmed'",  # nobody, no time, no note
        "SET resolution = 'maybe', resolved_by = :a, resolved_at = now(), resolution_note = 'abcde'",
        "SET resolution = 'rejected', resolved_by = :a, resolved_at = now(), resolution_note = 'abc'",
    ]
    for change in bad_updates:
        with pytest.raises(DBAPIError):
            async with owner_engine.begin() as conn:
                await conn.execute(
                    text(f"UPDATE payments {change} WHERE id = :i"),  # noqa: S608
                    {"i": uuid.UUID(pid), "a": admin.user_id},
                )
    assert (await payment_row(owner_engine, pid))["resolution"] is None


async def test_an_unconfirmed_held_payment_still_cannot_be_fulfilled(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    pid, _, _ = await held(client, owner_engine, monkeypatch)
    request_id = await request_id_of(owner_engine, pid)
    async with owner_engine.begin() as conn:
        result = (
            await conn.execute(text("SELECT fulfil_payment(:c, 'MOCKSHORT1')"), {"c": request_id})
        ).scalar_one()
    assert result == "needs_review"
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 0
