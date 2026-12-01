"""Safaricom Daraja: M-Pesa Express (STK push) and its status query.

Rules this file keeps:

* The STK push is sent exactly once. It is never retried, because a retry could charge twice. Only
  a push that never left, or a documented refusal (bad credentials, invalid input), is a plain
  failure. Every other answer, including any HTTP 500, raises PushUnconfirmed.
* Only the OAuth token call is retried. The token is cached and replaced before it expires.
* The status query returns a result code and no receipt or amount, so `evidence_from_callback` is
  set and the payment service checks those against the stored callback.
* Only a result code we know to be final makes a payment failed. Anything else stays pending.
* Keys, passkey, password, token and callback address never appear in a log or an error message.
"""

import asyncio
import base64
import json
import logging
import re
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Any, Literal

import httpx

from app.config import Settings
from app.integrations.payments.base import (
    CallbackEvidence,
    PaymentProvider,
    ProviderError,
    ProviderStatus,
    PushUnconfirmed,
)
from app.schemas.payments import normalise_phone

log = logging.getLogger(__name__)

BASE_URLS = {
    "sandbox": "https://sandbox.safaricom.co.ke",
    "production": "https://api.safaricom.co.ke",
}
TOKEN_PATH = "/oauth/v1/generate"  # noqa: S105
PUSH_PATH = "/mpesa/stkpush/v1/processrequest"
QUERY_PATH = "/mpesa/stkpushquery/v1/query"

# Kenya is UTC+3 all year. A fixed offset needs no time zone database (Windows has none).
NAIROBI = timezone(timedelta(hours=3), "EAT")

ACCOUNT_REFERENCE_MAX = 12
TRANSACTION_DESC_MAX = 13
TRANSACTION_DESC = "Lily unlock"

TOKEN_TIMEOUT = httpx.Timeout(10.0, connect=5.0)
PUSH_TIMEOUT = httpx.Timeout(30.0, connect=5.0)
QUERY_TIMEOUT = httpx.Timeout(15.0, connect=5.0)
TOKEN_ATTEMPTS = 3
TOKEN_BACKOFF_SECONDS = (0.5, 1.0)
TOKEN_REFRESH_MARGIN_SECONDS = 120

# STK result codes that end a request. The words are the ones the API already shows.
# 2001 (wrong PIN) has no word of its own there, so it is the general "failed".
FINAL_FAILURES = {
    "1": "insufficient_funds",
    "1032": "user_cancelled",
    "1037": "timeout",  # the phone could not be reached or did not answer
    "1019": "timeout",  # the request expired
    "2001": "failed",  # wrong PIN
    "1001": "failed",  # another transaction is running for this subscriber
    "1025": "failed",  # the prompt could not be sent
    "9999": "failed",  # the prompt could not be sent
}
_RECEIPT = re.compile(r"[A-Z0-9]{10}")


@dataclass(frozen=True)
class DarajaConfig:
    environment: Literal["sandbox", "production"]
    mode: Literal["till", "paybill"]
    shortcode: str
    head_office_shortcode: str
    # Left out of repr so that an object printed by accident shows no secret.
    consumer_key: str = field(repr=False)
    consumer_secret: str = field(repr=False)
    passkey: str = field(repr=False)
    callback_url: str = field(repr=False)

    @classmethod
    def from_settings(cls, s: Settings) -> "DarajaConfig":
        if not s.daraja_env or not s.daraja_mode:
            raise RuntimeError("set DARAJA_ENV and DARAJA_MODE")
        return cls(
            environment=s.daraja_env,
            mode=s.daraja_mode,
            shortcode=s.daraja_shortcode,
            head_office_shortcode=s.daraja_head_office_shortcode,
            consumer_key=s.daraja_consumer_key,
            consumer_secret=s.daraja_consumer_secret,
            passkey=s.daraja_passkey,
            callback_url=s.daraja_callback_url,
        )

    @property
    def business_shortcode(self) -> str:
        """The number that signs the password: the head office number of a Till when given."""
        if self.mode == "till" and self.head_office_shortcode:
            return self.head_office_shortcode
        return self.shortcode

    @property
    def transaction_type(self) -> str:
        return "CustomerBuyGoodsOnline" if self.mode == "till" else "CustomerPayBillOnline"


def stk_password(shortcode: str, passkey: str, timestamp: str) -> str:
    return base64.b64encode(f"{shortcode}{passkey}{timestamp}".encode()).decode()


def nairobi_timestamp(moment: datetime) -> str:
    return moment.astimezone(NAIROBI).strftime("%Y%m%d%H%M%S")


