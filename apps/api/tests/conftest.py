import os

# Set before the app is imported so tests never read a developer's .env or call R2.
os.environ["APP_ENV"] = "test"
os.environ["STORAGE_PROVIDER"] = "memory"

from collections.abc import AsyncIterator  # noqa: E402

import httpx  # noqa: E402
import pytest  # noqa: E402

from app.main import app  # noqa: E402


@pytest.fixture
async def client() -> AsyncIterator[httpx.AsyncClient]:
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
        yield c
