"""The full candidate profile an employer may see without paying: everything except contact data.

Takes the acting user (approved employers only). Only searchable (approved) profiles are visible;
a draft, hidden or unknown profile is "not found". Contact details are not read here at all; they
come from app/repositories/contacts.py after an unlock.
"""

import uuid
from typing import Literal, cast

from sqlalchemy import exists, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.errors import forbidden, not_found
from app.models import Education, Experience, SeekerProfile, SeekerSkill, Skill, StoredFile
from app.principal import Principal
from app.schemas.jobs import SkillLevel
from app.schemas.search import CandidateDetail, CandidateEducation, CandidateExperience


class CandidateRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def get_detail(self, actor: Principal, seeker_id: uuid.UUID) -> CandidateDetail:
        if not actor.is_approved_employer:
            raise forbidden()
        profile = (
            await self.db.execute(
                select(SeekerProfile).where(
                    SeekerProfile.user_id == seeker_id, SeekerProfile.status == "approved"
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
        unlocked = (
            await self.db.execute(
                text(
                    "SELECT EXISTS (SELECT 1 FROM unlocks "
                    "WHERE employer_id = :e AND seeker_id = :s)"
                ),
                {"e": actor.user_id, "s": seeker_id},
            )
        ).scalar_one()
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
            unlocked=bool(unlocked),
        )
