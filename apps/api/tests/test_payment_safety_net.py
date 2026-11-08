"""The payment safety net: the 24 hour sweep, the needs_review status, and the admin payments list."""

import ast
import logging
import re
import subprocess
import sys
import textwrap
import uuid
from pathlib import Path

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncEngine

from app.config import get_settings
from app.integrations.payments.base import ProviderStatus
from app.jobs.payments import expire_stale_job, recheck_payment_job, sweep_pending_job
from app.repositories.payments import PaymentWorkerRepository
from app.services.payments import PaymentService
from tests.actors import Actor, make_actor
from tests.payment_helpers import (
    FAIL_PHONE,
    backdate,
    candidate,
    count,
    employer,
    payment_row,
    post_callback,
    provider,
    request_id_of,
    start,
    status,
)

API_DIR = Path(__file__).resolve().parent.parent
FEE = get_settings().unlock_fee_kes


async def expired_payment(
    client: httpx.AsyncClient, engine: AsyncEngine, phone: str = "0712345678"
) -> tuple[str, Actor, Actor]:
    """A payment that was never settled and has been expired by the expiry job."""
    boss, cand = await employer(engine), await candidate(engine)
    pid = str((await start(client, boss, cand, phone)).json()["payment_id"])
    await backdate(engine, pid, 16 * 60)
    assert await expire_stale_job() == 1
    assert (await payment_row(engine, pid))["status"] == "expired"
    return pid, boss, cand


async def last_asked(engine: AsyncEngine, payment_id: str, seconds_ago: int | None) -> None:
    """Pretend the provider was last asked about this payment `seconds_ago` seconds ago."""
    async with engine.begin() as conn:
        await conn.execute(
            text(
                "UPDATE payments SET last_queried_at = "
                "CASE WHEN cast(:s AS integer) IS NULL THEN NULL "
                "ELSE now() - make_interval(secs => cast(:s AS integer)) END "
                "WHERE id = :id"
            ),
            {"s": seconds_ago, "id": uuid.UUID(payment_id)},
        )


def answer_with(monkeypatch: pytest.MonkeyPatch, result: ProviderStatus) -> list[str]:
    """Make the provider give this answer to every question. Returns the request ids asked."""
    asked: list[str] = []

    async def fixed(request_id: str) -> ProviderStatus:
        asked.append(request_id)
        return result

    monkeypatch.setattr(provider(), "query_status", fixed)
    return asked


# --- (a) the sweep keeps asking about expired payments for 24 hours --------------------------


async def test_the_sweep_finds_a_late_success_on_an_expired_payment(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, caplog: pytest.LogCaptureFixture
) -> None:
    pid, boss, cand = await expired_payment(client, owner_engine)
    await provider().complete(await request_id_of(owner_engine, pid))  # the callback was lost
    await last_asked(owner_engine, pid, 6 * 60)
    with caplog.at_level(logging.WARNING):
        assert await sweep_pending_job() == 1
    row = await payment_row(owner_engine, pid)
    assert row["status"] == "paid" and row["mpesa_receipt"] and row["paid_at"] is not None
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 1
    assert "late success" in caplog.text
    contact = await client.get(
        f"/api/candidates/{cand.user_id}/contact", headers=boss.headers(False)
    )
    assert contact.status_code == 200  # the employer got what they paid for


