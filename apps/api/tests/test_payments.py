"""Unlock payments with the mock provider: start, status, callback."""

import io
import json
import logging
import uuid
from typing import Any

import httpx
import pytest
from pydantic import ValidationError
from sqlalchemy.ext.asyncio import AsyncEngine

from app.config import PLACEHOLDER_UNLOCK_FEE_KES, Settings, get_settings
from app.integrations.payments.base import ProviderStatus
from app.jobs.payments import recheck_payment_job
from app.logging_setup import JsonFormatter
from app.schemas.payments import normalise_phone
from tests.actors import make_actor
from tests.daraja_helpers import DARAJA
from tests.payment_helpers import (
    FAIL_PHONE,
    PHONE,
    backdate,
    callback_url,
    candidate,
    count,
    employer,
    pay_and_confirm,
    payment_row,
    post_callback,
    provider,
    request_id_of,
    start,
    status,
)
from tests.search_helpers import make_unlock

# --- phone numbers ------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("raw", "want"),
    [
        ("0712345678", "254712345678"),
        ("0112345678", "254112345678"),
        ("+254712345678", "254712345678"),
        ("254712345678", "254712345678"),
        ("+254 712 345 678", "254712345678"),
        ("0712-345-678", "254712345678"),
        ("254112345678", "254112345678"),
    ],
)
def test_kenyan_numbers_are_normalised(raw: str, want: str) -> None:
    assert normalise_phone(raw) == want


@pytest.mark.parametrize(
    "raw",
    ["", "712345678", "0212345678", "071234567", "07123456789", "+255712345678", "+0712345678",
     "abcdefghij", "254812345678", "0712 34567a"],
)  # fmt: skip
def test_bad_numbers_are_refused(raw: str) -> None:
    with pytest.raises(ValueError, match="Kenyan phone number"):
        normalise_phone(raw)


# --- the fee ------------------------------------------------------------------------------


