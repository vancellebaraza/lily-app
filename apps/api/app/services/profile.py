"""Seeker profile rules: the completeness score and how many years of work a profile shows."""

from datetime import date
from decimal import Decimal

from app.schemas.profile import ProfileIn, ProfileOut

# Points for each part of a profile. They add up to 100 (see docs/api-contract.md).
POINTS = {
    "headline": 10,
    "summary": 15,
    "location": 10,
    "expected_salary": 5,
    "skills": 20,
    "experience": 20,
    "education": 10,
    "cv": 10,
}


def completeness(data: ProfileIn | ProfileOut, has_cv: bool) -> int:
    earned = {
        "headline": bool(data.headline.strip()),
        "summary": bool(data.summary.strip()),
        "location": bool(data.location.strip()),
        "expected_salary": data.expected_salary is not None,
        "skills": bool(data.skills),
        "experience": bool(data.experience),
        "education": bool(data.education),
        "cv": has_cv,
    }
    return sum(POINTS[part] for part, done in earned.items() if done)


def years_of_experience(data: ProfileIn, today: date | None = None) -> Decimal:
    """Total time across jobs in years, one decimal. Overlapping jobs are counted once."""
    today = today or date.today()
    spans = sorted((e.start, e.end or today) for e in data.experience)
    days = 0
    block_start: date | None = None
    block_end: date | None = None
    for start, end in spans:
        if block_start is None or block_end is None:
            block_start, block_end = start, end
        elif start > block_end:
            days += (block_end - block_start).days
            block_start, block_end = start, end
        elif end > block_end:
            block_end = end
    if block_start is not None and block_end is not None:
        days += (block_end - block_start).days
    return min(Decimal(str(round(days / 365.25, 1))), Decimal("99.9"))
