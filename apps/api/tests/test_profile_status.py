"""A seeker profile is searchable (status approved) at or above the completeness threshold."""

import subprocess
import sys
from typing import Any

import httpx
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from app.integrations.storage import get_storage
from app.integrations.storage.mock import MemoryStorage
from app.schemas.cv import PDF
from tests.actors import Actor, make_actor
from tests.conftest import API_DIR
from tests.search_helpers import set_setting
from tests.test_cv import confirm, upload

PROFILE = "/api/seekers/me"

# headline 10 + summary 15 + location 10 + salary 5 + skills 20 = 60
SIXTY: dict[str, Any] = {
    "headline": "Dev",
    "summary": "Builds things.",
    "location": "Nairobi",
    "expected_salary": 100000,
    "availability": "now",
    "skills": [{"name": "python", "years": 3}],
    "experience": [],
    "education": [],
}
# the same without the salary: 55
FIFTY_FIVE = {**SIXTY, "expected_salary": None}
EMPTY: dict[str, Any] = {
    "headline": "", "summary": "", "location": "", "expected_salary": None,
    "availability": "now", "skills": [], "experience": [], "education": [],
}  # fmt: skip


async def status_of(engine: AsyncEngine, who: Actor) -> str:
    async with engine.connect() as conn:
        return str(
            (
                await conn.execute(
                    text("SELECT status FROM seeker_profiles WHERE user_id = :u"),
                    {"u": who.user_id},
                )
            ).scalar_one()
        )


async def force_status(engine: AsyncEngine, who: Actor, status: str) -> None:
    async with engine.begin() as conn:
        await conn.execute(
            text("UPDATE seeker_profiles SET status = :s WHERE user_id = :u"),
            {"s": status, "u": who.user_id},
        )


async def save(client: httpx.AsyncClient, who: Actor, body: dict[str, Any]) -> httpx.Response:
    r = await client.put(PROFILE, json=body, headers=who.headers())
    assert r.status_code == 200, r.text
    return r


async def test_threshold_setting_exists_with_default_60(owner_engine: AsyncEngine) -> None:
    async with owner_engine.connect() as conn:
        value = (
            await conn.execute(
                text("SELECT value FROM settings WHERE key = 'searchable_min_completeness'")
            )
        ).scalar_one()
    assert value == 60


async def test_new_profile_is_a_draft(owner_engine: AsyncEngine) -> None:
    assert await status_of(owner_engine, await make_actor(owner_engine, "seeker")) == "draft"


async def test_draft_becomes_approved_at_the_threshold(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await make_actor(owner_engine, "seeker")
    assert (await save(client, me, FIFTY_FIVE)).json()["completeness"] == 55
    assert await status_of(owner_engine, me) == "draft"  # just below
    assert (await save(client, me, SIXTY)).json()["completeness"] == 60
    assert await status_of(owner_engine, me) == "approved"  # exactly at


async def test_approved_drops_back_to_draft_below_the_threshold(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await make_actor(owner_engine, "seeker")
    await save(client, me, SIXTY)
    assert await status_of(owner_engine, me) == "approved"
    await save(client, me, EMPTY)
    assert await status_of(owner_engine, me) == "draft"


async def test_hidden_is_never_changed_by_a_save(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await make_actor(owner_engine, "seeker")
    await force_status(owner_engine, me, "hidden")
    await save(client, me, SIXTY)  # high completeness: stays hidden
    assert await status_of(owner_engine, me) == "hidden"
    await save(client, me, EMPTY)  # low completeness: stays hidden
    assert await status_of(owner_engine, me) == "hidden"


async def test_cv_confirm_and_delete_change_the_status(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    store = get_storage()
    assert isinstance(store, MemoryStorage)
    store.objects.clear()
    me = await make_actor(owner_engine, "seeker")
    await save(client, me, FIFTY_FIVE)
    assert await status_of(owner_engine, me) == "draft"
    await upload(client, store, me, content_type=PDF)
    r = await confirm(client, me)
    assert r.status_code == 200 and r.json()["completeness"] == 65
    assert await status_of(owner_engine, me) == "approved"  # the CV pushed it over
    assert (await client.delete("/api/seekers/me/cv", headers=me.headers())).status_code == 204
    assert await status_of(owner_engine, me) == "draft"  # and deleting it pulled it back


async def test_cv_changes_leave_a_hidden_profile_hidden(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    store = get_storage()
    assert isinstance(store, MemoryStorage)
    me = await make_actor(owner_engine, "seeker")
    await save(client, me, SIXTY)
    await force_status(owner_engine, me, "hidden")
    await upload(client, store, me, content_type=PDF)
    await confirm(client, me)
    await client.delete("/api/seekers/me/cv", headers=me.headers())
    assert await status_of(owner_engine, me) == "hidden"


async def test_the_threshold_comes_from_settings(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await make_actor(owner_engine, "seeker")
    await set_setting(owner_engine, "searchable_min_completeness", 50)
    try:
        await save(client, me, FIFTY_FIVE)
        assert await status_of(owner_engine, me) == "approved"
        await set_setting(owner_engine, "searchable_min_completeness", 90)
        await save(client, me, FIFTY_FIVE)
        assert await status_of(owner_engine, me) == "draft"
    finally:
        await set_setting(owner_engine, "searchable_min_completeness", 60)


def alembic(*args: str) -> None:
    subprocess.run(  # noqa: S603
        [sys.executable, "-m", "alembic", *args], cwd=API_DIR, check=True, capture_output=True
    )


async def test_migration_0004_backfills_existing_profiles(owner_engine: AsyncEngine) -> None:
    """Go back to 0003, leave profiles as they were then (all draft), and migrate forward."""
    ids = {}
    for name, completeness, status in (
        ("over", 75, "draft"),
        ("exact", 60, "draft"),
        ("under", 59, "draft"),
        ("hidden", 90, "hidden"),
    ):
        who = await make_actor(owner_engine, "seeker")
        async with owner_engine.begin() as conn:
            await conn.execute(
                text(
                    "UPDATE seeker_profiles SET completeness = :c, status = :s WHERE user_id = :u"
                ),
                {"c": completeness, "s": status, "u": who.user_id},
            )
        ids[name] = who.user_id
    try:
        alembic("downgrade", "0003")
        async with owner_engine.connect() as conn:
            gone = (
                await conn.execute(
                    text("SELECT count(*) FROM settings WHERE key = 'searchable_min_completeness'")
                )
            ).scalar()
        assert gone == 0
        alembic("upgrade", "head")
    finally:
        alembic("upgrade", "head")
    async with owner_engine.connect() as conn:
        found = await conn.execute(text("SELECT user_id, status FROM seeker_profiles"))
        rows = {r[0]: r[1] for r in found}
    assert rows[ids["over"]] == "approved" and rows[ids["exact"]] == "approved"
    assert rows[ids["under"]] == "draft" and rows[ids["hidden"]] == "hidden"
