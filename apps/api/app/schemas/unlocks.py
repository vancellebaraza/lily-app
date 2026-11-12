"""The employer's own list of unlocked candidates. Deliberately no email, phone or CV link."""

import uuid
from datetime import datetime

from pydantic import BaseModel


class UnlockItem(BaseModel):
    candidate_id: uuid.UUID
    headline: str
    location: str
    unlocked_at: datetime


class UnlockPage(BaseModel):
    items: list[UnlockItem]
    next_cursor: str | None
