"""Applications: a seeker applies and reads their own; an employer reads applicants of their job.

Both sides take the acting user. The applicant view is built from seeker_profiles and the skills
tables only. It never touches users.email or users.phone or the contact functions, so there is
no way to reach a seeker's contact details from here (that needs an unlock, slice 6).
"""

import uuid
from collections import defaultdict
from datetime import UTC, datetime
from typing import cast

from sqlalchemy import and_, or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.errors import conflict, forbidden, not_found
from app.models import (
    Application,
    AuditLog,
    EmployerProfile,
    Job,
    SeekerProfile,
    SeekerSkill,
    Skill,
    User,
)
from app.pagination import decode_cursor, encode_cursor
from app.principal import Principal
from app.repositories.candidate_search import CandidateSearchRepository
from app.repositories.jobs import EmployerJobRepository
from app.schemas.jobs import (
    ApplicantOut,
    ApplicantPage,
    ApplicationOut,
    ApplicationStatus,
    ApplicationStatusOut,
    CandidateSummary,
    JobStatus,
    MyApplicationOut,
    MyApplicationPage,
    ReviewDecision,
    SkillLevel,
)


def _app_out(row: Application) -> ApplicationOut:
    return ApplicationOut(
        id=row.id,
        job_id=row.job_id,
        status=cast(ApplicationStatus, row.status),
        created_at=row.created_at,
    )


class SeekerApplicationRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    @staticmethod
    def _require_seeker(actor: Principal) -> None:
        if actor.role != "seeker":
            raise forbidden()

    async def apply(self, actor: Principal, job_id: uuid.UUID) -> ApplicationOut:
        """Apply to an open job (the caller commits). A second application is a conflict."""
        self._require_seeker(actor)
        open_job = (
            await self.db.execute(
                select(Job.id)
                .join(User, User.id == Job.employer_id)
                .where(
                    Job.id == job_id,
                    Job.status == "open",
                    User.approval_status == "approved",
                    User.is_active.is_(True),
                )
            )
        ).scalar_one_or_none()
        if open_job is None:
            raise not_found("Job not found.")
        # The unique (job_id, seeker_id) constraint decides a race between two identical requests.
        row = (
            await self.db.execute(
                insert(Application)
                .values(job_id=job_id, seeker_id=actor.user_id)
                .on_conflict_do_nothing(index_elements=["job_id", "seeker_id"])
                .returning(Application)
            )
        ).scalar_one_or_none()
        if row is None:
            raise conflict("You have already applied to this job.")
        return _app_out(row)

    async def list_own(self, actor: Principal, limit: int, cursor: str | None) -> MyApplicationPage:
        """Newest first, keyset paged by (created_at, id)."""
        self._require_seeker(actor)
        query = (
            select(Application, Job.title, Job.status, EmployerProfile.company_name)
            .join(Job, Job.id == Application.job_id)
            .outerjoin(EmployerProfile, EmployerProfile.user_id == Job.employer_id)
            .where(Application.seeker_id == actor.user_id)
            .order_by(Application.created_at.desc(), Application.id.desc())
            .limit(limit + 1)
        )
        if cursor is not None:
            when, last_id = decode_cursor(cursor)
            query = query.where(
                or_(
                    Application.created_at < when,
                    and_(Application.created_at == when, Application.id < last_id),
                )
            )
        rows = (await self.db.execute(query)).tuples().all()
        page = rows[:limit]
        items = [
            MyApplicationOut(
                **_app_out(a).model_dump(),
                job_title=title,
                company_name=company or "",
                job_status=cast(JobStatus, job_status),
            )
            for a, title, job_status, company in page
        ]
        more = encode_cursor(page[-1][0].created_at, page[-1][0].id) if len(rows) > limit else None
        return MyApplicationPage(items=items, next_cursor=more)


class ApplicantRepository:
    """What an employer sees of the people who applied to one of their jobs."""

    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def set_status(
        self, actor: Principal, application_id: uuid.UUID, decision: ReviewDecision
    ) -> ApplicationStatusOut:
        """Move an application of the employer's own job to reviewed or rejected.

        The caller commits. The row is found through the job's owner, so an application of
        someone else's job is simply "not found". Repeating the current status changes nothing
        (the first change keeps its time and author). There is no way back to "submitted".
        """
        if not actor.is_approved_employer:
            raise forbidden()
        row = (
            await self.db.execute(
                select(Application)
                .join(Job, Job.id == Application.job_id)
                .where(Application.id == application_id, Job.employer_id == actor.user_id)
                .with_for_update(of=Application)  # two quick clicks cannot interleave
            )
        ).scalar_one_or_none()
        if row is None:
            raise not_found("Application not found.")
        previous = row.status
        if previous != decision:
            now = datetime.now(UTC)
            row.status = decision
            row.status_changed_by = actor.user_id
            row.status_changed_at = now
            self.db.add(
                AuditLog(
                    actor_id=actor.user_id,
                    action="application.status",
                    target_type="application",
                    target_id=str(row.id),
                    meta={"previous_status": previous, "status": decision},
                )
            )
            await self.db.flush()
        return ApplicationStatusOut(
            id=row.id,
            job_id=row.job_id,
            status=cast(ApplicationStatus, row.status),
            created_at=row.created_at,
            status_changed_at=row.status_changed_at,
        )

    async def list_for_job(
        self, actor: Principal, job_id: uuid.UUID, limit: int, cursor: str | None
    ) -> ApplicantPage:
        if actor.role != "employer":
            raise forbidden()
        job = await EmployerJobRepository(self.db).get(actor, job_id)  # 404 unless their own
        query = (
            select(Application, SeekerProfile)
            .join(SeekerProfile, SeekerProfile.user_id == Application.seeker_id)
            .where(Application.job_id == job_id)
            .order_by(Application.created_at.desc(), Application.id.desc())
            .limit(limit + 1)
        )
        if cursor is not None:
            when, last_id = decode_cursor(cursor)
            query = query.where(
                or_(
                    Application.created_at < when,
                    and_(Application.created_at == when, Application.id < last_id),
                )
            )
        rows = (await self.db.execute(query)).tuples().all()
        page = rows[:limit]
        seeker_ids = [p.user_id for _, p in page]
        skills: dict[uuid.UUID, list[SkillLevel]] = defaultdict(list)
        if seeker_ids:
            found = await self.db.execute(
                select(SeekerSkill.seeker_id, Skill.name, SeekerSkill.years)
                .join(Skill, Skill.id == SeekerSkill.skill_id)
                .where(SeekerSkill.seeker_id.in_(seeker_ids))
                .order_by(SeekerSkill.years.desc(), Skill.name)
            )
            for sid, name, years in found.tuples():
                skills[sid].append(SkillLevel(name=name, years=float(years)))
        # One query scores the whole page against the job, with the same SQL as search.
        matches = await CandidateSearchRepository(self.db).score_for_job(job, seeker_ids)
        items = [
            ApplicantOut(
                id=a.id,
                status=cast(ApplicationStatus, a.status),
                created_at=a.created_at,
                status_changed_at=a.status_changed_at,
                match=matches[p.user_id],
                candidate=CandidateSummary(
                    seeker_id=p.user_id,
                    headline=p.headline,
                    location=p.location,
                    years_experience=float(p.years_experience),
                    skills=skills[p.user_id],
                    completeness=p.completeness,
                ),
            )
            for a, p in page
        ]
        more = encode_cursor(page[-1][0].created_at, page[-1][0].id) if len(rows) > limit else None
        return ApplicantPage(items=items, next_cursor=more)
