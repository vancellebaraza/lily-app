"""The machinery every AI feature shares: switch, budget, per-user limit, one request at a time,
contact-detail removal, the provider call with one retry, output checks, and the usage row.

Features (seeker CV, employer job drafts and candidate summaries, admin employer summaries) only
decide what text goes in, which prompt and schema apply, and what to do with the result.

Order of work for every request:
  1. switch (AI_ENABLED), the feature's own consent rule, monthly budget, the user's limit;
  2. build the input and take contact details out of it;
  3. release the database connection, then call the provider (slow);
  4. check what came back (schema, caps, contact details, feature checks), once more on a bad
     answer;
  5. write the usage row: 'ok' counts against the user's limit, 'failed' never does.
"""

import json
import logging
import re
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import ROUND_HALF_UP, Decimal
from typing import TypeVar

from pydantic import BaseModel, ValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import get_settings
from app.errors import AppError, validation_error
from app.integrations.ai import get_ai_provider
from app.integrations.ai.base import AiProvider, AiProviderError, AiRequest, Feature, Tier
from app.integrations.ai.mock import PLACEHOLDER
from app.integrations.ai.prompts import load_prompt
from app.principal import Principal
from app.redis_client import get_redis
from app.repositories.ai import AiRepository, next_month_start
from app.schemas.ai import UsageOut
from app.services.contact_scan import (
    REMOVED,
    RedactionError,
    find_contact_details,
    redact_contact_details,
)

log = logging.getLogger(__name__)

LOCK_SECONDS = 180
M = TypeVar("M", bound=BaseModel)
Check = Callable[[str, M], list[str]]


@dataclass(frozen=True)
class Spec:
    tier: Tier
    prompt: str
    max_tokens: int
    limit_setting: str
    noun: str  # "You have used all 5 of your {noun} for this month"


SPECS: dict[Feature, Spec] = {
    "cv_review": Spec("small", "cv_review", 2000, "ai_limit_cv_review_per_month", "CV reviews"),
    "cv_rewrite": Spec("mid", "cv_write", 4000, "ai_limit_cv_rewrite_per_month", "CV rewrites"),
    "cv_create": Spec("mid", "cv_write", 4000, "ai_limit_cv_create_per_month", "new CVs"),
    "job_draft": Spec(
        "small", "job_draft", 2500, "ai_limit_job_draft_per_month", "job post drafts"
    ),
    "candidate_summary": Spec(
        "small",
        "candidate_summary",
        1200,
        "ai_limit_candidate_summary_per_month",
        "candidate summaries",
    ),
    "employer_summary": Spec(
        "small",
        "employer_summary",
        1200,
        "ai_limit_admin_employer_summary_per_month",
        "employer summaries",
    ),
}

# What the user is told. Plain words, no internals.
MSG_DISABLED = "The AI helper is switched off at the moment. Please try again later."
MSG_BUDGET = "The AI helper has reached its limit for this month. It will be back next month."
MSG_UNAVAILABLE = (
    "The AI helper is busy or not reachable right now. Please try again in a few minutes."
)
MSG_FAILED = "The AI helper could not finish this request. Please try again later."
MSG_BAD_OUTPUT = "The AI helper did not give a usable answer this time. Please try again."
MSG_CONSENT = "Please agree to the AI helper terms first (POST /api/ai/consent)."
MSG_BUSY = "You already have an AI request running. Wait for it to finish, then try again."


def limit_for(feature: Feature) -> int:
    return int(getattr(get_settings(), SPECS[feature].limit_setting))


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


def usage_out(used: int, feature: Feature) -> UsageOut:
    limit = limit_for(feature)
    return UsageOut(used_this_month=used, limit_per_month=limit, remaining=max(limit - used, 0))


# ---- checking the model's answer ----------------------------------------------------------------
def parse_json(raw: str) -> object:
    text = raw.strip()
    text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text)
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end < start:
        raise ValueError("no JSON object")
    return json.loads(text[start : end + 1])


def strings_of(model: BaseModel) -> list[str]:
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


def words_of(text: str) -> set[str]:
    return set(re.findall(r"[a-z]{3,}", text.lower()))


def numbers_in(text: str) -> set[str]:
    """Digit runs; "85,000" gives 85 and 000, so a figure written either way still matches."""
    return set(re.findall(r"\d+", text))


def unsupported_numbers(source: str, model: BaseModel) -> list[str]:
    """Numbers in the model's text that are not in the text it was given."""
    known = numbers_in(source)
    return [
        f"number {n}" for value in strings_of(model) for n in numbers_in(value) if n not in known
    ]


def clean_raw(raw: str) -> str:
    """The prompts tell the model to drop "[removed]"; if it kept one, say so honestly."""
    return raw.replace(REMOVED, PLACEHOLDER)


def validate(  # noqa: UP047
    raw: str, truncated: bool, schema: type[M], check: Check[M] | None, source: str
) -> M | str:
    """The validated model, or a short reason it was rejected."""
    if truncated:
        return "the reply was cut off"
    try:
        parsed = schema.model_validate(parse_json(clean_raw(raw)))
    except (ValueError, ValidationError):
        return "it was not valid JSON in the required shape"
    for text in strings_of(parsed):
        if find_contact_details(text):
            return "it contained contact details"
    if check is not None:
        problems = check(source, parsed)
        if problems:
            return "it contained facts not in the input: " + ", ".join(problems[:5])
    return parsed


