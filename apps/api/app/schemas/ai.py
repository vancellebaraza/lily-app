"""AI helper payloads. `Model*` classes describe what the model must return (strict, with length
caps); the others are what the API sends to the browser."""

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
    consented: bool
    consented_at: datetime | None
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
