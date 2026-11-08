"""AnthropicProvider against a fake HTTP transport (no network, no real key), the provider choice,
and the whole rewrite route with the Anthropic provider wired in."""

import json
from collections.abc import Callable
from typing import Any

import httpx
import httpx2
import pytest
from anthropic import AsyncAnthropic
from sqlalchemy.ext.asyncio import AsyncEngine

from app.config import Settings
from app.integrations.ai import get_ai_provider
from app.integrations.ai.anthropic_provider import AnthropicProvider
from app.integrations.ai.base import AiProviderError, AiRequest
from app.integrations.ai.mock import MockAiProvider
from app.integrations.storage.mock import MemoryStorage
from tests.ai_helpers import AiEnv, good_cv
from tests.test_ai import REWRITE, post, ready, usage_rows

KEY = "sk-ant-test-not-a-real-key"
REQUEST = AiRequest(
    feature="cv_review",
    prompt_version="cv_review-1",
    model="claude-haiku-5-5",
    system="SYSTEM TEXT",
    user="USER <cv_text>\nhello\n</cv_text>",
    max_tokens=777,
)


def message(
    text: str, stop: str = "end_turn", usage: tuple[int, int] = (111, 22)
) -> dict[str, Any]:
    return {
        "id": "msg_test",
        "type": "message",
        "role": "assistant",
        "model": "claude-haiku-5-5",
        "content": [{"type": "text", "text": text}],
        "stop_reason": stop,
        "stop_sequence": None,
        "usage": {"input_tokens": usage[0], "output_tokens": usage[1]},
    }


def provider(
    handler: Callable[[httpx2.Request], httpx2.Response],
) -> AnthropicProvider:
    client = AsyncAnthropic(
        api_key=KEY,
        max_retries=0,
        http_client=httpx2.AsyncClient(transport=httpx2.MockTransport(handler)),
    )
    return AnthropicProvider(KEY, 5.0, client=client)


async def test_a_good_answer_is_sent_and_read_correctly() -> None:
    seen: list[httpx2.Request] = []

    def handler(request: httpx2.Request) -> httpx2.Response:
        seen.append(request)
        return httpx2.Response(200, json=message('{"ok": true}'))

    response = await provider(handler).complete(REQUEST)
    assert response.text == '{"ok": true}'
    assert (response.input_tokens, response.output_tokens, response.truncated) == (111, 22, False)
    [request] = seen
    assert request.url.path == "/v1/messages" and KEY in (
        request.headers.get("x-api-key") or request.headers.get("authorization") or ""
    )
    body = json.loads(request.content)
    assert body["model"] == "claude-haiku-5-5" and body["max_tokens"] == 777
    assert body["system"] == "SYSTEM TEXT"
    assert body["messages"] == [{"role": "user", "content": REQUEST.user}]


async def test_running_out_of_room_is_flagged() -> None:
    def handler(_: httpx2.Request) -> httpx2.Response:
        return httpx2.Response(200, json=message("{", stop="max_tokens"))

    assert (await provider(handler).complete(REQUEST)).truncated is True


@pytest.mark.parametrize(
    ("status", "kind"),
    [(429, "unavailable"), (500, "unavailable"), (529, "unavailable"), (400, "failed"),
     (401, "failed"), (403, "failed"), (404, "failed")],
)  # fmt: skip
async def test_http_errors_become_provider_errors_without_leaking_anything(
    status: int, kind: str
) -> None:
    def handler(_: httpx2.Request) -> httpx2.Response:
        body = {"type": "error", "error": {"type": "api_error", "message": f"secret {KEY}"}}
        return httpx2.Response(status, json=body)

    with pytest.raises(AiProviderError) as caught:
        await provider(handler).complete(REQUEST)
    assert caught.value.kind == kind and caught.value.code == f"http_{status}"
    assert KEY not in str(caught.value) and "hello" not in str(caught.value)


