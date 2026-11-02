"""An employer's own company profile.

Every method takes the acting user and only touches that user's row. Employers of any approval
status may use it, so a pending employer can fill the profile in while waiting.
"""

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.errors import forbidden
from app.models import EmployerProfile
from app.principal import Principal
from app.schemas.employer import EmployerProfileIn, EmployerProfileOut


class EmployerProfileRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    @staticmethod
    def _require_employer(actor: Principal) -> None:
        if actor.role != "employer":
            raise forbidden()

    @staticmethod
    def _out(row: EmployerProfile) -> EmployerProfileOut:
        return EmployerProfileOut(
            company_name=row.company_name,
            industry=row.industry,
            size=row.size,
            location=row.location,
            website=row.website,
            description=row.description,
        )

    async def get_own(self, actor: Principal) -> EmployerProfileOut:
        self._require_employer(actor)
        row = (
            await self.db.execute(
                select(EmployerProfile).where(EmployerProfile.user_id == actor.user_id)
            )
        ).scalar_one_or_none()
        return self._out(row) if row else EmployerProfileOut()

    async def replace_own(self, actor: Principal, data: EmployerProfileIn) -> EmployerProfileOut:
        """Replace the whole profile (the caller commits). Creates the row if it is missing."""
        self._require_employer(actor)
        values = data.model_dump()
        # One atomic statement, so two saves (or a missing row) cannot collide.
        await self.db.execute(
            insert(EmployerProfile)
            .values(user_id=actor.user_id, **values)
            .on_conflict_do_update(
                index_elements=[EmployerProfile.user_id],
                set_={**values, "updated_at": func.now()},
            )
        )
        row = (
            await self.db.execute(
                select(EmployerProfile).where(EmployerProfile.user_id == actor.user_id)
            )
        ).scalar_one()
        return self._out(row)
