"""Job payloads: employer-side, the public board, and applications.

Nothing here carries an employer email or phone, and no applicant type carries a contact field.
"""

import uuid
from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

from app.schemas.profile import SkillName

JobStatus = Literal["draft", "open", "closed"]
ApplicationStatus = Literal["submitted", "reviewed", "rejected"]
MAX_JOB_SKILLS = 20

Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
Description = Annotated[str, StringConstraints(strip_whitespace=True, max_length=5000)]
Place = Annotated[str, StringConstraints(strip_whitespace=True, max_length=100)]
Years = Annotated[float, Field(ge=0, le=60)]


class JobSkillItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: SkillName
    min_years: Years = 0

    @field_validator("min_years")
    @classmethod
    def _one_decimal(cls, v: float) -> float:
        return round(v, 1)


class JobIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: Title
    description: Description = ""
    location: Place = ""
    min_experience_years: Years = 0
    salary_max: Annotated[int, Field(ge=0, le=10_000_000)] | None = None
    skills: Annotated[list[JobSkillItem], Field(max_length=MAX_JOB_SKILLS)] = []

    @field_validator("min_experience_years")
    @classmethod
    def _one_decimal(cls, v: float) -> float:
        return round(v, 1)

    @field_validator("skills")
    @classmethod
    def _no_duplicates(cls, v: list[JobSkillItem]) -> list[JobSkillItem]:
        names = [s.name for s in v]
        if len(names) != len(set(names)):
            raise ValueError("Each skill can be listed only once.")
        return v


class JobSummaryOut(BaseModel):
    id: uuid.UUID
    title: str
    location: str
    min_experience_years: float
    salary_max: int | None
    status: JobStatus
    created_at: datetime
    applicant_count: int


class JobOut(JobSummaryOut):
    description: str
    skills: list[JobSkillItem]
    updated_at: datetime


class JobSummaryPage(BaseModel):
    items: list[JobSummaryOut]
    next_cursor: str | None


class PublicJobOut(BaseModel):
    id: uuid.UUID
    # "open" for everything on the board. "closed" only on the detail of a job the signed-in
    # seeker applied to.
    status: Literal["open", "closed"]
    # For a signed-in seeker: did they already apply. null for everyone else (signed out,
    # employer, admin), so a signed-out answer is the same for everybody.
    applied: bool | None
    title: str
    location: str
    salary_max: int | None
    min_experience_years: float
    skills: list[JobSkillItem]
    created_at: datetime
    company_name: str


class PublicJobDetailOut(PublicJobOut):
    description: str


class PublicJobPage(BaseModel):
    items: list[PublicJobOut]
    next_cursor: str | None


class ApplicationOut(BaseModel):
    id: uuid.UUID
    job_id: uuid.UUID
    status: ApplicationStatus
    created_at: datetime


class MyApplicationOut(ApplicationOut):
    job_title: str
    company_name: str
    job_status: JobStatus


class MyApplicationPage(BaseModel):
    items: list[MyApplicationOut]
    next_cursor: str | None


class SkillLevel(BaseModel):
    name: str
    years: float


class CandidateSummary(BaseModel):
    """What an employer sees of an applicant. Deliberately no email, phone or CV link."""

    seeker_id: uuid.UUID
    headline: str
    location: str
    years_experience: float
    skills: list[SkillLevel]
    completeness: int


class ApplicantMatch(BaseModel):
    """How well an applicant fits the job they applied to, from the same scoring as search."""

    score: int
    max: int  # the most the score can be (the sum of the scoring weights, 100 by default)
    label: str  # "Strong match" | "Good match" | "Some match" | "Weak match"


class ApplicantOut(BaseModel):
    id: uuid.UUID
    status: ApplicationStatus
    created_at: datetime
    # When the employer last moved the status; null while it is still "submitted".
    status_changed_at: datetime | None
    match: ApplicantMatch
    candidate: CandidateSummary


# What an employer may set. "submitted" is where an application starts and cannot be set again.
ReviewDecision = Literal["reviewed", "rejected"]


class ApplicationStatusIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: ReviewDecision


class ApplicationStatusOut(BaseModel):
    id: uuid.UUID
    job_id: uuid.UUID
    status: ApplicationStatus
    created_at: datetime
    status_changed_at: datetime | None


class ApplicantPage(BaseModel):
    items: list[ApplicantOut]
    next_cursor: str | None
