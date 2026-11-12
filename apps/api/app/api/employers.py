import uuid
from typing import Annotated

from fastapi import Depends, Query

from app.access import DB, employer_any, employer_approved
from app.principal import Principal
from app.repositories.applications import ApplicantRepository
from app.repositories.employer_profiles import EmployerProfileRepository
from app.repositories.jobs import EmployerJobRepository
from app.repositories.unlocks import UnlockListRepository
from app.route_check import LilyRouter
from app.schemas.employer import EmployerProfileIn, EmployerProfileOut
from app.schemas.jobs import (
    ApplicantPage,
    ApplicationStatusIn,
    ApplicationStatusOut,
    JobIn,
    JobOut,
    JobSummaryPage,
)
from app.schemas.unlocks import UnlockPage

router = LilyRouter(prefix="/employers", tags=["employers"])

# Any approval status: a pending employer can fill in the company profile while waiting.
Me = Annotated[Principal, Depends(employer_any)]
# Jobs need an approved employer: pending and rejected ones get 403 not_approved.
ApprovedMe = Annotated[Principal, Depends(employer_approved)]


@router.get("/me", response_model=EmployerProfileOut)
async def get_company(me: Me, db: DB) -> EmployerProfileOut:
    return await EmployerProfileRepository(db).get_own(me)


@router.put("/me", response_model=EmployerProfileOut)
async def put_company(data: EmployerProfileIn, me: Me, db: DB) -> EmployerProfileOut:
    profile = await EmployerProfileRepository(db).replace_own(me, data)
    await db.commit()
    return profile


@router.get("/me/unlocks", response_model=UnlockPage)
async def list_unlocks(
    me: ApprovedMe,
    db: DB,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    cursor: Annotated[str | None, Query(max_length=200)] = None,
) -> UnlockPage:
    """The candidates this employer has unlocked, newest first. Never any contact details."""
    return await UnlockListRepository(db).list_own(me, limit, cursor)


@router.post("/me/jobs", response_model=JobOut, status_code=201)
async def create_job(data: JobIn, me: ApprovedMe, db: DB) -> JobOut:
    job = await EmployerJobRepository(db).create(me, data)
    await db.commit()
    return job


@router.get("/me/jobs", response_model=JobSummaryPage)
async def list_jobs(
    me: ApprovedMe,
    db: DB,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    cursor: Annotated[str | None, Query(max_length=200)] = None,
) -> JobSummaryPage:
    return await EmployerJobRepository(db).list_own(me, limit, cursor)


@router.get("/me/jobs/{job_id}", response_model=JobOut)
async def get_job(job_id: uuid.UUID, me: ApprovedMe, db: DB) -> JobOut:
    return await EmployerJobRepository(db).get(me, job_id)


@router.put("/me/jobs/{job_id}", response_model=JobOut)
async def put_job(job_id: uuid.UUID, data: JobIn, me: ApprovedMe, db: DB) -> JobOut:
    job = await EmployerJobRepository(db).replace(me, job_id, data)
    await db.commit()
    return job


@router.post("/me/jobs/{job_id}/publish", response_model=JobOut)
async def publish_job(job_id: uuid.UUID, me: ApprovedMe, db: DB) -> JobOut:
    job = await EmployerJobRepository(db).publish(me, job_id)
    await db.commit()
    return job


@router.post("/me/jobs/{job_id}/close", response_model=JobOut)
async def close_job(job_id: uuid.UUID, me: ApprovedMe, db: DB) -> JobOut:
    job = await EmployerJobRepository(db).close(me, job_id)
    await db.commit()
    return job


@router.patch("/me/applications/{application_id}", response_model=ApplicationStatusOut)
async def set_application_status(
    application_id: uuid.UUID, data: ApplicationStatusIn, me: ApprovedMe, db: DB
) -> ApplicationStatusOut:
    """Mark an applicant of your own job reviewed or rejected. Repeating it is harmless."""
    out = await ApplicantRepository(db).set_status(me, application_id, data.status)
    await db.commit()
    return out


@router.get("/me/jobs/{job_id}/applications", response_model=ApplicantPage)
async def job_applicants(
    job_id: uuid.UUID,
    me: ApprovedMe,
    db: DB,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    cursor: Annotated[str | None, Query(max_length=200)] = None,
) -> ApplicantPage:
    return await ApplicantRepository(db).list_for_job(me, job_id, limit, cursor)
