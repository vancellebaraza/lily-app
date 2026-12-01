"""DarajaProvider against a mocked HTTP layer. No network, no database writes of its own."""

import base64
import json
import logging
from datetime import UTC, datetime
from typing import Any

import httpx
import pytest
from pydantic import ValidationError

from app.config import Settings
from app.integrations.payments.base import ProviderError, PushUnconfirmed
from app.logging_setup import JsonFormatter
from tests.daraja_helpers import (
    CALLBACK_SECRET,
    CALLBACK_URL,
    CHECKOUT_ID,
    DARAJA,
    FakeDaraja,
    callback_body,
    make_provider,
)
from tests.test_config import PROD

PHONE = "254712345678"


async def push(provider: Any, **over: Any) -> str:
    args = {"amount_kes": 500, "phone": PHONE, "reference": "0f8b2c4e-1111-2222-3333-444455556666"}
    return str(await provider.start_push(**{**args, **over}))


# --- what is sent ---------------------------------------------------------------------------


async def test_a_till_push_pays_the_till_with_buy_goods() -> None:
    fake = FakeDaraja()
    assert await push(make_provider(fake)) == CHECKOUT_ID
    body = fake.push_bodies[0]
    assert body["TransactionType"] == "CustomerBuyGoodsOnline"
    assert body["BusinessShortCode"] == body["PartyB"] == "928273"
    assert body["PartyA"] == body["PhoneNumber"] == PHONE
    assert body["Amount"] == 500 and type(body["Amount"]) is int
    assert body["CallBackURL"] == CALLBACK_URL
    assert body["AccountReference"] == "LILY0F8B2C4E" and len(body["AccountReference"]) == 12
    assert 0 < len(body["TransactionDesc"]) <= 13


async def test_a_head_office_number_signs_for_a_till_but_the_till_is_paid() -> None:
    fake = FakeDaraja()
    provider = make_provider(fake, head_office_shortcode="555111")
    await push(provider)
    await provider.query_status(CHECKOUT_ID)
    sent, query = fake.push_bodies[0], fake.query_bodies[0]
    assert sent["BusinessShortCode"] == query["BusinessShortCode"] == "555111"
    assert sent["PartyB"] == "928273"
    for body in (sent, query):
        decoded = base64.b64decode(body["Password"]).decode()
        assert decoded == "555111" + "test-passkey" + body["Timestamp"]


async def test_paybill_uses_paybill_type_and_ignores_the_head_office_number() -> None:
    fake = FakeDaraja()
    await push(
        make_provider(fake, mode="paybill", shortcode="174379", head_office_shortcode="55511")
    )
    body = fake.push_bodies[0]
    assert body["TransactionType"] == "CustomerPayBillOnline"
    assert body["BusinessShortCode"] == body["PartyB"] == "174379"


async def test_the_timestamp_is_nairobi_time_and_signs_the_password() -> None:
    fake = FakeDaraja()
    late_utc = datetime(2026, 12, 31, 22, 5, 9, tzinfo=UTC)  # already next year in Nairobi
    await push(make_provider(fake, now=lambda: late_utc))
    body = fake.push_bodies[0]
    assert body["Timestamp"] == "20270101010509"
    assert base64.b64decode(body["Password"]) == b"928273test-passkey20270101010509"


@pytest.mark.parametrize(
    ("environment", "host"),
    [("sandbox", "sandbox.safaricom.co.ke"), ("production", "api.safaricom.co.ke")],
)
async def test_the_environment_picks_the_base_url(environment: str, host: str) -> None:
    fake = FakeDaraja()
    await push(make_provider(fake, environment=environment))
    assert {r.url.host for r in fake.requests} == {host}
    assert {r.url.scheme for r in fake.requests} == {"https"}


async def test_the_phone_is_normalised() -> None:
    fake = FakeDaraja()
    await push(make_provider(fake), phone="0712 345 678")
    assert fake.push_bodies[0]["PhoneNumber"] == PHONE


@pytest.mark.parametrize(
    "bad", [{"amount_kes": 0}, {"amount_kes": 10.5}, {"amount_kes": True}, {"phone": "12345"}]
)
async def test_a_bad_amount_or_phone_sends_nothing(bad: dict[str, Any]) -> None:
    fake = FakeDaraja()
    with pytest.raises(ProviderError):
        await push(make_provider(fake), **bad)
    assert fake.requests == []


# --- the token ------------------------------------------------------------------------------


