"""AI helper for job seekers: consent, then CV review, rewrite and create."""

import uuid
from typing import Annotated

from fastapi import Depends

from app.access import DB, employer_approved, seeker_only
from app.principal import Principal
from app.route_check import LilyRouter
from app.schemas.ai import (
    CandidateSummaryIn,
    CandidateSummaryOut,
    ConsentIn,
    ConsentOut,
    CvCreateIn,
    CvOut,
    JobDraftIn,
    JobDraftOut,
    ReviewOut,
)
from app.services.ai_cv import AiCvService
from app.services.ai_employer import AiEmployerService

router = LilyRouter(prefix="/ai", tags=["ai"])

Me = Annotated[Principal, Depends(seeker_only)]
Employer = Annotated[Principal, Depends(employer_approved)]


@router.get("/consent", response_model=ConsentOut)
async def get_consent(me: Me, db: DB) -> ConsentOut:
    return await AiCvService(db).consent_state(me)


@router.post("/consent", response_model=ConsentOut)
async def post_consent(data: ConsentIn, me: Me, db: DB) -> ConsentOut:
    return await AiCvService(db).agree(me)


@router.post("/consent/withdraw", response_model=ConsentOut)
async def withdraw_consent(me: Me, db: DB) -> ConsentOut:
    """Withdraw agreement: AI routes are refused again, employers get no AI summary of this
    profile, and the stored summaries about it are deleted."""
    return await AiCvService(db).withdraw(me)


@router.post("/cv/review", response_model=ReviewOut)
async def cv_review(me: Me, db: DB) -> ReviewOut:
    return await AiCvService(db).review(me)


@router.post("/cv/rewrite", response_model=CvOut)
async def cv_rewrite(me: Me, db: DB) -> CvOut:
    return await AiCvService(db).rewrite(me)


@router.post("/cv/create", response_model=CvOut)
async def cv_create(data: CvCreateIn, me: Me, db: DB) -> CvOut:
    return await AiCvService(db).create(me, data)


@router.post("/jobs/draft", response_model=JobDraftOut)
async def job_draft(data: JobDraftIn, me: Employer, db: DB) -> JobDraftOut:
    return await AiEmployerService(db).draft_job(me, data)


@router.post("/candidates/{candidate_id}/summary", response_model=CandidateSummaryOut)
async def candidate_summary(
    candidate_id: uuid.UUID, data: CandidateSummaryIn, me: Employer, db: DB
) -> CandidateSummaryOut:
    return await AiEmployerService(db).candidate_summary(me, candidate_id, data.job_id)
