"""The admin home totals, all counted inside the database in one round trip.

Read only. Counts only: no row, name, email or phone leaves the database.
"""

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.errors import forbidden
from app.principal import Principal
from app.schemas.admin_stats import AdminStats

_SQL = text(
    """
    SELECT
      (SELECT count(*) FROM users
        WHERE role = 'employer' AND approval_status = 'pending')  AS employers_pending,
      (SELECT count(*) FROM users
        WHERE role = 'employer' AND approval_status = 'approved') AS employers_approved,
      (SELECT count(*) FROM users
        WHERE role = 'employer' AND approval_status = 'rejected') AS employers_rejected,
      (SELECT count(*) FROM users WHERE role = 'seeker')          AS seekers,
      (SELECT count(*) FROM unlocks)                              AS unlocks,
      (SELECT count(*) FROM payments WHERE status = 'needs_review') AS payments_needing_review
    """
)


class AdminStatsRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def totals(self, actor: Principal) -> AdminStats:
        if not actor.can_read_admin_data:
            raise forbidden()
        row = (await self.db.execute(_SQL)).mappings().one()
        return AdminStats(**{key: int(value) for key, value in row.items()})