async def test_the_token_is_cached_and_replaced_before_it_expires() -> None:
    fake, clock = FakeDaraja(), [1000.0]
    provider = make_provider(fake, clock=lambda: clock[0])
    await push(provider)
    await provider.query_status(CHECKOUT_ID)
    assert fake.token_calls == 1
    auth = fake.requests[0].headers["Authorization"]
    assert base64.b64decode(auth.removeprefix("Basic ")) == b"test-key:test-consumer-secret"
    assert fake.requests[1].headers["Authorization"] == "Bearer token-1"
    clock[0] += 3599 - 121  # still inside its life minus the margin
    await provider.query_status(CHECKOUT_ID)
    assert fake.token_calls == 1
    clock[0] += 2  # inside the last two minutes: fetch a new one although it still works
    await provider.query_status(CHECKOUT_ID)
    assert fake.token_calls == 2
    assert fake.requests[-1].headers["Authorization"] == "Bearer token-2"


@pytest.mark.parametrize(
    "first",
    [httpx.ConnectError("down"), httpx.ReadTimeout("slow"), httpx.Response(503),
     httpx.Response(429)],
)  # fmt: skip
async def test_the_token_call_is_retried(first: Any) -> None:
    fake = FakeDaraja(token=[first, first])
    assert await push(make_provider(fake)) == CHECKOUT_ID
    assert fake.token_calls == 3 and len(fake.push_bodies) == 1


async def test_the_token_retry_gives_up_after_three_tries_and_sends_no_push() -> None:
    fake = FakeDaraja(token=[httpx.Response(500)] * 3)
    with pytest.raises(ProviderError) as caught:
        await push(make_provider(fake))
    assert not isinstance(caught.value, PushUnconfirmed)  # certainly not sent
    assert fake.token_calls == 3 and fake.push_bodies == []


async def test_wrong_keys_are_not_retried() -> None:
    fake = FakeDaraja(token=[httpx.Response(400, json={"errorCode": "400.008.01"})])
    with pytest.raises(ProviderError):
        await push(make_provider(fake))
    assert fake.token_calls == 1 and fake.push_bodies == []


# --- the push is sent once ------------------------------------------------------------------


@pytest.mark.parametrize(
    "answer",
    [
        httpx.ReadTimeout("slow"),
        httpx.WriteTimeout("slow"),
        httpx.RemoteProtocolError("cut off"),
        httpx.ReadError("reset"),
        httpx.Response(500),
        httpx.Response(
            500, json={"errorCode": "500.001.1001", "errorMessage": "Wrong credentials"}
        ),
        httpx.Response(500, json={"errorCode": "400.002.02", "errorMessage": "Bad Request"}),
        httpx.Response(429),
        httpx.Response(404),
        httpx.Response(409),
        httpx.Response(200, json={"ResponseCode": "1", "ResponseDescription": "no"}),
        httpx.Response(502, text="<html>bad gateway</html>"),
        httpx.Response(503, json={"errorCode": "503.001.01"}),
        httpx.Response(408),
        httpx.Response(200, text="not json"),
        httpx.Response(200, json={"ResponseCode": "0"}),
    ],
)
async def test_an_unclear_push_is_unconfirmed_and_never_sent_again(answer: Any) -> None:
    fake = FakeDaraja(push=[answer])
    with pytest.raises(PushUnconfirmed):
        await push(make_provider(fake))
    assert len(fake.push_bodies) == 1


@pytest.mark.parametrize(
    "answer",
    [
        httpx.ConnectError("unreachable"),
        httpx.ConnectTimeout("unreachable"),
        httpx.Response(400, json={"errorCode": "400.002.02", "errorMessage": "Bad Request"}),
        httpx.Response(401, json={"errorCode": "401.002.01"}),
        httpx.Response(403),
        httpx.Response(404, json={"errorCode": "404.001.03"}),
    ],
)
async def test_a_push_that_certainly_failed_is_a_plain_provider_error(answer: Any) -> None:
    fake = FakeDaraja(push=[answer])
    with pytest.raises(ProviderError) as caught:
        await push(make_provider(fake))
    assert not isinstance(caught.value, PushUnconfirmed)
    assert len(fake.push_bodies) == 1


async def test_a_refused_token_is_dropped_but_the_push_is_not_repeated() -> None:
    fake = FakeDaraja(push=[httpx.Response(404, json={"errorCode": "404.001.03"})])
    provider = make_provider(fake)
    with pytest.raises(ProviderError):
        await push(provider)
    assert len(fake.push_bodies) == 1
    await push(provider)  # the next attempt, asked for by the caller, signs in again
    assert fake.token_calls == 2


