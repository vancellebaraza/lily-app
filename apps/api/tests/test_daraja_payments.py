"""Whole payments with the real DarajaProvider over a mocked HTTP layer: the route, the callback,
the queued job, the sweep and the database. One test or more for every result."""

import asyncio
import json
import uuid
from typing import Any

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from app.config import get_settings
from app.integrations.payments import get_payment_provider
from app.integrations.payments.daraja import DarajaProvider
from app.jobs.payments import expire_stale_job, sweep_pending_job
from app.main import app
from tests.actors import Actor, make_actor
from tests.daraja_helpers import FakeDaraja, callback_body, make_provider
from tests.payment_helpers import (
    QUEUED_RECONCILES,
    backdate,
    callback_url,
    candidate,
    count,
    employer,
    payment_row,
    request_id_of,
    run_queued_jobs,
    start,
    status,
)

FEE = get_settings().unlock_fee_kes


class Daraja:
    def __init__(self, fake: FakeDaraja, provider: DarajaProvider) -> None:
        self.fake = fake
        self.provider = provider


@pytest.fixture
def daraja(monkeypatch: pytest.MonkeyPatch) -> Any:
    """The app, its jobs and its routes all use a DarajaProvider talking to the fake."""
    fake = FakeDaraja()
    provider = make_provider(fake)
    app.dependency_overrides[get_payment_provider] = lambda: provider
    monkeypatch.setattr("app.jobs.payments.get_payment_provider", lambda: provider)
    yield Daraja(fake, provider)
    app.dependency_overrides.pop(get_payment_provider, None)


async def started(client: httpx.AsyncClient, engine: AsyncEngine) -> tuple[str, str, Actor, Actor]:
    boss, cand = await employer(engine), await candidate(engine)
    r = await start(client, boss, cand)
    assert r.status_code == 201, r.text
    pid = str(r.json()["payment_id"])
    return pid, await request_id_of(engine, pid), boss, cand


async def deliver(client: httpx.AsyncClient, rid: str, **over: Any) -> list[str]:
    over.setdefault("amount", FEE)
    r = await client.post(callback_url(), content=callback_body(rid, **over))
    assert r.status_code == 200 and r.json() == {"status": "ok"}
    return await run_queued_jobs()


async def unlock_status(client: httpx.AsyncClient, who: Actor, cand: Actor) -> str:
    r = await client.get(f"/api/candidates/{cand.user_id}", headers=who.headers(False))
    return str(r.json()["unlock_status"])


async def nothing_unlocked(engine: AsyncEngine) -> None:
    assert await count(engine, "SELECT count(*) FROM unlocks") == 0
    assert await count(engine, "SELECT count(*) FROM payments WHERE status = 'paid'") == 0


async def held(engine: AsyncEngine, pid: str, reason: str) -> dict[str, Any]:
    row = await payment_row(engine, pid)
    assert (row["status"], row["review_reason"]) == ("needs_review", reason)
    assert row["mpesa_receipt"] is None
    await nothing_unlocked(engine)
    return row


# --- success --------------------------------------------------------------------------------


async def test_query_success_and_a_matching_callback_unlock_once(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, daraja: Daraja
) -> None:
    pid, rid, boss, _ = await started(client, owner_engine)
    assert await deliver(client, rid) == ["fulfilled"]
    row = await payment_row(owner_engine, pid)
    assert row["status"] == "paid" and row["mpesa_receipt"] == "SFT1234ABC"
    assert (await status(client, boss, pid)).json()["unlocked"] is True
    assert len(daraja.fake.push_bodies) == 1 and len(daraja.fake.query_bodies) == 1
    assert daraja.fake.push_bodies[0]["Amount"] == FEE