@dataclass(frozen=True)
class Prepared:
    request: AiRequest
    source: str  # the text that was sent (contact details already removed)


class AiRunner:
    def __init__(self, db: AsyncSession, provider: AiProvider | None = None) -> None:
        self.db = db
        self.repo = AiRepository(db)
        self.provider = provider

    # -- gates
    @staticmethod
    def is_enabled() -> bool:
        return bool(get_settings().ai_enabled)

    @classmethod
    def check_enabled(cls) -> None:
        if not cls.is_enabled():
            raise AppError(503, "ai_disabled", MSG_DISABLED)

    async def available(self) -> bool:
        s = get_settings()
        if not s.ai_enabled:
            return False
        return await self.repo.spend_this_month() < Decimal(str(s.ai_monthly_budget_usd))

    async def check_budget_and_limit(self, actor: Principal, feature: Feature) -> int:
        """Raises 503 over budget or 429 over the user's limit; returns how many they have used."""
        if await self.repo.spend_this_month() >= Decimal(str(get_settings().ai_monthly_budget_usd)):
            raise AppError(503, "ai_budget_reached", MSG_BUDGET)
        used = await self.repo.used_this_month(actor, feature)
        limit = limit_for(feature)
        if used >= limit:
            now = datetime.now(UTC)
            wait = max(int((next_month_start(now) - now).total_seconds()), 1)
            raise AppError(
                429,
                "ai_limit_reached",
                f"You have used all {limit} of your {SPECS[feature].noun} for this month. "
                f"Your allowance starts again on {next_month_start(now):%d %B %Y}.",
                headers={"Retry-After": str(wait)},
            )
        return used

    async def gate(
        self,
        actor: Principal,
        feature: Feature,
        consent: Callable[[], Awaitable[None]] | None = None,
    ) -> int:
        """Switch, then the feature's consent rule, then budget and limit (first failure wins)."""
        self.check_enabled()
        if consent is not None:
            await consent()
        return await self.check_budget_and_limit(actor, feature)

    # -- input
    @staticmethod
    def prepare(feature: Feature, blocks: list[tuple[str, str]], intro: str, what: str) -> Prepared:
        """Remove contact details from every block and build the request. Each block is sent inside
        its own tags as data; a tag of the same name inside the text is deleted so it cannot close
        the block early."""
        spec = SPECS[feature]
        prompt = load_prompt(spec.prompt)
        parts: list[str] = []
        sources: list[str] = []
        for tag, raw in blocks:
            try:
                safe, _ = redact_contact_details(raw)
            except RedactionError:
                raise validation_error(
                    f"Your {what} has contact details we could not safely remove before sending "
                    "it. Take them out and try again.",
                    {what: "contact details"},
                ) from None
            safe = re.sub(rf"</?{re.escape(tag)}>", "", safe, flags=re.I)
            parts.append(f"<{tag}>\n{safe}\n</{tag}>")
            sources.append(safe)
        request = AiRequest(
            feature=feature,
            prompt_version=prompt.version,
            model=model_for(spec.tier),
            system=prompt.text,
            user=intro + "\n" + "\n".join(parts),
            max_tokens=spec.max_tokens,
        )
        return Prepared(request, "\n".join(sources))

    # -- the call
    async def run(
        self, actor: Principal, prepared: Prepared, schema: type[M], check: Check[M] | None
    ) -> M:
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
            return await self._call_and_record(actor, prepared, schema, check)
        finally:
            if locked:
                try:
                    await redis.delete(lock_key)
                except Exception as exc:
                    log.warning("ai lock not released", extra={"ctx": {"type": type(exc).__name__}})

    async def ask(
        self,
        actor: Principal,
        feature: Feature,
        blocks: list[tuple[str, str]],
        intro: str,
        what: str,
        schema: type[M],
        check: Check[M] | None,
    ) -> M:
        return await self.run(actor, self.prepare(feature, blocks, intro, what), schema, check)

    async def _call_and_record(
        self, actor: Principal, prepared: Prepared, schema: type[M], check: Check[M] | None
    ) -> M:
        request = prepared.request
        provider = self.provider or get_ai_provider()
        tokens_in = tokens_out = attempts = 0
        problem = "no answer"
        failure: AppError | None = None
        error_code: str | None = None
        result: M | None = None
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
            except Exception as exc:  # a provider bug must never reach the user as a trace
                log.exception("ai provider crashed", extra={"ctx": {"type": type(exc).__name__}})
                error_code = "provider_crash"
                failure = AppError(502, "ai_error", MSG_FAILED)
                break
            tokens_in += response.input_tokens
            tokens_out += response.output_tokens
            outcome = validate(response.text, response.truncated, schema, check, prepared.source)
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
            # the part before ":" only: the details can quote the model's output
            log.warning("ai output rejected", extra={"ctx": {"reason": problem.split(":")[0][:80]}})
        await self.repo.record(
            actor,
            feature=request.feature,
            model=request.model,
            input_tokens=tokens_in,
            output_tokens=tokens_out,
            cost_usd=estimate_cost(SPECS[request.feature].tier, tokens_in, tokens_out),
            prompt_version=request.prompt_version,
            status="ok" if result is not None else "failed",
            attempts=attempts,
            error_code=error_code,
        )
        await self.db.commit()
        if result is None:
            assert failure is not None
            raise failure
        return result
