"""The seeker's AI helper: review a CV, rewrite it, or create one from typed details.

Order of work for every request:
  1. switch (AI_ENABLED), consent, monthly budget, the seeker's limit, one request at a time;
  2. read the input (uploaded CV text, or the typed details) and take contact details out of it;
  3. release the database connection, then call the provider (slow);
  4. check what came back (schema, caps, nothing invented, no contact details), once more on a
     bad answer;
  5. write the usage row: 'ok' counts against the seeker's limit, 'failed' never does.
Rewrite and create share everything after step 2: create only builds the text differently.
"""

import asyncio
import json
import logging
import re
from collections.abc import Callable
from datetime import UTC, datetime
from decimal import ROUND_HALF_UP, Decimal
from typing import TypeVar

from pydantic import BaseModel, ValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.errors import AppError, not_found, validation_error
from app.integrations.ai import get_ai_provider
from app.integrations.ai.base import AiProvider, AiProviderError, AiRequest, Feature, Tier
from app.integrations.ai.mock import PLACEHOLDER
from app.integrations.ai.prompts import load_prompt
from app.integrations.storage import get_storage
from app.principal import Principal
from app.redis_client import get_redis
from app.repositories.ai import AiRepository, Consent, next_month_start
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
    UsageOut,
)
from app.schemas.cv import MAX_CV_BYTES
from app.services.contact_scan import (
    REMOVED,
    RedactionError,
    find_contact_details,
    redact_contact_details,
)
from app.services.cv_text import extract_cv_text

log = logging.getLogger(__name__)

AI_CONSENT_VERSION = "2026-11-v1"
AI_CONSENT_TEXT = (
    "To suggest improvements, Lily sends the text of your CV (or the details you type) to an "
    "AI service run by Anthropic. Phone numbers, email addresses, links and social media "
    "handles are removed before anything is sent, and your contact details in the result "
    "always come from your Lily account. The result is a suggestion: check every line before you "
    "use it. Nothing changes on your profile unless you change it yourself."
)

TIER: dict[Feature, Tier] = {"cv_review": "small", "cv_rewrite": "mid", "cv_create": "mid"}
PROMPT_FILE: dict[Feature, str] = {
    "cv_review": "cv_review",
    "cv_rewrite": "cv_write",
    "cv_create": "cv_write",
}
MAX_TOKENS: dict[Feature, int] = {"cv_review": 2000, "cv_rewrite": 4000, "cv_create": 4000}
LOCK_SECONDS = 180
_M = TypeVar("_M", bound=BaseModel)

# What the seeker is told. Plain words, no internals.
MSG_DISABLED = "The AI helper is switched off at the moment. Please try again later."
MSG_BUDGET = "The AI helper has reached its limit for this month. It will be back next month."
MSG_UNAVAILABLE = (
    "The AI helper is busy or not reachable right now. Please try again in a few minutes."
)
MSG_FAILED = "The AI helper could not finish this request. Please try again later."
MSG_BAD_OUTPUT = "The AI helper did not give a usable answer this time. Please try again."
MSG_CONSENT = "Please agree to the AI helper terms first (POST /api/ai/consent)."
MSG_BUSY = "You already have an AI request running. Wait for it to finish, then try again."

_FEATURE_NAME = {
    "cv_review": "CV reviews",
    "cv_rewrite": "CV rewrites",
    "cv_create": "new CVs",
}


def limit_for(feature: Feature) -> int:
    s = get_settings()
    return {
        "cv_review": s.ai_limit_cv_review_per_month,
        "cv_rewrite": s.ai_limit_cv_rewrite_per_month,
        "cv_create": s.ai_limit_cv_create_per_month,
    }[feature]


def model_for(tier: Tier) -> str:
    s = get_settings()
    return s.ai_model_small if tier == "small" else s.ai_model_mid


def estimate_cost(tier: Tier, input_tokens: int, output_tokens: int) -> Decimal:
    """Estimated US dollars, from the prices in settings (per million tokens)."""
    s = get_settings()
    if tier == "small":
        p_in, p_out = s.ai_price_small_input_per_mtok, s.ai_price_small_output_per_mtok
    else:
        p_in, p_out = s.ai_price_mid_input_per_mtok, s.ai_price_mid_output_per_mtok
    cost = (Decimal(str(p_in)) * input_tokens + Decimal(str(p_out)) * output_tokens) / 1_000_000
    return cost.quantize(Decimal("0.000001"), rounding=ROUND_HALF_UP)


# ---- checking the model's answer ----------------------------------------------------------------
def parse_json(raw: str) -> object:
    text = raw.strip()
    text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text)
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end < start:
        raise ValueError("no JSON object")
    return json.loads(text[start : end + 1])


