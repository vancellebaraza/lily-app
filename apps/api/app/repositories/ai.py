"""AI helper bookkeeping: the seeker's consent and the usage log.

Every method that concerns one seeker takes the acting user. The month is the UTC calendar month.
Spend counts every row (a failed request can still have cost money); the per-seeker limit counts
only status 'ok', so a failure on our side never uses up a seeker's allowance.
"""

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any

from sqlalchemy import bindparam, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.asyncio import AsyncSession

from app.errors import forbidden
from app.principal import Principal


def month_start(now: datetime | None = None) -> datetime:
    now = now or datetime.now(UTC)
    return datetime(now.year, now.month, 1, tzinfo=UTC)


def next_month_start(now: datetime | None = None) -> datetime:
    start = month_start(now)
    return datetime(start.year + (start.month == 12), start.month % 12 + 1, 1, tzinfo=UTC)


@dataclass(frozen=True)
class Consent:
    at: datetime | None  # None after a withdrawal
    version: str | None
    withdrawn_at: datetime | None = None


class AiRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    @staticmethod
    def _require_seeker(actor: Principal) -> None:
        if actor.role != "seeker":
            raise forbidden()

    async def get_consent(self, actor: Principal) -> Consent | None:
        self._require_seeker(actor)
        row = (
            await self.db.execute(
                text(
                    "SELECT ai_consent_at, ai_consent_version, ai_consent_withdrawn_at "
                    "FROM seeker_profiles WHERE user_id = :u"
                ),
                {"u": actor.user_id},
            )
        ).first()
        if row is None or (row[0] is None and row[2] is None):
            return None
        return Consent(row[0], row[1], row[2])

    async def set_consent(self, actor: Principal, version: str) -> Consent:
        """Record agreement to `version`. Agreeing again to it keeps the first time."""
        self._require_seeker(actor)
        row = (
            await self.db.execute(
                text(
                    "UPDATE seeker_profiles SET "
                    "ai_consent_at = CASE WHEN ai_consent_version = :v THEN ai_consent_at "
                    "ELSE now() END, ai_consent_version = :v, ai_consent_withdrawn_at = NULL "
                    "WHERE user_id = :u RETURNING ai_consent_at, ai_consent_version"
                ),
                {"u": actor.user_id, "v": version},
            )
        ).first()
        if row is None:  # signup creates the profile; an account without one cannot consent
            raise forbidden()
        return Consent(row[0], row[1])

    async def withdraw_consent(self, actor: Principal) -> int:
        """Forget the agreement, record when, and delete every employer summary of this seeker.
        Returns how many cached summaries were deleted. The caller commits."""
        self._require_seeker(actor)
        row = (
            await self.db.execute(
                text(
                    "UPDATE seeker_profiles SET ai_consent_at = NULL, ai_consent_version = NULL, "
                    "ai_consent_withdrawn_at = now() WHERE user_id = :u RETURNING user_id"
                ),
                {"u": actor.user_id},
            )
        ).first()
        if row is None:
            raise forbidden()
        deleted = await self.db.execute(
            text("DELETE FROM ai_summary_cache WHERE seeker_id = :u"), {"u": actor.user_id}
        )
        return int(getattr(deleted, "rowcount", 0) or 0)

    async def spend_this_month(self) -> Decimal:
        """Estimated US dollars spent by everyone this month."""
        value = (
            await self.db.execute(
                text("SELECT COALESCE(SUM(cost_usd), 0) FROM ai_usage WHERE created_at >= :s"),
                {"s": month_start()},
            )
        ).scalar_one()
        return Decimal(value)

    async def used_this_month(self, actor: Principal, feature: str) -> int:
        """How many successful requests this user has made of this feature this month."""
        value = (
            await self.db.execute(
                text(
                    "SELECT count(*) FROM ai_usage WHERE user_id = :u AND feature = :f "
                    "AND status = 'ok' AND created_at >= :s"
                ),
                {"u": actor.user_id, "f": feature, "s": month_start()},
            )
        ).scalar_one()
        return int(value)

    async def record(
        self,
        actor: Principal,
        *,
        feature: str,
        model: str,
        input_tokens: int,
        output_tokens: int,
        cost_usd: Decimal,
        prompt_version: str,
        status: str,
        attempts: int,
        error_code: str | None = None,
    ) -> uuid.UUID:
        row_id: uuid.UUID = (
            await self.db.execute(
                text(
                    "INSERT INTO ai_usage (user_id, feature, model, input_tokens, output_tokens, "
                    "cost_usd, prompt_version, status, attempts, error_code, user_role) VALUES "
                    "(:u, :f, :m, :i, :o, :c, :p, :s, :a, :e, :r) RETURNING id"
                ),
                {
                    "u": actor.user_id,
                    "f": feature,
                    "m": model,
                    "i": input_tokens,
                    "o": output_tokens,
                    "c": cost_usd,
                    "p": prompt_version,
                    "s": status,
                    "a": attempts,
                    "e": error_code,
                    "r": actor.role,
                },
            )
        ).scalar_one()
        return row_id

    async def seeker_consent_version(self, actor: Principal, seeker_id: uuid.UUID) -> str | None:
        """The wording version a searchable seeker agreed to, or None. Nothing else about the
        seeker is read, so an employer learns only whether an AI summary may be made."""
        if not actor.is_approved_employer:
            raise forbidden()
        return (
            await self.db.execute(
                text(
                    "SELECT ai_consent_version FROM seeker_profiles "
                    "WHERE user_id = :s AND status = 'approved'"
                ),
                {"s": seeker_id},
            )
        ).scalar_one_or_none()

    async def cached_summary(
        self, actor: Principal, seeker_id: uuid.UUID, job_id: uuid.UUID, input_hash: str
    ) -> dict[str, Any] | None:
        """This employer's stored summary, only if it was made from exactly this input."""
        if not actor.is_approved_employer:
            raise forbidden()
        row = (
            await self.db.execute(
                text(
                    "SELECT summary FROM ai_summary_cache WHERE employer_id = :e "
                    "AND seeker_id = :s AND job_id = :j AND input_hash = :h"
                ),
                {"e": actor.user_id, "s": seeker_id, "j": job_id, "h": input_hash},
            )
        ).scalar_one_or_none()
        return dict(row) if row is not None else None

    async def store_summary(
        self,
        actor: Principal,
        seeker_id: uuid.UUID,
        job_id: uuid.UUID,
        input_hash: str,
        prompt_version: str,
        summary: dict[str, Any],
    ) -> None:
        if not actor.is_approved_employer:
            raise forbidden()
        statement = text(  # FOR SHARE: a withdrawal waits for this write, then deletes it
            "INSERT INTO ai_summary_cache (employer_id, seeker_id, job_id, input_hash, "
            "prompt_version, summary) SELECT :e, :s, :j, :h, :p, :d FROM seeker_profiles "
            "WHERE user_id = :s AND ai_consent_version IS NOT NULL FOR SHARE "
            "ON CONFLICT (employer_id, seeker_id, job_id) DO UPDATE SET input_hash = :h, "
            "prompt_version = :p, summary = :d, created_at = now()"
        ).bindparams(bindparam("d", type_=JSONB))
        await self.db.execute(
            statement,
            {
                "e": actor.user_id,
                "s": seeker_id,
                "j": job_id,
                "h": input_hash,
                "p": prompt_version,
                "d": summary,
            },
        )
