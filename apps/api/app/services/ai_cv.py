"""The seeker's AI helper: review a CV, rewrite it, or create one from typed details, plus the
seeker's consent. Rewrite and create share everything after the text is built: create only builds
the text differently. The shared machinery (gates, redaction, retry, usage) is in ai_core.py."""

import asyncio
import logging
import re

from sqlalchemy.ext.asyncio import AsyncSession

from app.errors import AppError, not_found, validation_error
from app.integrations.ai.base import AiProvider, Feature
from app.integrations.ai.mock import PLACEHOLDER
from app.integrations.storage import get_storage
from app.principal import Principal
from app.repositories.ai import AiRepository
from app.repositories.contacts import ContactRepository
from app.repositories.cv_files import CvRepository
from app.schemas.ai import (
    ConsentOut,
    ContactOut,
    CvCreateIn,
    CvOut,
    JobOut,
    ModelCv,
    ModelReview,
    ReviewOut,
    SchoolOut,
    SuggestionOut,
    join_bullets,
)
from app.schemas.cv import MAX_CV_BYTES
from app.schemas.profile import MAX_SKILLS
from app.services.ai_core import (
    MSG_CONSENT,
    MSG_UNAVAILABLE,
    AiRunner,
    usage_out,
    words_of,
)
from app.services.cv_text import extract_cv_text

log = logging.getLogger(__name__)

# The wording the seeker agrees to. Change the text and the version together.
# v1 covered the CV features. v2 adds that employers may be shown AI summaries of the profile.
# Someone who agreed to v1 can still use the CV features but counts as NOT consented for
# summaries (see docs/api-contract.md).
AI_CONSENT_VERSION = "2026-11-v2"
CV_CONSENT_VERSIONS = frozenset({"2026-11-v1", "2026-11-v2"})
SUMMARY_CONSENT_VERSIONS = frozenset({"2026-11-v2"})
AI_CONSENT_TEXT = (
    "To suggest improvements, Lily sends the text of your CV (or the details you type) to an "
    "AI service run by Anthropic. Phone numbers, email addresses, links and social media "
    "handles are removed before anything is sent, and your contact details in the result "
    "always come from your Lily account. The result is a suggestion: check every line before you "
    "use it. Nothing changes on your profile unless you change it yourself. "
    "If your profile is visible to employers, the same service may also be used to write a short "
    "summary of your profile (your headline, summary, skills, experience and education, never "
    "your phone number, email address or links) to help an employer see how you fit one of their "
    "jobs. These summaries only explain; they never change how you are ranked."
)


_MONTHS = (
    "january february march april may june july august september october november december"
).split()


def _month_in_source(source: str, year: str, month: int) -> bool:
    """Does the source give this month next to this year ("March 2019", "Mar, 2019", "03/2019",
    "2019-03")?"""
    name = _MONTHS[month - 1]
    pattern = (
        rf"(?:{name}|{name[:3]})[a-z]*\.?[\s,'/-]{{0,3}}(?:\d{{1,2}}[\s,'/-]{{1,3}})?{year}"
        rf"|(?<!\d)0?{month}\s*[/.-]\s*{year}"
        rf"|{year}\s*[/.-]\s*0?{month}(?!\d)"
    )
    return re.search(pattern, source, re.I) is not None


def _unsupported_date(source: str, value: str | None) -> str | None:
    if value is None:
        return None
    year, _, month = value.partition("-")
    if year not in set(re.findall(r"\d+", source)):
        return f"date {value}"
    if month and not _month_in_source(source, year, int(month)):
        return f"date {value}"  # a month the material never gives: never added to a year
    return None


def _checked_text(cv: ModelCv) -> list[str]:
    """The words in the CV, without the date fields (those have their own check)."""
    out = [cv.summary, *cv.skills]
    if cv.headline_suggestion:
        out.append(cv.headline_suggestion)
    for j in cv.experience:
        out += [j.title, j.company, *j.bullets]
    for e in cv.education:
        out += [e.qualification, e.school]
    return out


def invented_facts(source: str, cv: ModelCv) -> list[str]:
    """What in a rewritten CV is not in the text it was written from. A heuristic net under the
    prompt's rule: every number must occur in the source, every date's year must occur there and
    its month must be given there, and every employer, school, qualification and the suggested
    headline must share at least half its words with it."""
    problems: list[str] = []
    source_numbers = set(re.findall(r"\d+", source))
    for value in _checked_text(cv):
        for number in re.findall(r"\d+", value):
            if number not in source_numbers:
                problems.append(f"number {number}")
    dates = [d for j in cv.experience for d in (j.start, j.end)]
    dates += [d for e in cv.education for d in (e.start, e.end)]
    for d in dates:
        bad = _unsupported_date(source, d)
        if bad:
            problems.append(bad)
    source_words = words_of(source)
    names = [j.company for j in cv.experience]
    names += [e.school for e in cv.education] + [e.qualification for e in cv.education]
    if cv.headline_suggestion:
        names.append(cv.headline_suggestion)
    for name in names:
        words = words_of(name)
        if name != PLACEHOLDER and words and len(words & source_words) * 2 < len(words):
            problems.append(f"name {name[:40]}")
    return problems


def _month_label(value: str) -> str:
    year, _, month = value.partition("-")
    return f"{_MONTHS[int(month) - 1][:3].title()} {year}" if month else year


