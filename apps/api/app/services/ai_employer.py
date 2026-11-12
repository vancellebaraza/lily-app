"""The employer's AI helper: draft a job post from notes, and explain why a candidate fits a job.

The candidate summary only ever explains. It is never used for scoring or ordering, it uses only
what an employer may see before paying to unlock (CandidateDetail has no name and no contact
field), and it is made only when the candidate's seeker has agreed to summaries.
"""

import hashlib
import re
import uuid
from typing import Any, Literal

from pydantic import ValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from app.errors import AppError
from app.integrations.ai.base import AiProvider
from app.integrations.ai.mock import PLACEHOLDER
from app.principal import Principal
from app.repositories.ai import AiRepository
from app.repositories.candidates import CandidateRepository
from app.repositories.jobs import EmployerJobRepository
from app.schemas.ai import (
    AiUnavailableReason,
    CandidateSummaryOut,
    JobDraftIn,
    JobDraftOut,
    JobDraftSkillOut,
    ModelCandidateSummary,
    ModelJobDraft,
    WhyOut,
)
from app.schemas.jobs import JobIn, JobOut
from app.schemas.search import CandidateDetail
from app.services.ai_core import AiRunner, strings_of, unsupported_numbers, usage_out
from app.services.ai_cv import SUMMARY_CONSENT_VERSIONS

NOTES_INTRO = "The employer's notes are below, between the tags."
SUMMARY_INTRO = "The job and the candidate's profile are below, between the tags."

_BENEFIT_WORDS = {
    "medical", "insurance", "nhif", "nssf", "bonus", "bonuses", "housing", "allowance",
    "allowances", "pension", "commission", "gratuity", "airtime", "meals", "lunch",
    "retirement", "accommodation", "transport", "leave", "training",
}  # fmt: skip
_PAY_WORDS = re.compile(r"\b(salary|kes|ksh|per month|per annum|monthly pay)\b", re.I)
_SCORE_WORDS = re.compile(
    r"\b(score|scored|rank|ranked|ranking|percent|percentage|hire|reject)\b|%", re.I
)


def g(value: float) -> str:
    """3.0 -> "3", 2.5 -> "2.5": numbers as a person writes them."""
    return f"{value:g}"