def _strings(model: BaseModel) -> list[str]:
    out: list[str] = []

    def walk(value: object) -> None:
        if isinstance(value, str):
            out.append(value)
        elif isinstance(value, dict):
            for v in value.values():
                walk(v)
        elif isinstance(value, list):
            for v in value:
                walk(v)

    walk(model.model_dump())
    return out


def _words(text: str) -> set[str]:
    return set(re.findall(r"[a-z]{3,}", text.lower()))


def invented_facts(source: str, cv: ModelCv) -> list[str]:
    """What in a rewritten CV is not in the text it was written from. A heuristic net under the
    prompt's rule: every number must occur in the source, and every employer, school and
    qualification must share at least half its words with it."""
    problems: list[str] = []
    source_numbers = set(re.findall(r"\d+", source))
    for value in _strings(cv):
        for number in re.findall(r"\d+", value):
            if number not in source_numbers:
                problems.append(f"number {number}")
    source_words = _words(source)
    names = [j.company for j in cv.experience]
    names += [e.school for e in cv.education] + [e.qualification for e in cv.education]
    for name in names:
        words = _words(name)
        if name != PLACEHOLDER and words and len(words & source_words) * 2 < len(words):
            problems.append(f"name {name[:40]}")
    return problems


def _clean_raw(raw: str) -> str:
    """The prompt tells the model to drop "[removed]"; if it kept one, say so honestly."""
    return raw.replace(REMOVED, PLACEHOLDER)


