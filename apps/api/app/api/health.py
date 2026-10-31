import logging
from typing import Literal

from fastapi import APIRouter
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy import text

from app.db import get_engine
from app.redis_client import get_redis

log = logging.getLogger(__name__)
router = APIRouter()


class HealthOut(BaseModel):
    status: Literal["ok", "degraded"]
    database: Literal["ok", "down"]
    redis: Literal["ok", "down"]


async def _database_ok() -> bool:
    try:
        async with get_engine().connect() as conn:
            await conn.execute(text("SELECT 1"))
        return True
    except Exception:
        log.warning("health: database check failed")
        return False


async def _redis_ok() -> bool:
    try:
        return bool(await get_redis().ping())
    except Exception:
        log.warning("health: redis check failed")
        return False


@router.get("/health", response_model=HealthOut)
async def health() -> JSONResponse:
    db_ok, redis_ok = await _database_ok(), await _redis_ok()
    body = HealthOut(
        status="ok" if db_ok and redis_ok else "degraded",
        database="ok" if db_ok else "down",
        redis="ok" if redis_ok else "down",
    )
    return JSONResponse(body.model_dump(), 200 if body.status == "ok" else 503)
