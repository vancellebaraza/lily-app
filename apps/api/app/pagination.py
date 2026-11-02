"""Keyset cursors: an opaque string holding the sort time and id of the last item returned."""

import base64
import uuid
from datetime import UTC, datetime

from app.errors import validation_error


def encode_cursor(stamp: datetime, item_id: uuid.UUID) -> str:
    raw = f"{stamp.astimezone(UTC).isoformat()}|{item_id}"
    return base64.urlsafe_b64encode(raw.encode()).decode().rstrip("=")


def decode_cursor(cursor: str) -> tuple[datetime, uuid.UUID]:
    try:
        raw = base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4)).decode()
        stamp, _, ident = raw.partition("|")
        when = datetime.fromisoformat(stamp)
        if when.tzinfo is None:
            raise ValueError("time without a zone")
        return when, uuid.UUID(ident)
    except ValueError:  # bad base64, bad utf-8, bad time or bad uuid
        raise validation_error("Some fields are invalid.", {"cursor": "Invalid cursor."}) from None
