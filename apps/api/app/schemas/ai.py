"""AI helper payloads. `Model*` classes describe what the model must return (strict, with length
caps); the others are what the API sends to the browser."""

import uuid
from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from app.schemas.profile import (
    MAX_DESCRIPTION,
    MAX_EDUCATION,
    MAX_EXPERIENCE,
    MAX_HEADLINE,
    MAX_SHORT,
    MAX_SKILL_NAME,
    MAX_SKILLS,
    MAX_SUMMARY,
)

Text = StringConstraints(strip_whitespace=True)
Area = Literal["summary", "experience", "education", "skills", "language", "layout", "overall"]
Priority = Literal["high", "medium", "low"]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


# ---- what the model must return -----------------------------------------------------------------
class ModelSuggestion(Strict):
    area: Area
    problem: Annotated[str, Text, Field(min_length=1, max_length=400)]
    suggested_fix: Annotated[str, Text, Field(min_length=1, max_length=400)]
    priority: Priority


class ModelReview(Strict):
    suggestions: Annotated[list[ModelSuggestion], Field(min_length=1, max_length=12)]


# ---- the CV helper's output is built to fit the seeker profile -------------------------------
# Every limit comes from schemas/profile.py, so the two cannot drift apart.
BULLET_PREFIX = "- "
BULLET_SEPARATOR = "\n"
MAX_BULLETS = 10
# The longest bullet such that MAX_BULLETS of them, joined into one description, still fit the
# profile's description limit.
MAX_BULLET = (MAX_DESCRIPTION - (MAX_BULLETS - 1) * len(BULLET_SEPARATOR)) // MAX_BULLETS - len(
    BULLET_PREFIX
)

# Dates: "YYYY-MM", "YYYY" (the month is not known) or null. Never free text.
DATE_PATTERN = r"^(19|20)\d\d(-(0[1-9]|1[0-2]))?$"
ModelDate = Annotated[str, Text, Field(pattern=DATE_PATTERN)] | None

# The numbers the prompt quotes, so it can never disagree with the checks.
CV_PROMPT_VALUES = {
    "max_summary": str(MAX_SUMMARY),
    "max_experience": str(MAX_EXPERIENCE),
    "max_education": str(MAX_EDUCATION),
    "max_skills": str(MAX_SKILLS),
    "max_bullets": str(MAX_BULLETS),
    "max_bullet": str(MAX_BULLET),
    "max_short": str(MAX_SHORT),
    "max_headline": str(MAX_HEADLINE),
    "max_skill_name": str(MAX_SKILL_NAME),
}


def join_bullets(bullets: list[str]) -> str:
    """The bullets as one experience description, as the profile stores it."""
    return BULLET_SEPARATOR.join(BULLET_PREFIX + b for b in bullets)


def _year_month(value: str) -> tuple[int, int | None]:
    year, _, month = value.partition("-")
    return int(year), int(month) if month else None


def dates_in_order(start: str | None, end: str | None) -> bool:
    """False only when both are known and the end is clearly before the start."""
    if start is None or end is None:
        return True
    (y1, m1), (y2, m2) = _year_month(start), _year_month(end)
    if y1 != y2 or m1 is None or m2 is None:
        return y2 >= y1
    return m2 >= m1


class ModelJob(Strict):
    title: Annotated[str, Text, Field(min_length=1, max_length=MAX_SHORT)]
    company: Annotated[str, Text, Field(min_length=1, max_length=MAX_SHORT)]
    start: ModelDate = None
    end: ModelDate = None
    current: bool = False  # still works there; then end must be null
    bullets: Annotated[
        list[Annotated[str, Text, Field(min_length=1, max_length=MAX_BULLET)]],
        Field(max_length=MAX_BULLETS),
    ]

    @model_validator(mode="after")
    def _consistent(self) -> "ModelJob":
        if self.current and self.end is not None:
            raise ValueError("a current job has no end date")
        if not dates_in_order(self.start, self.end):
            raise ValueError("the end date is before the start date")
        if len(join_bullets(self.bullets)) > MAX_DESCRIPTION:
            raise ValueError("the bullets are too long to save as one description")
        return self


class ModelSchool(Strict):
    qualification: Annotated[str, Text, Field(min_length=1, max_length=MAX_SHORT)]
    school: Annotated[str, Text, Field(min_length=1, max_length=MAX_SHORT)]
    start: ModelDate = None
    end: ModelDate = None

    @model_validator(mode="after")
    def _ordered(self) -> "ModelSchool":
        if not dates_in_order(self.start, self.end):
            raise ValueError("the end date is before the start date")
        return self


class ModelCv(Strict):
    summary: Annotated[str, Text, Field(min_length=1, max_length=MAX_SUMMARY)]
    # null when the material gives nothing to build one from
    headline_suggestion: (
        Annotated[str, Text, Field(min_length=1, max_length=MAX_HEADLINE)] | None
    ) = None
    experience: Annotated[list[ModelJob], Field(max_length=MAX_EXPERIENCE)]
    education: Annotated[list[ModelSchool], Field(max_length=MAX_EDUCATION)]
    # names only: the profile wants years per skill, and the model must not guess them
    skills: Annotated[
        list[Annotated[str, Text, Field(min_length=1, max_length=MAX_SKILL_NAME)]],
        Field(max_length=MAX_SKILLS),
    ]


# ---- what the API sends -------------------------------------------------------------------------
class ConsentIn(Strict):
    # Must be true: an empty or false body is not an agreement.
    agree: Literal[True]


class ConsentOut(BaseModel):
    consented: bool  # for the CV features (review, rewrite, create)
    # also agreed to the wording that lets employers see AI summaries of the profile
    summaries_consented: bool
    consented_at: datetime | None
    # when the seeker withdrew; null if they never did or have agreed again since
    withdrawn_at: datetime | None
    version: str | None
    current_version: str
    text: str
    available: bool  # false while the AI helper is switched off or the monthly budget is used up


