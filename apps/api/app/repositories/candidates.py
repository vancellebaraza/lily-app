"""The full candidate profile an employer may see without paying: everything except contact data.

Takes the acting user (approved employers only). Searchable (approved) profiles are visible, and so
is any profile whose owner applied to one of the caller's own jobs; a draft, hidden or unknown
profile is otherwise "not found". Contact details are not read here at all; they
come from app/repositories/contacts.py after an unlock.
"""

import uuid
from typing import Literal, cast

from sqlalchemy import exists, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.errors import forbidden, not_found
from app.models import (
    Application,
    Education,
    Experience,
    Job,
    SeekerProfile,
    SeekerSkill,
    Skill,
    StoredFile,
)
from app.principal import Principal
from app.repositories.unlock_status import unlock_statuses
from app.schemas.jobs import SkillLevel
from app.schemas.search import CandidateDetail, CandidateEducation, CandidateExperience


class CandidateRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def get_detail(self, actor: Principal, seeker_id: uuid.UUID) -> CandidateDetail:
        if not actor.is_approved_employer:
            raise forbidden()
        # Searchable profiles are open to every approved employer. Anyone else is open only to
        # the employer whose own job they applied to, even after the profile stopped being
        # searchable. Nothing else widens this: no application, no profile.
        applied_to_caller = exists().where(
            Application.seeker_id == seeker_id,
            Application.job_id == Job.id,
            Job.employer_id == actor.user_id,
        )
        profile = (
            await self.db.execute(
                select(SeekerProfile).where(
                    SeekerProfile.user_id == seeker_id,
                    or_(SeekerProfile.status == "approved", applied_to_caller),
                )
            )
        ).scalar_one_or_none()
        if profile is None:
            raise not_found("Candidate not found.")
        skills = (
            await self.db.execute(
                select(Skill.name, SeekerSkill.years)
                .join(SeekerSkill, SeekerSkill.skill_id == Skill.id)
                .where(SeekerSkill.seeker_id == seeker_id)
                .order_by(SeekerSkill.years.desc(), Skill.name)
            )
        ).all()
        experience = (
            await self.db.execute(
                select(Experience)
                .where(Experience.seeker_id == seeker_id)
                .order_by(Experience.start_date.desc(), Experience.id)
            )
        ).scalars()
        education = (
            await self.db.execute(
                select(Education)
                .where(Education.seeker_id == seeker_id)
                .order_by(Education.start_date.desc().nulls_last(), Education.id)
            )
        ).scalars()
        has_cv = bool(
            profile.cv_file_id is not None
            and (
                await self.db.execute(
                    select(
                        exists().where(
                            StoredFile.id == profile.cv_file_id,
                            StoredFile.owner_id == seeker_id,
                            StoredFile.status == "ready",
                        )
                    )
                )
            ).scalar_one()
        )
        unlock_status = (await unlock_statuses(self.db, actor, [seeker_id]))[seeker_id]
        return CandidateDetail(
            candidate_id=seeker_id,
            headline=profile.headline,
            summary=profile.summary,
            location=profile.location,
            expected_salary=profile.expected_salary,
            availability=cast(Literal["now", "1_month", "3_months"], profile.availability),
            years_experience=float(profile.years_experience),
            completeness=profile.completeness,
            skills=[SkillLevel(name=n, years=float(y)) for n, y in skills],
            experience=[
                CandidateExperience(
                    company=e.company,
                    title=e.title,
                    start=e.start_date,
                    end=e.end_date,
                    description=e.description,
                )
                for e in experience
            ],
            education=[
                CandidateEducation(
                    school=e.school,
                    qualification=e.qualification,
                    start=e.start_date,
                    end=e.end_date,
                )
                for e in education
            ],
            has_cv=has_cv,
            unlocked=unlock_status == "unlocked",
            unlock_status=unlock_status,
        )
