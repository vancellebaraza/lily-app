import uuid
from typing import Annotated

from fastapi import Depends, Query

from app import ratelimit
from app.access import DB, employer_approved
from app.principal import Principal
from app.route_check import LilyRouter
from app.schemas.search import Availability, CandidatePage
from app.services.search import SearchService

router = LilyRouter(prefix="/search", tags=["search"])

Me = Annotated[Principal, Depends(employer_approved)]


@router.get("/candidates", response_model=CandidatePage)
async def search_candidates(
    me: Me,
    db: DB,
    job_id: uuid.UUID | None = None,
    skills: Annotated[
        list[Annotated[str, Query(max_length=80)]] | None, Query(max_length=20)
    ] = None,
    location: Annotated[str | None, Query(max_length=100)] = None,
    availability: Availability | None = None,
    min_experience_years: Annotated[float | None, Query(ge=0, le=60)] = None,
    max_salary: Annotated[int | None, Query(ge=0, le=10_000_000)] = None,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
    cursor: Annotated[str | None, Query(max_length=200)] = None,
) -> CandidatePage:
    await ratelimit.hit(f"search:{me.user_id}", 60, 60)
    return await SearchService(db).search(
        me,
        job_id=job_id,
        skills=skills,
        location=location,
        availability=availability,
        min_experience_years=min_experience_years,
        max_salary=max_salary,
        limit=limit,
        cursor=cursor,
    )
