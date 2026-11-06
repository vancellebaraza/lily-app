"""Mock payment provider for development and tests. No real money, no network.

A phone ending in 0 fails (user_cancelled); any other number succeeds. The state of each request
lives in Redis, so the API process and a Celery worker see the same answers. About
`mock_payment_delay_seconds` after a push, an in-process task settles the request and posts a
callback through the same handler the real provider uses (the "sink"). Tests switch the delay
task off and use `complete()` and `deliver_callback()` instead, so they never sleep.
"""

import asyncio
import json
import logging
import secrets
import time
from collections.abc import Awaitable, Callable

from app.config import get_settings
from app.integrations.payments.base import PaymentProvider, ProviderError, ProviderStatus
from app.redis_client import get_redis

log = logging.getLogger(__name__)

CallbackSink = Callable[[bytes], Awaitable[None]]
_KEY = "mockpay:"
_TTL_SECONDS = 3600


class MockPaymentProvider(PaymentProvider):
    def __init__(self, callback_sink: CallbackSink | None = None) -> None:
        self.callback_sink = callback_sink
        self.pushes: list[dict[str, object]] = []  # what was started in this process (tests)
        self._tasks: set[asyncio.Task[None]] = set()

    async def start_push(self, *, amount_kes: int, phone: str, reference: str) -> str:
        settings = get_settings()
        request_id = f"ws_CO_{secrets.token_hex(8)}"
        fails = phone.endswith("0")
        record = {
            "amount": amount_kes,
            "reference": reference,
            "outcome": "failed" if fails else "succeeded",
            "receipt": None if fails else f"MOCK{secrets.token_hex(4).upper()}",
            "failure_code": "user_cancelled" if fails else None,
            "settles_at": time.time() + settings.mock_payment_delay_seconds,
        }
        try:
            await get_redis().set(_KEY + request_id, json.dumps(record), ex=_TTL_SECONDS)
        except Exception as exc:
            raise ProviderError("mock provider store unavailable") from exc
        self.pushes.append({"request_id": request_id, "amount_kes": amount_kes, "phone": phone})
        if settings.mock_payment_auto_callback and self.callback_sink is not None:
            task = asyncio.create_task(self._settle_later(request_id))
            self._tasks.add(task)
            task.add_done_callback(self._tasks.discard)
        return request_id

    async def query_status(self, request_id: str) -> ProviderStatus:
        try:
            raw = await get_redis().get(_KEY + request_id)
        except Exception as exc:
            raise ProviderError("mock provider store unavailable") from exc
        if raw is None:  # unknown or forgotten: never report money we cannot prove
            return ProviderStatus("pending")
        record = json.loads(raw)
        if time.time() < float(record["settles_at"]):
            return ProviderStatus("pending")
        if record["outcome"] == "succeeded":
            return ProviderStatus(
                "succeeded", receipt=record["receipt"], amount_kes=int(record["amount"])
            )
        return ProviderStatus("failed", failure_code=record["failure_code"])

    def extract_request_id(self, raw_body: bytes) -> str | None:
        try:
            value = json.loads(raw_body).get("checkout_request_id")
        except (ValueError, AttributeError):
            return None
        return value if isinstance(value, str) and 0 < len(value) <= 200 else None

    # --- hooks (tests and the delayed task) ---------------------------------------------

    async def complete(self, request_id: str) -> None:
        """Make the request final right now."""
        redis = get_redis()
        raw = await redis.get(_KEY + request_id)
        if raw is not None:
            record = json.loads(raw)
            record["settles_at"] = 0
            await redis.set(_KEY + request_id, json.dumps(record), ex=_TTL_SECONDS)

    async def deliver_callback(self, request_id: str) -> None:
        """Post a callback for this request to the real handler, in process."""
        if self.callback_sink is None:
            return
        body = json.dumps({"checkout_request_id": request_id, "result_code": 0}).encode()
        await self.callback_sink(body)

    async def _settle_later(self, request_id: str) -> None:
        try:
            await asyncio.sleep(get_settings().mock_payment_delay_seconds)
            await self.complete(request_id)
            await self.deliver_callback(request_id)
        except Exception:
            log.exception("mock payment settle failed")  # the sweep job still finds the result
