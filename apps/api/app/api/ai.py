"""AI helper for job seekers: consent, then CV review, rewrite and create."""

from typing import Annotated

from fastapi import Depends

from app.access import DB, seeker_only
from app.principal import Principal
from app.route_check import LilyRouter
from app.schemas.ai import ConsentIn, ConsentOut, CvCreateIn, CvOut, ReviewOut
from app.services.ai_cv import AiCvService

router = LilyRouter(prefix="/ai", tags=["ai"])

Me = Annotated[Principal, Depends(seeker_only)]


@router.get("/consent", response_model=ConsentOut)
async def get_consent(me: Me, db: DB) -> ConsentOut:
    return await AiCvService(db).consent_state(me)


@router.post("/consent", response_model=ConsentOut)
async def post_consent(data: ConsentIn, me: Me, db: DB) -> ConsentOut:
    return await AiCvService(db).agree(me)


@router.post("/cv/review", response_model=ReviewOut)
async def cv_review(me: Me, db: DB) -> ReviewOut:
    return await AiCvService(db).review(me)


@router.post("/cv/rewrite", response_model=CvOut)
async def cv_rewrite(me: Me, db: DB) -> CvOut:
    return await AiCvService(db).rewrite(me)


@router.post("/cv/create", response_model=CvOut)
async def cv_create(data: CvCreateIn, me: Me, db: DB) -> CvOut:
    return await AiCvService(db).create(me, data)
