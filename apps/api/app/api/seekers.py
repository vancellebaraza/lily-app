from typing import Annotated

from fastapi import Depends

from app.access import DB, seeker_only
from app.principal import Principal
from app.repositories.seeker_profiles import SeekerProfileRepository
from app.route_check import LilyRouter
from app.schemas.profile import ProfileIn, ProfileOut

router = LilyRouter(prefix="/seekers", tags=["seekers"])

Me = Annotated[Principal, Depends(seeker_only)]


@router.get("/me", response_model=ProfileOut)
async def get_profile(me: Me, db: DB) -> ProfileOut:
    return await SeekerProfileRepository(db).get_own(me)


@router.put("/me", response_model=ProfileOut)
async def put_profile(data: ProfileIn, me: Me, db: DB) -> ProfileOut:
    profile = await SeekerProfileRepository(db).replace_own(me, data)
    await db.commit()
    return profile
