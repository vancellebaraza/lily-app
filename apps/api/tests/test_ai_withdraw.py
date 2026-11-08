"""A seeker can withdraw AI consent: AI routes close again, employers lose the AI summary at once,
and the stored summaries about the seeker are deleted."""

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from app.integrations.ai.base import AiProvider, AiRequest, AiResponse
from app.integrations.storage.mock import MemoryStorage
from tests.actors import Actor, make_actor
from tests.ai_helpers import AiEnv, ScriptedProvider, good_cv
from tests.test_ai import CONSENT, CREATE, DETAILS, REVIEW, REWRITE, error_code, post, ready
from tests.test_ai import usage_rows as usage_rows
from tests.test_ai_employer import agree, candidate, make_job, send, summary_url

WITHDRAW = "/api/ai/consent/withdraw"


async def cache_rows(engine: AsyncEngine, seeker: Actor | None = None) -> int:
    async with engine.connect() as conn:
        if seeker is None:
            sql, params = "SELECT count(*) FROM ai_summary_cache", {}
        else:
            sql = "SELECT count(*) FROM ai_summary_cache WHERE seeker_id = :s"
            params = {"s": seeker.user_id}
        return int((await conn.execute(text(sql), params)).scalar_one())


async def test_withdrawing_closes_every_seeker_ai_route_until_they_agree_again(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, storage: MemoryStorage, ai: AiEnv
) -> None:
    me = await ready(client, owner_engine, storage)
    assert (await post(client, me, REVIEW)).status_code == 200
    before = (await client.get(CONSENT, headers=me.headers())).json()
    assert before["consented"] and before["summaries_consented"] and before["withdrawn_at"] is None

    r = await client.post(WITHDRAW, headers=me.headers())
    assert r.status_code == 200, r.text
    state = r.json()
    assert state["consented"] is False and state["summaries_consented"] is False
    assert state["consented_at"] is None and state["version"] is None
    assert state["withdrawn_at"] is not None and state["current_version"] and state["text"]
    assert (await client.get(CONSENT, headers=me.headers())).json() == state  # GET shows it too

    seen = len(ai.mock.requests)
    for path, body in ((REVIEW, None), (REWRITE, None), (CREATE, DETAILS)):
        r = await post(client, me, path, body)
        assert r.status_code == 403 and error_code(r) == "ai_consent_required", path
    assert len(ai.mock.requests) == seen  # nothing was sent

    # withdrawing again is harmless and keeps the first time
    again = (await client.post(WITHDRAW, headers=me.headers())).json()
    assert again["withdrawn_at"] is not None and again["consented"] is False

    # agreeing anew opens the routes, with a new time, and clears the withdrawal
    new = (await client.post(CONSENT, json={"agree": True}, headers=me.headers())).json()
    assert new["consented"] and new["summaries_consented"] and new["withdrawn_at"] is None
    assert new["consented_at"] > before["consented_at"]
    assert (await post(client, me, REVIEW)).status_code == 200


async def test_withdrawing_without_ever_agreeing_is_allowed_and_works_while_ai_is_off(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, storage: MemoryStorage, ai: AiEnv
) -> None:
    me = await ready(client, owner_engine, storage, consent=False)
    ai.set(ai_enabled=False)
    r = await client.post(WITHDRAW, headers=me.headers())
    assert r.status_code == 200 and r.json()["withdrawn_at"] is not None
    assert r.json()["consented"] is False and r.json()["available"] is False


async def test_withdrawing_stops_ai_summaries_at_once_and_deletes_the_cached_ones(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, ai: AiEnv
) -> None:
    boss = await make_actor(owner_engine, "employer")
    rival = await make_actor(owner_engine, "employer")
    job, rival_job = await make_job(client, boss), await make_job(client, rival)
    gone, kept = await candidate(owner_engine), await candidate(owner_engine)
    await agree(client, gone)
    await agree(client, kept)
    for who, j in ((boss, job), (rival, rival_job)):
        for cand in (gone, kept):
            r = await send(client, who, summary_url(cand.user_id), {"job_id": j})
            assert r.json()["ai_summary_available"] is True
    assert await cache_rows(owner_engine, gone) == 2 and await cache_rows(owner_engine) == 4
    sent = len(ai.mock.requests)

    assert (await client.post(WITHDRAW, headers=gone.headers())).status_code == 200
    assert await cache_rows(owner_engine, gone) == 0  # deleted, for every employer
    assert await cache_rows(owner_engine, kept) == 2  # other seekers are untouched

    for who, j in ((boss, job), (rival, rival_job)):
        r = (await send(client, who, summary_url(gone.user_id), {"job_id": j})).json()
        assert r["ai_summary_available"] is False and r["summary"] is None
        assert r["unavailable_reason"] == "candidate_has_not_agreed" and r["cached"] is False
        assert r["why"]["strengths"]  # the rule-based explanation is still returned
    assert len(ai.mock.requests) == sent  # nothing was sent to the AI
    assert await cache_rows(owner_engine, gone) == 0
    assert (await send(client, boss, summary_url(kept.user_id), {"job_id": job})).json()["cached"]

    # agreeing again makes a fresh summary, and the cache fills again
    await agree(client, gone)
    r = (await send(client, boss, summary_url(gone.user_id), {"job_id": job})).json()
    assert r["ai_summary_available"] is True and r["cached"] is False
    assert await cache_rows(owner_engine, gone) == 1