# --- the query ------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("result", "state", "code"),
    [
        ("0", "succeeded", None),
        (0, "succeeded", None),
        ("1032", "failed", "user_cancelled"),
        ("1", "failed", "insufficient_funds"),
        ("1037", "failed", "timeout"),
        ("1019", "failed", "timeout"),
        ("2001", "failed", "failed"),  # wrong PIN
        ("1001", "failed", "failed"),
        ("4999", "pending", None),  # still under processing
        ("8888", "pending", None),  # never heard of it: not final
        ("", "pending", None),
    ],
)
async def test_result_codes(result: Any, state: str, code: str | None) -> None:
    fake = FakeDaraja(result=result)
    answer = await make_provider(fake).query_status(CHECKOUT_ID)
    assert (answer.state, answer.failure_code) == (state, code)
    assert answer.receipt is None and answer.amount_kes is None
    assert fake.query_bodies[0]["CheckoutRequestID"] == CHECKOUT_ID


async def test_the_being_processed_error_means_pending() -> None:
    fake = FakeDaraja(
        query=[
            httpx.Response(
                500,
                json={
                    "errorCode": "500.001.1001",
                    "errorMessage": "The transaction is being processed",
                },
            )
        ]
    )
    assert (await make_provider(fake).query_status(CHECKOUT_ID)).state == "pending"


@pytest.mark.parametrize(
    "answer",
    [
        httpx.ConnectError("down"),
        httpx.ReadTimeout("slow"),
        httpx.Response(500),
        httpx.Response(429),
        httpx.Response(
            500, json={"errorCode": "500.001.1001", "errorMessage": "Wrong credentials"}
        ),
        httpx.Response(200, text="nonsense"),
        httpx.Response(200, json={"ResponseCode": "1"}),
        httpx.Response(
            200, json={"ResponseCode": "0", "CheckoutRequestID": "someone-else", "ResultCode": "0"}
        ),
    ],
)
async def test_an_unreachable_or_unreadable_query_is_an_error_never_a_result(answer: Any) -> None:
    fake = FakeDaraja(query=[answer])
    with pytest.raises(ProviderError):
        await make_provider(fake).query_status(CHECKOUT_ID)
    assert len(fake.query_bodies) == 1


# --- reading callbacks ----------------------------------------------------------------------


def test_a_success_callback_is_read() -> None:
    provider = make_provider(FakeDaraja())
    raw = callback_body(CHECKOUT_ID, amount=500.00)
    assert provider.extract_request_id(raw.encode()) == CHECKOUT_ID
    claim = provider.read_callback(raw)
    assert claim is not None and claim.success
    assert (claim.receipt, claim.amount_kes, claim.phone) == ("SFT1234ABC", 500, PHONE)


def test_callback_text_is_made_safe_to_store() -> None:
    raw = callback_body(CHECKOUT_ID, receipt="AB\x00C\ud800", phone="2547\x00" + "9" * 200)
    claim = make_provider(FakeDaraja()).read_callback(raw)
    assert claim is not None and claim.receipt == "ABC?"
    assert claim.phone is not None and len(claim.phone) == 64 and "\x00" not in claim.phone


def test_a_failure_callback_claims_no_money() -> None:
    claim = make_provider(FakeDaraja()).read_callback(callback_body(CHECKOUT_ID, result=1032))
    assert claim is not None and not claim.success and claim.receipt is None


@pytest.mark.parametrize("amount", [500.5, "500", -1, 0, True, None, 1e30])
def test_a_strange_amount_is_no_amount(amount: Any) -> None:
    claim = make_provider(FakeDaraja()).read_callback(callback_body(CHECKOUT_ID, amount=amount))
    assert claim is not None and claim.amount_kes is None


@pytest.mark.parametrize(
    "raw",
    [b"", b"not json", b"[]", b"{}", b'{"Body": 1}', b'{"Body": {"stkCallback": []}}',
     b'{"checkout_request_id": "x"}', b"[" * 5000],
)  # fmt: skip
def test_nonsense_callbacks_name_nothing(raw: bytes) -> None:
    provider = make_provider(FakeDaraja())
    assert provider.extract_request_id(raw) is None
    assert provider.read_callback(raw.decode()) is None


@pytest.mark.parametrize(
    ("receipt", "ok"),
    [("SFT1234ABC", True), ("sft1234abc", False), ("SFT1234AB", False), ("SFT1234ABCD", False)],
)
def test_the_receipt_format(receipt: str, ok: bool) -> None:
    assert make_provider(FakeDaraja()).receipt_looks_valid(receipt) is ok


# --- secrets --------------------------------------------------------------------------------


