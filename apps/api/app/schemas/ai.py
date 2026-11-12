"""AI helper payloads. `Model*` classes describe what the model must return (strict, with length
caps); the others are what the API sends to the browser."""

import uuid
from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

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


class ModelJob(Strict):
    title: Annotated[str, Text, Field(min_length=1, max_length=200)]
    company: Annotated[str, Text, Field(min_length=1, max_length=200)]
    dates: Annotated[str, Text, Field(min_length=1, max_length=100)]
    bullets: Annotated[
        list[Annotated[str, Text, Field(min_length=1, max_length=400)]], Field(max_length=10)
    ]


class ModelSchool(Strict):
    qualification: Annotated[str, Text, Field(min_length=1, max_length=200)]
    school: Annotated[str, Text, Field(min_length=1, max_length=200)]
    dates: Annotated[str, Text, Field(min_length=1, max_length=100)]


class ModelCv(Strict):
    summary: Annotated[str, Text, Field(min_length=1, max_length=1500)]
    experience: Annotated[list[ModelJob], Field(max_length=20)]
    education: Annotated[list[ModelSchool], Field(max_length=10)]
    skills: Annotated[
        list[Annotated[str, Text, Field(min_length=1, max_length=80)]], Field(max_length=40)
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
    dates: str
    bullets: list[str]


class SchoolOut(BaseModel):
    qualification: str
    school: str
    dates: str


class CvOut(BaseModel):
    name: str
    contact: ContactOut
    summary: str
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
