"""Admin payments list payloads. The phone number is only ever shown as its last 3 digits."""

import uuid
from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, StringConstraints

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
    # Set when the callback's payer phone was not the one we pushed to. Information only.
    phone_flag: Literal["missing", "masked", "hashed", "different"] | None
    reported_phone: str | None  # masked like `phone`; null when there are no digits to show
    created_at: datetime
    expires_at: datetime
    paid_at: datetime | None
    last_queried_at: datetime | None
    # How an admin settled a held payment; all null until then. "confirmed" paid it (status is
    # succeeded); "rejected" refused it (status is failed, failure_reason rejected_by_admin).
    resolution: Literal["confirmed", "rejected"] | None
    resolution_note: str | None
    resolved_by: uuid.UUID | None
    resolved_by_name: str | None
    resolved_at: datetime | None
    # True once rejected: the provider did confirm money, we did not accept it, and there is no
    # automatic refund, so a person may need to return it by hand.
    money_may_need_returning: bool


ResolveNote = Annotated[str, StringConstraints(strip_whitespace=True, min_length=5, max_length=500)]


class ResolveIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    action: Literal["confirm", "reject"]
    note: ResolveNote


class AdminPaymentPage(BaseModel):
    items: list[AdminPaymentItem]
    next_cursor: str | None
    # How many payments are waiting for a person to look at them, whatever the filter.
    needs_review_count: int
