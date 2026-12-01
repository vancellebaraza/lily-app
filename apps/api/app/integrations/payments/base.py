"""Payment provider interface (M-Pesa STK push). Amounts are whole KES.

The provider's answer to a status query is what decides whether money moved. Callers start a push,
then ask for the status of the request. A callback body never decides anything on its own. A
provider whose status answer has no receipt or amount (Daraja) sets `evidence_from_callback`; the
stored callback then supplies those two facts and the phone, and they are checked against what we
asked for before anything is delivered (see services/payments.py).
"""

from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import ClassVar, Literal

# Plain failure codes shown to the user. A provider maps its own codes onto these.
FAILURE_CODES = frozenset({"user_cancelled", "insufficient_funds", "timeout", "failed"})


class ProviderError(Exception):
    """The provider could not be reached or refused the request."""


class PushUnconfirmed(ProviderError):
    """The push request may or may not have reached the customer's phone (for example the answer
    timed out). The payment must stay open: starting another push now could charge twice."""


@dataclass(frozen=True)
class CallbackEvidence:
    """What a callback body says happened. A claim to be checked, never proof by itself."""

    success: bool
    receipt: str | None = None
    amount_kes: int | None = None
    phone: str | None = None


@dataclass(frozen=True)
class ProviderStatus:
    state: Literal["pending", "succeeded", "failed"]
    receipt: str | None = None
    amount_kes: int | None = None
    failure_code: str | None = None


class PaymentProvider(ABC):
    # True when a successful status answer has no receipt or amount, so they come from the callback.
    evidence_from_callback: ClassVar[bool] = False

    def read_callback(self, raw_body: str) -> CallbackEvidence | None:
        """The claims in a stored callback body, or None when it cannot be read."""
        return None

    def receipt_looks_valid(self, receipt: str) -> bool:
        """The provider's own receipt format, on top of the general check."""
        return True

    @abstractmethod
    async def start_push(self, *, amount_kes: int, phone: str, reference: str) -> str:
        """Ask the customer's phone to pay. Returns the provider's request id."""

    @abstractmethod
    async def query_status(self, request_id: str) -> ProviderStatus:
        """Ask the provider what happened to a request (the truth, unlike a callback)."""

    @abstractmethod
    def extract_request_id(self, raw_body: bytes) -> str | None:
        """Find which request a callback body is about. Only the id is used; nothing else."""
