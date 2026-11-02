"""Read-only access to the settings table (tunable numbers such as scoring weights)."""

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Setting

DEFAULT_SEARCHABLE_MIN = 60


async def searchable_min_completeness(db: AsyncSession) -> int:
    value = (
        await db.execute(select(Setting.value).where(Setting.key == "searchable_min_completeness"))
    ).scalar_one_or_none()
    return (
        value if isinstance(value, int) and not isinstance(value, bool) else DEFAULT_SEARCHABLE_MIN
    )