def display_dates(start: str | None, end: str | None, current: bool = False) -> str:
    """ "Jan 2019 - Mar 2022", "2019 - present", "2013", or "" - for showing only."""
    left = _month_label(start) if start else None
    right = "present" if current else (_month_label(end) if end else None)
    if left and right:
        return f"{left} - {right}"
    return left or right or ""


def _headline(value: str | None) -> str | None:
    """A placeholder is not a suggestion."""
    return None if value is None or PLACEHOLDER in value else value


def _skills(names: list[str]) -> list[str]:
    """Each skill once (the profile refuses repeats, and stores names in lower case), at most the
    profile's limit. Names only: the model does not give years."""
    seen: dict[str, str] = {}
    for name in names:
        if PLACEHOLDER not in name:
            seen.setdefault(name.strip().lower(), name.strip())
    return list(seen.values())[:MAX_SKILLS]


class AiCvService:
    def __init__(self, db: AsyncSession, provider: AiProvider | None = None) -> None:
        self.db = db
        self.repo = AiRepository(db)
        self.runner = AiRunner(db, provider)

    # -- consent and status
    async def consent_state(self, actor: Principal) -> ConsentOut:
        consent = await self.repo.get_consent(actor)
        version = consent.version if consent else None
        return ConsentOut(
            consented=version in CV_CONSENT_VERSIONS,
            summaries_consented=version in SUMMARY_CONSENT_VERSIONS,
            consented_at=consent.at if consent else None,
            withdrawn_at=consent.withdrawn_at if consent else None,
            version=version,
            current_version=AI_CONSENT_VERSION,
            text=AI_CONSENT_TEXT,
            available=await self.runner.available(),
        )

    async def agree(self, actor: Principal) -> ConsentOut:
        await self.repo.set_consent(actor, AI_CONSENT_VERSION)
        await self.db.commit()
        return await self.consent_state(actor)

    async def withdraw(self, actor: Principal) -> ConsentOut:
        await self.repo.withdraw_consent(actor)
        await self.db.commit()
        return await self.consent_state(actor)

    async def _require_consent(self, actor: Principal) -> None:
        consent = await self.repo.get_consent(actor)
        if consent is None or consent.version not in CV_CONSENT_VERSIONS:
            raise AppError(403, "ai_consent_required", MSG_CONSENT)

    async def _gate(self, actor: Principal, feature: Feature) -> int:
        async def consent() -> None:
            await self._require_consent(actor)

        return await self.runner.gate(actor, feature, consent)

    # -- the three features
    async def review(self, actor: Principal) -> ReviewOut:
        used = await self._gate(actor, "cv_review")
        text = await self._uploaded_cv_text(actor)
        model = await self.runner.ask(
            actor, "cv_review", [("cv_text", text)], CV_INTRO, "CV", ModelReview, None
        )
        return ReviewOut(
            suggestions=[SuggestionOut(**s.model_dump()) for s in model.suggestions],
            usage=usage_out(used + 1, "cv_review"),
        )

    async def rewrite(self, actor: Principal) -> CvOut:
        used = await self._gate(actor, "cv_rewrite")
        text = await self._uploaded_cv_text(actor)
        return await self._write(actor, "cv_rewrite", text, actor.full_name, used)

    async def create(self, actor: Principal, data: CvCreateIn) -> CvOut:
        used = await self._gate(actor, "cv_create")
        # The name is not sent to the model: the CV header always shows the name given here.
        parts = ["EXPERIENCE:", data.history, "", "EDUCATION:", data.education]
        parts += ["", "SKILLS:", ", ".join(data.skills)]
        return await self._write(actor, "cv_create", "\n".join(parts), data.name, used)

    async def _write(
        self, actor: Principal, feature: Feature, text: str, name: str, used: int
    ) -> CvOut:
        cv = await self.runner.ask(
            actor, feature, [("cv_text", text)], CV_INTRO, "CV", ModelCv, invented_facts
        )
        contact = await ContactRepository(self.db).get_own(actor)
        return CvOut(
            name=name,
            contact=ContactOut(
                email=contact.email if contact else None,
                phone=contact.phone if contact else None,
            ),
            summary=cv.summary,
            headline_suggestion=_headline(cv.headline_suggestion),
            experience=[
                JobOut(
                    **j.model_dump(),
                    description=join_bullets(j.bullets),
                    dates=display_dates(j.start, j.end, j.current),
                )
                for j in cv.experience
            ],
            education=[
                SchoolOut(**e.model_dump(), dates=display_dates(e.start, e.end))
                for e in cv.education
            ],
            skills=_skills(cv.skills),
            usage=usage_out(used + 1, feature),
        )

    # -- input
    async def _uploaded_cv_text(self, actor: Principal) -> str:
        stored = await CvRepository(self.db).active_for(actor)
        if stored is None:
            raise not_found(
                "You have not uploaded a CV yet. Upload one, or create a CV from your details."
            )
        key, content_type = stored.object_key, stored.content_type
        try:
            data = await asyncio.to_thread(get_storage().get, key, MAX_CV_BYTES)
        except ValueError:
            raise validation_error("The file must be 5 MB or smaller.", {"cv": "too big"}) from None
        except Exception as exc:
            log.warning("could not read CV", extra={"ctx": {"type": type(exc).__name__}})
            raise AppError(503, "ai_unavailable", MSG_UNAVAILABLE) from None
        if data is None:
            raise not_found("We could not find your CV file. Please upload it again.")
        return await asyncio.to_thread(extract_cv_text, data, content_type)


CV_INTRO = "The CV is below, between the tags."