class UsageOut(BaseModel):
    used_this_month: int
    limit_per_month: int
    remaining: int


class SuggestionOut(BaseModel):
    area: Area
    problem: str
    suggested_fix: str
    priority: Priority


class ReviewOut(BaseModel):
    suggestions: list[SuggestionOut]
    usage: UsageOut


class ContactOut(BaseModel):
    """Always the seeker's account details, never anything the model wrote."""

    email: str | None
    phone: str | None


class JobOut(BaseModel):
    title: str
    company: str
    start: str | None  # "YYYY-MM", or "YYYY" when the month is not known; null if not given
    end: str | None  # same; null when current or not given
    current: bool
    bullets: list[str]
    description: str  # the bullets joined the way the profile stores them (fits its limit)
    dates: str  # for display only, made from start/end ("Jan 2019 - Mar 2022"); "" if none


class SchoolOut(BaseModel):
    qualification: str
    school: str
    start: str | None
    end: str | None
    dates: str


class CvOut(BaseModel):
    name: str
    contact: ContactOut
    summary: str
    headline_suggestion: str | None  # fits the profile headline; null if nothing to build it from
    experience: list[JobOut]
    education: list[SchoolOut]
    skills: list[str]
    usage: UsageOut


class CvCreateIn(Strict):
    name: Annotated[str, Text, Field(min_length=1, max_length=100)]
    history: Annotated[str, Text, Field(min_length=1, max_length=6000)]
    education: Annotated[str, Text, Field(max_length=3000)] = ""
    skills: Annotated[
        list[Annotated[str, Text, Field(min_length=1, max_length=80)]], Field(max_length=40)
    ] = []


# ==== employer and admin features ================================================================
class JobDraftIn(Strict):
    role: Annotated[str, Text, Field(min_length=1, max_length=200)]
    location: Annotated[str, Text, Field(max_length=100)] = ""
    duties: Annotated[str, Text, Field(min_length=1, max_length=2500)]
    must_haves: Annotated[str, Text, Field(max_length=1500)] = ""
    pay: Annotated[str, Text, Field(max_length=200)] = ""


class ModelJobSkill(Strict):
    name: Annotated[str, Text, Field(min_length=1, max_length=80)]
    min_years: Annotated[float, Field(ge=0, le=60)] = 0


class ModelJobDraft(Strict):
    title: Annotated[str, Text, Field(min_length=1, max_length=200)]
    description: Annotated[str, Text, Field(min_length=1, max_length=5000)]
    location: Annotated[str, Text, Field(max_length=100)]
    min_experience_years: Annotated[float, Field(ge=0, le=60)]
    salary_max: Annotated[int, Field(ge=0, le=10_000_000)] | None
    skills: Annotated[list[ModelJobSkill], Field(max_length=20)]


class JobDraftSkillOut(BaseModel):
    name: str
    min_years: float


class JobDraftOut(BaseModel):
    """Fields match the job create body (POST /api/employers/me/jobs), so it can be sent as is
    once the employer has filled in the placeholders."""

    title: str
    description: str
    location: str
    min_experience_years: float
    salary_max: int | None
    skills: list[JobDraftSkillOut]
    placeholders: list[str]  # fields that still hold "[add detail]" or were left empty
    usage: UsageOut


class CandidateSummaryIn(Strict):
    job_id: uuid.UUID


class ModelCandidateSummary(Strict):
    text: Annotated[str, Text, Field(min_length=1, max_length=800)]
    strongest_points: Annotated[
        list[Annotated[str, Text, Field(min_length=1, max_length=200)]], Field(max_length=5)
    ]
    gaps: Annotated[
        list[Annotated[str, Text, Field(min_length=1, max_length=200)]], Field(max_length=5)
    ]


class WhyOut(BaseModel):
    """The rule-based explanation, always present: plain sentences from the profile and job."""

    strengths: list[str]
    gaps: list[str]


# Why there is no AI summary next to the rule-based reasons:
#   no_consent  the candidate has not agreed to AI summaries (nothing was sent)
#   off         the AI helper is switched off
#   budget      the AI helper has used its monthly budget
#   error       the provider failed or gave no usable answer (not counted against the allowance)
AiUnavailableReason = Literal["no_consent", "off", "budget", "error"]


class CandidateSummaryOut(BaseModel):
    candidate_id: uuid.UUID
    job_id: uuid.UUID
    why: WhyOut
    ai_summary_available: bool
    ai_unavailable_reason: AiUnavailableReason | None
    # The older field, kept so existing code keeps working: candidate_has_not_agreed is the same
    # fact as ai_unavailable_reason no_consent; not_available stands for off, budget and error.
    unavailable_reason: Literal["candidate_has_not_agreed", "not_available"] | None
    summary: ModelCandidateSummary | None
    cached: bool
    usage: UsageOut | None


class ModelEmployerFlag(Strict):
    kind: Literal["vague_description", "unclear_business", "inconsistent_details", "other"]
    message: Annotated[str, Text, Field(min_length=1, max_length=200)]


class ModelEmployerSummary(Strict):
    summary: Annotated[str, Text, Field(min_length=1, max_length=600)]
    flags: Annotated[list[ModelEmployerFlag], Field(max_length=5)]


class EmployerFlagOut(BaseModel):
    kind: str
    source: Literal["rule", "ai"]
    message: str


class EmployerSummaryOut(BaseModel):
    employer_id: uuid.UUID
    company_name: str
    summary: str
    flags: list[EmployerFlagOut]
    advisory: Literal[True] = True
    usage: UsageOut
