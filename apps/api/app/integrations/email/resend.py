"""Email through Resend (https://resend.com/docs/api-reference/emails/send-email).

One call, one attempt: retrying belongs to the background job, which reuses the idempotency key.
The API key, the recipient and the message never appear in a log line or an exception.
"""

import re

import httpx

from app.integrations.email.base import EmailError, EmailMessage, EmailRejected, EmailSender

BASE_URL = "https://api.resend.com"
TIMEOUT_SECONDS = 15.0


class ResendEmailProvider(EmailSender):
    def __init__(
        self,
        api_key: str,
        sender: str,
        reply_to: str = "",
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self._api_key = api_key
        self._sender = sender
        self._reply_to = reply_to
        self._transport = transport

    async def send(self, message: EmailMessage) -> None:
        body: dict[str, object] = {
            "from": self._sender,
            "to": [message.to],
            "subject": message.subject,
            "html": message.html,
            "text": message.text,
        }
        if self._reply_to:
            body["reply_to"] = self._reply_to
        headers = {"Authorization": f"Bearer {self._api_key}"}
        if message.idempotency_key:
            headers["Idempotency-Key"] = message.idempotency_key
        try:
            async with httpx.AsyncClient(
                base_url=BASE_URL, timeout=TIMEOUT_SECONDS, transport=self._transport
            ) as client:
                response = await client.post("/emails", json=body, headers=headers)
        except Exception as exc:
            # `from None`: the original error could carry the request, with the key in it.
            raise EmailError(f"could not reach Resend ({type(exc).__name__})") from None
        if response.is_success:
            return
        name = _error_name(response)
        problem = f"Resend answered HTTP {response.status_code} {name}".strip()
        if _worth_retrying(response.status_code, name):
            raise EmailError(problem)
        raise EmailRejected(problem)


def _error_name(response: httpx.Response) -> str:
    """Resend's error name, such as rate_limit_exceeded. Its free-text message is not used."""
    try:
        value = str(response.json().get("name", ""))
    except Exception:
        return ""
    return value if re.fullmatch(r"[a-z_]{1,60}", value) else ""


def _worth_retrying(status: int, name: str) -> bool:
    if status == 429:  # a used-up daily or monthly quota does not come back within our retries
        return name not in ("daily_quota_exceeded", "monthly_quota_exceeded")
    if status == 409:
        return name in ("concurrent_idempotent_requests", "resource_locked")
    return status == 408 or status >= 500
