"""AI helper bookkeeping: the seeker's consent and the usage log.

Every method that concerns one seeker takes the acting user. The month is the UTC calendar month.
Spend counts every row (a failed request can still have cost money); the per-seeker limit counts
only status 'ok', so a failure on our side never uses up a seeker's allowance.
"""

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal

from sqlalchemy import text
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
    at: datetime
    version: str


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
                    "SELECT ai_consent_at, ai_consent_version FROM seeker_profiles "
                    "WHERE user_id = :u"
                ),
                {"u": actor.user_id},
            )
        ).first()
        if row is None or row[0] is None:
            return None
        return Consent(row[0], row[1])

    async def set_consent(self, actor: Principal, version: str) -> Consent:
        """Record agreement to `version`. Agreeing again to it keeps the first time."""
        self._require_seeker(actor)
        row = (
            await self.db.execute(
                text(
                    "UPDATE seeker_profiles SET "
                    "ai_consent_at = CASE WHEN ai_consent_version = :v THEN ai_consent_at "
                    "ELSE now() END, ai_consent_version = :v "
                    "WHERE user_id = :u RETURNING ai_consent_at, ai_consent_version"
                ),
                {"u": actor.user_id, "v": version},
            )
        ).first()
        if row is None:  # signup creates the profile; an account without one cannot consent
            raise forbidden()
        return Consent(row[0], row[1])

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
        """How many successful requests this seeker has made of this feature this month."""
        self._require_seeker(actor)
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
        self._require_seeker(actor)
        row_id: uuid.UUID = (
            await self.db.execute(
                text(
                    "INSERT INTO ai_usage (user_id, feature, model, input_tokens, output_tokens, "
                    "cost_usd, prompt_version, status, attempts, error_code) VALUES "
                    "(:u, :f, :m, :i, :o, :c, :p, :s, :a, :e) RETURNING id"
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
                },
            )
        ).scalar_one()
        return row_id