class WithdrawsDuringTheCall(AiProvider):
    """Stands in for a slow provider: the seeker withdraws while the employer's request runs."""

    def __init__(self, ai: AiEnv, engine: AsyncEngine, seeker: Actor) -> None:
        self.ai, self.engine, self.seeker = ai, engine, seeker

    async def complete(self, request: AiRequest) -> AiResponse:
        async with self.engine.begin() as conn:
            await conn.execute(
                text(
                    "UPDATE seeker_profiles SET ai_consent_at = NULL, ai_consent_version = NULL, "
                    "ai_consent_withdrawn_at = now() WHERE user_id = :u"
                ),
                {"u": self.seeker.user_id},
            )
            await conn.execute(
                text("DELETE FROM ai_summary_cache WHERE seeker_id = :u"),
                {"u": self.seeker.user_id},
            )
        return await self.ai.mock.complete(request)


async def test_a_summary_finished_after_the_withdrawal_is_not_stored(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, ai: AiEnv
) -> None:
    boss = await make_actor(owner_engine, "employer")
    job = await make_job(client, boss)
    cand = await candidate(owner_engine)
    await agree(client, cand)
    ai.use(WithdrawsDuringTheCall(ai, owner_engine, cand))
    r = await send(client, boss, summary_url(cand.user_id), {"job_id": job})
    assert r.status_code == 200, r.text
    assert await cache_rows(owner_engine, cand) == 0  # nothing about this seeker is kept


async def test_withdraw_is_for_seekers_only(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, ai: AiEnv
) -> None:
    for role in ("employer", "admin"):
        who = await make_actor(owner_engine, role)
        assert (await client.post(WITHDRAW, headers=who.headers())).status_code == 403, role
    assert (await client.post(WITHDRAW)).status_code in (401, 403)


async def test_no_cv_text_or_model_output_is_kept_in_the_database_beyond_the_summary_cache(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, storage: MemoryStorage, ai: AiEnv
) -> None:
    me = await ready(client, owner_engine, storage)
    for path, body in ((REVIEW, None), (REWRITE, None), (CREATE, DETAILS)):
        assert (await post(client, me, path, body)).status_code == 200
    async with owner_engine.connect() as conn:
        tables = (
            await conn.execute(
                text(
                    "SELECT table_name, column_name FROM information_schema.columns "
                    "WHERE table_schema = 'public' AND table_name LIKE 'ai\\_%'"
                )
            )
        ).all()
    assert {t for t, _ in tables} == {"ai_usage", "ai_summary_cache"}
    usage_columns = {c for t, c in tables if t == "ai_usage"}
    assert usage_columns == {
        "id",
        "user_id",
        "feature",
        "model",
        "input_tokens",
        "output_tokens",
        "cost_usd",
        "prompt_version",
        "status",
        "attempts",
        "error_code",
        "created_at",
        "user_role",
    }  # fmt: skip: numbers and codes only, no text field
    text_marks = ("Jane", "Peter", "Kenya Bus", "Naivas", "Defensive driving")
    async with owner_engine.connect() as conn:
        dump = str((await conn.execute(text("SELECT * FROM ai_usage"))).all())
    assert not any(mark in dump for mark in text_marks)


async def test_a_rejected_answer_is_logged_without_quoting_the_model(
    client: httpx.AsyncClient,
    owner_engine: AsyncEngine,
    storage: MemoryStorage,
    ai: AiEnv,
    caplog: pytest.LogCaptureFixture,
) -> None:
    me = await ready(client, owner_engine, storage)
    ai.use(ScriptedProvider(good_cv(summary="Led a team of 77 at Zebra Holdings.")))
    with caplog.at_level("WARNING"):
        r = await post(client, me, REWRITE)
    assert r.status_code == 502
    logged = " ".join(f"{rec.getMessage()} {getattr(rec, 'ctx', '')}" for rec in caplog.records)
    assert "ai output rejected" in logged and "facts not in the input" in logged
    assert "77" not in logged and "Zebra" not in logged
