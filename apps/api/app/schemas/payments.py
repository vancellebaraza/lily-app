import re
import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, field_validator

_KENYAN = re.compile(r"^(?:254|0)([17][0-9]{8})$")


def normalise_phone(raw: str) -> str:
    """07.., 01.., 254.. and +254.. (spaces, dashes ignored) become 254 plus 9 digits."""
    cleaned = re.sub(r"[\s\-()]", "", raw)
    if cleaned.startswith("+"):
        cleaned = cleaned[1:]
        if not cleaned.startswith("254"):
            raise ValueError("Enter a Kenyan phone number, for example 0712345678.")
    match = _KENYAN.match(cleaned)
    if match is None:
        raise ValueError("Enter a Kenyan phone number, for example 0712345678.")
    return "254" + match.group(1)


class StartPaymentIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    candidate_id: uuid.UUID
    phone: str

    @field_validator("phone")
    @classmethod
    def _phone(cls, value: str) -> str:
        return normalise_phone(value)


class UnlockPriceOut(BaseModel):
    amount_kes: int


class PaymentStarted(BaseModel):
    payment_id: uuid.UUID
    status: Literal["pending"]
    checking: bool  # true: show "checking your payment", not "approve the prompt"
    amount_kes: int
    expires_at: datetime


PaymentStatusWord = Literal["pending", "succeeded", "failed", "expired", "needs_review"]


class PaymentStatusOut(BaseModel):
    payment_id: uuid.UUID
    status: PaymentStatusWord
    failure_code: str | None
    unlocked: bool
    checking: bool  # true: a pending payment we cannot answer for yet
    expires_at: datetime


class CallbackAck(BaseModel):
    status: Literal["ok"]
