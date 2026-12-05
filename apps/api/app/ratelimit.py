"""Redis fixed-window rate limits and login lockout."""

import ipaddress
import logging
from functools import lru_cache

from fastapi import Request

from app.config import get_settings, parse_cidrs
from app.errors import rate_limited
from app.redis_client import get_redis

log = logging.getLogger(__name__)

LOGIN_FAIL_LIMIT = 5
LOGIN_LOCK_SECONDS = 15 * 60


Network = ipaddress.IPv4Network | ipaddress.IPv6Network


@lru_cache(maxsize=4)
def _networks(value: str) -> tuple[Network, ...]:
    return parse_cidrs(value)


def _valid_ip(value: str) -> str | None:
    """The address in canonical form (so IPv6 spellings share one bucket), or None."""
    try:
        return str(ipaddress.ip_address(value.strip()))
    except ValueError:
        return None


def _is_trusted(ip: str, networks: tuple[Network, ...]) -> bool:
    address = ipaddress.ip_address(ip)
    return any(address in net for net in networks)


def client_ip(request: Request) -> str:
    """The visitor's IP, for per-IP rate limits.

    Forwarded headers are believed only when the direct peer is in TRUSTED_PROXY_CIDRS, so a
    visitor who reaches the API directly cannot pick their own bucket. From a trusted peer:
    CF-Connecting-IP, but only when the address Traefik saw (the rightmost X-Forwarded-For hop;
    Traefik drops a client's own X-Forwarded-For) is a Cloudflare edge. Otherwise the first
    untrusted X-Forwarded-For entry from the right. Anything unusable falls back to the peer.
    """
    peer = request.client.host if request.client else None
    peer_ip = _valid_ip(peer) if peer else None
    if peer_ip is None:
        return peer or "unknown"
    settings = get_settings()
    networks = _networks(settings.trusted_proxy_cidrs)
    if not _is_trusted(peer_ip, networks):
        return peer_ip

    hops = ",".join(request.headers.getlist("x-forwarded-for")).split(",")
    seen_by_proxy = _valid_ip(hops[-1])
    if seen_by_proxy is not None and _is_trusted(
        seen_by_proxy, _networks(settings.cloudflare_cidrs)
    ):
        cf_ip = _valid_ip(request.headers.get("cf-connecting-ip", ""))
        if cf_ip is not None:
            return cf_ip

    for hop in reversed(hops):
        hop_ip = _valid_ip(hop)
        if hop_ip is None:
            return peer_ip  # a malformed hop: nothing to its left can be trusted
        if not _is_trusted(hop_ip, networks):
            return hop_ip
    return peer_ip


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
