"""Admin payments list payloads. The phone number is only ever shown as its last 3 digits."""

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel

# The same words as the employer payment status. Stored value "paid" is shown as "succeeded".
AdminPaymentStatus = Literal["pending", "succeeded", "failed", "expired", "needs_review"]


class AdminPaymentItem(BaseModel):
    id: uuid.UUID
    employer_id: uuid.UUID
    employer_name: str
    target_type: Literal["unlock", "course"]
    target_id: uuid.UUID
    amount_kes: int
    phone: str  # masked: nine asterisks and the last 3 digits
    status: AdminPaymentStatus
    mpesa_receipt: str | None
    failure_reason: str | None
    # Set only for needs_review: why, and what the provider said (never used to unlock).
    review_reason: str | None
    reported_amount_kes: int | None
    reported_receipt: str | None
    created_at: datetime
    expires_at: datetime
    paid_at: datetime | None
    last_queried_at: datetime | None


class AdminPaymentPage(BaseModel):
    items: list[AdminPaymentItem]
    next_cursor: str | None
    # How many payments are waiting for a person to look at them, whatever the filter.
    needs_review_count: int