async def test_repeat_callbacks_are_not_stored_or_queued_and_the_first_one_counts(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, daraja: Daraja
) -> None:
    pid, rid, _, _ = await started(client, owner_engine)
    bodies = [callback_body(rid, amount=FEE)] + [callback_body(rid, amount=1)] * 4
    assert (await client.post(callback_url(), content=bodies[0])).status_code == 200
    for body in bodies[1:]:
        assert (await client.post(callback_url(), content=body)).status_code == 200
    assert QUEUED_RECONCILES == [uuid.UUID(pid)]
    assert await count(owner_engine, "SELECT count(*) FROM payment_callbacks") == 1
    assert await run_queued_jobs() == ["fulfilled"]
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 1


async def test_callbacks_racing_each_other_are_stored_once(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, daraja: Daraja
) -> None:
    _, rid, _, _ = await started(client, owner_engine)
    body = callback_body(rid, amount=FEE)
    answers = await asyncio.gather(*[client.post(callback_url(), content=body) for _ in range(6)])
    assert {a.status_code for a in answers} == {200}
    assert await count(owner_engine, "SELECT count(*) FROM payment_callbacks") == 1
    assert len(QUEUED_RECONCILES) == 1


async def test_a_callback_for_a_request_we_never_made_is_not_stored(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, daraja: Daraja
) -> None:
    await started(client, owner_engine)
    assert await deliver(client, "ws_CO_not_ours") == []
    assert await count(owner_engine, "SELECT count(*) FROM payment_callbacks") == 0


async def test_a_wrong_secret_is_a_404_and_stores_nothing(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, daraja: Daraja
) -> None:
    _, rid, _, _ = await started(client, owner_engine)
    r = await client.post(callback_url("wrong"), content=callback_body(rid, amount=FEE))
    assert r.status_code == 404
    assert await count(owner_engine, "SELECT count(*) FROM payment_callbacks") == 0


# --- never from one side alone ---------------------------------------------------------------


@pytest.mark.parametrize("result", ["4999", "8888"])
async def test_the_callback_alone_never_unlocks(
    result: str, client: httpx.AsyncClient, owner_engine: AsyncEngine, daraja: Daraja
) -> None:
    pid, rid, _, _ = await started(client, owner_engine)
    daraja.fake.result = result  # the query has no final answer
    assert await deliver(client, rid) == ["pending"]
    assert (await payment_row(owner_engine, pid))["status"] == "pending"
    await nothing_unlocked(owner_engine)
    daraja.fake.result = "0"  # now the query confirms; the stored callback supplies the facts
    await backdate(owner_engine, pid, 60)
    assert await sweep_pending_job() == 1
    assert (await payment_row(owner_engine, pid))["status"] == "paid"


async def test_a_success_without_a_callback_waits_ten_minutes_then_is_held(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, daraja: Daraja
) -> None:
    pid, rid, boss, cand = await started(client, owner_engine)
    await backdate(owner_engine, pid, 9 * 60)
    await sweep_pending_job()
    assert (await payment_row(owner_engine, pid))["status"] == "pending"
    await backdate(owner_engine, pid, 61)
    await sweep_pending_job()
    row = await held(owner_engine, pid, "missing_callback")
    assert row["reported_receipt"] is None and row["reported_amount_kes"] is None
    # the callback turns up late: shown to the admin, still no unlock
    assert await deliver(client, rid) == ["needs_review"]
    row = await held(owner_engine, pid, "missing_callback")
    assert row["reported_receipt"] == "SFT1234ABC" and row["reported_amount_kes"] == FEE
    again = await start(client, boss, cand)
    assert again.status_code == 409 and again.json()["error"]["code"] == "payment_under_review"
    assert len(daraja.fake.push_bodies) == 1


async def test_an_admin_can_confirm_a_late_callback_payment(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, daraja: Daraja
) -> None:
    pid, rid, _, _ = await started(client, owner_engine)
    await backdate(owner_engine, pid, 11 * 60)
    await sweep_pending_job()
    await deliver(client, rid)
    admin = await make_actor(owner_engine, "admin")
    r = await client.post(
        f"/api/admin/payments/{pid}/resolve",
        json={"action": "confirm", "note": "Checked the M-Pesa statement"},
        headers=admin.headers(),
    )
    assert r.status_code == 200 and r.json()["status"] == "succeeded"
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 1