async def test_no_secret_reaches_a_log_an_error_or_a_repr(
    caplog: pytest.LogCaptureFixture,
) -> None:
    fake = FakeDaraja(
        push=[
            httpx.Response(400, json={"errorCode": "400.002.02", "errorMessage": "test-passkey"})
        ],
        result="7777",
    )
    provider = make_provider(fake)
    errors: list[str] = []
    with caplog.at_level(logging.DEBUG):
        with pytest.raises(ProviderError) as caught:
            await push(provider)
        errors.append(str(caught.value))
        await push(provider)
        await provider.query_status(CHECKOUT_ID)
    formatter = JsonFormatter()
    seen = "\n".join(
        [formatter.format(r) for r in caplog.records] + errors + [repr(provider.config)]
    )
    password = fake.push_bodies[0]["Password"]
    for secret in (
        "test-key",
        "test-consumer-secret",
        "test-passkey",
        "token-1",
        CALLBACK_SECRET,
        password,
        PHONE,
    ):
        assert secret not in seen, secret


# --- settings -------------------------------------------------------------------------------


def settings(**over: Any) -> Settings:
    return Settings(_env_file=None, **{**PROD, **over})


@pytest.mark.parametrize(
    "name",
    ["daraja_env", "daraja_consumer_key", "daraja_consumer_secret", "daraja_shortcode",
     "daraja_passkey", "daraja_callback_url", "daraja_mode"],
)  # fmt: skip
def test_production_refuses_to_start_when_a_daraja_setting_is_missing(name: str) -> None:
    for value in ("", "   ") if name not in ("daraja_env", "daraja_mode") else ("",):
        with pytest.raises(ValidationError, match=name.upper()):
            settings(**{name: value})
    kept = {k: v for k, v in PROD.items() if k != name}
    with pytest.raises(ValidationError, match=name.upper()):
        Settings(_env_file=None, **kept)


def test_the_head_office_number_is_optional_but_must_be_digits() -> None:
    assert settings().daraja_head_office_shortcode == ""
    assert settings(daraja_head_office_shortcode="555111").daraja_mode == "till"
    with pytest.raises(ValidationError, match="DARAJA_HEAD_OFFICE_SHORTCODE"):
        settings(daraja_head_office_shortcode="55-11")


@pytest.mark.parametrize(
    "url",
    [
        CALLBACK_URL.replace("https://", "http://"),
        f"https:///api/payments/callback/{CALLBACK_SECRET}",
        "https://api.example.com/api/payments/callback/another-secret",
        f"https://api.example.com/hook/{CALLBACK_SECRET}",
        f"{CALLBACK_URL}?x=1",
        "https://[bad",
    ],
)
def test_the_callback_url_must_be_https_and_end_in_the_secret(url: str) -> None:
    with pytest.raises(ValidationError, match="DARAJA_CALLBACK_URL"):
        settings(daraja_callback_url=url)


@pytest.mark.parametrize("secret", ["short", "x" * 31, "has spaces " * 4, "slash/" * 8])
def test_the_callback_secret_must_be_long_and_url_safe(secret: str) -> None:
    with pytest.raises(ValidationError, match="PAYMENT_CALLBACK_SECRET"):
        settings(
            payment_callback_secret=secret,
            daraja_callback_url=f"https://api.example.com/api/payments/callback/{secret}",
        )


def test_the_sandbox_is_refused_in_production_but_fine_in_development() -> None:
    with pytest.raises(ValidationError, match="DARAJA_ENV=sandbox"):
        settings(daraja_env="sandbox")
    assert settings(app_env="development", daraja_env="sandbox").daraja_env == "sandbox"


def test_a_refused_start_prints_no_secret() -> None:
    with pytest.raises(ValidationError) as caught:
        settings(daraja_mode="")
    text = str(caught.value)
    for name in ("daraja_consumer_key", "daraja_consumer_secret", "daraja_passkey",
                 "payment_callback_secret", "secret_key"):  # fmt: skip
        assert str(PROD[name]) not in text, name


def test_development_with_mpesa_needs_the_settings_too() -> None:
    with pytest.raises(ValidationError, match="DARAJA_ENV"):
        Settings(_env_file=None, app_env="development", payments_provider="mpesa")
    assert Settings(_env_file=None, app_env="development").payments_provider == "mock"


def test_the_factory_builds_the_daraja_provider(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.integrations import payments
    from app.integrations.payments.daraja import DarajaProvider

    monkeypatch.setattr(payments, "get_settings", lambda: Settings(_env_file=None, **DARAJA_FULL))
    built = payments.get_payment_provider.__wrapped__()
    assert isinstance(built, DarajaProvider) and built.config.environment == "production"


DARAJA_FULL: dict[str, Any] = {**PROD, **DARAJA}


def test_callback_helper_is_valid_json() -> None:
    assert json.loads(callback_body(CHECKOUT_ID))["Body"]["stkCallback"]["ResultCode"] == 0
