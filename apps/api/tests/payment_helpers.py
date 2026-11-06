"""Shared helpers for the payment tests."""

import json
import uuid
from typing import Any, cast

import httpx
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from app.config import get_settings
from app.integrations.payments import get_payment_provider
from app.integrations.payments.mock import MockPaymentProvider
from tests.actors import Actor, make_actor
from tests.search_helpers import make_candidate

PHONE = "0712345678"
FAIL_PHONE = "0712345670"  # ends in 0: the mock fails it


def provider() -> MockPaymentProvider:
    return cast(MockPaymentProvider, get_payment_provider())


def callback_url(secret: str | None = None) -> str:
    return f"/api/payments/callback/{secret or get_settings().payment_callback_secret}"


async def employer(engine: AsyncEngine, approval: str = "approved") -> Actor:
    return await make_actor(engine, "employer", approval=approval)


async def candidate(engine: AsyncEngine, **over: Any) -> Actor:
    return await make_candidate(engine, **over)


async def start(
    client: httpx.AsyncClient,
    boss: Actor,
    cand: Actor | uuid.UUID,
    phone: str = PHONE,
    **extra: Any,
) -> httpx.Response:
    cid = cand.user_id if isinstance(cand, Actor) else cand
    body = {"candidate_id": str(cid), "phone": phone, **extra}
    return await client.post("/api/payments/stk", json=body, headers=boss.headers())


async def status(client: httpx.AsyncClient, boss: Actor, payment_id: str) -> httpx.Response:
    return await client.get(f"/api/payments/{payment_id}/status", headers=boss.headers(False))


async def payment_row(engine: AsyncEngine, payment_id: str) -> dict[str, Any]:
    async with engine.connect() as conn:
        row = (
            (
                await conn.execute(
                    text("SELECT * FROM payments WHERE id = :id"), {"id": uuid.UUID(payment_id)}
                )
            )
            .mappings()
            .one()
        )
    return dict(row)


async def request_id_of(engine: AsyncEngine, payment_id: str) -> str:
    return str((await payment_row(engine, payment_id))["checkout_request_id"])


async def count(engine: AsyncEngine, sql: str, **params: Any) -> int:
    async with engine.connect() as conn:
        return int((await conn.execute(text(sql), params)).scalar_one())


async def post_callback(client: httpx.AsyncClient, request_id: str, **extra: Any) -> httpx.Response:
    body = {"checkout_request_id": request_id, "result_code": 0, **extra}
    return await client.post(callback_url(), content=json.dumps(body))


async def pay_and_confirm(
    client: httpx.AsyncClient, engine: AsyncEngine, boss: Actor, cand: Actor, phone: str = PHONE
) -> str:
    """Start a payment, let the mock provider finish it, and deliver its callback."""
    r = await start(client, boss, cand, phone)
    assert r.status_code == 201, r.text
    pid = r.json()["payment_id"]
    request_id = await request_id_of(engine, pid)
    await provider().complete(request_id)
    assert (await post_callback(client, request_id)).status_code == 200
    return str(pid)


async def backdate(engine: AsyncEngine, payment_id: str, seconds: int) -> None:
    """Make a payment look `seconds` older (creation, expiry and last query)."""
    async with engine.begin() as conn:
        await conn.execute(
            text(
                "UPDATE payments SET created_at = created_at - make_interval(secs => :s), "
                "expires_at = expires_at - make_interval(secs => :s), "
                "last_queried_at = last_queried_at - make_interval(secs => :s) WHERE id = :id"
            ),
            {"s": seconds, "id": uuid.UUID(payment_id)},
        )