# --- mismatches -------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("over", "reason"),
    [
        ({"amount": 1}, "amount_mismatch"),
        ({"amount": FEE + 1}, "amount_mismatch"),
        ({"amount": FEE + 0.5}, "amount_mismatch"),
        ({"amount": None}, "amount_mismatch"),
        ({"receipt": None}, "missing_receipt"),
        ({"receipt": "short"}, "invalid_receipt"),
        ({"receipt": "abcdefghij"}, "invalid_receipt"),
        ({"receipt": "SFT1234ABCDEF"}, "invalid_receipt"),
    ],
)
async def test_a_callback_that_does_not_match_is_held(
    over: dict[str, Any],
    reason: str,
    client: httpx.AsyncClient,
    owner_engine: AsyncEngine,
    daraja: Daraja,
) -> None:
    pid, rid, _, _ = await started(client, owner_engine)
    assert await deliver(client, rid, **over) == ["needs_review"]
    await held(owner_engine, pid, reason)


async def test_a_receipt_that_already_paid_is_held(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, daraja: Daraja
) -> None:
    _, first, _, _ = await started(client, owner_engine)
    assert await deliver(client, first) == ["fulfilled"]
    pid, second, _, _ = await started(client, owner_engine)
    assert await deliver(client, second) == ["needs_review"]
    row = await payment_row(owner_engine, pid)
    assert row["review_reason"] == "receipt_reused"
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 1


async def test_an_unreadable_stored_callback_is_held(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, daraja: Daraja
) -> None:
    pid, rid, _, _ = await started(client, owner_engine)
    body = json.dumps({"Body": {"stkCallback": {"CheckoutRequestID": rid}}})
    assert (await client.post(callback_url(), content=body)).status_code == 200
    assert await run_queued_jobs() == ["needs_review"]
    await held(owner_engine, pid, "invalid_callback")


async def test_query_success_against_a_failure_callback_is_held(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, daraja: Daraja
) -> None:
    pid, rid, _, _ = await started(client, owner_engine)
    assert await deliver(client, rid, result=1032) == ["needs_review"]
    await held(owner_engine, pid, "callback_conflict")


async def test_query_failure_against_a_success_callback_is_held(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, daraja: Daraja
) -> None:
    pid, rid, _, _ = await started(client, owner_engine)
    daraja.fake.result = "1032"
    assert await deliver(client, rid) == ["needs_review"]
    row = await held(owner_engine, pid, "callback_conflict")
    assert row["reported_receipt"] == "SFT1234ABC"


async def test_a_success_callback_after_a_failure_is_held(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, daraja: Daraja
) -> None:
    pid, rid, _, _ = await started(client, owner_engine)
    daraja.fake.result = "1037"
    await backdate(owner_engine, pid, 60)
    await sweep_pending_job()
    assert (await payment_row(owner_engine, pid))["status"] == "failed"
    assert await deliver(client, rid) == ["needs_review"]
    row = await held(owner_engine, pid, "callback_conflict")
    assert row["failure_reason"] is None


# --- the payer phone is only noted ------------------------------------------------------------


async def admin_item(client: httpx.AsyncClient, engine: AsyncEngine, pid: str) -> dict[str, Any]:
    admin = await make_actor(engine, "admin")
    r = await client.get("/api/admin/payments", headers=admin.headers(False))
    [item] = [i for i in r.json()["items"] if i["id"] == pid]
    return dict(item)


