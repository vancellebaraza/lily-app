"""Redis fixed-window rate limits and login lockout."""

import logging

from fastapi import Request

from app.errors import rate_limited
from app.redis_client import get_redis

log = logging.getLogger(__name__)

LOGIN_FAIL_LIMIT = 5
LOGIN_LOCK_SECONDS = 15 * 60


def client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


async def hit(key: str, limit: int, window_seconds: int) -> None:
    """Count one attempt; raise rate_limited when the window's limit is passed.

    If Redis is unreachable we let the request through and log it, so an outage does not
    lock every user out.
    """
    try:
        redis = get_redis()
        redis_key = f"rl:{key}"
        count = int(await redis.incr(redis_key))
        if count == 1:
            await redis.expire(redis_key, window_seconds)
        ttl = int(await redis.ttl(redis_key)) if count > limit else 0
    except Exception as exc:
        log.warning("rate limiter unavailable", extra={"ctx": {"type": type(exc).__name__}})
        return
    if count > limit:
        raise rate_limited(max(ttl, 1))


async def is_locked(email_hash: str) -> int:
    """Seconds left on a login lockout for this account, or 0."""
    try:
        ttl = await get_redis().ttl(f"lock:login:{email_hash}")
    except Exception:
        return 0
    return max(int(ttl), 0)


async def record_login_failure(email_hash: str) -> None:
    try:
        redis = get_redis()
        key = f"fail:login:{email_hash}"
        count = int(await redis.incr(key))
        if count == 1:
            await redis.expire(key, LOGIN_LOCK_SECONDS)
        if count >= LOGIN_FAIL_LIMIT:
            await redis.set(f"lock:login:{email_hash}", "1", ex=LOGIN_LOCK_SECONDS)
            await redis.delete(key)
    except Exception:
        log.warning("could not record login failure")


async def clear_lockout(email_hash: str) -> None:
    """Remove both the failure counter and any active lockout for this account."""
    try:
        await get_redis().delete(f"fail:login:{email_hash}", f"lock:login:{email_hash}")
    except Exception:
        log.warning("could not clear login lockout")


async def clear_login_failures(email_hash: str) -> None:
    try:
        await get_redis().delete(f"fail:login:{email_hash}")
    except Exception:
        log.warning("could not clear login failures")
