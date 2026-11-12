"""Candidate search for employers: hard filters and scoring in one SQL query.

Takes the acting user (approved employers only). It reads seeker_profiles, seeker_skills, skills
and settings; it never touches the contact table or the contact functions, and the result type has
no contact field. Scoring rules are in docs/api-contract.md.
"""

import uuid
from collections import defaultdict
from dataclasses import dataclass, field
from decimal import Decimal
from typing import cast

from sqlalchemy import ARRAY, Numeric, RowMapping, Text, bindparam, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.errors import forbidden
from app.models import SeekerSkill, Skill
from app.pagination import decode_score_cursor, encode_score_cursor
from app.principal import Principal
from app.repositories.unlock_status import unlock_statuses
from app.schemas.jobs import ApplicantMatch, JobOut, SkillLevel
from app.schemas.search import (
    Availability,
    CandidatePage,
    CandidateResult,
    MatchMax,
    MatchOut,
)

# How far ahead each availability promise reaches: "1_month" also returns people available now.
AVAILABILITY_RANK = {"now": 0, "1_month": 1, "3_months": 2}

# Used only when the settings table has no `scoring_weights` row (or lacks a key). The weights are
# the maximum points of each part, they are read from the settings table by the query below and
# returned with every result, so this is the only place the numbers appear in code.
DEFAULT_WEIGHTS = {"skills": 40, "experience": 25, "location": 15, "salary": 10, "quality": 10}

_HEAD = """
WITH w AS MATERIALIZED (
    SELECT coalesce((v->>'skills')::numeric, CAST(:d_skills AS numeric))         AS ws,
           coalesce((v->>'experience')::numeric, CAST(:d_experience AS numeric)) AS we,
           coalesce((v->>'location')::numeric, CAST(:d_location AS numeric))     AS wl,
           coalesce((v->>'salary')::numeric, CAST(:d_salary AS numeric))         AS wsal,
           coalesce((v->>'quality')::numeric, CAST(:d_quality AS numeric))       AS wq
    FROM (SELECT coalesce((SELECT value FROM settings WHERE key = 'scoring_weights'),
                          '{}'::jsonb) AS v) x
),
req AS (
    SELECT name, years
    FROM unnest(CAST(:skills AS text[]), CAST(:req_years AS numeric[])) AS t(name, years)
)
"""

_SEARCH_CAND = """
, cand AS (  -- hard filters, in order
    SELECT p.user_id, p.headline, p.location, p.years_experience, p.availability,
           p.expected_salary, p.completeness
    FROM seeker_profiles p
    WHERE p.status = 'approved'
      AND (CAST(:avail_rank AS int) IS NULL OR
           CASE p.availability WHEN 'now' THEN 0 WHEN '1_month' THEN 1 ELSE 2 END
               <= CAST(:avail_rank AS int))
      AND (CAST(:location AS text) IS NULL
           OR lower(btrim(p.location)) = CAST(:location AS text))
      AND (CAST(:max_salary AS int) IS NULL OR p.expected_salary IS NULL
           OR p.expected_salary <= CAST(:max_salary AS int))
      AND (cardinality(CAST(:skills AS text[])) = 0
           OR p.skill_names && CAST(:skills AS text[]))
)
"""

# The applicants of one job: no hard filter and any profile status, scored by the same rules.
_APPLICANT_CAND = """
, cand AS (
    SELECT p.user_id, p.headline, p.location, p.years_experience, p.availability,
           p.expected_salary, p.completeness
    FROM seeker_profiles p
    WHERE p.user_id = ANY(CAST(:ids AS uuid[]))
)
"""

