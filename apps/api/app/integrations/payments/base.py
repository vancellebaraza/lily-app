"""Payment provider interface (M-Pesa STK push). Amounts are whole KES.

The provider is the only source of truth about money. Callers start a push, then ask for the
status of the request; nothing in a callback body is trusted (see services/payments.py).
"""

from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Literal

# Plain failure codes shown to the user. A provider maps its own codes onto these.
FAILURE_CODES = frozenset({"user_cancelled", "insufficient_funds", "timeout", "failed"})


class ProviderError(Exception):
    """The provider could not be reached or refused the request."""


@dataclass(frozen=True)
class ProviderStatus:
    state: Literal["pending", "succeeded", "failed"]
    receipt: str | None = None
    amount_kes: int | None = None
    failure_code: str | None = None


class PaymentProvider(ABC):
    @abstractmethod
    async def start_push(self, *, amount_kes: int, phone: str, reference: str) -> str:
        """Ask the customer's phone to pay. Returns the provider's request id."""

    @abstractmethod
    async def query_status(self, request_id: str) -> ProviderStatus:
        """Ask the provider what happened to a request (the truth, unlike a callback)."""

    @abstractmethod
    def extract_request_id(self, raw_body: bytes) -> str | None:
        """Find which request a callback body is about. Only the id is used; nothing else."""
