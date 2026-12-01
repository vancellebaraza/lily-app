"""Background payment jobs, the whole unlock journey, and payments racing each other."""

import asyncio
import concurrent.futures
import logging
import uuid
from typing import Any

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from app.celery_app import celery_app
from app.config import get_settings
from app.integrations.payments.base import ProviderError, ProviderStatus
from app.jobs.payments import (
    expire_stale_job,
    recheck_payment_job,
    run_async,
    sweep_pending_job,
)
from tests.payment_helpers import (
    FAIL_PHONE,
    QUEUED_RECONCILES,
    backdate,
    candidate,
    count,
    employer,
    pay_and_confirm,
    payment_row,
    post_callback,
    provider,
    request_id_of,
    run_queued_jobs,
    start,
    status,
)


async def started_and_finished(
    client: httpx.AsyncClient, engine: AsyncEngine, phone: str, age_seconds: int
) -> str:
    """A payment whose provider result is already final, with no callback, made `age` old."""
    boss, cand = await employer(engine), await candidate(engine)
    pid = str((await start(client, boss, cand, phone)).json()["payment_id"])
    await provider().complete(await request_id_of(engine, pid))
    await backdate(engine, pid, age_seconds)
    return pid


# --- the 30-second re-check ---------------------------------------------------------------


async def test_starting_a_payment_queues_a_recheck(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, queued_rechecks: list[str]
) -> None:
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    pid = (await start(client, boss, cand)).json()["payment_id"]
    assert queued_rechecks == [pid]
    await start(client, boss, cand)  # the same payment again does not queue another
    assert queued_rechecks == [pid]


