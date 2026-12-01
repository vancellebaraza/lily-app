import os
import subprocess
import sys
import uuid
from pathlib import Path

# Set before the app is imported: tests use their own database (lily_test), the in-memory
# storage fake, and never read a developer's .env.
TEST_DB = "postgresql+asyncpg://{user}:{pw}@127.0.0.1:5433/lily_test"
os.environ["APP_ENV"] = "test"
os.environ["STORAGE_PROVIDER"] = "memory"
# The mock payment provider finishes only when a test says so (no sleeps, no background task).
os.environ["MOCK_PAYMENT_AUTO_CALLBACK"] = "false"
os.environ["REDIS_URL"] = "redis://127.0.0.1:6380/15"  # a scratch database
os.environ["DATABASE_URL"] = TEST_DB.format(user="lily_app", pw="lily_app_dev")
os.environ["MIGRATOR_DATABASE_URL"] = TEST_DB.format(user="lily_migrator", pw="lily_migrator_dev")

from collections.abc import AsyncIterator, Iterator  # noqa: E402

import httpx  # noqa: E402
import pytest  # noqa: E402
from sqlalchemy.ext.asyncio import AsyncEngine, create_async_engine  # noqa: E402

from app.integrations.ai import get_ai_provider  # noqa: E402
from app.integrations.storage.mock import MemoryStorage  # noqa: E402
from app.main import app  # noqa: E402
from tests.ai_helpers import AiEnv  # noqa: E402

API_DIR = Path(__file__).resolve().parent.parent
KEEP_TABLES = {"settings", "alembic_version"}


@pytest.fixture(scope="session", autouse=True)
def migrated_database() -> None:
    """Rebuild the lily_test schema from the migrations once per test run."""
    for target in (["downgrade", "base"], ["upgrade", "head"]):
        subprocess.run(  # noqa: S603
            [sys.executable, "-m", "alembic", *target],
            cwd=API_DIR,
            check=True,
            capture_output=True,
        )


@pytest.fixture(scope="session")
async def owner_engine() -> AsyncIterator[AsyncEngine]:
    engine = create_async_engine(os.environ["MIGRATOR_DATABASE_URL"])
    yield engine
    await engine.dispose()


@pytest.fixture(scope="session")
async def app_engine() -> AsyncIterator[AsyncEngine]:
    """A connection pool logged in as lily_app, like the running API."""
    engine = create_async_engine(os.environ["DATABASE_URL"])
    yield engine
    await engine.dispose()


@pytest.fixture(autouse=True)
async def clean_tables(owner_engine: AsyncEngine, migrated_database: None) -> None:
    from sqlalchemy import text

    async with owner_engine.begin() as conn:
        rows = await conn.execute(
            text("SELECT tablename FROM pg_tables WHERE schemaname = 'public'")
        )
        names = [r[0] for r in rows if r[0] not in KEEP_TABLES]
        await conn.execute(text(f"TRUNCATE {', '.join(names)} RESTART IDENTITY CASCADE"))


@pytest.fixture
async def client() -> AsyncIterator[httpx.AsyncClient]:
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
        yield c


@pytest.fixture(autouse=True)
async def clean_redis(migrated_database: None) -> None:
    from app.redis_client import get_redis

    await get_redis().flushdb()


@pytest.fixture(autouse=True)
def empty_outbox() -> None:
    from app.integrations.email import get_email
    from app.integrations.email.mock import MockEmail

    sender = get_email()
    assert isinstance(sender, MockEmail)
    sender.outbox.clear()


@pytest.fixture(autouse=True)
def deliver_emails(monkeypatch: pytest.MonkeyPatch) -> None:
    """Instead of queueing an email, run the real job at once, into the mock outbox."""
    import asyncio
    from typing import Any

    from app.jobs.emails import send_email_job

    def run_now(payload: dict[str, Any]) -> None:
        asyncio.run(send_email_job(payload))  # called from a thread, which has no event loop

    monkeypatch.setattr("app.jobs.schedule.enqueue_email", run_now)


@pytest.fixture(autouse=True)
def fresh_payment_provider() -> None:
    from app.integrations.payments import get_payment_provider
    from app.integrations.payments.mock import MockPaymentProvider

    provider = get_payment_provider()
    assert isinstance(provider, MockPaymentProvider)
    provider.pushes.clear()


@pytest.fixture(autouse=True)
def queued_rechecks(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    """Record the 30-second re-checks instead of putting them on the real queue."""
    import uuid

    queued: list[str] = []

    def record(payment_id: uuid.UUID) -> None:
        queued.append(str(payment_id))

    monkeypatch.setattr("app.jobs.schedule.enqueue_recheck", record)
    return queued


@pytest.fixture(autouse=True)
def queued_reconciles(monkeypatch: pytest.MonkeyPatch) -> list[uuid.UUID]:
    """The callback only queues a job. Record those instead of putting them on the real queue;
    tests run them with tests.payment_helpers.run_queued_jobs(), which calls the real job."""
    from tests import payment_helpers

    payment_helpers.QUEUED_RECONCILES.clear()
    monkeypatch.setattr(
        "app.jobs.schedule.enqueue_reconcile", payment_helpers.QUEUED_RECONCILES.append
    )
    return payment_helpers.QUEUED_RECONCILES


@pytest.fixture
def ai(monkeypatch: pytest.MonkeyPatch) -> Iterator[AiEnv]:
    """Settings overrides and provider choice for the AI tests (see tests/ai_helpers.py)."""
    env = AiEnv(monkeypatch)
    yield env
    get_ai_provider.cache_clear()


@pytest.fixture
def storage() -> MemoryStorage:
    from app.integrations.storage import get_storage

    store = get_storage()
    assert isinstance(store, MemoryStorage)
    store.objects.clear()
    return store
