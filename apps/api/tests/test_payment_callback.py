"""The M-Pesa callback answers at once: check the secret, store the body, queue a job, return 200.
The work (asking the provider, unlocking) happens in the queued job, and the sweep is the safety
net when the job is lost. Tests run the queued job with the real job function."""

import asyncio
import logging
import time
import uuid

import httpx
import pytest
from sqlalchemy.ext.asyncio import AsyncEngine

from app.integrations.payments.base import ProviderStatus
from app.jobs.payments import recheck_payment_job, sweep_pending_job
from app.services.payments import PaymentService
from tests.payment_helpers import (
    QUEUED_RECONCILES,
    backdate,
    callback_url,
    candidate,
    count,
    employer,
    payment_row,
    provider,
    request_id_of,
    run_queued_jobs,
    send_callback,
    start,
)


async def started(client: httpx.AsyncClient, engine: AsyncEngine) -> tuple[str, str]:
    boss, cand = await employer(engine), await candidate(engine)
    pid = str((await start(client, boss, cand)).json()["payment_id"])
    return pid, await request_id_of(engine, pid)


# ---- what the request does ---------------------------------------------------------------------
async def test_the_callback_only_stores_and_queues(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    pid, rid = await started(client, owner_engine)
    await provider().complete(rid)  # the money really arrived

    async def never(*_: object) -> object:
        raise AssertionError("the request must not do the work")

    monkeypatch.setattr(provider(), "query_status", never)
    monkeypatch.setattr(PaymentService, "reconcile", never)
    monkeypatch.setattr(PaymentService, "_fulfil", never)
    r = await send_callback(client, rid)
    assert r.status_code == 200 and r.json() == {"status": "ok"}
    assert await count(owner_engine, "SELECT count(*) FROM payment_callbacks") == 1
    assert QUEUED_RECONCILES == [uuid.UUID(pid)]  # one job, for this payment
    row = await payment_row(owner_engine, pid)
    assert row["status"] == "pending" and row["last_queried_at"] is None
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 0


async def test_the_queued_job_does_the_work(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    pid, rid = await started(client, owner_engine)
    await provider().complete(rid)
    assert (await send_callback(client, rid)).status_code == 200
    assert await run_queued_jobs() == ["fulfilled"]
    row = await payment_row(owner_engine, pid)
    assert row["status"] == "paid" and str(row["mpesa_receipt"]).startswith("MOCK")
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 1


async def test_the_mock_providers_own_callback_takes_the_same_path(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    pid, rid = await started(client, owner_engine)
    await provider().complete(rid)
    await provider().deliver_callback(rid)  # what the development mock posts after a delay
    assert QUEUED_RECONCILES == [uuid.UUID(pid)]
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 0
    await run_queued_jobs()
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 1


async def test_the_body_alone_never_unlocks(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    pid, rid = await started(client, owner_engine)  # the provider has not finished
    lie = {"status": "paid", "amount": 500, "amount_kes": 500, "receipt": "FAKE123456"}
    assert (await send_callback(client, rid, **lie)).status_code == 200
    assert await run_queued_jobs() == ["pending"]  # the job asked the provider, which said no
    row = await payment_row(owner_engine, pid)
    assert row["status"] == "pending" and row["mpesa_receipt"] is None
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 0


async def test_a_callback_that_names_no_known_payment_stores_and_queues_nothing(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    assert (await send_callback(client, "ws_CO_nobody")).status_code == 200
    for body in (b"", b"not json", b"{}"):
        assert (await client.post(callback_url(), content=body)).status_code == 200
    assert QUEUED_RECONCILES == []
    assert await count(owner_engine, "SELECT count(*) FROM payment_callbacks") == 0


# ---- the secret --------------------------------------------------------------------------------
async def test_a_wrong_secret_is_the_same_plain_404_and_stores_and_queues_nothing(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    pid, rid = await started(client, owner_engine)
    await provider().complete(rid)
    right = await client.post(callback_url(), content=b"{}")
    wrong = await client.post(callback_url("wrong-secret"), content=b'{"checkout_request_id":"x"}')
    assert right.status_code == 200
    assert wrong.status_code == 404 and wrong.json()["error"]["code"] == "not_found"
    assert await count(owner_engine, "SELECT count(*) FROM payment_callbacks") == 0  # names nothing
    assert QUEUED_RECONCILES == []
    assert (await client.post(callback_url("wrong-secret"), content=b"{}")).json() == wrong.json()
    assert (await payment_row(owner_engine, pid))["status"] == "pending"


# ---- repeats ----------------------------------------------------------------------------------
async def test_duplicate_callbacks_are_harmless(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    pid, rid = await started(client, owner_engine)
    await provider().complete(rid)
    results = await asyncio.gather(*[send_callback(client, rid) for _ in range(6)])
    assert all(r.status_code == 200 for r in results)
    assert QUEUED_RECONCILES == [uuid.UUID(pid)]  # repeats are ignored
    QUEUED_RECONCILES.clear()
    # the job racing itself, as parallel workers would
    outcomes = await asyncio.gather(*[recheck_payment_job(uuid.UUID(pid)) for _ in range(3)])
    assert outcomes.count("fulfilled") == 1
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 1
    assert await count(owner_engine, "SELECT count(*) FROM notifications") == 1
    assert await count(owner_engine, "SELECT count(*) FROM payment_callbacks") == 1
    assert (await payment_row(owner_engine, pid))["status"] == "paid"
    assert (await send_callback(client, rid)).status_code == 200  # and again after it is paid
    assert await run_queued_jobs() == []
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 1


# ---- a lost job -------------------------------------------------------------------------------
async def test_when_queueing_fails_the_answer_is_still_200_and_the_sweep_unlocks(
    client: httpx.AsyncClient,
    owner_engine: AsyncEngine,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    pid, rid = await started(client, owner_engine)
    await provider().complete(rid)

    def down(_: uuid.UUID) -> None:
        raise ConnectionError("redis is down")

    monkeypatch.setattr("app.jobs.schedule.enqueue_reconcile", down)
    with caplog.at_level(logging.WARNING):
        r = await send_callback(client, rid)
    assert r.status_code == 200 and r.json() == {"status": "ok"}
    assert "could not queue the payment reconcile" in caplog.text
    # the payload is stored, nothing else happened
    assert await count(owner_engine, "SELECT count(*) FROM payment_callbacks") == 1
    assert (await payment_row(owner_engine, pid))["status"] == "pending"
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 0
    # the sweep finds it once it is over 30 seconds old
    await backdate(owner_engine, pid, 60)
    assert await sweep_pending_job() == 1
    row = await payment_row(owner_engine, pid)
    assert row["status"] == "paid" and row["mpesa_receipt"]
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 1


async def test_a_queue_that_hangs_does_not_hold_the_callback(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    pid, rid = await started(client, owner_engine)

    def slow(_: uuid.UUID) -> None:
        time.sleep(0.6)

    monkeypatch.setattr("app.jobs.schedule.enqueue_reconcile", slow)
    monkeypatch.setattr("app.jobs.schedule.QUEUE_TIMEOUT_SECONDS", 0.1)
    began = time.monotonic()
    r = await send_callback(client, rid)
    assert r.status_code == 200 and time.monotonic() - began < 0.5
    assert await count(owner_engine, "SELECT count(*) FROM payment_callbacks") == 1
    assert (await payment_row(owner_engine, pid))["status"] == "pending"


async def test_a_job_that_runs_after_the_provider_is_down_leaves_it_to_the_sweep(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    from app.integrations.payments.base import ProviderError

    pid, rid = await started(client, owner_engine)
    await provider().complete(rid)
    real = provider().query_status

    async def down(_: str) -> ProviderStatus:
        raise ProviderError("down")

    monkeypatch.setattr(provider(), "query_status", down)
    assert (await send_callback(client, rid)).status_code == 200
    assert await run_queued_jobs() == ["provider_error"]
    assert (await payment_row(owner_engine, pid))["status"] == "pending"
    monkeypatch.setattr(provider(), "query_status", real)
    await backdate(owner_engine, pid, 60)
    assert await sweep_pending_job() == 1
    assert (await payment_row(owner_engine, pid))["status"] == "paid"


# ---- the queue wiring --------------------------------------------------------------------------
async def test_the_real_enqueue_sends_the_reconcile_task_at_once(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.jobs import schedule
    from app.jobs.payments import reconcile_payment

    monkeypatch.undo()  # drop the suite's recording stand-in and look at the real call
    sent: list[dict[str, object]] = []
    monkeypatch.setattr(reconcile_payment, "apply_async", lambda **kw: sent.append(kw))
    pid = uuid.uuid4()
    assert await schedule.schedule_reconcile(pid) is True
    assert len(sent) == 1 and sent[0]["args"] == (str(pid),)
    assert "countdown" not in sent[0]  # not delayed like the 30-second re-check
    assert reconcile_payment.name == "payments.reconcile"


async def test_schedule_reconcile_reports_a_failure_instead_of_raising(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from app.jobs import schedule

    def down(_: uuid.UUID) -> None:
        raise OSError("no route to redis")

    monkeypatch.setattr(schedule, "enqueue_reconcile", down)
    assert await schedule.schedule_reconcile(uuid.uuid4()) is False