@pytest.mark.parametrize(
    ("phone", "flag", "shown"),
    [
        (254799999321, "different", "*********321"),
        (None, "missing", None),
        ("", "missing", None),
        ("2547*****678", "masked", "*********678"),
        ("2547XXXXXXXX", "masked", None),
        ("a3f1" * 16, "hashed", None),
        (254712345678, None, None),
        ("0712345678", None, None),
    ],
)
async def test_the_payer_phone_is_flagged_but_never_holds_a_payment(
    phone: Any,
    flag: str | None,
    shown: str | None,
    client: httpx.AsyncClient,
    owner_engine: AsyncEngine,
    daraja: Daraja,
) -> None:
    pid, rid, _, _ = await started(client, owner_engine)
    assert await deliver(client, rid, phone=phone) == ["fulfilled"]
    row = await payment_row(owner_engine, pid)
    assert (row["status"], row["review_reason"]) == ("paid", None)
    assert row["phone"] == "254712345678" and row["phone_flag"] == flag
    if flag == "different":
        assert row["reported_phone"] == str(phone)
    item = await admin_item(client, owner_engine, pid)
    assert (item["phone_flag"], item["reported_phone"]) == (flag, shown)
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 1


async def test_a_wrong_amount_is_still_held_when_the_phone_differs_too(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, daraja: Daraja
) -> None:
    pid, rid, _, _ = await started(client, owner_engine)
    assert await deliver(client, rid, amount=1, phone=254799999321) == ["needs_review"]
    row = await held(owner_engine, pid, "amount_mismatch")
    assert row["phone_flag"] == "different"


# --- an HTTP 500 on the push is unclear -------------------------------------------------------


@pytest.mark.parametrize(
    "body",
    [None, {"errorCode": "500.001.1001", "errorMessage": "Wrong credentials"}],
)
async def test_a_500_on_the_push_shows_checking_and_blocks_a_second_push(
    body: dict[str, str] | None,
    client: httpx.AsyncClient,
    owner_engine: AsyncEngine,
    daraja: Daraja,
) -> None:
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    daraja.fake.push = [httpx.Response(500, json=body)]
    first = await start(client, boss, cand)
    assert first.status_code == 201
    assert (first.json()["status"], first.json()["checking"]) == ("pending", True)
    pid = first.json()["payment_id"]
    seen = (await status(client, boss, pid)).json()
    assert (seen["status"], seen["checking"], seen["failure_code"]) == ("pending", True, None)
    again = await start(client, boss, cand)
    assert again.status_code == 200 and again.json()["payment_id"] == pid
    assert again.json()["checking"] is True
    assert len(daraja.fake.push_bodies) == 1
    # it times out: held for a person, still no second push
    await backdate(owner_engine, pid, 16 * 60)
    assert await unlock_status(client, boss, cand) == "pending"  # before the job runs
    await expire_stale_job()
    await held(owner_engine, pid, "push_unconfirmed")
    assert (await status(client, boss, pid)).json()["checking"] is False
    assert (await start(client, boss, cand)).status_code == 409
    assert len(daraja.fake.push_bodies) == 1


async def test_an_accepted_push_is_not_shown_as_checking(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, daraja: Daraja
) -> None:
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    first = await start(client, boss, cand)
    assert first.json()["checking"] is False
    assert (await start(client, boss, cand)).json()["checking"] is False
    pid = first.json()["payment_id"]
    assert (await status(client, boss, pid)).json()["checking"] is False


async def test_a_clear_refusal_allows_a_retry(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, daraja: Daraja
) -> None:
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    daraja.fake.push = [httpx.Response(400, json={"errorCode": "400.002.02"})]
    assert (await start(client, boss, cand)).status_code == 502
    assert (await start(client, boss, cand)).status_code == 201
    assert len(daraja.fake.push_bodies) == 2


# --- a success callback that the query never settles ------------------------------------------


def never_settles(kind: str) -> list[Any]:
    answer: Any = httpx.ReadTimeout("slow") if kind == "unreachable" else None
    if answer is None:
        answer = httpx.Response(
            500, json={"errorCode": "500.001.1001", "errorMessage": "being processed"}
        )
    return [answer] * 20


