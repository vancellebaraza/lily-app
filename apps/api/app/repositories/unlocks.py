"""The calling employer's own unlocks, newest first.

The query is fixed to the acting employer's id, so another employer's unlocks can never be
selected. It reads the unlocks table and seeker_profiles only: no contact function, no users
email or phone. Contact details stay behind the contact route.
"""

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.errors import forbidden
from app.pagination import decode_cursor, encode_cursor
from app.principal import Principal
from app.schemas.unlocks import UnlockItem, UnlockPage

_SELECT = """
SELECT u.id, u.seeker_id, u.created_at, p.headline, p.location
FROM unlocks u
JOIN seeker_profiles p ON p.user_id = u.seeker_id
WHERE u.employer_id = :e
"""
_AFTER = " AND (u.created_at, u.id) < (:when, :last_id)"
_ORDER = " ORDER BY u.created_at DESC, u.id DESC LIMIT :n"


class UnlockListRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def list_own(self, actor: Principal, limit: int, cursor: str | None) -> UnlockPage:
        if not actor.is_approved_employer:
            raise forbidden()
        sql = _SELECT
        params: dict[str, object] = {"e": actor.user_id, "n": limit + 1}
        if cursor is not None:
            when, last_id = decode_cursor(cursor)
            sql += _AFTER
            params["when"], params["last_id"] = when, last_id
        rows = (await self.db.execute(text(sql + _ORDER), params)).mappings().all()
        page = rows[:limit]
        next_cursor = (
            encode_cursor(page[-1]["created_at"], page[-1]["id"]) if len(rows) > limit else None
        )
        return UnlockPage(
            items=[
                UnlockItem(
                    candidate_id=r["seeker_id"],
                    headline=r["headline"],
                    location=r["location"],
                    unlocked_at=r["created_at"],
                )
                for r in page
            ],
            next_cursor=next_cursor,
        )