def one_line(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


# ---- job draft ----------------------------------------------------------------------------------
def notes_text(data: JobDraftIn) -> str:
    lines = [f"Role: {one_line(data.role)}"]
    if data.location:
        lines.append(f"Location: {one_line(data.location)}")
    lines += [f"Duty: {one_line(x)}" for x in re.split(r"[\n;]", data.duties) if x.strip()]
    lines += [
        f"Must-have: {one_line(x)}" for x in re.split(r"[\n;,]", data.must_haves) if x.strip()
    ]
    if data.pay:
        lines.append(f"Pay: {one_line(data.pay)}")
    return "\n".join(lines)


def _pay_figures(pay: str) -> set[int]:
    figures: set[int] = set()
    for m in re.finditer(r"(\d[\d,]*(?:\.\d+)?)\s*(k)?\b", pay, re.I):
        try:
            value = float(m.group(1).replace(",", ""))
        except ValueError:
            continue
        figures.add(int(value * (1000 if m.group(2) else 1)))
    return figures


def normalise_draft(draft: ModelJobDraft) -> dict[str, Any]:
    seen: dict[str, float] = {}
    for skill in draft.skills:
        name = one_line(skill.name).lower()
        if name and name not in seen:
            seen[name] = round(skill.min_years, 1)
    return {
        "title": draft.title,
        "description": draft.description,
        "location": draft.location,
        "min_experience_years": round(draft.min_experience_years, 1),
        "salary_max": draft.salary_max,
        "skills": [{"name": n, "min_years": y} for n, y in seen.items()],
    }


def job_draft_problems(source: str, draft: ModelJobDraft) -> list[str]:
    """Pay, benefits, years and skills that the notes do not contain, and anything that would not
    be accepted by the job form."""
    problems = unsupported_numbers(source, draft)
    pay_line = re.search(r"^Pay:\s*(.*)$", source, re.M)
    if draft.salary_max is not None and (
        pay_line is None or draft.salary_max not in _pay_figures(pay_line.group(1))
    ):
        problems.append("pay that was not given")
    text = (draft.title + " " + draft.description).lower()
    if pay_line is None and _PAY_WORDS.search(text):
        problems.append("pay that was not given")
    source_words = set(re.findall(r"[a-z]+", source.lower()))
    for word in sorted(set(re.findall(r"[a-z]+", text)) & _BENEFIT_WORDS - source_words):
        problems.append(f"benefit {word}")
    stated = {float(x) for x in re.findall(r"\d+(?:\.\d)?", source)}
    if draft.min_experience_years and draft.min_experience_years not in stated:
        problems.append("years of experience that were not given")
    if any(s.min_years and s.min_years not in stated for s in draft.skills):
        problems.append("skill years that were not given")
    source_skill_words = set(re.findall(r"[a-z]{3,}", source.lower()))
    for skill in draft.skills:
        words = set(re.findall(r"[a-z]{3,}", skill.name.lower()))
        if words and len(words & source_skill_words) * 2 < len(words):
            problems.append(f"skill {skill.name[:30]}")
    try:
        JobIn.model_validate(normalise_draft(draft))
    except ValidationError:
        problems.append("a field the job form would refuse")
    return problems


# ---- candidate summary --------------------------------------------------------------------------
def candidate_text(d: CandidateDetail) -> str:
    lines = [
        f"Headline: {one_line(d.headline)}",
        f"Summary: {one_line(d.summary)}",
        f"Location: {one_line(d.location)}",
        f"Availability: {d.availability}",
        f"Years of experience: {g(d.years_experience)}",
    ]
    if d.expected_salary is not None:
        lines.append(f"Expected salary: {d.expected_salary}")
    lines += [f"Skill: {s.name} ({g(s.years)} years)" for s in d.skills]
    for e in d.experience:
        end = str(e.end) if e.end else "present"
        lines.append(
            f"Experience: {one_line(e.title)} at {one_line(e.company)}, {e.start} to {end}: "
            f"{one_line(e.description)}"
        )
    for ed in d.education:
        years = " to ".join(str(x.year) for x in (ed.start, ed.end) if x)
        lines.append(
            f"Education: {one_line(ed.qualification)}, {one_line(ed.school)}"
            + (f", {years}" if years else "")
        )
    return "\n".join(lines)


def job_text(j: JobOut) -> str:
    lines = [
        f"Title: {one_line(j.title)}",
        f"Description: {one_line(j.description)}",
        f"Location: {one_line(j.location)}",
        f"Minimum experience years: {g(j.min_experience_years)}",
    ]
    if j.salary_max is not None:
        lines.append(f"Maximum salary: {j.salary_max}")
    lines += [f"Required skill: {s.name} (at least {g(s.min_years)} years)" for s in j.skills]
    return "\n".join(lines)


def rule_based_why(d: CandidateDetail, j: JobOut) -> WhyOut:
    """Plain sentences from the profile and the job. Deterministic; no score, no AI."""
    strengths: list[str] = []
    gaps: list[str] = []
    have = {s.name: s.years for s in d.skills}
    for req in j.skills:
        years = have.get(req.name)
        if years is None:
            gaps.append(f"No {req.name} on the profile.")
        elif years < req.min_years:
            gaps.append(f"{req.name}: {g(years)} years shown, the job asks for {g(req.min_years)}.")
        else:
            strengths.append(f"Has {req.name} ({g(years)} years).")
    if j.min_experience_years > 0:
        line = (
            f"{g(d.years_experience)} years of experience; the job asks for "
            f"{g(j.min_experience_years)}."
        )
        (strengths if d.years_experience >= j.min_experience_years else gaps).append(line)
    if j.location.strip():
        same = d.location.strip().lower() == j.location.strip().lower()
        if same:
            strengths.append(f"Based in {d.location.strip()}, where the job is.")
        else:
            gaps.append(
                f"Based in {d.location.strip() or 'an unstated place'}; the job is in "
                f"{j.location.strip()}."
            )
    if j.salary_max is not None and d.expected_salary is not None:
        if d.expected_salary <= j.salary_max:
            strengths.append("Expected salary is within the job's maximum.")
        else:
            gaps.append("Expected salary is above the job's maximum.")
    if d.availability == "now":
        strengths.append("Available now.")
    return WhyOut(strengths=strengths, gaps=gaps)


def summary_problems(source: str, summary: ModelCandidateSummary) -> list[str]:
    problems = unsupported_numbers(source, summary)
    if any(_SCORE_WORDS.search(t) for t in strings_of(summary)):
        problems.append("a score, rank or hiring advice")
    return problems


class AiEmployerService:
    def __init__(self, db: AsyncSession, provider: AiProvider | None = None) -> None:
        self.db = db
        self.repo = AiRepository(db)
        self.runner = AiRunner(db, provider)

    async def draft_job(self, actor: Principal, data: JobDraftIn) -> JobDraftOut:
        used = await self.runner.gate(actor, "job_draft")
        draft = await self.runner.ask(
            actor,
            "job_draft",
            [("notes", notes_text(data))],
            NOTES_INTRO,
            "notes",
            ModelJobDraft,
            job_draft_problems,
        )
        fields = normalise_draft(draft)
        placeholders = [
            name
            for name in ("title", "description", "location")
            if not str(fields[name]).strip() or PLACEHOLDER in str(fields[name])
        ]
        return JobDraftOut(
            title=str(fields["title"]),
            description=str(fields["description"]),
            location=str(fields["location"]),
            min_experience_years=fields["min_experience_years"],
            salary_max=draft.salary_max,
            skills=[JobDraftSkillOut(**s) for s in fields["skills"]],
            placeholders=placeholders,
            usage=usage_out(used + 1, "job_draft"),
        )

    async def candidate_summary(
        self, actor: Principal, candidate_id: uuid.UUID, job_id: uuid.UUID
    ) -> CandidateSummaryOut:
        # 404s first: an unknown candidate or someone else's job is not found, AI on or off.
        detail = await CandidateRepository(self.db).get_detail(actor, candidate_id)
        job = await EmployerJobRepository(self.db).get(actor, job_id)  # 404 unless their own
        why = rule_based_why(detail, job)

        def result(
            reason: AiUnavailableReason | None,
            summary: ModelCandidateSummary | None = None,
            cached: bool = False,
            used: int | None = None,
        ) -> CandidateSummaryOut:
            # The plain reasons are always returned. The AI part is a bonus: when it is off, over
            # budget, refused by the candidate or failing, the answer is still 200.
            old: Literal["candidate_has_not_agreed", "not_available"] | None = None
            if reason == "no_consent":
                old = "candidate_has_not_agreed"
            elif reason is not None:
                old = "not_available"
            return CandidateSummaryOut(
                candidate_id=candidate_id,
                job_id=job_id,
                why=why,
                ai_summary_available=summary is not None,
                ai_unavailable_reason=reason,
                unavailable_reason=old,
                summary=summary,
                cached=cached,
                usage=usage_out(used, "candidate_summary") if used is not None else None,
            )

        if not self.runner.is_enabled():  # the switch also blocks cached views
            return result("off")
        # No agreement from the candidate: nothing is sent, nothing is counted.
        version = await self.repo.seeker_consent_version(actor, candidate_id)
        if version not in SUMMARY_CONSENT_VERSIONS:
            return result("no_consent")
        try:
            prepared = self.runner.prepare(
                "candidate_summary",
                [("candidate", candidate_text(detail)), ("job", job_text(job))],
                SUMMARY_INTRO,
                "profile",
            )
        except AppError:  # contact details we could not remove: send nothing
            return result("error")

        digest = hashlib.sha256(
            (prepared.request.prompt_version + "\n" + prepared.request.user).encode()
        ).hexdigest()
        cached = await self.repo.cached_summary(actor, candidate_id, job_id, digest)
        if cached is not None:  # same profile, same job, same prompt: no second charge
            used = await self.repo.used_this_month(actor, "candidate_summary")
            return result(None, ModelCandidateSummary.model_validate(cached), True, used)

        try:
            used = await self.runner.check_budget_and_limit(actor, "candidate_summary")
        except AppError as exc:
            if exc.code == "ai_budget_reached":  # the shared budget: reasons only
                return result("budget")
            raise  # 429 ai_limit_reached: the employer's own allowance stays an error
        try:
            summary = await self.runner.run(
                actor, prepared, ModelCandidateSummary, summary_problems
            )
        except AppError as exc:
            # The provider failed or gave nothing usable. The runner already wrote a 'failed'
            # usage row, which never counts against the allowance. 429 ai_busy still raises.
            if exc.code in ("ai_unavailable", "ai_error", "ai_bad_output"):
                return result("error")
            raise
        await self.repo.store_summary(
            actor,
            candidate_id,
            job_id,
            digest,
            prepared.request.prompt_version,
            summary.model_dump(),
        )
        await self.db.commit()
        return result(None, summary, False, used + 1)