@pytest.mark.parametrize("kind", ["unreachable", "processing"])
async def test_a_success_callback_never_settled_for_24_hours_is_held_not_expired(
    kind: str, client: httpx.AsyncClient, owner_engine: AsyncEngine, daraja: Daraja
) -> None:
    pid, rid, boss, cand = await started(client, owner_engine)
    daraja.fake.query = never_settles(kind)
    await deliver(client, rid)
    # past the 15 minutes: still pending, shown as checking, and no second push
    await backdate(owner_engine, pid, 16 * 60)
    assert await expire_stale_job() == 0
    await sweep_pending_job()
    assert (await payment_row(owner_engine, pid))["status"] == "pending"
    seen = (await status(client, boss, pid)).json()
    assert (seen["status"], seen["checking"]) == ("pending", True)
    assert await unlock_status(client, boss, cand) == "pending"
    again = await start(client, boss, cand)
    assert again.status_code == 200 and again.json()["payment_id"] == pid
    await backdate(owner_engine, pid, 23 * 3600)  # about 23 hours 16 minutes old
    await expire_stale_job()
    assert (await payment_row(owner_engine, pid))["status"] == "pending"
    await backdate(owner_engine, pid, 3600)
    await expire_stale_job()
    row = await held(owner_engine, pid, "query_unsettled")
    assert row["reported_receipt"] == "SFT1234ABC" and row["reported_amount_kes"] == FEE
    assert (await start(client, boss, cand)).status_code == 409
    assert len(daraja.fake.push_bodies) == 1


async def test_the_last_question_at_24_hours_can_still_unlock(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, daraja: Daraja
) -> None:
    pid, rid, _, _ = await started(client, owner_engine)
    daraja.fake.query = [httpx.ReadTimeout("slow")]
    await deliver(client, rid)
    await backdate(owner_engine, pid, 25 * 3600)
    await expire_stale_job()
    assert (await payment_row(owner_engine, pid))["status"] == "paid"


async def test_a_callback_after_expiry_that_never_settles_is_held_too(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, daraja: Daraja
) -> None:
    pid, rid, _, _ = await started(client, owner_engine)
    daraja.fake.query = never_settles("unreachable")
    await backdate(owner_engine, pid, 16 * 60)
    await expire_stale_job()
    assert (await payment_row(owner_engine, pid))["status"] == "expired"
    await deliver(client, rid)
    await backdate(owner_engine, pid, 25 * 3600)
    await expire_stale_job()
    await held(owner_engine, pid, "query_unsettled")


@pytest.mark.parametrize("callback_result", [None, 1032])
async def test_without_a_success_callback_an_unsettled_payment_still_expires(
    callback_result: int | None,
    client: httpx.AsyncClient,
    owner_engine: AsyncEngine,
    daraja: Daraja,
) -> None:
    pid, rid, _, _ = await started(client, owner_engine)
    daraja.fake.query = never_settles("unreachable")
    if callback_result is not None:
        await deliver(client, rid, result=callback_result)
    await backdate(owner_engine, pid, 25 * 3600)
    await expire_stale_job()
    assert (await payment_row(owner_engine, pid))["status"] == "expired"
    await expire_stale_job()
    assert (await payment_row(owner_engine, pid))["status"] == "expired"


# --- failures ---------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("result", "callback_result", "code"),
    [
        ("1032", 1032, "user_cancelled"),
        ("2001", 2001, "failed"),  # wrong PIN
        ("1037", 1037, "timeout"),
        ("1019", 1019, "timeout"),
        ("1", 1, "insufficient_funds"),
    ],
)
async def test_each_failure_reaches_the_employer_and_frees_them_to_retry(
    result: str,
    callback_result: int,
    code: str,
    client: httpx.AsyncClient,
    owner_engine: AsyncEngine,
    daraja: Daraja,
) -> None:
    pid, rid, boss, cand = await started(client, owner_engine)
    daraja.fake.result = result
    assert await deliver(client, rid, result=callback_result) == ["failed"]
    answer = (await status(client, boss, pid)).json()
    assert (answer["status"], answer["failure_code"], answer["unlocked"]) == ("failed", code, False)
    await nothing_unlocked(owner_engine)
    assert (await start(client, boss, cand)).status_code == 201
    assert len(daraja.fake.push_bodies) == 2  # one push per attempt


