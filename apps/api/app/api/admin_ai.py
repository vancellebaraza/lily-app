"""Admin AI helper: advisory summary of an employer's signup details. Never approves or rejects."""

import uuid
from typing import Annotated

from fastapi import Depends

from app.access import DB, admin_only
from app.principal import Principal
from app.route_check import LilyRouter
from app.schemas.ai import EmployerSummaryOut
from app.services.ai_admin import AiAdminService

router = LilyRouter(prefix="/admin/ai", tags=["admin"])

Admin = Annotated[Principal, Depends(admin_only)]


@router.post("/employers/{employer_id}/summary", response_model=EmployerSummaryOut)
async def employer_summary(employer_id: uuid.UUID, me: Admin, db: DB) -> EmployerSummaryOut:
    return await AiAdminService(db).employer_summary(me, employer_id)