def account_reference(reference: str) -> str:
    """A short label for the customer's screen and statement. The payment is found by the
    checkout request id, never by this."""
    compact = re.sub(r"[^A-Za-z0-9]", "", reference)
    return f"LILY{compact}"[:ACCOUNT_REFERENCE_MAX].upper()


def _json_object(response: httpx.Response) -> dict[str, Any]:
    try:
        data = response.json()
    except ValueError:
        return {}
    return data if isinstance(data, dict) else {}


def _error_code(data: dict[str, Any]) -> str:
    """Safaricom's error code, safe to log: digits and dots only."""
    value = str(data.get("errorCode", ""))
    return value if re.fullmatch(r"[0-9.]{1,20}", value) else ""


def _storable(value: str) -> str:
    """Callback text the database will take: no NUL or broken characters, and short."""
    return value.replace("\x00", "").encode("utf-8", "replace").decode()[:64]


class DarajaProvider(PaymentProvider):
    evidence_from_callback = True

    def __init__(
        self,
        config: DarajaConfig,
        *,
        transport: httpx.AsyncBaseTransport | None = None,
        clock: Callable[[], float] = time.monotonic,
        now: Callable[[], datetime] = lambda: datetime.now(NAIROBI),
        sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
    ) -> None:
        self.config = config
        self._transport = transport  # tests only
        self._clock = clock
        self._now = now
        self._sleep = sleep
        self._access_token = ""
        self._refresh_at = 0.0

    def _client(self, timeout: httpx.Timeout) -> httpx.AsyncClient:
        # One client per call: this object is shared by event loops (API and worker), a client
        # is not. httpx does not retry a request unless told to, and we never tell it to.
        return httpx.AsyncClient(
            base_url=BASE_URLS[self.config.environment],
            timeout=timeout,
            transport=self._transport,
        )

    # --- OAuth ----------------------------------------------------------------------------

    async def access_token(self) -> str:
        if self._access_token and self._clock() < self._refresh_at:
            return self._access_token
        problem = "no answer"
        for attempt in range(TOKEN_ATTEMPTS):
            if attempt:
                await self._sleep(TOKEN_BACKOFF_SECONDS[attempt - 1])
            asked_at = self._clock()
            try:
                async with self._client(TOKEN_TIMEOUT) as client:
                    response = await client.get(
                        TOKEN_PATH,
                        params={"grant_type": "client_credentials"},
                        auth=(self.config.consumer_key, self.config.consumer_secret),
                    )
            except httpx.TransportError as exc:
                problem = type(exc).__name__
                continue
            if response.status_code == 429 or response.status_code >= 500:
                problem = f"HTTP {response.status_code}"
                continue
            data = _json_object(response)
            token = data.get("access_token")
            try:
                lifetime = int(data.get("expires_in", 0))
            except (TypeError, ValueError):
                lifetime = 0
            if response.status_code != 200 or not isinstance(token, str) or not token:
                problem = f"HTTP {response.status_code}"
                break  # wrong keys do not become right by asking again
            self._access_token = token
            self._refresh_at = asked_at + max(lifetime - TOKEN_REFRESH_MARGIN_SECONDS, 0)
            return token
        log.error("daraja token request failed", extra={"ctx": {"problem": problem}})
        raise ProviderError(f"Daraja sign-in failed ({problem})")

    def _forget_token_if_refused(self, status: int, code: str) -> None:
        if status == 401 or code == "404.001.03":  # invalid access token
            self._access_token = ""

    def _signed(self) -> dict[str, str]:
        timestamp = nairobi_timestamp(self._now())
        shortcode = self.config.business_shortcode
        return {
            "BusinessShortCode": shortcode,
            "Password": stk_password(shortcode, self.config.passkey, timestamp),
            "Timestamp": timestamp,
        }

    # --- STK push -------------------------------------------------------------------------

    async def start_push(self, *, amount_kes: int, phone: str, reference: str) -> str:
        if type(amount_kes) is not int or amount_kes < 1:
            raise ProviderError("the amount must be a whole number of shillings")
        try:
            msisdn = normalise_phone(phone)
        except ValueError as exc:
            raise ProviderError("not a Kenyan phone number") from exc
        token = await self.access_token()  # a failure here means nothing was sent
        body = {
            **self._signed(),
            "TransactionType": self.config.transaction_type,
            "Amount": amount_kes,
            "PartyA": msisdn,
            "PartyB": self.config.shortcode,  # the Till or Paybill that receives the money
            "PhoneNumber": msisdn,
            "CallBackURL": self.config.callback_url,
            "AccountReference": account_reference(reference),
            "TransactionDesc": TRANSACTION_DESC[:TRANSACTION_DESC_MAX],
        }
        # One request. Whatever happens, it is not sent again.
        try:
            async with self._client(PUSH_TIMEOUT) as client:
                response = await client.post(
                    PUSH_PATH, json=body, headers={"Authorization": f"Bearer {token}"}
                )
        except (httpx.ConnectError, httpx.ConnectTimeout, httpx.PoolTimeout) as exc:
            raise ProviderError(f"could not reach Daraja ({type(exc).__name__})") from exc
        except Exception as exc:  # it may have been received
            raise PushUnconfirmed(f"no answer to the push ({type(exc).__name__})") from exc

        status = response.status_code
        data = _json_object(response)
        code = _error_code(data)
        if status == 200:
            request_id = data.get("CheckoutRequestID")
            if str(data.get("ResponseCode")) == "0":
                if isinstance(request_id, str) and 0 < len(request_id) <= 200:
                    return request_id
            raise PushUnconfirmed("unreadable answer to the push")
        self._forget_token_if_refused(status, code)
        log.warning("daraja push refused", extra={"ctx": {"http": status, "code": code}})
        # Only these say clearly that nothing was accepted: invalid input (400), bad credentials
        # (401, 403, or the invalid access token code). A 500 never counts, whatever it says.
        if status in (400, 401, 403) or (status == 404 and code == "404.001.03"):
            raise ProviderError(f"Daraja refused the push (HTTP {status} {code})".strip())
        raise PushUnconfirmed(f"Daraja answered HTTP {status} to the push")

    # --- STK query ------------------------------------------------------------------------

    async def query_status(self, request_id: str) -> ProviderStatus:
        token = await self.access_token()
        body = {**self._signed(), "CheckoutRequestID": request_id}
        try:
            async with self._client(QUERY_TIMEOUT) as client:
                response = await client.post(
                    QUERY_PATH, json=body, headers={"Authorization": f"Bearer {token}"}
                )
        except httpx.HTTPError as exc:
            raise ProviderError(f"could not query Daraja ({type(exc).__name__})") from exc
        data = _json_object(response)
        if response.status_code != 200:
            code = _error_code(data)
            if "being processed" in str(data.get("errorMessage", "")).lower():
                return ProviderStatus("pending")
            self._forget_token_if_refused(response.status_code, code)
            raise ProviderError(f"Daraja query failed (HTTP {response.status_code} {code})".strip())
        if str(data.get("ResponseCode")) != "0" or data.get("CheckoutRequestID") != request_id:
            raise ProviderError("unreadable answer to the Daraja query")
        result = str(data.get("ResultCode", "")).strip()
        if result == "0":
            return ProviderStatus("succeeded")  # no receipt or amount in this answer
        if result in FINAL_FAILURES:
            return ProviderStatus("failed", failure_code=FINAL_FAILURES[result])
        if result:
            log.warning(
                "daraja query gave a result code we do not treat as final",
                extra={"ctx": {"result_code": result[:20]}},
            )
        return ProviderStatus("pending")

    # --- callback -------------------------------------------------------------------------

    @staticmethod
    def _stk_callback(raw_body: bytes | str) -> dict[str, Any] | None:
        try:
            value = json.loads(raw_body)["Body"]["stkCallback"]
        except (ValueError, KeyError, TypeError, RecursionError):
            return None
        return value if isinstance(value, dict) else None

    def extract_request_id(self, raw_body: bytes) -> str | None:
        callback = self._stk_callback(raw_body)
        value = callback.get("CheckoutRequestID") if callback else None
        return value if isinstance(value, str) and 0 < len(value) <= 200 else None

    def read_callback(self, raw_body: str) -> CallbackEvidence | None:
        callback = self._stk_callback(raw_body)
        if callback is None:
            return None
        result = str(callback.get("ResultCode", "")).strip()
        if not result:
            return None
        if result != "0":
            return CallbackEvidence(success=False)
        try:
            items = {
                item["Name"]: item.get("Value") for item in callback["CallbackMetadata"]["Item"]
            }
        except (KeyError, TypeError, AttributeError):
            items = {}
        amount = items.get("Amount")
        whole: int | None = None
        if isinstance(amount, int | float) and not isinstance(amount, bool):
            if 0 < amount < 2**31 and amount == int(amount):
                whole = int(amount)
        receipt = items.get("MpesaReceiptNumber")
        phone = items.get("PhoneNumber")
        return CallbackEvidence(
            success=True,
            receipt=_storable(receipt) if isinstance(receipt, str) else None,
            amount_kes=whole,
            phone=_storable(str(phone)) if type(phone) in (int, str) else None,
        )

    def receipt_looks_valid(self, receipt: str) -> bool:
        return _RECEIPT.fullmatch(receipt) is not None