async def test_timeouts_and_network_errors_are_unavailable() -> None:
    def slow(request: httpx2.Request) -> httpx2.Response:
        raise httpx2.ReadTimeout("too slow", request=request)

    def down(request: httpx2.Request) -> httpx2.Response:
        raise httpx2.ConnectError("no route", request=request)

    with pytest.raises(AiProviderError) as t:
        await provider(slow).complete(REQUEST)
    assert (t.value.kind, t.value.code) == ("unavailable", "timeout")
    with pytest.raises(AiProviderError) as c:
        await provider(down).complete(REQUEST)
    assert (c.value.kind, c.value.code) == ("unavailable", "connection")


async def test_the_sdk_never_retries_by_itself() -> None:
    calls = 0

    def handler(_: httpx2.Request) -> httpx2.Response:
        nonlocal calls
        calls += 1
        return httpx2.Response(500, json={"type": "error", "error": {"type": "api_error"}})

    with pytest.raises(AiProviderError):
        await provider(handler).complete(REQUEST)
    assert calls == 1
    real = AnthropicProvider(KEY, 12.0)  # the client built from settings
    assert real.client.max_retries == 0 and real.client.timeout == 12.0


# ---- choosing the provider ----------------------------------------------------------------------
def test_the_provider_follows_ai_provider(monkeypatch: pytest.MonkeyPatch) -> None:
    def choose(**changes: Any) -> object:
        settings = Settings(_env_file=None, **changes)
        monkeypatch.setattr("app.integrations.ai.get_settings", lambda: settings)
        get_ai_provider.cache_clear()
        try:
            return get_ai_provider()
        finally:
            get_ai_provider.cache_clear()

    assert isinstance(choose(), MockAiProvider)
    assert isinstance(choose(ai_provider="mock", anthropic_api_key=KEY), MockAiProvider)
    live = choose(ai_provider="anthropic", anthropic_api_key=KEY)
    assert isinstance(live, AnthropicProvider)
    with pytest.raises(RuntimeError, match="ANTHROPIC_API_KEY"):
        choose(ai_provider="anthropic", anthropic_api_key="")


# ---- the whole route over the fake transport ----------------------------------------------------
async def test_rewrite_over_the_anthropic_provider(
    client: httpx.AsyncClient,
    owner_engine: AsyncEngine,
    storage: MemoryStorage,
    ai: AiEnv,
) -> None:
    bodies: list[dict[str, Any]] = []

    def handler(request: httpx2.Request) -> httpx2.Response:
        bodies.append(json.loads(request.content))
        return httpx2.Response(200, json=message(good_cv(), usage=(2400, 700)))

    ai.set(
        ai_model_mid="mid-model-x",
        ai_price_mid_input_per_mtok=3.0,
        ai_price_mid_output_per_mtok=15.0,
    )
    ai.use(provider(handler))
    me = await ready(client, owner_engine, storage)
    r = await post(client, me, REWRITE)
    assert r.status_code == 200, r.text
    assert r.json()["experience"][0]["company"] == "Naivas Supermarket"
    [body] = bodies
    assert body["model"] == "mid-model-x"
    sent = body["messages"][0]["content"]
    assert "<cv_text>" in sent and "0712" not in sent and "gmail" not in sent
    [row] = await usage_rows(owner_engine)
    assert (row["input_tokens"], row["output_tokens"]) == (2400, 700)
    assert float(row["cost_usd"]) == pytest.approx((2400 * 3 + 700 * 15) / 1_000_000)


async def test_an_outage_over_the_anthropic_provider_is_a_plain_503(
    client: httpx.AsyncClient,
    owner_engine: AsyncEngine,
    storage: MemoryStorage,
    ai: AiEnv,
) -> None:
    def handler(request: httpx2.Request) -> httpx2.Response:
        raise httpx2.ConnectTimeout("timed out", request=request)

    ai.use(provider(handler))
    me = await ready(client, owner_engine, storage)
    r = await post(client, me, REWRITE)
    assert r.status_code == 503 and r.json()["error"]["code"] == "ai_unavailable"
    assert "try again" in r.json()["error"]["message"]
    [row] = await usage_rows(owner_engine)
    assert row["status"] == "failed" and row["error_code"] == "timeout"
