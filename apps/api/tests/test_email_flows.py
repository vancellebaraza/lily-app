"""Which actions send which email, and that a failed send never breaks them."""

import re
import time
import uuid
from typing import Any

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from app.config import get_settings
from app.jobs import schedule
from app.jobs.payments import recheck_payment_job
from tests.actors import make_actor
from tests.payment_helpers import (
    candidate,
    employer,
    pay_and_confirm,
    payment_row,
    post_callback,
    request_id_of,
    start,
)
from tests.test_auth import EMPLOYER, SEEKER, outbox, signup, token_from_email
from tests.test_payment_resolution import held, resolve

NEW_PASSWORD = "a brand new password"


def sent(template: str) -> list[Any]:
    return [m for m in outbox().outbox if m.template == template]


async def address_of(engine: AsyncEngine, user_id: uuid.UUID) -> str:
    async with engine.connect() as conn:
        return str(
            (
                await conn.execute(text("SELECT email FROM users WHERE id = :u"), {"u": user_id})
            ).scalar_one()
        )


async def request_reset(client: httpx.AsyncClient, email: str) -> httpx.Response:
    return await client.post("/api/auth/reset-request", json={"email": email})


# --- forgot password, end to end --------------------------------------------------------------


@pytest.mark.parametrize("person", [SEEKER, EMPLOYER])
async def test_forgot_password_from_request_to_signed_out_everywhere(
    person: dict[str, str], client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "app_base_url", "https://app.example.com")
    await signup(client, person)
    address = person["email"].lower()
    creds = {"email": address, "password": person["password"]}
    assert (await client.post("/api/auth/login", json=creds)).status_code == 200
    assert (await request_reset(client, address)).status_code == 202
    [email] = sent("reset_password")
    assert email.to == address
    link = re.search(r"https://app\.example\.com/reset-password\?token=([\w-]+)", email.body)
    assert link and link.group(0) in email.html

    body = {"token": link.group(1), "new_password": NEW_PASSWORD}
    assert (await client.post("/api/auth/reset", json=body)).status_code == 200
    assert (await client.get("/api/auth/me")).status_code == 401
    assert (await client.post("/api/auth/reset", json=body)).status_code == 422  # single use
    [notice] = sent("password_changed")  # once, and not for the refused second use
    assert notice.to == address and "token=" not in notice.body
    creds["password"] = NEW_PASSWORD
    assert (await client.post("/api/auth/login", json=creds)).status_code == 200