async def test_unlock_price_comes_from_the_setting(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    r = await client.get("/api/payments/unlock-price", headers=boss.headers(False))
    assert r.status_code == 200
    assert r.json() == {"amount_kes": get_settings().unlock_fee_kes}


PROD = {
    "app_env": "production",
    "storage_provider": "r2",
    "payments_provider": "mpesa",
    "r2_bucket": "lily-prod",
    "secret_key": "k" * 40,
    "ai_enabled": False,  # AI rules have their own tests in test_config.py
    **DARAJA,
}


def test_the_dev_fee_is_a_marked_placeholder() -> None:
    s = Settings(_env_file=None, app_env="development")
    assert s.unlock_fee_kes == PLACEHOLDER_UNLOCK_FEE_KES == 500


def test_production_refuses_to_start_without_an_explicit_fee() -> None:
    with pytest.raises(ValidationError, match="UNLOCK_FEE_KES"):
        Settings(_env_file=None, **PROD)
    ok = Settings(_env_file=None, unlock_fee_kes=750, **PROD)
    assert ok.unlock_fee_kes == 750


@pytest.mark.parametrize("bad", [0, -5, 150_001])
def test_the_fee_must_be_a_sane_whole_number(bad: int) -> None:
    with pytest.raises(ValidationError):
        Settings(_env_file=None, unlock_fee_kes=bad)


# --- start --------------------------------------------------------------------------------


async def test_start_creates_one_pending_payment_and_one_push(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    r = await start(client, boss, cand, "0712 345 678")
    assert r.status_code == 201
    body = r.json()
    assert set(body) == {"payment_id", "status", "checking", "amount_kes", "expires_at"}
    assert body["checking"] is False
    assert body["status"] == "pending" and body["amount_kes"] == get_settings().unlock_fee_kes
    row = await payment_row(owner_engine, body["payment_id"])
    assert row["user_id"] == boss.user_id and row["target_id"] == cand.user_id
    assert row["target_type"] == "unlock" and row["status"] == "pending"
    assert row["phone"] == "254712345678"  # normalised
    assert row["amount_kes"] == get_settings().unlock_fee_kes
    assert not row["checkout_request_id"].startswith("pending:")  # the provider's id is saved
    assert len(provider().pushes) == 1
    push = provider().pushes[0]
    assert push["phone"] == "254712345678" and push["amount_kes"] == row["amount_kes"]
    assert push["request_id"] == row["checkout_request_id"]


@pytest.mark.parametrize(
    "extra", [{"amount": 1}, {"amount_kes": 1}, {"target_type": "unlock"}, {"user_id": "x"}]
)
async def test_the_client_can_never_send_an_amount(
    extra: dict[str, Any], client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    r = await start(client, boss, cand, **extra)
    assert r.status_code == 422 and r.json()["error"]["code"] == "validation_error"
    assert await count(owner_engine, "SELECT count(*) FROM payments") == 0
    assert provider().pushes == []


async def test_bad_phone_is_a_validation_error_on_the_phone_field(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    r = await start(client, boss, cand, "0212345678")
    assert r.status_code == 422
    assert "phone" in r.json()["error"]["fields"]
    assert provider().pushes == []


async def test_missing_body_fields_are_validation_errors(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    r = await client.post("/api/payments/stk", json={}, headers=boss.headers())
    assert r.status_code == 422
    assert {"candidate_id", "phone"} <= set(r.json()["error"]["fields"])


async def test_unknown_and_non_searchable_candidates_are_404(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    draft = await candidate(owner_engine, status="draft")
    hidden = await candidate(owner_engine, status="hidden")
    for target in (uuid.uuid4(), draft, hidden):
        r = await start(client, boss, target)
        assert r.status_code == 404 and r.json()["error"]["code"] == "not_found"
    assert await count(owner_engine, "SELECT count(*) FROM payments") == 0
    assert provider().pushes == []


async def test_already_unlocked_is_a_409_and_nothing_is_started(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    await make_unlock(owner_engine, boss, cand)
    before = await count(owner_engine, "SELECT count(*) FROM payments")
    r = await start(client, boss, cand)
    assert r.status_code == 409 and r.json()["error"]["code"] == "already_unlocked"
    assert await count(owner_engine, "SELECT count(*) FROM payments") == before
    assert provider().pushes == []


async def test_a_fresh_pending_payment_is_returned_not_pushed_again(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    first = await start(client, boss, cand)
    again = await start(client, boss, cand, "0799999999")  # even with another phone
    assert first.status_code == 201 and again.status_code == 200
    assert again.json() == first.json()
    assert len(provider().pushes) == 1
    assert await count(owner_engine, "SELECT count(*) FROM payments") == 1


async def test_a_pending_payment_older_than_15_minutes_is_replaced(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    old = (await start(client, boss, cand)).json()["payment_id"]
    await backdate(owner_engine, old, 16 * 60)
    new = await start(client, boss, cand)
    assert new.status_code == 201 and new.json()["payment_id"] != old
    assert (await payment_row(owner_engine, old))["status"] == "expired"
    assert len(provider().pushes) == 2


async def test_starting_payments_is_rate_limited(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss = await employer(owner_engine)
    cands = [await candidate(owner_engine) for _ in range(4)]
    for c in cands[:3]:
        assert (await start(client, boss, c)).status_code == 201
    # Asking again for one already running is not a new start and costs nothing.
    assert (await start(client, boss, cands[0])).status_code == 200
    r = await start(client, boss, cands[3])
    assert r.status_code == 429 and r.json()["error"]["code"] == "rate_limited"
    assert int(r.headers["Retry-After"]) > 0
    assert len(provider().pushes) == 3
    other = await employer(owner_engine)  # the limit is per employer
    assert (await start(client, other, cands[3])).status_code == 201


async def test_a_provider_failure_marks_the_payment_failed_and_answers_502(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    boss, cand = await employer(owner_engine), await candidate(owner_engine)

    async def boom(**_: object) -> str:
        raise RuntimeError("provider down")

    monkeypatch.setattr(provider(), "start_push", boom)
    r = await start(client, boss, cand)
    assert r.status_code == 502 and r.json()["error"]["code"] == "provider_unavailable"
    async with owner_engine.connect() as conn:
        from sqlalchemy import text

        row = (await conn.execute(text("SELECT status, failure_reason FROM payments"))).one()
    assert tuple(row) == ("failed", "provider_error")
    monkeypatch.undo()
    assert (await start(client, boss, cand)).status_code == 201  # may try again at once


# --- status -------------------------------------------------------------------------------


async def test_status_pending_then_succeeded_and_unlocked(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    pid = (await start(client, boss, cand)).json()["payment_id"]
    r = await status(client, boss, pid)
    assert r.status_code == 200
    assert r.json() == {
        "payment_id": pid, "status": "pending", "failure_code": None, "unlocked": False,
        "checking": False,
        "expires_at": r.json()["expires_at"],
    }  # fmt: skip
    request_id = await request_id_of(owner_engine, pid)
    await provider().complete(request_id)
    assert (await post_callback(client, request_id)).status_code == 200
    done = (await status(client, boss, pid)).json()
    assert done["status"] == "succeeded" and done["unlocked"] is True
    assert done["failure_code"] is None


async def test_a_failed_push_reports_a_plain_failure_code(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    pid = await pay_and_confirm(client, owner_engine, boss, cand, FAIL_PHONE)
    done = (await status(client, boss, pid)).json()
    assert done["status"] == "failed" and done["failure_code"] == "user_cancelled"
    assert done["unlocked"] is False
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 0
    # a failed payment frees the pair to try again
    assert (await start(client, boss, cand)).status_code == 201


async def test_another_employer_cannot_read_my_payment(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    mine, other = await employer(owner_engine), await employer(owner_engine)
    pid = (await start(client, mine, await candidate(owner_engine))).json()["payment_id"]
    r = await status(client, other, pid)
    assert r.status_code == 404 and r.json()["error"]["code"] == "not_found"
    missing = await status(client, mine, str(uuid.uuid4()))
    assert missing.status_code == 404 and missing.json() == r.json()  # same answer
    assert (await status(client, mine, "not-a-uuid")).status_code == 422


async def test_a_status_poll_after_30_seconds_asks_the_provider(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    """No callback ever arrives; the poll finds the result itself, at most every 30 seconds."""
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    pid = (await start(client, boss, cand)).json()["payment_id"]
    await provider().complete(await request_id_of(owner_engine, pid))
    assert (await status(client, boss, pid)).json()["status"] == "pending"  # too soon to ask
    await backdate(owner_engine, pid, 31)
    done = (await status(client, boss, pid)).json()
    assert done["status"] == "succeeded" and done["unlocked"] is True


# --- callback -----------------------------------------------------------------------------


async def test_wrong_secret_is_a_404_and_stores_nothing(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    pid = (await start(client, boss, cand)).json()["payment_id"]
    rid = await request_id_of(owner_engine, pid)
    for secret in ("wrong", "dev-callback-secre", "dev-callback-secret2", "%00"):
        r = await client.post(
            callback_url(secret), content=json.dumps({"checkout_request_id": rid})
        )
        assert r.status_code == 404 and r.json()["error"]["code"] == "not_found"
    assert await count(owner_engine, "SELECT count(*) FROM payment_callbacks") == 0


async def test_the_raw_callback_body_is_stored_exactly(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    from sqlalchemy import text

    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    pid = (await start(client, boss, cand)).json()["payment_id"]
    rid = await request_id_of(owner_engine, pid)
    raw = '{ "checkout_request_id" : "' + rid + '",  "note":"keep   my spacing é" }'
    r = await client.post(callback_url(), content=raw.encode())
    assert r.status_code == 200 and r.json() == {"status": "ok"}
    async with owner_engine.connect() as conn:
        row = (
            await conn.execute(
                text("SELECT payment_id, checkout_request_id, raw_body FROM payment_callbacks")
            )
        ).one()
    assert str(row[0]) == pid and row[1] == rid and row[2] == raw


async def test_callbacks_that_make_no_sense_get_a_200_and_are_not_stored(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    for body in (b"", b"not json", b"[1,2]", b'{"checkout_request_id": 5}', b"\xff\xfe\x00"):
        r = await client.post(callback_url(), content=body)
        assert r.status_code == 200, body
    unknown = await post_callback(client, "ws_CO_unknown")
    assert unknown.status_code == 200
    assert await count(owner_engine, "SELECT count(*) FROM payment_callbacks") == 0
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 0


async def test_a_replayed_callback_never_unlocks_twice(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    pid = await pay_and_confirm(client, owner_engine, boss, cand)
    rid = await request_id_of(owner_engine, pid)
    for _ in range(5):
        assert (await post_callback(client, rid)).status_code == 200
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 1
    assert (await payment_row(owner_engine, pid))["status"] == "paid"
    assert await count(owner_engine, "SELECT count(*) FROM notifications") == 1
    assert await count(owner_engine, "SELECT count(*) FROM payment_callbacks") == 1  # the first


async def test_amount_and_status_in_the_callback_body_are_ignored(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    """The provider query is the truth. A body that lies either way changes nothing."""
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    pid = (await start(client, boss, cand)).json()["payment_id"]
    rid = await request_id_of(owner_engine, pid)
    # The provider has not finished. A body claiming success, with any amount, does nothing.
    lie = {"result_code": 0, "status": "paid", "amount": 1, "amount_kes": 99999, "receipt": "X1"}
    assert (await post_callback(client, rid, **lie)).status_code == 200
    row = await payment_row(owner_engine, pid)
    assert row["status"] == "pending" and row["mpesa_receipt"] is None
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 0
    # The provider succeeded. A body claiming failure, with a wrong amount, does not stop it.
    await provider().complete(rid)
    claim = {"result_code": 1032, "status": "failed", "amount": 7}
    assert (await post_callback(client, rid, **claim)).status_code == 200  # a repeat: ignored
    await recheck_payment_job(uuid.UUID(pid))
    row = await payment_row(owner_engine, pid)
    assert row["status"] == "paid" and row["amount_kes"] == get_settings().unlock_fee_kes
    assert str(row["mpesa_receipt"]).startswith("MOCK")  # the provider's receipt, not the body's
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 1


async def test_a_provider_success_for_the_wrong_amount_is_not_fulfilled(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    pid = (await start(client, boss, cand)).json()["payment_id"]
    rid = await request_id_of(owner_engine, pid)

    async def short_paid(_: str) -> ProviderStatus:
        return ProviderStatus("succeeded", receipt="MOCKSHORT", amount_kes=1)

    monkeypatch.setattr(provider(), "query_status", short_paid)
    assert (await post_callback(client, rid)).status_code == 200
    # Not unlocked, and no longer left pending to expire: a person has to look at it.
    assert (await payment_row(owner_engine, pid))["status"] == "needs_review"
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 0


async def test_a_provider_outage_during_a_callback_still_answers_200(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    from app.integrations.payments.base import ProviderError

    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    pid = (await start(client, boss, cand)).json()["payment_id"]
    rid = await request_id_of(owner_engine, pid)

    async def down(_: str) -> ProviderStatus:
        raise ProviderError("down")

    monkeypatch.setattr(provider(), "query_status", down)
    assert (await post_callback(client, rid)).status_code == 200
    assert (await payment_row(owner_engine, pid))["status"] == "pending"  # a job will retry


# --- who may call -------------------------------------------------------------------------

ROUTES = [
    ("GET", "/api/payments/unlock-price"),
    ("POST", "/api/payments/stk"),
    ("GET", f"/api/payments/{uuid.uuid4()}/status"),
]


@pytest.mark.parametrize(("method", "path"), ROUTES)
async def test_only_approved_employers_may_use_the_payment_routes(
    method: str, path: str, client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    anon = await client.request(method, path, json={})
    assert anon.status_code == 401 and anon.json()["error"]["code"] == "unauthenticated"
    for role, approval in (("seeker", None), ("admin", None)):
        who = await make_actor(owner_engine, role, approval)
        r = await client.request(method, path, json={}, headers=who.headers())
        assert r.status_code == 403 and r.json()["error"]["code"] == "forbidden", role
    for approval in ("pending", "rejected"):
        who = await make_actor(owner_engine, "employer", approval)
        r = await client.request(method, path, json={}, headers=who.headers())
        assert r.status_code == 403 and r.json()["error"]["code"] == "not_approved", approval


async def test_starting_a_payment_needs_the_csrf_header(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    r = await client.post(
        "/api/payments/stk",
        json={"candidate_id": str(cand.user_id), "phone": PHONE},
        headers=boss.headers(write=False),
    )
    assert r.status_code == 403 and r.json()["error"]["code"] == "forbidden"
    assert await count(owner_engine, "SELECT count(*) FROM payments") == 0


async def test_the_callback_needs_no_login_and_no_csrf(client: httpx.AsyncClient) -> None:
    r = await client.post(callback_url(), content=b"{}")
    assert r.status_code == 200


# --- logs ---------------------------------------------------------------------------------


async def test_logs_hold_no_full_phone_and_no_callback_secret(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    stream = io.StringIO()
    handler = logging.StreamHandler(stream)
    handler.setFormatter(JsonFormatter())
    handler.addFilter(lambda record: record.name != "httpx")  # the test client's own log, not ours
    root = logging.getLogger()
    old_level = root.level
    root.addHandler(handler)
    root.setLevel(logging.INFO)
    try:
        boss, cand = await employer(owner_engine), await candidate(owner_engine)
        pid = (await start(client, boss, cand, "0712345678")).json()["payment_id"]
        rid = await request_id_of(owner_engine, pid)
        await provider().complete(rid)
        await post_callback(client, rid)
        await client.post(callback_url("wrong-secret-xyz"), content=b"{}")
    finally:
        root.removeHandler(handler)
        root.setLevel(old_level)
    logs = stream.getvalue()
    assert "payment started" in logs and "payment fulfilled" in logs
    assert "254712345678" not in logs and "0712345678" not in logs
    assert "254712***678" in logs  # masked, not dropped
    assert get_settings().payment_callback_secret not in logs
    assert "wrong-secret-xyz" not in logs
    assert "/api/payments/callback/[redacted]" in logs


# --- the database guards ------------------------------------------------------------------


async def test_the_app_login_can_append_callbacks_but_not_change_or_read_them_as_readonly(
    app_engine: AsyncEngine,
) -> None:
    from sqlalchemy import text
    from sqlalchemy.exc import ProgrammingError
    from sqlalchemy.ext.asyncio import create_async_engine

    async with app_engine.begin() as conn:
        await conn.execute(text("INSERT INTO payment_callbacks (raw_body) VALUES ('{}')"))
        assert (
            await conn.execute(text("SELECT count(*) FROM payment_callbacks"))
        ).scalar_one() == 1
    for sql in ("UPDATE payment_callbacks SET raw_body = 'x'", "DELETE FROM payment_callbacks"):
        async with app_engine.connect() as conn:
            with pytest.raises(ProgrammingError, match="permission denied"):
                await conn.execute(text(sql))
    readonly = create_async_engine(
        "postgresql+asyncpg://lily_readonly:lily_readonly_dev@127.0.0.1:5433/lily_test"
    )
    try:
        async with readonly.connect() as conn:
            with pytest.raises(ProgrammingError, match="permission denied"):
                await conn.execute(text("SELECT * FROM payment_callbacks"))
    finally:
        await readonly.dispose()


async def test_the_database_allows_only_one_pending_unlock_payment_per_pair(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    from sqlalchemy import text
    from sqlalchemy.exc import IntegrityError

    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    assert (await start(client, boss, cand)).status_code == 201
    with pytest.raises(IntegrityError, match="payments_one_pending_unlock_idx"):
        async with owner_engine.begin() as conn:
            await conn.execute(
                text(
                    "INSERT INTO payments (user_id, target_type, target_id, amount_kes, phone, "
                    "checkout_request_id, expires_at) VALUES (:u, 'unlock', :t, 500, "
                    "'254712345678', 'dup-1', now() + interval '15 minutes')"
                ),
                {"u": boss.user_id, "t": cand.user_id},
            )