# --- unreachable --------------------------------------------------------------------------------


async def test_unreachable_at_the_push_fails_at_once_with_one_try(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, daraja: Daraja
) -> None:
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    daraja.fake.push = [httpx.ConnectError("down")]
    r = await start(client, boss, cand)
    assert r.status_code == 502 and r.json()["error"]["code"] == "provider_unavailable"
    assert len(daraja.fake.push_bodies) == 1
    assert (await start(client, boss, cand)).status_code == 201


async def test_unreachable_for_the_token_sends_no_push(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, daraja: Daraja
) -> None:
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    daraja.fake.token = [httpx.ConnectError("down")] * 3
    assert (await start(client, boss, cand)).status_code == 502
    assert daraja.fake.push_bodies == []


async def test_unreachable_at_the_query_stays_pending_and_settles_later(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, daraja: Daraja
) -> None:
    pid, rid, _, _ = await started(client, owner_engine)
    daraja.fake.query = [httpx.ReadTimeout("slow")]
    assert await deliver(client, rid) == ["provider_error"]
    assert (await payment_row(owner_engine, pid))["status"] == "pending"
    await nothing_unlocked(owner_engine)
    await backdate(owner_engine, pid, 60)
    await sweep_pending_job()
    assert (await payment_row(owner_engine, pid))["status"] == "paid"


async def test_a_push_timeout_never_leads_to_a_second_push(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, daraja: Daraja
) -> None:
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    daraja.fake.push = [httpx.ReadTimeout("slow")]
    first = await start(client, boss, cand)
    assert first.status_code == 201 and first.json()["status"] == "pending"
    pid = first.json()["payment_id"]
    for _ in range(3):  # the employer presses pay again
        again = await start(client, boss, cand)
        assert again.status_code == 200 and again.json()["payment_id"] == pid
    await backdate(owner_engine, pid, 60)
    await sweep_pending_job()
    assert len(daraja.fake.push_bodies) == 1 and daraja.fake.query_bodies == []
    await backdate(owner_engine, pid, 15 * 60)
    await expire_stale_job()
    await held(owner_engine, pid, "push_unconfirmed")
    assert (await start(client, boss, cand)).status_code == 409
    assert len(daraja.fake.push_bodies) == 1


async def test_pressing_pay_after_an_unconfirmed_push_ran_out_holds_it(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, daraja: Daraja
) -> None:
    """The expiry job has not run yet when the employer tries again."""
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    daraja.fake.push = [httpx.ReadTimeout("slow")]
    pid = (await start(client, boss, cand)).json()["payment_id"]
    await backdate(owner_engine, pid, 16 * 60)
    r = await start(client, boss, cand)
    assert r.status_code == 409 and r.json()["error"]["code"] == "payment_under_review"
    assert len(daraja.fake.push_bodies) == 1
    await expire_stale_job()
    await held(owner_engine, pid, "push_unconfirmed")


async def test_the_same_attempt_asked_twice_at_once_sends_one_push(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, daraja: Daraja
) -> None:
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    answers = await asyncio.gather(*[start(client, boss, cand) for _ in range(4)])
    assert sorted(a.status_code for a in answers) == [200, 200, 200, 201]
    assert len(daraja.fake.push_bodies) == 1
    async with owner_engine.connect() as conn:
        assert (await conn.execute(text("SELECT count(*) FROM payments"))).scalar_one() == 1