async def test_an_expired_reset_link_is_refused(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    await signup(client)
    await request_reset(client, "jane@example.com")
    token = token_from_email()
    async with owner_engine.begin() as conn:
        minutes = (
            await conn.execute(
                text(
                    "SELECT round(extract(epoch FROM expires_at - now()) / 60) FROM password_resets"
                )
            )
        ).scalar_one()
        assert 59 <= minutes <= 60
        await conn.execute(
            text("UPDATE password_resets SET expires_at = now() - interval '1 second'")
        )
    r = await client.post("/api/auth/reset", json={"token": token, "new_password": NEW_PASSWORD})
    assert r.status_code == 422 and r.json()["error"]["fields"] == {"token": "invalid"}
    assert sent("password_changed") == []


@pytest.mark.parametrize("address", ["jane@example.com", "ghost@example.com"])
async def test_reset_requests_are_limited_per_address_known_or_not(
    address: str, client: httpx.AsyncClient
) -> None:
    await signup(client)
    codes = [(await request_reset(client, address)).status_code for _ in range(4)]
    assert codes == [202, 202, 202, 429]
    assert len(sent("reset_password")) == (3 if address.startswith("jane") else 0)


# --- the other triggers -----------------------------------------------------------------------


async def test_signup_sends_one_confirmation(client: httpx.AsyncClient) -> None:
    await signup(client)
    [email] = outbox().outbox
    assert email.template == "verify_email" and email.to == "jane@example.com"


async def test_an_approval_emails_the_employer_without_the_admin_note(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    admin = await make_actor(owner_engine, "admin")
    boss = await employer(owner_engine, "pending")
    url = f"/api/admin/approvals/{boss.user_id}/approve"
    note = {"reason": "internal note"}
    assert (await client.post(url, json=note, headers=admin.headers())).status_code == 200
    [email] = outbox().outbox
    assert email.template == "employer_approved"
    assert email.to == await address_of(owner_engine, boss.user_id)
    assert "internal note" not in email.body + email.html
    assert (await client.post(url, headers=admin.headers())).status_code == 409
    assert len(outbox().outbox) == 1


async def test_a_rejection_emails_the_reason(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    admin = await make_actor(owner_engine, "admin")
    boss = await employer(owner_engine, "pending")
    r = await client.post(
        f"/api/admin/approvals/{boss.user_id}/reject",
        json={"reason": "Registration not found."},
        headers=admin.headers(),
    )
    assert r.status_code == 200
    [email] = outbox().outbox
    assert email.template == "employer_rejected"
    assert email.to == await address_of(owner_engine, boss.user_id)
    assert "Reason: Registration not found." in email.body


async def test_a_payment_sends_one_receipt_however_often_it_is_reported(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    pid = await pay_and_confirm(client, owner_engine, boss, cand)
    await post_callback(client, await request_id_of(owner_engine, pid))
    await recheck_payment_job(uuid.UUID(pid))
    [email] = sent("payment_received")
    row = await payment_row(owner_engine, pid)
    assert email.to == await address_of(owner_engine, boss.user_id)
    assert row["mpesa_receipt"] in email.body and f"KES {row['amount_kes']:,}" in email.body
    async with owner_engine.connect() as conn:
        private = (
            await conn.execute(
                text("SELECT full_name FROM users WHERE id = :u"), {"u": cand.user_id}
            )
        ).scalar_one()
    assert "254712345678" not in email.body and str(private) not in email.html.split("<h1")[1]


async def test_an_admin_confirm_sends_one_receipt_and_a_reject_none(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    admin = await make_actor(owner_engine, "admin")
    pid, boss, _ = await held(client, owner_engine, monkeypatch)
    assert sent("payment_received") == []
    for _ in range(2):
        assert (await resolve(client, admin, pid)).status_code == 200
    [email] = sent("payment_received")
    assert "MOCKSHORT1" in email.body
    assert email.to == await address_of(owner_engine, boss.user_id)
    other, _, _ = await held(client, owner_engine, monkeypatch, receipt="MOCKSHORT2")
    assert (await resolve(client, admin, other, "reject")).status_code == 200
    assert len(sent("payment_received")) == 1


# --- a failed send never breaks anything ------------------------------------------------------


@pytest.fixture(params=["error", "hang"])
def broken_queue(request: pytest.FixtureRequest, monkeypatch: pytest.MonkeyPatch) -> list[str]:
    tried: list[str] = []

    def enqueue(payload: dict[str, Any]) -> None:
        tried.append(payload["template"])
        if request.param == "hang":
            time.sleep(0.6)
        raise ConnectionError("no queue")

    monkeypatch.setattr(schedule, "enqueue_email", enqueue)
    monkeypatch.setattr(schedule, "QUEUE_TIMEOUT_SECONDS", 0.2)
    return tried


async def test_the_account_actions_succeed_when_email_cannot_be_queued(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, broken_queue: list[str]
) -> None:
    assert (await signup(client)).status_code == 201
    assert (await request_reset(client, "jane@example.com")).status_code == 202
    admin = await make_actor(owner_engine, "admin")
    first, second = await employer(owner_engine, "pending"), await employer(owner_engine, "pending")
    base = "/api/admin/approvals"
    ok = await client.post(f"{base}/{first.user_id}/approve", headers=admin.headers())
    no = await client.post(
        f"{base}/{second.user_id}/reject", json={"reason": "r"}, headers=admin.headers()
    )
    assert (ok.status_code, no.status_code) == (200, 200)
    assert broken_queue == [
        "verify_email",
        "reset_password",
        "employer_approved",
        "employer_rejected",
    ]


@pytest.mark.parametrize(
    ("delay", "message"),
    [(0.0, "could not queue an email"), (0.6, "it may still be sent")],
)
async def test_the_log_says_whether_the_email_is_lost_or_only_slow(
    delay: float,
    message: str,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    def enqueue(_: dict[str, Any]) -> None:
        time.sleep(delay)
        raise ConnectionError("no queue")

    monkeypatch.setattr(schedule, "enqueue_email", enqueue)
    monkeypatch.setattr(schedule, "QUEUE_TIMEOUT_SECONDS", 0.2)
    assert await schedule.schedule_email("jane@example.com", "password_changed") is False
    assert message in caplog.text and "jane@example.com" not in caplog.text


async def test_a_payment_still_unlocks_when_email_cannot_be_queued(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, broken_queue: list[str]
) -> None:
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    pid = await pay_and_confirm(client, owner_engine, boss, cand)
    assert (await payment_row(owner_engine, pid))["status"] == "paid"
    assert broken_queue == ["payment_received"]
    assert (await start(client, boss, cand)).status_code == 409  # already unlocked


async def test_a_payment_still_unlocks_when_the_email_cannot_be_prepared(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def broken(*_: Any) -> None:
        raise RuntimeError("no user lookup")

    monkeypatch.setattr("app.repositories.accounts.AccountRepository.by_id", broken)
    boss, cand = await employer(owner_engine), await candidate(owner_engine)
    pid = await pay_and_confirm(client, owner_engine, boss, cand)
    assert (await payment_row(owner_engine, pid))["status"] == "paid"
    assert sent("payment_received") == []
