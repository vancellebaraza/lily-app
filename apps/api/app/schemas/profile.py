"""Seeker profile payloads. There is deliberately no email or phone field anywhere in here."""

from datetime import date, datetime
from typing import Annotated, Any, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)

# Every limit is named once here. The AI CV helper (schemas/ai.py) builds its own limits from these
# names, so a change to the profile can never leave the AI output too long to save.
MAX_SHORT = 200  # headline, company, title, school, qualification
MAX_SKILL_NAME = 80
MAX_DESCRIPTION = 2000  # one experience entry's description
MAX_SUMMARY = 5000
MAX_HEADLINE = MAX_SHORT

Short = Annotated[str, StringConstraints(strip_whitespace=True, max_length=MAX_SHORT)]
Required = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_SHORT)
]
SkillName = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True, to_lower=True, min_length=1, max_length=MAX_SKILL_NAME
    ),
]

MAX_SKILLS = 30
MAX_EXPERIENCE = 20
MAX_EDUCATION = 10


class Strict(BaseModel):
    # Unknown fields are refused, so email, phone or completeness tricks never get through.
    model_config = ConfigDict(extra="forbid")


class SkillItem(Strict):
    name: SkillName
    years: Annotated[float, Field(ge=0, le=60)]

    @field_validator("years")
    @classmethod
    def _one_decimal(cls, v: float) -> float:
        return round(v, 1)


class ExperienceItem(Strict):
    company: Required
    title: Required
    start: date
    end: date | None = None
    description: Annotated[
        str, StringConstraints(strip_whitespace=True, max_length=MAX_DESCRIPTION)
    ] = ""

    @model_validator(mode="after")
    def _order(self) -> "ExperienceItem":
        if self.end is not None and self.end < self.start:
            raise ValueError("The end date cannot be before the start date.")
        return self


class EducationItem(Strict):
    school: Required
    qualification: Required
    start: date | None = None
    end: date | None = None

    @model_validator(mode="after")
    def _order(self) -> "EducationItem":
        if self.start and self.end and self.end < self.start:
            raise ValueError("The end date cannot be before the start date.")
        return self


class CvOut(BaseModel):
    filename: str
    size: int
    uploaded_at: datetime


class ProfileIn(Strict):
    headline: Short
    summary: Annotated[str, StringConstraints(strip_whitespace=True, max_length=MAX_SUMMARY)]
    location: Annotated[str, StringConstraints(strip_whitespace=True, max_length=100)]
    expected_salary: Annotated[int, Field(strict=True, ge=0, le=10_000_000)] | None = None
    availability: Literal["now", "1_month", "3_months"]
    skills: Annotated[list[SkillItem], Field(max_length=MAX_SKILLS)]
    experience: Annotated[list[ExperienceItem], Field(max_length=MAX_EXPERIENCE)]
    education: Annotated[list[EducationItem], Field(max_length=MAX_EDUCATION)]
    # Calculated by the server. Accepted so a client can send back what it read, then ignored.
    completeness: int | None = Field(default=None, exclude=True)
    # Also read-only: the CV is changed only through the /cv routes.
    cv: Any = Field(default=None, exclude=True)

    @field_validator("skills")
    @classmethod
    def _unique_skills(cls, v: list[SkillItem]) -> list[SkillItem]:
        names = [s.name for s in v]
        if len(names) != len(set(names)):
            raise ValueError("Each skill can only be listed once.")
        return v


class ProfileOut(BaseModel):
    headline: str
    summary: str
    location: str
    expected_salary: int | None
    availability: Literal["now", "1_month", "3_months"]
    skills: list[SkillItem]
    experience: list[ExperienceItem]
    education: list[EducationItem]
    completeness: int
    cv: CvOut | None