# ---- the service --------------------------------------------------------------------------------
class AiCvService:
    def __init__(self, db: AsyncSession, provider: AiProvider | None = None) -> None:
        self.db = db
        self.repo = AiRepository(db)
        self.provider = provider

    # -- consent and status
    async def consent_state(self, actor: Principal) -> ConsentOut:
        consent = await self.repo.get_consent(actor)
        return ConsentOut(
            consented=consent is not None and consent.version == AI_CONSENT_VERSION,
            consented_at=consent.at if consent else None,
            version=consent.version if consent else None,
            current_version=AI_CONSENT_VERSION,
            text=AI_CONSENT_TEXT,
            available=await self._available(),
        )

    async def agree(self, actor: Principal) -> ConsentOut:
        await self.repo.set_consent(actor, AI_CONSENT_VERSION)
        await self.db.commit()
        return await self.consent_state(actor)

    async def _available(self) -> bool:
        s = get_settings()
        if not s.ai_enabled:
            return False
        return await self.repo.spend_this_month() < Decimal(str(s.ai_monthly_budget_usd))

    # -- the three features
    async def review(self, actor: Principal) -> ReviewOut:
        used = await self._gate(actor, "cv_review")
        text = await self._uploaded_cv_text(actor)
        model, _ = await self._ask(actor, "cv_review", text, ModelReview, None)
        return ReviewOut(
            suggestions=[SuggestionOut(**s.model_dump()) for s in model.suggestions],
            usage=self._usage(used + 1, "cv_review"),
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
        cv, _ = await self._ask(actor, feature, text, ModelCv, invented_facts)
        contact = await ContactRepository(self.db).get_own(actor)
        return CvOut(
            name=name,
            contact=ContactOut(
                email=contact.email if contact else None,
                phone=contact.phone if contact else None,
            ),
            summary=cv.summary,
            experience=[JobOut(**j.model_dump()) for j in cv.experience],
            education=[SchoolOut(**e.model_dump()) for e in cv.education],
            skills=cv.skills,
            usage=self._usage(used + 1, feature),
        )

    # -- gates
    @staticmethod
    def _usage(used: int, feature: Feature) -> UsageOut:
        limit = limit_for(feature)
        return UsageOut(used_this_month=used, limit_per_month=limit, remaining=max(limit - used, 0))

    async def _gate(self, actor: Principal, feature: Feature) -> int:
        """Raises the right error, or returns how many of this feature the seeker has used."""
        s = get_settings()
        if not s.ai_enabled:
            raise AppError(503, "ai_disabled", MSG_DISABLED)
        consent: Consent | None = await self.repo.get_consent(actor)
        if consent is None or consent.version != AI_CONSENT_VERSION:
            raise AppError(403, "ai_consent_required", MSG_CONSENT)
        if await self.repo.spend_this_month() >= Decimal(str(s.ai_monthly_budget_usd)):
            raise AppError(503, "ai_budget_reached", MSG_BUDGET)
        used = await self.repo.used_this_month(actor, feature)
        limit = limit_for(feature)
        if used >= limit:
            now = datetime.now(UTC)
            wait = max(int((next_month_start(now) - now).total_seconds()), 1)
            noun = _FEATURE_NAME[feature]
            raise AppError(
                429,
                "ai_limit_reached",
                f"You have used all {limit} of your {noun} for this month. "
                f"Your allowance starts again on {next_month_start(now):%d %B %Y}.",
                headers={"Retry-After": str(wait)},
            )
        return used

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

    # -- the call
    async def _ask(
        self,
        actor: Principal,
        feature: Feature,
        raw_text: str,
        schema: type[_M],
        check: Callable[[str, _M], list[str]] | None,
    ) -> tuple[_M, str]:
        try:
            safe_text, _ = redact_contact_details(raw_text)
        except RedactionError:
            raise validation_error(
                "Your CV has contact details we could not safely remove before sending it. "
                "Take them out of the file and upload it again.",
                {"cv": "contact details"},
            ) from None
        safe_text = re.sub(r"</?cv_text>", "", safe_text, flags=re.I)

        tier = TIER[feature]
        prompt = load_prompt(PROMPT_FILE[feature])
        request = AiRequest(
            feature=feature,
            prompt_version=prompt.version,
            model=model_for(tier),
            system=prompt.text,
            user=f"The CV is below, between the tags.\n<cv_text>\n{safe_text}\n</cv_text>",
            max_tokens=MAX_TOKENS[feature],
        )
        # The connection is released while we wait for the provider.
        await self.db.commit()

        redis = get_redis()
        lock_key = f"ai:inflight:{actor.user_id}"
        locked = False
        try:
            if not await redis.set(lock_key, "1", nx=True, ex=LOCK_SECONDS):
                raise AppError(429, "ai_busy", MSG_BUSY, headers={"Retry-After": "10"})
            locked = True
        except AppError:
            raise
        except Exception as exc:  # Redis down: carry on without the one-at-a-time guard
            log.warning("ai lock unavailable", extra={"ctx": {"type": type(exc).__name__}})
        try:
            return await self._call_and_record(actor, request, tier, schema, check, safe_text)
        finally:
            if locked:
                try:
                    await redis.delete(lock_key)
                except Exception as exc:
                    log.warning("ai lock not released", extra={"ctx": {"type": type(exc).__name__}})

    async def _call_and_record(
        self,
        actor: Principal,
        request: AiRequest,
        tier: Tier,
        schema: type[_M],
        check: Callable[[str, _M], list[str]] | None,
        source: str,
    ) -> tuple[_M, str]:
        provider = self.provider or get_ai_provider()
        tokens_in = tokens_out = attempts = 0
        problem = "no answer"
        failure: AppError | None = None
        error_code: str | None = None
        result: _M | None = None
        current = request
        for _ in range(2):
            attempts += 1
            try:
                response = await provider.complete(current)
            except AiProviderError as exc:
                error_code = exc.code
                failure = (
                    AppError(503, "ai_unavailable", MSG_UNAVAILABLE)
                    if exc.kind == "unavailable"
                    else AppError(502, "ai_error", MSG_FAILED)
                )
                break
            except Exception as exc:  # a provider bug must never reach the seeker as a trace
                log.exception("ai provider crashed", extra={"ctx": {"type": type(exc).__name__}})
                error_code = "provider_crash"
                failure = AppError(502, "ai_error", MSG_FAILED)
                break
            tokens_in += response.input_tokens
            tokens_out += response.output_tokens
            outcome = self._validate(response.text, response.truncated, schema, check, source)
            if not isinstance(outcome, str):
                result = outcome
                break
            problem = outcome
            current = AiRequest(
                feature=request.feature,
                prompt_version=request.prompt_version,
                model=request.model,
                system=request.system,
                user=request.user
                + "\n\nYour previous reply was rejected ("
                + problem
                + "). Reply again with ONLY the JSON object, following every rule.",
                max_tokens=request.max_tokens,
            )
        if result is None and failure is None:
            error_code = "bad_output"
            failure = AppError(502, "ai_bad_output", MSG_BAD_OUTPUT)
            log.warning("ai output rejected", extra={"ctx": {"reason": str(problem)[:80]}})
        await self.repo.record(
            actor,
            feature=request.feature,
            model=request.model,
            input_tokens=tokens_in,
            output_tokens=tokens_out,
            cost_usd=estimate_cost(tier, tokens_in, tokens_out),
            prompt_version=request.prompt_version,
            status="ok" if result is not None else "failed",
            attempts=attempts,
            error_code=error_code,
        )
        await self.db.commit()
        if result is None:
            assert failure is not None
            raise failure
        return result, request.prompt_version

    @staticmethod
    def _validate(
        raw: str,
        truncated: bool,
        schema: type[_M],
        check: Callable[[str, _M], list[str]] | None,
        source: str,
    ) -> "_M | str":
        """The validated model, or a short reason it was rejected."""
        if truncated:
            return "the reply was cut off"
        try:
            parsed = schema.model_validate(parse_json(_clean_raw(raw)))
        except (ValueError, ValidationError):
            return "it was not valid JSON in the required shape"
        for text in _strings(parsed):
            if find_contact_details(text):
                return "it contained contact details"
        if check is not None:
            invented = check(source, parsed)
            if invented:
                return "it contained facts not in the CV: " + ", ".join(invented[:5])
        return parsed
