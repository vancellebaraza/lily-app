from typing import Annotated

from fastapi import Depends

from app.access import DB, employer_any
from app.principal import Principal
from app.repositories.employer_profiles import EmployerProfileRepository
from app.route_check import LilyRouter
from app.schemas.employer import EmployerProfileIn, EmployerProfileOut

router = LilyRouter(prefix="/employers", tags=["employers"])

# Any approval status: a pending employer can fill in the company profile while waiting.
Me = Annotated[Principal, Depends(employer_any)]


@router.get("/me", response_model=EmployerProfileOut)
async def get_company(me: Me, db: DB) -> EmployerProfileOut:
    return await EmployerProfileRepository(db).get_own(me)


@router.put("/me", response_model=EmployerProfileOut)
async def put_company(data: EmployerProfileIn, me: Me, db: DB) -> EmployerProfileOut:
    profile = await EmployerProfileRepository(db).replace_own(me, data)
    await db.commit()
    return profile
