import uuid
from typing import Annotated

from fastapi import Depends, Query, Request

from app import ratelimit
from app.access import DB, optional_seeker, public, seeker_only
from app.principal import Principal
from app.repositories.applications import SeekerApplicationRepository
from app.repositories.jobs import PublicJobRepository
from app.route_check import LilyRouter
from app.schemas.jobs import ApplicationOut, PublicJobDetailOut, PublicJobPage

router = LilyRouter(prefix="/jobs", tags=["jobs"])

BOARD_LIMIT_PER_MINUTE = 60


async def _board_limit(request: Request) -> None:
    await ratelimit.hit(f"jobs:{ratelimit.client_ip(request)}", BOARD_LIMIT_PER_MINUTE, 60)


@router.get("", response_model=PublicJobPage, dependencies=[Depends(public)])
async def list_jobs(
    request: Request,
    db: DB,
    q: Annotated[str | None, Query(max_length=100)] = None,
    location: Annotated[str | None, Query(max_length=100)] = None,
    skill: Annotated[str | None, Query(max_length=80)] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    cursor: Annotated[str | None, Query(max_length=200)] = None,
) -> PublicJobPage:
    await _board_limit(request)
    viewer = await optional_seeker(request, db)
    return await PublicJobRepository(db).search(
        limit,
        cursor,
        q.strip() if q else None,
        location.strip() if location else None,
        skill.strip().lower() if skill else None,
        viewer.user_id if viewer else None,
    )


@router.get("/{job_id}", response_model=PublicJobDetailOut, dependencies=[Depends(public)])
async def get_job(job_id: uuid.UUID, request: Request, db: DB) -> PublicJobDetailOut:
    await _board_limit(request)
    viewer = await optional_seeker(request, db)
    return await PublicJobRepository(db).get(job_id, viewer.user_id if viewer else None)


@router.post("/{job_id}/apply", response_model=ApplicationOut, status_code=201)
async def apply(
    job_id: uuid.UUID, me: Annotated[Principal, Depends(seeker_only)], db: DB
) -> ApplicationOut:
    application = await SeekerApplicationRepository(db).apply(me, job_id)
    await db.commit()
    return application
