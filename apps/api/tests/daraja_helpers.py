"""A fake Safaricom for the Daraja tests: the real DarajaProvider over a mocked HTTP layer."""

import json
from typing import Any

import httpx

from app.integrations.payments.daraja import DarajaConfig, DarajaProvider

CALLBACK_SECRET = "test-callback-secret-0123456789abcdef"
CALLBACK_URL = f"https://api.example.com/api/payments/callback/{CALLBACK_SECRET}"
CHECKOUT_ID = "ws_CO_011220261200001234567"

# Settings values for a complete production Till setup.
DARAJA: dict[str, Any] = {
    "daraja_env": "production",
    "daraja_consumer_key": "test-key",
    "daraja_consumer_secret": "test-consumer-secret",
    "daraja_shortcode": "928273",
    "daraja_passkey": "test-passkey",
    "daraja_callback_url": CALLBACK_URL,
    "daraja_mode": "till",
    "payment_callback_secret": CALLBACK_SECRET,
}


class FakeDaraja:
    """Answers like Daraja. `token`, `push` and `query` are queues of answers (a response, or an
    exception to raise) used before the normal answer."""

    def __init__(
        self,
        token: list[Any] | None = None,
        push: list[Any] | None = None,
        query: list[Any] | None = None,
        result: Any = "0",
    ) -> None:
        self.token = list(token or [])
        self.push = list(push or [])
        self.query = list(query or [])
        self.result = result
        self.requests: list[httpx.Request] = []
        self.token_calls = 0
        self.push_bodies: list[dict[str, Any]] = []
        self.query_bodies: list[dict[str, Any]] = []
        self.issued: list[str] = []  # checkout ids handed out, newest last

    @staticmethod
    def _next(queue: list[Any]) -> httpx.Response | None:
        if not queue:
            return None
        answer = queue.pop(0)
        if isinstance(answer, Exception):
            raise answer
        assert isinstance(answer, httpx.Response)
        return answer

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        path = request.url.path
        if path == "/oauth/v1/generate":
            assert request.method == "GET"
            assert request.url.params["grant_type"] == "client_credentials"
            self.token_calls += 1
            return self._next(self.token) or httpx.Response(
                200, json={"access_token": f"token-{self.token_calls}", "expires_in": "3599"}
            )
        body = json.loads(request.content)
        if path == "/mpesa/stkpush/v1/processrequest":
            self.push_bodies.append(body)
            answer = self._next(self.push)
            if answer is not None:
                return answer
            request_id = CHECKOUT_ID if not self.issued else f"{CHECKOUT_ID}{len(self.issued)}"
            self.issued.append(request_id)
            return httpx.Response(
                200,
                json={
                    "MerchantRequestID": "m-1",
                    "CheckoutRequestID": request_id,
                    "ResponseCode": "0",
                    "ResponseDescription": "Success. Request accepted for processing",
                },
            )
        assert path == "/mpesa/stkpushquery/v1/query", path
        self.query_bodies.append(body)
        return self._next(self.query) or httpx.Response(
            200,
            json={
                "ResponseCode": "0",
                "MerchantRequestID": "m-1",
                "CheckoutRequestID": body["CheckoutRequestID"],
                "ResultCode": self.result,
                "ResultDesc": "text",
            },
        )


async def no_sleep(_: float) -> None:
    return None


def make_provider(fake: FakeDaraja, **over: Any) -> DarajaProvider:
    values: dict[str, Any] = {
        "environment": "sandbox",
        "mode": "till",
        "shortcode": "928273",
        "head_office_shortcode": "",
        "consumer_key": "test-key",
        "consumer_secret": "test-consumer-secret",
        "passkey": "test-passkey",
        "callback_url": CALLBACK_URL,
    }
    extra = {k: over.pop(k) for k in ("clock", "now") if k in over}
    values.update(over)
    return DarajaProvider(
        DarajaConfig(**values), transport=httpx.MockTransport(fake), sleep=no_sleep, **extra
    )


def callback_body(
    request_id: str,
    result: int = 0,
    amount: Any = 500,
    receipt: Any = "SFT1234ABC",
    phone: Any = 254712345678,
) -> str:
    callback: dict[str, Any] = {
        "MerchantRequestID": "m-1",
        "CheckoutRequestID": request_id,
        "ResultCode": result,
        "ResultDesc": "text",
    }
    if result == 0:
        items = [
            {"Name": "Amount", "Value": amount},
            {"Name": "MpesaReceiptNumber", "Value": receipt},
            {"Name": "Balance"},
            {"Name": "TransactionDate", "Value": 20261201120500},
            {"Name": "PhoneNumber", "Value": phone},
        ]
        callback["CallbackMetadata"] = {"Item": [i for i in items if i.get("Value", 0) is not None]}
    return json.dumps({"Body": {"stkCallback": callback}})
