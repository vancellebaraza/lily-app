"""Candidate search and candidate detail payloads.

There is deliberately no name, email, phone or other contact field anywhere in this module.
"""

import uuid
from datetime import date
from typing import Literal

from pydantic import BaseModel

from app.schemas.jobs import SkillLevel

Availability = Literal["now", "1_month", "3_months"]
# For the calling employer: locked (nothing paid), pending (a payment is running), under_review
# (a payment is held for a person to check), unlocked (contact details can be fetched).
UnlockStatus = Literal["locked", "pending", "under_review", "unlocked"]


class MatchMax(BaseModel):
    """The most each part can add, from the scoring weights (so they sum to 100 by default)."""

    skills: float
    experience: float
    location: float
    salary: float
    quality: float


class MatchOut(BaseModel):
    """Points each factor contributed (out of its maximum), the integer total, and skills hit."""

    score: int
    skills: float
    experience: float
    location: float
    salary: float
    quality: float
    max: MatchMax
    matched_skills: list[str]


class CandidateResult(BaseModel):
    candidate_id: uuid.UUID
    headline: str
    location: str
    years_experience: float
    availability: Availability
    expected_salary: int | None
    completeness: int
    skills: list[SkillLevel]
    match: MatchOut
    unlock_status: UnlockStatus


class CandidatePage(BaseModel):
    items: list[CandidateResult]
    next_cursor: str | None


class CandidateExperience(BaseModel):
    company: str
    title: str
    start: date
    end: date | None
    description: str


class CandidateEducation(BaseModel):
    school: str
    qualification: str
    start: date | None
    end: date | None


class CandidateDetail(BaseModel):
    candidate_id: uuid.UUID
    headline: str
    summary: str
    location: str
    expected_salary: int | None
    availability: Availability
    years_experience: float
    completeness: int
    skills: list[SkillLevel]
    experience: list[CandidateExperience]
    education: list[CandidateEducation]
    has_cv: bool
    unlocked: bool  # same as unlock_status == "unlocked"
    unlock_status: UnlockStatus


class ContactOut(BaseModel):
    email: str
    phone: str
