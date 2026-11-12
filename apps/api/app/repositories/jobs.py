"""Jobs: an employer's own jobs, and the public board.

EmployerJobRepository takes the acting user and filters every query by employer_id, so another
employer's job is simply "not found". PublicJobRepository has no acting user: it serves anyone,
shows only open jobs of approved employers, and its result types have no contact fields.
"""

import uuid
from collections import defaultdict
from datetime import UTC, datetime
from decimal import Decimal
from typing import Literal, cast

from sqlalchemy import and_, exists, func, or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.errors import conflict, forbidden, not_found, validation_error
from app.integrations.ai.mock import PLACEHOLDER
from app.models import Application, EmployerProfile, Job, JobSkill, Skill, User
from app.pagination import decode_cursor, encode_cursor
from app.principal import Principal
from app.schemas.jobs import (
    JobIn,
    JobOut,
    JobSkillItem,
    JobStatus,
    JobSummaryOut,
    JobSummaryPage,
    PublicJobDetailOut,
    PublicJobOut,
    PublicJobPage,
)


def _like_escape(value: str) -> str:
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


async def _skills_by_job(
    db: AsyncSession, job_ids: list[uuid.UUID]
) -> dict[uuid.UUID, list[JobSkillItem]]:
    """Skills for many jobs in one query (no N+1)."""
    found: dict[uuid.UUID, list[JobSkillItem]] = defaultdict(list)
    if not job_ids:
        return found
    rows = await db.execute(
        select(JobSkill.job_id, Skill.name, JobSkill.min_years)
        .join(Skill, Skill.id == JobSkill.skill_id)
        .where(JobSkill.job_id.in_(job_ids))
        .order_by(JobSkill.min_years.desc(), Skill.name)
    )
    for job_id, name, years in rows.tuples():
        found[job_id].append(JobSkillItem(name=name, min_years=float(years)))
    return found


class EmployerJobRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    @staticmethod
    def _require_employer(actor: Principal) -> None:
        if actor.role != "employer":
            raise forbidden()

    def _count(self) -> object:
        return (
            select(func.count())
            .select_from(Application)
            .where(Application.job_id == Job.id)
            .correlate(Job)
            .scalar_subquery()
        )

    async def _own(self, actor: Principal, job_id: uuid.UUID, lock: bool = False) -> Job:
        query = select(Job).where(Job.id == job_id, Job.employer_id == actor.user_id)
        if lock:
            query = query.with_for_update()
        job = (await self.db.execute(query)).scalar_one_or_none()
        if job is None:
            raise not_found("Job not found.")
        return job

    async def _write_skills(self, job_id: uuid.UUID, skills: list[JobSkillItem]) -> None:
        await self.db.execute(JobSkill.__table__.delete().where(JobSkill.job_id == job_id))  # type: ignore[attr-defined]
        if not skills:
            return
        names = [s.name for s in skills]
        await self.db.execute(
            insert(Skill).values([{"name": n} for n in names]).on_conflict_do_nothing()
        )
        found = await self.db.execute(select(Skill.name, Skill.id).where(Skill.name.in_(names)))
        ids = {name: skill_id for name, skill_id in found.tuples().all()}
        self.db.add_all(
            JobSkill(job_id=job_id, skill_id=ids[s.name], min_years=Decimal(str(s.min_years)))
            for s in skills
        )

    async def _read(self, job: Job) -> JobOut:
        count = (
            await self.db.execute(
                select(func.count()).select_from(Application).where(Application.job_id == job.id)
            )
        ).scalar_one()
        skills = (await _skills_by_job(self.db, [job.id]))[job.id]
        return JobOut(
            id=job.id,
            title=job.title,
            description=job.description,
            location=job.location,
            min_experience_years=float(job.min_experience_years),
            salary_max=job.salary_max,
            status=cast(JobStatus, job.status),
            created_at=job.created_at,
            updated_at=job.updated_at,
            applicant_count=count,
            skills=skills,
        )

    async def create(self, actor: Principal, data: JobIn) -> JobOut:
        """Create a draft (the caller commits)."""
        self._require_employer(actor)
        job = Job(
            employer_id=actor.user_id,
            title=data.title,
            description=data.description,
            location=data.location,
            min_experience_years=Decimal(str(data.min_experience_years)),
            salary_max=data.salary_max,
            status="draft",
        )
        self.db.add(job)
        await self.db.flush()
        await self._write_skills(job.id, data.skills)
        await self.db.flush()
        await self.db.refresh(job)
        return await self._read(job)

    async def get(self, actor: Principal, job_id: uuid.UUID) -> JobOut:
        self._require_employer(actor)
        return await self._read(await self._own(actor, job_id))

    async def replace(self, actor: Principal, job_id: uuid.UUID, data: JobIn) -> JobOut:
        """Replace the whole job in one transaction (the caller commits)."""
        self._require_employer(actor)
        job = await self._own(actor, job_id, lock=True)
        if job.status == "closed":
            raise conflict("A closed job cannot be changed.")
        if job.status == "open" and not data.description:
            raise validation_error(
                "Some fields are invalid.", {"description": "An open job needs a description."}
            )
        job.title = data.title
        job.description = data.description
        job.location = data.location
        job.min_experience_years = Decimal(str(data.min_experience_years))
        job.salary_max = data.salary_max
        job.updated_at = datetime.now(UTC)
        await self._write_skills(job.id, data.skills)
        await self.db.flush()
        return await self._read(job)

    async def publish(self, actor: Principal, job_id: uuid.UUID) -> JobOut:
        self._require_employer(actor)
        job = await self._own(actor, job_id, lock=True)
        if job.status != "draft":
            raise conflict(f"Only a draft can be published; this job is {job.status}.")
        missing = {
            name: f"A job needs a {name} before it can be published."
            for name in ("title", "description")
            if not getattr(job, name).strip()
        }
        # A draft may keep the AI helper's "[add detail]"; an open job may not.
        skills = await _skills_by_job(self.db, [job.id])
        texts = {
            "title": job.title,
            "description": job.description,
            "location": job.location,
            "skills": " ".join(s.name for s in skills[job.id]),
        }
        for name, value in texts.items():
            if name not in missing and PLACEHOLDER.lower() in value.lower():
                missing[name] = (
                    f'The {name} still says "{PLACEHOLDER}". Replace it with the real '
                    "detail, then publish."
                )
        if missing:
            raise validation_error("Some fields are invalid.", missing)
        job.status = "open"
        job.updated_at = datetime.now(UTC)
        await self.db.flush()
        return await self._read(job)

    async def close(self, actor: Principal, job_id: uuid.UUID) -> JobOut:
        self._require_employer(actor)
        job = await self._own(actor, job_id, lock=True)
        if job.status != "open":
            raise conflict(f"Only an open job can be closed; this job is {job.status}.")
        job.status = "closed"
        job.updated_at = datetime.now(UTC)
        await self.db.flush()
        return await self._read(job)

    async def list_own(self, actor: Principal, limit: int, cursor: str | None) -> JobSummaryPage:
        """Newest first, keyset paged by (created_at, id)."""
        self._require_employer(actor)
        count = self._count()
        query = (
            select(Job, count.label("applicants"))  # type: ignore[attr-defined]
            .where(Job.employer_id == actor.user_id)
            .order_by(Job.created_at.desc(), Job.id.desc())
            .limit(limit + 1)
        )
        if cursor is not None:
            when, last_id = decode_cursor(cursor)
            query = query.where(
                or_(Job.created_at < when, and_(Job.created_at == when, Job.id < last_id))
            )
        rows = (await self.db.execute(query)).tuples().all()
        page = rows[:limit]
        items = [
            JobSummaryOut(
                id=j.id,
                title=j.title,
                location=j.location,
                min_experience_years=float(j.min_experience_years),
                salary_max=j.salary_max,
                status=cast(JobStatus, j.status),
                created_at=j.created_at,
                applicant_count=n,
            )
            for j, n in page
        ]
        more = encode_cursor(page[-1][0].created_at, page[-1][0].id) if len(rows) > limit else None
        return JobSummaryPage(items=items, next_cursor=more)


