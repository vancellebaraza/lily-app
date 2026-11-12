"""The admin home totals."""

from pydantic import BaseModel


class AdminStats(BaseModel):
    employers_pending: int
    employers_approved: int
    employers_rejected: int
    seekers: int
    # Real unlock records (the unlocks table), not payments.
    unlocks: int
    # Payments with status needs_review, waiting for a person.
    payments_needing_review: int