async def test_the_recheck_is_sent_to_celery_with_a_30_second_countdown(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.jobs import schedule
    from app.jobs.payments import recheck_payment

    monkeypatch.undo()  # drop the suite's recording stand-in and look at the real call
    sent: list[dict[str, Any]] = []
    monkeypatch.setattr(recheck_payment, "apply_async", lambda **kw: sent.append(kw))
    pid = uuid.uuid4()
    await schedule.schedule_recheck(pid)
    assert sent == [{"args": (str(pid),), "countdown": 30}]


async def test_a_dead_queue_does_not_fail_the_request(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    from app.jobs import schedule

    def down(_: uuid.UUID) -> None:
        raise ConnectionError("redis is down")

    monkeypatch.setattr(schedule, "enqueue_recheck", down)
    with caplog.at_level(logging.WARNING):
        await schedule.schedule_recheck(uuid.uuid4())  # must not raise
    assert "could not queue the payment re-check" in caplog.text


async def test_recheck_fulfils_a_payment_whose_callback_never_came(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    pid = (await start(client, boss, cand)).json()["payment_id"]
    assert await recheck_payment_job(uuid.UUID(pid)) == "pending"  # the push is not finished
    await provider().complete(await request_id_of(owner_engine, pid))
    assert await recheck_payment_job(uuid.UUID(pid)) == "fulfilled"
    assert await recheck_payment_job(uuid.UUID(pid)) == "already_paid"  # safe to repeat
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 1
    assert (await payment_row(owner_engine, pid))["last_queried_at"] is not None


async def test_recheck_marks_a_failed_push_failed(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    pid = await started_and_finished(client, owner_engine, FAIL_PHONE, 0)
    assert await recheck_payment_job(uuid.UUID(pid)) == "failed"
    row = await payment_row(owner_engine, pid)
    assert row["status"] == "failed" and row["failure_reason"] == "user_cancelled"


async def test_recheck_of_an_unknown_payment_does_nothing() -> None:
    assert await recheck_payment_job(uuid.uuid4()) == "skipped"


# --- the sweep ----------------------------------------------------------------------------


async def test_the_sweep_checks_only_pending_payments_older_than_30_seconds(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    old_ok = await started_and_finished(client, owner_engine, "0712345678", 40)
    old_fail = await started_and_finished(client, owner_engine, FAIL_PHONE, 40)
    young_ok = await started_and_finished(client, owner_engine, "0722345678", 10)
    assert await sweep_pending_job() == 2
    assert (await payment_row(owner_engine, old_ok))["status"] == "paid"
    assert (await payment_row(owner_engine, old_fail))["status"] == "failed"
    assert (await payment_row(owner_engine, young_ok))["status"] == "pending"  # too young
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 1
    assert await sweep_pending_job() == 0  # nothing pending is old enough now


async def test_one_failing_payment_does_not_stop_the_sweep(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    first = await started_and_finished(client, owner_engine, "0712345678", 40)
    second = await started_and_finished(client, owner_engine, "0722345678", 40)
    bad = await request_id_of(owner_engine, first)
    real = provider().query_status

    async def flaky(request_id: str) -> ProviderStatus:
        if request_id == bad:
            raise RuntimeError("boom")
        return await real(request_id)

    monkeypatch.setattr(provider(), "query_status", flaky)
    await sweep_pending_job()
    assert (await payment_row(owner_engine, first))["status"] == "pending"
    assert (await payment_row(owner_engine, second))["status"] == "paid"


async def test_a_provider_outage_leaves_the_payment_pending_for_the_next_sweep(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    pid = await started_and_finished(client, owner_engine, "0712345678", 40)

    async def down(_: str) -> ProviderStatus:
        raise ProviderError("down")

    monkeypatch.setattr(provider(), "query_status", down)
    assert await recheck_payment_job(uuid.UUID(pid)) == "provider_error"
    assert (await payment_row(owner_engine, pid))["status"] == "pending"
    monkeypatch.undo()
    assert await recheck_payment_job(uuid.UUID(pid)) == "fulfilled"


# --- expiry -------------------------------------------------------------------------------


async def test_a_pending_payment_expires_after_15_minutes(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    cand = await candidate(owner_engine)
    young_boss, old_boss = await employer(owner_engine), await employer(owner_engine)
    young = (await start(client, young_boss, cand)).json()["payment_id"]
    old = (await start(client, old_boss, cand)).json()["payment_id"]
    await backdate(owner_engine, young, 14 * 60)
    await backdate(owner_engine, old, 16 * 60)
    assert await expire_stale_job() == 1
    assert (await payment_row(owner_engine, young))["status"] == "pending"
    assert (await payment_row(owner_engine, old))["status"] == "expired"
    done = (await status(client, old_boss, old)).json()
    assert done["status"] == "expired" and done["failure_code"] is None
    assert done["unlocked"] is False
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 0
    assert await expire_stale_job() == 0  # nothing more to do


async def test_a_success_found_at_expiry_time_is_fulfilled_not_expired(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    pid = await started_and_finished(client, owner_engine, "0712345678", 16 * 60)
    assert await expire_stale_job() == 0
    assert (await payment_row(owner_engine, pid))["status"] == "paid"
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 1


async def test_a_late_success_after_expiry_still_fulfils_and_is_logged(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, caplog: pytest.LogCaptureFixture
) -> None:
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    pid = (await start(client, boss, cand)).json()["payment_id"]
    rid = await request_id_of(owner_engine, pid)
    await backdate(owner_engine, pid, 16 * 60)
    await expire_stale_job()
    assert (await payment_row(owner_engine, pid))["status"] == "expired"
    await provider().complete(rid)  # the customer entered the PIN after all
    with caplog.at_level(logging.INFO):
        assert (await post_callback(client, rid)).status_code == 200
    row = await payment_row(owner_engine, pid)
    assert row["status"] == "paid" and row["mpesa_receipt"] and row["paid_at"] is not None
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 1
    assert "late success" in caplog.text
    assert (await status(client, boss, pid)).json()["unlocked"] is True


async def test_a_status_poll_also_finds_a_late_success(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    pid = (await start(client, boss, cand)).json()["payment_id"]
    await backdate(owner_engine, pid, 16 * 60)
    await expire_stale_job()
    await provider().complete(await request_id_of(owner_engine, pid))
    await backdate(owner_engine, pid, 40)  # the last question was a while ago
    done = (await status(client, boss, pid)).json()
    assert done["status"] == "succeeded" and done["unlocked"] is True


async def test_a_failure_after_expiry_leaves_it_expired(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    pid = (await start(client, boss, cand, FAIL_PHONE)).json()["payment_id"]
    await backdate(owner_engine, pid, 16 * 60)
    await expire_stale_job()
    await provider().complete(await request_id_of(owner_engine, pid))
    await recheck_payment_job(uuid.UUID(pid))
    assert (await payment_row(owner_engine, pid))["status"] == "expired"


# --- the whole journey --------------------------------------------------------------------


async def test_end_to_end_unlock_and_contact(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, rival = await employer(owner_engine), await employer(owner_engine)
    cand = await candidate(owner_engine)
    contact = f"/api/candidates/{cand.user_id}/contact"
    detail = f"/api/candidates/{cand.user_id}"
    async with owner_engine.connect() as conn:
        email, phone = (
            await conn.execute(
                text("SELECT email, phone FROM seeker_contacts WHERE seeker_id = :u"),
                {"u": cand.user_id},
            )
        ).one()

    # before payment
    r = await client.get(contact, headers=boss.headers(False))
    assert r.status_code == 403 and r.json()["error"]["code"] == "not_unlocked"
    assert (await client.get(detail, headers=boss.headers(False))).json()["unlocked"] is False

    # pay with the mock provider
    pid = await pay_and_confirm(client, owner_engine, boss, cand)
    assert (await status(client, boss, pid)).json()["status"] == "succeeded"

    # after payment the contact is returned (the SQL function writes the audit row)
    r = await client.get(contact, headers=boss.headers(False))
    assert r.status_code == 200 and r.json() == {"email": email, "phone": phone}
    assert (await client.get(detail, headers=boss.headers(False))).json()["unlocked"] is True
    audit = "SELECT count(*) FROM audit_log WHERE action = 'contact.view'"
    assert await count(owner_engine, audit) == 1

    # another employer still has nothing, and the first cannot pay twice
    r = await client.get(contact, headers=rival.headers(False))
    assert r.status_code == 403 and r.json()["error"]["code"] == "not_unlocked"
    assert (await start(client, boss, cand)).status_code == 409
    assert len(provider().pushes) == 1


async def test_the_mock_provider_settles_through_the_real_callback_handler(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    """With the delayed task switched on, the mock posts its own callback to the real handler; the
    handler only queues the job, so the test then runs that job as a worker would."""
    monkeypatch.setenv("MOCK_PAYMENT_AUTO_CALLBACK", "true")
    monkeypatch.setenv("MOCK_PAYMENT_DELAY_SECONDS", "0.05")
    get_settings.cache_clear()
    try:
        boss, cand = await employer(owner_engine), await candidate(owner_engine)
        pid = (await start(client, boss, cand)).json()["payment_id"]
        for _ in range(100):
            await asyncio.sleep(0.05)
            if QUEUED_RECONCILES:
                break
        assert QUEUED_RECONCILES == [uuid.UUID(pid)]
        assert (await status(client, boss, pid)).json()[
            "status"
        ] == "pending"  # not done in the request
        assert await run_queued_jobs() == ["fulfilled"]
        assert (await status(client, boss, pid)).json()["unlocked"] is True
        assert await count(owner_engine, "SELECT count(*) FROM payment_callbacks") == 1
    finally:
        monkeypatch.undo()
        get_settings.cache_clear()


# --- racing -------------------------------------------------------------------------------


async def test_two_employers_paying_at_once_for_one_candidate_each_get_one_unlock(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    a, b = await employer(owner_engine), await employer(owner_engine)
    cand = await candidate(owner_engine)
    ra, rb = await asyncio.gather(start(client, a, cand), start(client, b, cand))
    assert ra.status_code == rb.status_code == 201
    assert ra.json()["payment_id"] != rb.json()["payment_id"]
    request_ids = [await request_id_of(owner_engine, r.json()["payment_id"]) for r in (ra, rb)]
    for rid in request_ids:
        await provider().complete(rid)
    await asyncio.gather(*[post_callback(client, rid) for rid in request_ids])
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 2
    for who in (a, b):
        one = "SELECT count(*) FROM unlocks WHERE employer_id = :e AND seeker_id = :s"
        assert await count(owner_engine, one, e=who.user_id, s=cand.user_id) == 1
        r = await client.get(f"/api/candidates/{cand.user_id}/contact", headers=who.headers(False))
        assert r.status_code == 200


async def test_one_employer_starting_five_times_at_once_gets_one_payment_and_one_push(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    results = await asyncio.gather(*[start(client, boss, cand) for _ in range(5)])
    assert sorted(r.status_code for r in results) == [200, 200, 200, 200, 201]
    assert len({r.json()["payment_id"] for r in results}) == 1
    assert len(provider().pushes) == 1
    assert await count(owner_engine, "SELECT count(*) FROM payments") == 1


async def test_many_callbacks_for_one_payment_at_once_unlock_exactly_once(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    pid = (await start(client, boss, cand)).json()["payment_id"]
    rid = await request_id_of(owner_engine, pid)
    await provider().complete(rid)
    results = await asyncio.gather(*[post_callback(client, rid) for _ in range(8)])
    assert all(r.status_code == 200 for r in results)
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 1
    assert await count(owner_engine, "SELECT count(*) FROM notifications") == 1
    assert await count(owner_engine, "SELECT count(*) FROM payment_callbacks") == 1  # first only


async def test_a_callback_racing_the_sweep_and_the_expiry_unlocks_once(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    pid = await started_and_finished(client, owner_engine, "0712345678", 16 * 60)
    rid = await request_id_of(owner_engine, pid)
    await asyncio.gather(post_callback(client, rid), sweep_pending_job(), expire_stale_job())
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 1
    assert (await payment_row(owner_engine, pid))["status"] == "paid"


# --- celery wiring ------------------------------------------------------------------------


def test_the_beat_schedule_runs_the_sweep_and_the_expiry_every_minute() -> None:
    entries = {v["task"]: v["schedule"] for v in celery_app.conf.beat_schedule.values()}
    assert entries == {"payments.sweep": 60.0, "payments.expire": 60.0}
    assert str(celery_app.timezone) == "UTC" and celery_app.conf.enable_utc is True


def test_the_three_tasks_are_registered_under_stable_names() -> None:
    assert {"payments.recheck", "payments.sweep", "payments.expire"} <= set(celery_app.tasks)


def test_the_worker_helper_runs_coroutines_on_one_reused_loop() -> None:
    async def double(x: int) -> int:
        await asyncio.sleep(0)
        return x * 2

    # from a plain thread, the way a Celery worker calls it
    with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
        assert pool.submit(run_async, double(21)).result() == 42
        assert pool.submit(run_async, double(4)).result() == 8
