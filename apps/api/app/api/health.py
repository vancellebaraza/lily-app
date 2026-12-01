import asyncio
import logging
from typing import Literal

from fastapi import Depends
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy import text

from app.access import public
from app.db import get_engine
from app.redis_client import get_redis
from app.route_check import LilyRouter

log = logging.getLogger(__name__)
router = LilyRouter()  # under /api
root_router = LilyRouter()  # no prefix: /healthz, for the container healthcheck

CHECK_TIMEOUT_SECONDS = 3.0  # a hung dependency must answer "down", not hang the check


class HealthOut(BaseModel):
    status: Literal["ok", "degraded"]
    database: Literal["ok", "down"]
    redis: Literal["ok", "down"]


async def _database_ok() -> bool:
    try:
        async with asyncio.timeout(CHECK_TIMEOUT_SECONDS):
            async with get_engine().connect() as conn:
                await conn.execute(text("SELECT 1"))
        return True
    except Exception:
        log.warning("health: database check failed")
        return False


async def _redis_ok() -> bool:
    try:
        async with asyncio.timeout(CHECK_TIMEOUT_SECONDS):
            return bool(await get_redis().ping())
    except Exception:
        log.warning("health: redis check failed")
        return False


@root_router.get("/healthz", response_model=HealthOut, dependencies=[Depends(public)])
@router.get("/health", response_model=HealthOut, dependencies=[Depends(public)])
async def health() -> JSONResponse:
    db_ok, redis_ok = await asyncio.gather(_database_ok(), _redis_ok())
    body = HealthOut(
        status="ok" if db_ok and redis_ok else "degraded",
        database="ok" if db_ok else "down",
        redis="ok" if redis_ok else "down",
    )
    return JSONResponse(body.model_dump(), 200 if body.status == "ok" else 503)