_SCORING = """
, pts AS (  -- an absent criterion scores full for everyone
    SELECT c.*, coalesce(sk.f, 1) * w.ws AS p_skills, coalesce(sk.matched, '{}') AS matched,
           CASE WHEN CAST(:min_exp AS numeric) IS NULL OR CAST(:min_exp AS numeric) <= 0 THEN 1
                ELSE LEAST(c.years_experience / CAST(:min_exp AS numeric), 1) END * w.we
               AS p_experience,
           CASE WHEN CAST(:location AS text) IS NULL THEN 1
                WHEN lower(btrim(c.location)) = CAST(:location AS text) THEN 1
                ELSE 0 END * w.wl AS p_location,
           CASE WHEN CAST(:max_salary AS int) IS NULL THEN 1
                WHEN c.expected_salary IS NULL THEN 0.5
                ELSE 1 END * w.wsal AS p_salary,
           c.completeness / 100.0 * w.wq AS p_quality
    FROM cand c
    LEFT JOIN LATERAL (  -- per requested skill: full if enough years, else the ratio, 0 if missing
        SELECT avg(CASE WHEN ss.years IS NULL THEN 0
                        WHEN r.years <= 0 THEN 1
                        ELSE LEAST(ss.years / r.years, 1) END) AS f,
               array_agg(r.name ORDER BY r.name) FILTER (WHERE ss.years IS NOT NULL) AS matched
        FROM req r
        LEFT JOIN skills s ON s.name = r.name
        LEFT JOIN seeker_skills ss ON ss.seeker_id = c.user_id AND ss.skill_id = s.id
        WHERE cardinality(CAST(:skills AS text[])) > 0  -- nothing asked for: skip the work
    ) sk ON true
    CROSS JOIN w
),
final AS (
    SELECT pts.*,
           CAST(round(p_skills + p_experience + p_location + p_salary + p_quality) AS int) AS score
    FROM pts
)
"""

_SELECT = """
SELECT user_id, headline, location, years_experience, availability, expected_salary,
       completeness, score, matched,
       round(p_skills, 1) AS p_skills, round(p_experience, 1) AS p_experience,
       round(p_location, 1) AS p_location, round(p_salary, 1) AS p_salary,
       round(p_quality, 1) AS p_quality,
       (SELECT ws FROM w) AS ws, (SELECT we FROM w) AS we, (SELECT wl FROM w) AS wl,
       (SELECT wsal FROM w) AS wsal, (SELECT wq FROM w) AS wq
FROM final
"""

SEARCH_SQL = (
    _HEAD
    + _SEARCH_CAND
    + _SCORING
    + _SELECT
    + """
WHERE CAST(:cscore AS int) IS NULL
   OR score < CAST(:cscore AS int)
   OR (score = CAST(:cscore AS int) AND user_id > CAST(:cid AS uuid))
ORDER BY score DESC, user_id
LIMIT :lim
"""
)
APPLICANT_SQL = _HEAD + _APPLICANT_CAND + _SCORING + _SELECT


@dataclass
class SearchCriteria:
    skills: dict[str, float] = field(default_factory=dict)  # name -> years required
    location: str | None = None
    availability: Availability | None = None
    min_experience_years: float | None = None
    max_salary: int | None = None


def criteria_from_job(job: JobOut) -> SearchCriteria:
    """What a job asks for, in the terms the scoring SQL understands."""
    return SearchCriteria(
        skills={s.name: s.min_years for s in job.skills},
        location=job.location.strip() or None,
        min_experience_years=job.min_experience_years or None,
        max_salary=job.salary_max,
    )


def _scoring_params(criteria: SearchCriteria) -> dict[str, object]:
    """The bind values the scoring part of the SQL reads (shared by search and applicants)."""
    names = list(criteria.skills)
    return {
        "skills": names,
        "req_years": [Decimal(str(criteria.skills[n])) for n in names],
        "location": criteria.location.strip().lower()
        if criteria.location and criteria.location.strip()
        else None,
        "max_salary": criteria.max_salary,
        "min_exp": Decimal(str(criteria.min_experience_years))
        if criteria.min_experience_years is not None
        else None,
        **{f"d_{k}": v for k, v in DEFAULT_WEIGHTS.items()},
    }


def _match_out(r: RowMapping) -> MatchOut:
    return MatchOut(
        score=r["score"],
        skills=float(r["p_skills"]),
        experience=float(r["p_experience"]),
        location=float(r["p_location"]),
        salary=float(r["p_salary"]),
        quality=float(r["p_quality"]),
        max=MatchMax(
            skills=float(r["ws"]),
            experience=float(r["we"]),
            location=float(r["wl"]),
            salary=float(r["wsal"]),
            quality=float(r["wq"]),
        ),
        matched_skills=list(r["matched"]),
    )


