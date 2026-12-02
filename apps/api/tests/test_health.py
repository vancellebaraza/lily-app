import asyncio

import httpx
import pytest

from app.api import health


async def test_health_reports_database_and_redis(client: httpx.AsyncClient) -> None:
    r = await client.get("/api/health")
    assert r.status_code == 200
    assert r.json() == {"status": "ok", "database": "ok", "redis": "ok", "environment": "test"}


async def test_healthz_reports_database_and_redis(client: httpx.AsyncClient) -> None:
    r = await client.get("/healthz")
    assert r.status_code == 200
    assert r.json() == {"status": "ok", "database": "ok", "redis": "ok", "environment": "test"}


@pytest.mark.parametrize("failure", ["error", "hang"])
async def test_healthz_is_503_when_redis_fails_or_hangs(
    failure: str, client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    class Broken:
        async def ping(self) -> bool:
            if failure == "hang":
                await asyncio.sleep(5)
            raise ConnectionError("no redis")

    monkeypatch.setattr(health, "get_redis", Broken)
    monkeypatch.setattr(health, "CHECK_TIMEOUT_SECONDS", 0.5)
    r = await client.get("/healthz")
    assert r.status_code == 503
    assert r.json() == {"status": "degraded", "database": "ok", "redis": "down", "environment": "test"}


async def test_unknown_route_uses_contract_error_shape(client: httpx.AsyncClient) -> None:
    r = await client.get("/api/nope")
    assert r.status_code == 404
    assert r.json()["error"]["code"] == "not_found"


async def test_cors_allows_both_frontend_origins(client: httpx.AsyncClient) -> None:
    for origin in ("http://localhost:3000", "http://localhost:3010"):
        r = await client.options(
            "/api/health",
            headers={"Origin": origin, "Access-Control-Request-Method": "GET"},
        )
        assert r.headers["access-control-allow-origin"] == origin
    r = await client.options(
        "/api/health",
        headers={"Origin": "http://evil.example", "Access-Control-Request-Method": "GET"},
    )
    assert "access-control-allow-origin" not in r.headers