async def test_a_late_success_goes_through_reconcile_and_nothing_else(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    pid, _, _ = await expired_payment(client, owner_engine)
    await last_asked(owner_engine, pid, 6 * 60)
    seen: list[uuid.UUID] = []
    real = PaymentService.reconcile

    async def spy(self: PaymentService, payment_id: uuid.UUID) -> str:
        seen.append(payment_id)
        return await real(self, payment_id)

    monkeypatch.setattr(PaymentService, "reconcile", spy)
    await sweep_pending_job()
    assert seen == [uuid.UUID(pid)]


async def test_the_sweep_does_not_ask_about_an_expired_payment_too_often(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    pid, _, _ = await expired_payment(client, owner_engine)
    asked = answer_with(monkeypatch, ProviderStatus("pending"))
    await last_asked(owner_engine, pid, 60)  # asked a minute ago
    assert await sweep_pending_job() == 0 and asked == []
    await last_asked(owner_engine, pid, 5 * 60 + 5)
    assert await sweep_pending_job() == 1 and len(asked) == 1
    assert await sweep_pending_job() == 0 and len(asked) == 1  # it was just asked
    assert (await payment_row(owner_engine, pid))["status"] == "expired"


async def test_the_sweep_stops_asking_after_24_hours(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    pid, _, _ = await expired_payment(client, owner_engine)
    asked = answer_with(monkeypatch, ProviderStatus("pending"))
    await last_asked(owner_engine, pid, None)
    await backdate(owner_engine, pid, 23 * 3600)  # 23h16m old: still inside the window
    await last_asked(owner_engine, pid, None)
    assert await sweep_pending_job() == 1
    await backdate(owner_engine, pid, 2 * 3600)  # now older than 24 hours
    await last_asked(owner_engine, pid, 10 * 60)
    assert await sweep_pending_job() == 0
    assert len(asked) == 1


async def test_the_sweep_leaves_failed_paid_and_review_payments_alone(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    failed, _, _ = await expired_payment(client, owner_engine, FAIL_PHONE)
    await provider().complete(await request_id_of(owner_engine, failed))
    await recheck_payment_job(uuid.UUID(failed))  # expired + failed answer stays expired
    async with owner_engine.begin() as conn:
        await conn.execute(
            text("UPDATE payments SET status = 'failed', failure_reason = 'failed' WHERE id = :i"),
            {"i": uuid.UUID(failed)},
        )
    review, _, _ = await expired_payment(client, owner_engine)
    answer_with(monkeypatch, ProviderStatus("succeeded", receipt="MOCKWRONG1", amount_kes=1))
    await last_asked(owner_engine, review, 6 * 60)
    assert await sweep_pending_job() == 1  # moves it to needs_review
    asked = answer_with(monkeypatch, ProviderStatus("pending"))
    await last_asked(owner_engine, failed, 3600)
    await last_asked(owner_engine, review, 3600)
    assert await sweep_pending_job() == 0 and asked == []


# --- (b) needs_review ------------------------------------------------------------------------


async def test_a_wrong_amount_is_held_for_review_and_never_unlocks(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    pid = (await start(client, boss, cand)).json()["payment_id"]
    rid = await request_id_of(owner_engine, pid)
    answer_with(monkeypatch, ProviderStatus("succeeded", receipt="MOCKSHORT1", amount_kes=1))
    assert (await post_callback(client, rid)).status_code == 200

    row = await payment_row(owner_engine, pid)
    assert row["status"] == "needs_review" and row["review_reason"] == "amount_mismatch"
    assert row["reported_amount_kes"] == 1 and row["reported_receipt"] == "MOCKSHORT1"
    assert row["mpesa_receipt"] is None and row["paid_at"] is None  # not confirmed as paid
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 0
    contact = await client.get(
        f"/api/candidates/{cand.user_id}/contact", headers=boss.headers(False)
    )
    assert contact.status_code == 403 and contact.json()["error"]["code"] == "not_unlocked"
    seen = (await status(client, boss, pid)).json()
    assert seen["status"] == "needs_review" and seen["unlocked"] is False


@pytest.mark.parametrize(
    ("answer", "reason"),
    [
        (ProviderStatus("succeeded", receipt=None, amount_kes=FEE), "missing_receipt"),
        (ProviderStatus("succeeded", receipt="", amount_kes=FEE), "missing_receipt"),
        (ProviderStatus("succeeded", receipt="MOCKOK12", amount_kes=None), "amount_mismatch"),
        (ProviderStatus("succeeded", receipt="MOCKOK12", amount_kes=FEE + 1), "amount_mismatch"),
        (ProviderStatus("succeeded", receipt="bad receipt!", amount_kes=FEE), "invalid_receipt"),
        (ProviderStatus("succeeded", receipt="AB", amount_kes=FEE), "invalid_receipt"),
    ],
)
async def test_every_kind_of_mismatch_is_held_for_review(
    client: httpx.AsyncClient,
    owner_engine: AsyncEngine,
    monkeypatch: pytest.MonkeyPatch,
    answer: ProviderStatus,
    reason: str,
) -> None:
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    pid = (await start(client, boss, cand)).json()["payment_id"]
    answer_with(monkeypatch, answer)
    assert await recheck_payment_job(uuid.UUID(pid)) == "needs_review"
    row = await payment_row(owner_engine, pid)
    assert row["status"] == "needs_review" and row["review_reason"] == reason
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 0


async def test_a_receipt_that_already_paid_for_another_payment_is_held_for_review(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    boss1, boss2, cand = (
        await employer(owner_engine),
        await employer(owner_engine),
        await candidate(owner_engine),
    )
    first = (await start(client, boss1, cand)).json()["payment_id"]
    second = (await start(client, boss2, cand)).json()["payment_id"]
    answer_with(monkeypatch, ProviderStatus("succeeded", receipt="MOCKSAME99", amount_kes=FEE))
    assert await recheck_payment_job(uuid.UUID(first)) == "fulfilled"
    assert await recheck_payment_job(uuid.UUID(second)) == "needs_review"
    row = await payment_row(owner_engine, second)
    assert row["status"] == "needs_review" and row["review_reason"] == "receipt_reused"
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 1


async def test_a_late_wrong_amount_on_an_expired_payment_is_held_for_review(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    pid, _, _ = await expired_payment(client, owner_engine)
    await last_asked(owner_engine, pid, 6 * 60)
    answer_with(monkeypatch, ProviderStatus("succeeded", receipt="MOCKLATE12", amount_kes=FEE - 1))
    assert await sweep_pending_job() == 1
    assert (await payment_row(owner_engine, pid))["status"] == "needs_review"
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 0


async def test_needs_review_is_final_until_a_person_decides(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Even if the provider later reports the right amount, nothing asks it again or unlocks."""
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    pid = (await start(client, boss, cand)).json()["payment_id"]
    rid = await request_id_of(owner_engine, pid)
    answer_with(monkeypatch, ProviderStatus("succeeded", receipt="MOCKSHORT1", amount_kes=1))
    assert await recheck_payment_job(uuid.UUID(pid)) == "needs_review"

    asked = answer_with(
        monkeypatch, ProviderStatus("succeeded", receipt="MOCKFIXED1", amount_kes=FEE)
    )
    assert await recheck_payment_job(uuid.UUID(pid)) == "needs_review"
    assert (await post_callback(client, rid)).status_code == 200
    await sweep_pending_job()
    await expire_stale_job()
    assert (await status(client, boss, pid)).json()["status"] == "needs_review"
    assert asked == []  # the provider was not even asked
    row = await payment_row(owner_engine, pid)
    assert row["status"] == "needs_review" and row["reported_receipt"] == "MOCKSHORT1"
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 0


async def test_the_database_function_itself_refuses_a_needs_review_payment(
    client: httpx.AsyncClient,
    owner_engine: AsyncEngine,
    app_engine: AsyncEngine,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    pid = (await start(client, boss, cand)).json()["payment_id"]
    rid = await request_id_of(owner_engine, pid)
    answer_with(monkeypatch, ProviderStatus("succeeded", receipt="MOCKSHORT1", amount_kes=1))
    await recheck_payment_job(uuid.UUID(pid))
    async with app_engine.begin() as conn:  # the runtime login, calling the function directly
        result = (
            await conn.execute(text("SELECT fulfil_payment(:c, 'MOCKFORCE1')"), {"c": rid})
        ).scalar_one()
    assert result == "needs_review"
    assert (await payment_row(owner_engine, pid))["status"] == "needs_review"
    assert await count(owner_engine, "SELECT count(*) FROM unlocks") == 0


async def test_a_needs_review_row_must_say_why(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    pid = (await start(client, boss, cand)).json()["payment_id"]
    with pytest.raises(DBAPIError):
        async with owner_engine.begin() as conn:
            await conn.execute(
                text("UPDATE payments SET status = 'needs_review' WHERE id = :i"),
                {"i": uuid.UUID(pid)},
            )


async def test_the_employer_cannot_pay_again_while_a_payment_is_under_review(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    pid = (await start(client, boss, cand)).json()["payment_id"]
    answer_with(monkeypatch, ProviderStatus("succeeded", receipt="MOCKSHORT1", amount_kes=1))
    await recheck_payment_job(uuid.UUID(pid))
    again = await start(client, boss, cand)
    assert again.status_code == 409
    assert again.json()["error"]["code"] == "payment_under_review"
    assert "reviewed" in again.json()["error"]["message"]
    assert await count(owner_engine, "SELECT count(*) FROM payments") == 1
    other = await start(client, await employer(owner_engine), cand)  # others are not affected
    assert other.status_code == 201


def test_migration_0006_goes_down_and_up_again(owner_engine: AsyncEngine) -> None:
    """A fresh database gets 0006 from the suite setup; this checks the way back and forward."""

    def alembic(*args: str) -> None:
        subprocess.run(  # noqa: S603
            [sys.executable, "-m", "alembic", *args], cwd=API_DIR, check=True, capture_output=True
        )

    try:
        alembic("downgrade", "0005")
        alembic("upgrade", "head")
    finally:
        alembic("upgrade", "head")


async def test_downgrading_0006_turns_review_rows_into_expired(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    pid = (await start(client, boss, cand)).json()["payment_id"]
    answer_with(monkeypatch, ProviderStatus("succeeded", receipt="MOCKSHORT1", amount_kes=1))
    await recheck_payment_job(uuid.UUID(pid))

    def alembic(*args: str) -> None:
        subprocess.run(  # noqa: S603
            [sys.executable, "-m", "alembic", *args], cwd=API_DIR, check=True, capture_output=True
        )

    try:
        alembic("downgrade", "0005")
        async with owner_engine.connect() as conn:
            now = (
                await conn.execute(
                    text("SELECT status FROM payments WHERE id = :i"), {"i": uuid.UUID(pid)}
                )
            ).scalar_one()
        assert now == "expired"
    finally:
        alembic("upgrade", "head")


# --- (c) GET /api/admin/payments -------------------------------------------------------------

LIST = "/api/admin/payments"


async def admin(engine: AsyncEngine) -> Actor:
    return await make_actor(engine, "admin")


async def seed_payments(engine: AsyncEngine, n: int, status_: str = "failed") -> list[str]:
    """n payments of one status with distinct creation times, oldest first."""
    ids = []
    boss = await employer(engine)
    async with engine.begin() as conn:
        for i in range(n):
            cand = await make_actor(engine, "seeker")
            pid = uuid.uuid4()
            ids.append(str(pid))
            await conn.execute(
                text(
                    "INSERT INTO payments (id, user_id, target_type, target_id, amount_kes, phone, "
                    "status, checkout_request_id, expires_at, created_at, failure_reason, "
                    "review_reason) VALUES (:id, :u, 'unlock', :t, 500, '254712345678', :s, :c, "
                    "now() + interval '1 day', now() - make_interval(mins => :age), "
                    "CASE WHEN :s = 'failed' THEN 'failed' END, "
                    "CASE WHEN :s = 'needs_review' THEN 'amount_mismatch' END)"
                ),
                {
                    "id": pid,
                    "u": boss.user_id,
                    "t": cand.user_id,
                    "s": status_,
                    "c": f"ws_CO_{pid}",
                    "age": n - i,
                },
            )
    return ids


async def test_admin_payments_is_admin_only(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    assert (await client.get(LIST)).status_code == 401
    for who in (
        await make_actor(owner_engine, "seeker"),
        await employer(owner_engine),
        await make_actor(owner_engine, "employer", approval="pending"),
    ):
        r = await client.get(LIST, headers=who.headers(False))
        assert r.status_code == 403, who.role
    ok = await client.get(LIST, headers=(await admin(owner_engine)).headers(False))
    assert ok.status_code == 200 and ok.json() == {
        "items": [],
        "next_cursor": None,
        "needs_review_count": 0,
    }


async def test_the_phone_number_shows_only_its_last_three_digits(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    await start(client, boss, cand, "0712345678")
    me = await admin(owner_engine)
    r = await client.get(LIST, headers=me.headers(False))
    item = r.json()["items"][0]
    assert item["phone"] == "*********678"
    raw = r.text
    assert "254712345678" not in raw and "0712345678" not in raw and "712345" not in raw
    assert item["employer_name"] and item["status"] == "pending"
    assert item["amount_kes"] == FEE and item["target_id"] == str(cand.user_id)


async def test_admin_payments_pages_newest_first_without_gaps_or_repeats(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    ids = await seed_payments(owner_engine, 7)
    me = await admin(owner_engine)
    seen: list[str] = []
    cursor = None
    pages = 0
    while True:
        params: dict[str, str | int] = {"limit": 3}
        if cursor:
            params["cursor"] = cursor
        body = (await client.get(LIST, params=params, headers=me.headers(False))).json()
        seen += [i["id"] for i in body["items"]]
        pages += 1
        cursor = body["next_cursor"]
        if cursor is None:
            break
    assert pages == 3 and seen == list(reversed(ids))  # newest first, each exactly once


async def test_admin_payments_filters_by_status_and_finds_needs_review(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    await seed_payments(owner_engine, 2, "failed")
    review = await seed_payments(owner_engine, 2, "needs_review")
    await seed_payments(owner_engine, 1, "expired")
    me = await admin(owner_engine)

    everything = (await client.get(LIST, headers=me.headers(False))).json()
    assert len(everything["items"]) == 5 and everything["needs_review_count"] == 2

    waiting = (
        await client.get(LIST, params={"status": "needs_review"}, headers=me.headers(False))
    ).json()
    assert [i["id"] for i in waiting["items"]] == list(reversed(review))
    assert all(
        i["status"] == "needs_review" and i["review_reason"] == "amount_mismatch"
        for i in waiting["items"]
    )
    assert waiting["needs_review_count"] == 2

    only_failed = (
        await client.get(LIST, params={"status": "failed"}, headers=me.headers(False))
    ).json()
    assert (
        len(only_failed["items"]) == 2 and only_failed["needs_review_count"] == 2
    )  # count ignores the filter


async def test_a_held_payment_shows_what_the_provider_reported(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    pid = (await start(client, boss, cand)).json()["payment_id"]
    answer_with(monkeypatch, ProviderStatus("succeeded", receipt="MOCKSHORT1", amount_kes=1))
    await recheck_payment_job(uuid.UUID(pid))
    me = await admin(owner_engine)
    item = (
        await client.get(LIST, params={"status": "needs_review"}, headers=me.headers(False))
    ).json()["items"][0]
    assert item["id"] == pid and item["amount_kes"] == FEE
    assert item["reported_amount_kes"] == 1 and item["reported_receipt"] == "MOCKSHORT1"
    assert item["review_reason"] == "amount_mismatch" and item["mpesa_receipt"] is None


@pytest.mark.parametrize(
    "params",
    [{"status": "bogus"}, {"limit": 0}, {"limit": 101}, {"cursor": "not-a-cursor"}],
)
async def test_admin_payments_rejects_bad_query_values(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, params: dict[str, str | int]
) -> None:
    me = await admin(owner_engine)
    r = await client.get(LIST, params=params, headers=me.headers(False))
    assert r.status_code == 422 and r.json()["error"]["code"] == "validation_error"


# --- (d) the no-acting-user repository may touch only its own two tables ------------------------

WORKER_TABLES = {"payments", "payment_callbacks"}
REPO_FILE = API_DIR / "app" / "repositories" / "payments.py"
_TABLE_AFTER = re.compile(
    r"(?i)\b(?:from|join|into|update|delete\s+from|truncate(?:\s+table)?|table|only|using)\s+"
    r"(?:only\s+)?([a-z_][a-z0-9_.]*)"
)


def worker_class_violations(source: str, all_tables: set[str], model_names: set[str]) -> list[str]:
    """Everything the class does that a no-user repository should not: names a table outside
    WORKER_TABLES in its SQL, builds SQL from anything but the fixed column list, or reaches the
    ORM models."""
    tree = ast.parse(textwrap.dedent(source))
    cls = next(
        n
        for n in ast.walk(tree)
        if isinstance(n, ast.ClassDef) and n.name == "PaymentWorkerRepository"
    )
    problems: list[str] = []
    docstrings = {
        ast.get_docstring(n, clean=False)
        for n in ast.walk(cls)
        if isinstance(n, ast.ClassDef | ast.FunctionDef | ast.AsyncFunctionDef)
    }
    strings: list[str] = []
    for node in ast.walk(cls):
        if isinstance(node, ast.Constant) and isinstance(node.value, str):
            if node.value not in docstrings:
                strings.append(node.value)
        elif isinstance(node, ast.FormattedValue):
            # Only the fixed column list may be spliced into SQL; a spliced table name could be
            # anything, so it is refused outright.
            if not (isinstance(node.value, ast.Name) and node.value.id == "_COLUMNS"):
                problems.append(f"SQL built from {ast.unparse(node.value)}")
        elif isinstance(node, ast.Name) and node.id in model_names | {
            "select",
            "insert",
            "update",
            "delete",
            "Table",
            "func",
        }:
            problems.append(f"uses {node.id}")
    for sql in strings:
        for table in _TABLE_AFTER.findall(sql):
            if table.lower() not in WORKER_TABLES:
                problems.append(f"SQL touches {table}")
        for table in all_tables - WORKER_TABLES:
            if re.search(rf"(?i)(?<![a-z0-9_]){re.escape(table)}(?![a-z0-9_])", sql):
                problems.append(f"SQL names {table}")
    return sorted(set(problems))


async def all_table_names(engine: AsyncEngine) -> set[str]:
    async with engine.connect() as conn:
        rows = await conn.execute(
            text("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")
        )
        return {r[0] for r in rows}


def model_class_names() -> set[str]:
    from app import models

    return {
        n
        for n, v in vars(models).items()
        if isinstance(v, type) and v.__module__ == models.__name__
    }


async def test_the_worker_repository_touches_only_payments_and_payment_callbacks(
    owner_engine: AsyncEngine,
) -> None:
    tables = await all_table_names(owner_engine)
    assert {
        "users",
        "unlocks",
        "seeker_contacts",
        "audit_log",
    } <= tables  # the scan has real targets
    source = REPO_FILE.read_text(encoding="utf-8")
    assert worker_class_violations(source, tables, model_class_names()) == []
    # and the class under test really is the one that uses both tables
    assert PaymentWorkerRepository.__name__ in source


@pytest.mark.parametrize(
    ("sql", "expected"),
    [
        ('"SELECT * FROM users WHERE id = :i"', "SQL touches users"),
        ('"SELECT 1 FROM payments p JOIN unlocks u ON u.payment_id = p.id"', "SQL touches unlocks"),
        ('"UPDATE seeker_profiles SET status = 1"', "SQL touches seeker_profiles"),
        ('"INSERT INTO audit_log (action) VALUES (1)"', "SQL touches audit_log"),
        ('"DELETE FROM sessions"', "SQL touches sessions"),
        ('"SELECT 1 FROM payments WHERE user_id IN (SELECT id FROM users)"', "SQL touches users"),
        ('"SELECT 1 /* unlocks */ FROM payments"', "SQL names unlocks"),
        ('f"SELECT 1 FROM {self.table}"', "SQL built from self.table"),
        ('f"SELECT 1 FROM payments WHERE x = {table_name}"', "SQL built from table_name"),
    ],
)
async def test_the_worker_repository_scan_catches_a_class_that_strays(
    owner_engine: AsyncEngine, sql: str, expected: str
) -> None:
    """The scan is only worth having if it fails when the class does something it should not."""
    bad = f"class PaymentWorkerRepository:\n    async def go(self):\n        return text({sql})\n"
    found = worker_class_violations(bad, await all_table_names(owner_engine), model_class_names())
    assert expected in found


def test_the_worker_repository_scan_catches_orm_use() -> None:
    bad = "class PaymentWorkerRepository:\n    async def go(self):\n        return select(User)\n"
    found = worker_class_violations(bad, {"payments", "users"}, {"User"})
    assert "uses User" in found and "uses select" in found


def test_the_worker_repository_scan_ignores_its_own_docstring() -> None:
    ok = (
        "class PaymentWorkerRepository:\n"
        '    """Used by the users of the jobs; mentions users and unlocks only in prose."""\n'
        "    async def go(self):\n"
        '        return text("SELECT 1 FROM payments")\n'
    )
    assert worker_class_violations(ok, {"payments", "users", "unlocks"}, set()) == []