def match_label(score: int, maximum: int) -> str:
    """The score as a plain phrase, by its share of the maximum (so changed weights still work)."""
    share = score / maximum if maximum > 0 else 0
    if share >= 0.8:
        return "Strong match"
    if share >= 0.6:
        return "Good match"
    if share >= 0.4:
        return "Some match"
    return "Weak match"


class CandidateSearchRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def score_for_job(
        self, job: JobOut, seeker_ids: list[uuid.UUID]
    ) -> dict[uuid.UUID, ApplicantMatch]:
        """Score these seekers against one job with the SAME SQL as search, in one query.

        No hard filter and no profile-status filter: an applicant is scored whatever their
        profile looks like now. The caller must already have checked that the job is theirs.
        """
        if not seeker_ids:
            return {}
        statement = text(APPLICANT_SQL).bindparams(
            bindparam("skills", type_=ARRAY(Text)),
            bindparam("req_years", type_=ARRAY(Numeric)),
        )
        rows = (
            (
                await self.db.execute(
                    statement, {**_scoring_params(criteria_from_job(job)), "ids": seeker_ids}
                )
            )
            .mappings()
            .all()
        )
        found: dict[uuid.UUID, ApplicantMatch] = {}
        for r in rows:
            match = _match_out(r)
            maximum = round(sum(match.max.model_dump().values()))
            found[r["user_id"]] = ApplicantMatch(
                score=match.score, max=maximum, label=match_label(match.score, maximum)
            )
        return found

    async def search(
        self, actor: Principal, criteria: SearchCriteria, limit: int, cursor: str | None
    ) -> CandidatePage:
        if not actor.is_approved_employer:
            raise forbidden()
        cscore: int | None = None
        cid: uuid.UUID | None = None
        if cursor is not None:
            cscore, cid = decode_score_cursor(cursor)
        statement = text(SEARCH_SQL).bindparams(
            bindparam("skills", type_=ARRAY(Text)),
            bindparam("req_years", type_=ARRAY(Numeric)),
        )
        rows = (
            (
                await self.db.execute(
                    statement,
                    {
                        **_scoring_params(criteria),
                        "avail_rank": AVAILABILITY_RANK[criteria.availability]
                        if criteria.availability
                        else None,
                        "cscore": cscore,
                        "cid": cid,
                        "lim": limit + 1,
                    },
                )
            )
            .mappings()
            .all()
        )
        page = rows[:limit]
        skills = await self._skills_for([r["user_id"] for r in page])
        statuses = await unlock_statuses(self.db, actor, [r["user_id"] for r in page])
        items = [
            CandidateResult(
                candidate_id=r["user_id"],
                headline=r["headline"],
                location=r["location"],
                years_experience=float(r["years_experience"]),
                availability=cast(Availability, r["availability"]),
                expected_salary=r["expected_salary"],
                completeness=r["completeness"],
                skills=skills[r["user_id"]],
                match=_match_out(r),
                unlock_status=statuses[r["user_id"]],
            )
            for r in page
        ]
        more = (
            encode_score_cursor(page[-1]["score"], page[-1]["user_id"])
            if len(rows) > limit
            else None
        )
        return CandidatePage(items=items, next_cursor=more)

    async def _skills_for(self, ids: list[uuid.UUID]) -> dict[uuid.UUID, list[SkillLevel]]:
        found: dict[uuid.UUID, list[SkillLevel]] = defaultdict(list)
        if not ids:
            return found
        rows = await self.db.execute(
            select(SeekerSkill.seeker_id, Skill.name, SeekerSkill.years)
            .join(Skill, Skill.id == SeekerSkill.skill_id)
            .where(SeekerSkill.seeker_id.in_(ids))
            .order_by(SeekerSkill.years.desc(), Skill.name)
        )
        for sid, name, years in rows.tuples():
            found[sid].append(SkillLevel(name=name, years=float(years)))
        return found
