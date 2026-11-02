"""Turn search parameters (and an optional own job) into the criteria the repository runs."""

import uuid

from sqlalchemy.ext.asyncio import AsyncSession

from app.principal import Principal
from app.repositories.candidate_search import CandidateSearchRepository, SearchCriteria
from app.repositories.jobs import EmployerJobRepository
from app.schemas.search import Availability, CandidatePage


def clean_skills(raw: list[str] | None) -> list[str]:
    seen: dict[str, None] = {}
    for item in raw or []:
        name = item.strip().lower()
        if name:
            seen.setdefault(name)
    return list(seen)


class SearchService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def search(
        self,
        actor: Principal,
        *,
        job_id: uuid.UUID | None,
        skills: list[str] | None,
        location: str | None,
        availability: Availability | None,
        min_experience_years: float | None,
        max_salary: int | None,
        limit: int,
        cursor: str | None,
    ) -> CandidatePage:
        criteria = SearchCriteria()
        if job_id is not None:  # 404 unless it is this employer's own job
            job = await EmployerJobRepository(self.db).get(actor, job_id)
            criteria.skills = {s.name: s.min_years for s in job.skills}
            criteria.location = job.location.strip() or None
            criteria.min_experience_years = job.min_experience_years or None
            criteria.max_salary = job.salary_max
        # Anything given explicitly overrides what the job supplied.
        if clean_skills(skills):
            criteria.skills = {name: 0.0 for name in clean_skills(skills)}
        if location is not None and location.strip():
            criteria.location = location.strip()
        if min_experience_years is not None:
            criteria.min_experience_years = min_experience_years
        if max_salary is not None:
            criteria.max_salary = max_salary
        criteria.availability = availability
        return await CandidateSearchRepository(self.db).search(actor, criteria, limit, cursor)