class PublicJobRepository:
    """The public board. Open jobs of approved, active employers only."""

    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    @staticmethod
    def _visible() -> list[object]:
        return [
            Job.status == "open",
            User.approval_status == "approved",
            User.is_active.is_(True),
        ]

    async def search(
        self,
        limit: int,
        cursor: str | None,
        q: str | None,
        location: str | None,
        skill: str | None,
        viewer_id: uuid.UUID | None = None,
    ) -> PublicJobPage:
        query = (
            select(Job, EmployerProfile.company_name)
            .join(User, User.id == Job.employer_id)
            .outerjoin(EmployerProfile, EmployerProfile.user_id == Job.employer_id)
            .where(*self._visible())  # type: ignore[arg-type]
            .order_by(Job.created_at.desc(), Job.id.desc())
            .limit(limit + 1)
        )
        if q:
            query = query.where(
                func.to_tsvector("english", Job.title).op("@@")(func.plainto_tsquery("english", q))
            )
        if location:
            query = query.where(Job.location.ilike(f"%{_like_escape(location)}%", escape="\\"))
        if skill:
            query = query.where(
                exists().where(
                    JobSkill.job_id == Job.id,
                    JobSkill.skill_id == Skill.id,
                    Skill.name == skill,
                )
            )
        if cursor is not None:
            when, last_id = decode_cursor(cursor)
            query = query.where(
                or_(Job.created_at < when, and_(Job.created_at == when, Job.id < last_id))
            )
        rows = (await self.db.execute(query)).tuples().all()
        page = rows[:limit]
        skills = await _skills_by_job(self.db, [j.id for j, _ in page])
        applied = await self._applied_ids(viewer_id, [j.id for j, _ in page])
        items = [
            self._out(j, company, skills[j.id], None if applied is None else j.id in applied)
            for j, company in page
        ]
        more = encode_cursor(page[-1][0].created_at, page[-1][0].id) if len(rows) > limit else None
        return PublicJobPage(items=items, next_cursor=more)

    async def _applied_ids(
        self, viewer_id: uuid.UUID | None, job_ids: list[uuid.UUID]
    ) -> set[uuid.UUID] | None:
        """Which of these jobs the viewer applied to, in one query. None when nobody is viewing."""
        if viewer_id is None:
            return None
        if not job_ids:
            return set()
        rows = await self.db.execute(
            select(Application.job_id).where(
                Application.seeker_id == viewer_id, Application.job_id.in_(job_ids)
            )
        )
        return set(rows.scalars())

    @staticmethod
    def _out(
        job: Job, company: str | None, skills: list[JobSkillItem], applied: bool | None
    ) -> PublicJobOut:
        return PublicJobOut(
            id=job.id,
            status=cast(Literal["open", "closed"], job.status),
            applied=applied,
            title=job.title,
            location=job.location,
            salary_max=job.salary_max,
            min_experience_years=float(job.min_experience_years),
            skills=skills,
            created_at=job.created_at,
            company_name=company or "",
        )

    async def get(
        self, job_id: uuid.UUID, viewer_id: uuid.UUID | None = None
    ) -> PublicJobDetailOut:
        """An open job is public. A closed job opens only for a seeker who applied to it."""
        job_is_open_or_mine: list[object] = [Job.status == "open"]
        if viewer_id is not None:
            job_is_open_or_mine.append(
                and_(
                    Job.status == "closed",
                    exists().where(
                        Application.job_id == Job.id, Application.seeker_id == viewer_id
                    ),
                )
            )
        row = (
            await self.db.execute(
                select(Job, EmployerProfile.company_name)
                .join(User, User.id == Job.employer_id)
                .outerjoin(EmployerProfile, EmployerProfile.user_id == Job.employer_id)
                .where(
                    Job.id == job_id,
                    User.approval_status == "approved",
                    User.is_active.is_(True),
                    or_(*job_is_open_or_mine),  # type: ignore[arg-type]
                )
            )
        ).first()
        if row is None:
            raise not_found("Job not found.")
        job, company = row
        skills = (await _skills_by_job(self.db, [job.id]))[job.id]
        applied = await self._applied_ids(viewer_id, [job.id])
        base = self._out(job, company, skills, None if applied is None else job.id in applied)
        return PublicJobDetailOut(**base.model_dump(), description=job.description)
