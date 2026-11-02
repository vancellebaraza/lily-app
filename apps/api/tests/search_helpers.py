"""Build searchable candidates with exact values, straight in the database."""

import json
import uuid
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from tests.actors import Actor, make_actor


async def make_candidate(
    engine: AsyncEngine,
    *,
    headline: str = "Developer",
    location: str = "Nairobi",
    years: float = 0,
    availability: str = "now",
    salary: int | None = None,
    completeness: int = 100,
    skills: dict[str, float] | None = None,
    status: str = "approved",
    summary: str = "",
) -> Actor:
    actor = await make_actor(engine, "seeker")
    skills = skills or {}
    async with engine.begin() as conn:
        await conn.execute(
            text(
                "UPDATE seeker_profiles SET headline = :h, location = :l, years_experience = :y, "
                "availability = :a, expected_salary = :s, completeness = :c, status = :st, "
                "skill_names = :names, summary = :sum WHERE user_id = :u"
            ),
            {
                "h": headline,
                "l": location,
                "y": years,
                "a": availability,
                "s": salary,
                "c": completeness,
                "st": status,
                "names": sorted(skills),
                "sum": summary,
                "u": actor.user_id,
            },
        )
        for name, yrs in skills.items():
            await conn.execute(
                text("INSERT INTO skills (name) VALUES (:n) ON CONFLICT DO NOTHING"), {"n": name}
            )
            await conn.execute(
                text(
                    "INSERT INTO seeker_skills (seeker_id, skill_id, years) "
                    "SELECT :u, id, :y FROM skills WHERE name = :n"
                ),
                {"u": actor.user_id, "y": yrs, "n": name},
            )
    return actor


@asynccontextmanager
async def scoring_weights(engine: AsyncEngine, weights: dict[str, int]) -> AsyncIterator[None]:
    """Change settings.scoring_weights for one test and always put the old value back."""
    async with engine.begin() as conn:
        old = (
            await conn.execute(text("SELECT value FROM settings WHERE key = 'scoring_weights'"))
        ).scalar_one()
        await conn.execute(
            text("UPDATE settings SET value = CAST(:v AS jsonb) WHERE key = 'scoring_weights'"),
            {"v": json.dumps(weights)},
        )
    try:
        yield
    finally:
        async with engine.begin() as conn:
            await conn.execute(
                text("UPDATE settings SET value = CAST(:v AS jsonb) WHERE key = 'scoring_weights'"),
                {"v": json.dumps(old)},
            )


async def set_setting(engine: AsyncEngine, key: str, value: object) -> None:
    async with engine.begin() as conn:
        await conn.execute(
            text("UPDATE settings SET value = CAST(:v AS jsonb) WHERE key = :k"),
            {"v": json.dumps(value), "k": key},
        )


async def make_unlock(engine: AsyncEngine, employer: Actor, seeker: Actor) -> None:
    """What payment will do in slice 6; tests use the owner login because the app cannot."""
    pid = uuid.uuid4()
    async with engine.begin() as conn:
        await conn.execute(
            text(
                "INSERT INTO payments (id, user_id, target_type, target_id, amount_kes, phone, "
                "checkout_request_id, expires_at) VALUES (:id, :u, 'unlock', :t, 500, "
                "'254712345678', :c, now() + interval '15 minutes')"
            ),
            {"id": pid, "u": employer.user_id, "t": seeker.user_id, "c": f"ws_{pid.hex}"},
        )
        await conn.execute(
            text("INSERT INTO unlocks (employer_id, seeker_id, payment_id) VALUES (:e, :s, :p)"),
            {"e": employer.user_id, "s": seeker.user_id, "p": pid},
        )
