"""A seeker's own profile.

Every method takes the acting user and only touches that user's rows, so one seeker can never
reach another seeker's profile through here.
"""

from decimal import Decimal
from typing import Literal, cast

from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.errors import forbidden
from app.models import Education, Experience, SeekerProfile, SeekerSkill, Skill, StoredFile
from app.principal import Principal
from app.repositories.app_settings import searchable_min_completeness
from app.schemas.profile import (
    CvOut,
    EducationItem,
    ExperienceItem,
    ProfileIn,
    ProfileOut,
    SkillItem,
)
from app.services.profile import completeness, years_of_experience


class SeekerProfileRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    @staticmethod
    def _require_seeker(actor: Principal) -> None:
        if actor.role != "seeker":
            raise forbidden()

    async def _profile_row(self, actor: Principal, lock: bool = False) -> SeekerProfile:
        query = select(SeekerProfile).where(SeekerProfile.user_id == actor.user_id)
        if lock:
            query = query.with_for_update()
        row = (await self.db.execute(query)).scalar_one_or_none()
        if row is None:  # signup creates it; this only covers an account that lost its row
            await self.db.execute(
                insert(SeekerProfile).values(user_id=actor.user_id).on_conflict_do_nothing()
            )
            row = (await self.db.execute(query)).scalar_one()
        return row

    async def _sync_status(self, profile: SeekerProfile) -> None:
        """Searchable (approved) at or above the threshold, draft below it. Hidden stays hidden."""
        if profile.status == "hidden":
            return
        threshold = await searchable_min_completeness(self.db)
        profile.status = "approved" if profile.completeness >= threshold else "draft"

    async def get_own(self, actor: Principal) -> ProfileOut:
        self._require_seeker(actor)
        return await self._read(await self._profile_row(actor))

    async def refresh_completeness(self, actor: Principal) -> ProfileOut:
        """Recompute the score from what is stored (after a CV change) and return the profile."""
        self._require_seeker(actor)
        profile = await self._profile_row(actor, lock=True)
        current = await self._read(profile)
        profile.completeness = completeness(current, has_cv=current.cv is not None)
        await self._sync_status(profile)
        await self.db.flush()
        return current.model_copy(update={"completeness": profile.completeness})

    async def replace_own(self, actor: Principal, data: ProfileIn) -> ProfileOut:
        """Replace the whole profile in one transaction (the caller commits)."""
        self._require_seeker(actor)
        profile = await self._profile_row(actor, lock=True)  # two saves cannot interleave
        uid = actor.user_id

        await self.db.execute(delete(SeekerSkill).where(SeekerSkill.seeker_id == uid))
        await self.db.execute(delete(Experience).where(Experience.seeker_id == uid))
        await self.db.execute(delete(Education).where(Education.seeker_id == uid))

        names = [s.name for s in data.skills]
        if names:
            await self.db.execute(
                insert(Skill).values([{"name": n} for n in names]).on_conflict_do_nothing()
            )
            found = await self.db.execute(select(Skill.name, Skill.id).where(Skill.name.in_(names)))
            ids = {name: skill_id for name, skill_id in found.tuples().all()}
            self.db.add_all(
                SeekerSkill(seeker_id=uid, skill_id=ids[s.name], years=Decimal(str(s.years)))
                for s in data.skills
            )
        self.db.add_all(
            Experience(
                seeker_id=uid,
                company=e.company,
                title=e.title,
                start_date=e.start,
                end_date=e.end,
                description=e.description,
            )
            for e in data.experience
        )
        self.db.add_all(
            Education(
                seeker_id=uid,
                school=e.school,
                qualification=e.qualification,
                start_date=e.start,
                end_date=e.end,
            )
            for e in data.education
        )

        profile.headline = data.headline
        profile.summary = data.summary
        profile.location = data.location
        profile.expected_salary = data.expected_salary
        profile.availability = data.availability
        profile.skill_names = sorted(names)  # keeps the search index in step with the skills
        profile.years_experience = years_of_experience(data)
        profile.completeness = completeness(data, has_cv=profile.cv_file_id is not None)
        await self._sync_status(profile)
        await self.db.flush()
        return await self._read(profile)

    async def _read(self, profile: SeekerProfile) -> ProfileOut:
        uid = profile.user_id
        skills = (
            await self.db.execute(
                select(Skill.name, SeekerSkill.years)
                .join(SeekerSkill, SeekerSkill.skill_id == Skill.id)
                .where(SeekerSkill.seeker_id == uid)
                .order_by(SeekerSkill.years.desc(), Skill.name)
            )
        ).all()
        experience = (
            await self.db.execute(
                select(Experience)
                .where(Experience.seeker_id == uid)
                .order_by(Experience.start_date.desc(), Experience.id)
            )
        ).scalars()
        education = (
            await self.db.execute(
                select(Education)
                .where(Education.seeker_id == uid)
                .order_by(Education.start_date.desc().nulls_last(), Education.id)
            )
        ).scalars()
        cv_file = None
        if profile.cv_file_id is not None:
            cv_file = (
                await self.db.execute(
                    select(StoredFile).where(
                        StoredFile.id == profile.cv_file_id,
                        StoredFile.owner_id == uid,
                        StoredFile.status == "ready",
                    )
                )
            ).scalar_one_or_none()
        cv = (
            CvOut(
                filename=cv_file.filename,
                size=cv_file.size_bytes,
                uploaded_at=cv_file.uploaded_at or cv_file.created_at,
            )
            if cv_file
            else None
        )
        return ProfileOut(
            headline=profile.headline,
            summary=profile.summary,
            location=profile.location,
            expected_salary=profile.expected_salary,
            availability=cast(Literal["now", "1_month", "3_months"], profile.availability),
            skills=[SkillItem(name=n, years=float(y)) for n, y in skills],
            experience=[
                ExperienceItem(
                    company=e.company,
                    title=e.title,
                    start=e.start_date,
                    end=e.end_date,
                    description=e.description,
                )
                for e in experience
            ],
            education=[
                EducationItem(
                    school=e.school,
                    qualification=e.qualification,
                    start=e.start_date,
                    end=e.end_date,
                )
                for e in education
            ],
            completeness=profile.completeness,
            cv=cv,
        )
