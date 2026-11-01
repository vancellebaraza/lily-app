"""Alembic environment. Runs as lily_migrator, the only login that owns the tables."""

import asyncio
import os

from sqlalchemy.ext.asyncio import create_async_engine

from alembic import context
from app.config import get_settings

url = os.environ.get("MIGRATOR_DATABASE_URL") or get_settings().migrator_database_url


def _run(connection) -> None:  # type: ignore[no-untyped-def]
    context.configure(connection=connection, target_metadata=None)
    with context.begin_transaction():
        context.run_migrations()


async def _run_online() -> None:
    engine = create_async_engine(url)
    async with engine.connect() as conn:
        await conn.run_sync(_run)
    await engine.dispose()


if context.is_offline_mode():
    raise SystemExit("Offline mode is not supported; run against a database.")
asyncio.run(_run_online())
