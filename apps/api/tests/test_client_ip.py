"""Per-IP rate limits see the visitor's IP behind a trusted proxy, and only behind one."""

from collections.abc import AsyncIterator

import httpx
import pytest
from pydantic import ValidationError
from starlette.requests import Request

from app.config import Settings
from app.main import app
from app.ratelimit import client_ip

PROXY = "172.18.0.2"  # Traefik on a Docker network: inside the default trusted ranges
VISITOR = "198.51.100.7"
OTHER_VISITOR = "198.51.100.8"
STRANGER = "203.0.113.9"  # reaches the API directly, not through the proxy


def request(peer: str | None, *headers: tuple[str, str]) -> Request:
    return Request(
        {
            "type": "http",
            "method": "GET",
            "path": "/",
            "headers": [(k.lower().encode(), v.encode()) for k, v in headers],
            "client": (peer, 40000) if peer is not None else None,
        }
    )


def test_an_untrusted_peer_cannot_choose_its_ip_with_forwarded_headers() -> None:
    spoofed = request(STRANGER, ("X-Forwarded-For", "1.2.3.4"), ("CF-Connecting-IP", "5.6.7.8"))
    assert client_ip(spoofed) == STRANGER


def test_a_trusted_proxy_passes_the_visitor_ip_in_x_forwarded_for() -> None:
    assert client_ip(request(PROXY, ("X-Forwarded-For", VISITOR))) == VISITOR


def test_the_first_untrusted_hop_from_the_right_wins() -> None:
    # The leftmost value is whatever the visitor sent; only what our proxies appended counts.
    chain = f"6.6.6.6, {VISITOR}, 10.0.1.5"
    assert client_ip(request(PROXY, ("X-Forwarded-For", chain))) == VISITOR


def test_repeated_x_forwarded_for_headers_are_read_as_one_list() -> None:
    r = request(PROXY, ("X-Forwarded-For", "6.6.6.6"), ("X-Forwarded-For", VISITOR))
    assert client_ip(r) == VISITOR


CF_EDGE_V4 = "162.158.1.1"  # inside 162.158.0.0/15
CF_EDGE_V6 = "2606:4700:10::6814:1"  # inside 2606:4700::/32


@pytest.mark.parametrize("edge", [CF_EDGE_V4, CF_EDGE_V6])
def test_a_real_cloudflare_request_uses_cf_connecting_ip(edge: str) -> None:
    # Behind Cloudflare, Traefik's X-Forwarded-For entry is a Cloudflare edge, shared by many.
    r = request(PROXY, ("X-Forwarded-For", edge), ("CF-Connecting-IP", "2001:db8::1"))
    assert client_ip(r) == "2001:db8::1"


def test_a_fake_cf_connecting_ip_from_a_non_cloudflare_visitor_is_ignored() -> None:
    # Cloudflare is not in front: the visitor reached Traefik directly and sent the header.
    r = request(PROXY, ("X-Forwarded-For", VISITOR), ("CF-Connecting-IP", "5.6.7.8"))
    assert client_ip(r) == VISITOR


def test_only_the_hop_traefik_saw_decides_cloudflare() -> None:
    # A Cloudflare address further left was written by someone else, not seen by Traefik.
    chain = f"{CF_EDGE_V4}, {VISITOR}"
    r = request(PROXY, ("X-Forwarded-For", chain), ("CF-Connecting-IP", "5.6.7.8"))
    assert client_ip(r) == VISITOR


@pytest.mark.parametrize("xff", [None, "", "garbage", f"{CF_EDGE_V4}, not-an-ip"])
def test_cf_connecting_ip_without_a_usable_hop_falls_back_to_the_peer(xff: str | None) -> None:
    headers = [("CF-Connecting-IP", "5.6.7.8")]
    if xff is not None:
        headers.append(("X-Forwarded-For", xff))
    assert client_ip(request(PROXY, *headers)) == PROXY


def test_a_cloudflare_edge_with_a_bad_cf_header_uses_the_edge() -> None:
    r = request(PROXY, ("X-Forwarded-For", CF_EDGE_V4), ("CF-Connecting-IP", "junk"))
    assert client_ip(r) == CF_EDGE_V4


def test_the_cloudflare_ranges_come_from_the_setting(monkeypatch: pytest.MonkeyPatch) -> None:
    from app import ratelimit

    monkeypatch.setattr(
        ratelimit, "get_settings", lambda: Settings(_env_file=None, cloudflare_cidrs=VISITOR)
    )
    r = request(PROXY, ("X-Forwarded-For", VISITOR), ("CF-Connecting-IP", "5.6.7.8"))
    assert client_ip(r) == "5.6.7.8"
    real = request(PROXY, ("X-Forwarded-For", CF_EDGE_V4), ("CF-Connecting-IP", "5.6.7.8"))
    assert client_ip(real) == CF_EDGE_V4  # the default ranges no longer apply


def test_empty_proxy_settings_mean_the_defaults(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.config import DEFAULT_CLOUDFLARE_CIDRS, DEFAULT_TRUSTED_PROXY_CIDRS

    monkeypatch.setenv("CLOUDFLARE_CIDRS", "")
    monkeypatch.setenv("TRUSTED_PROXY_CIDRS", "")
    settings = Settings(_env_file=None)
    assert settings.cloudflare_cidrs == DEFAULT_CLOUDFLARE_CIDRS
    assert settings.trusted_proxy_cidrs == DEFAULT_TRUSTED_PROXY_CIDRS


def test_a_bad_cloudflare_setting_refuses_to_start() -> None:
    with pytest.raises(ValidationError, match="CLOUDFLARE_CIDRS"):
        Settings(_env_file=None, cloudflare_cidrs="2606:4700::/32, nope")


@pytest.mark.parametrize(
    "headers",
    [
        [("X-Forwarded-For", "not-an-ip")],
        [("X-Forwarded-For", "")],
        [("X-Forwarded-For", f"{VISITOR}, garbage")],  # bad hop nearest us: stop there
        [("X-Forwarded-For", "999.1.1.1")],
        [("CF-Connecting-IP", "<script>")],
        [("CF-Connecting-IP", "1.2.3.4; drop"), ("X-Forwarded-For", "nope")],
        [],
    ],
)
def test_garbage_headers_fall_back_to_the_peer(headers: list[tuple[str, str]]) -> None:
    assert client_ip(request(PROXY, *headers)) == PROXY


def test_a_bad_cloudflare_header_still_allows_a_good_forwarded_one() -> None:
    r = request(PROXY, ("CF-Connecting-IP", "junk"), ("X-Forwarded-For", VISITOR))
    assert client_ip(r) == VISITOR


def test_only_trusted_hops_falls_back_to_the_peer() -> None:
    # Otherwise a visitor could rotate through private addresses to dodge the limit.
    assert client_ip(request(PROXY, ("X-Forwarded-For", "10.9.9.9, 192.168.1.1"))) == PROXY


def test_ipv6_spellings_share_one_bucket() -> None:
    a = client_ip(request(PROXY, ("X-Forwarded-For", "2001:DB8:0:0::1")))
    assert a == client_ip(request(PROXY, ("X-Forwarded-For", "2001:db8::1"))) == "2001:db8::1"


def test_a_missing_or_non_ip_peer_is_left_alone() -> None:
    assert client_ip(request(None, ("X-Forwarded-For", VISITOR))) == "unknown"
    assert client_ip(request("testclient", ("X-Forwarded-For", VISITOR))) == "testclient"


def test_the_trusted_list_comes_from_the_setting(monkeypatch: pytest.MonkeyPatch) -> None:
    from app import ratelimit

    monkeypatch.setattr(
        ratelimit, "get_settings", lambda: Settings(_env_file=None, trusted_proxy_cidrs=STRANGER)
    )
    assert client_ip(request(STRANGER, ("X-Forwarded-For", VISITOR))) == VISITOR
    assert client_ip(request(PROXY, ("X-Forwarded-For", VISITOR))) == PROXY  # no longer trusted


def test_a_bad_trusted_proxy_setting_refuses_to_start() -> None:
    with pytest.raises(ValidationError, match="TRUSTED_PROXY_CIDRS"):
        Settings(_env_file=None, trusted_proxy_cidrs="10.0.0.0/8, 172.16.0.0/40")


# --- through the app, with Redis -------------------------------------------------------


@pytest.fixture
async def via_proxy() -> AsyncIterator[httpx.AsyncClient]:
    transport = httpx.ASGITransport(app=app, client=(PROXY, 40000))
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
        yield c


async def signup(c: httpx.AsyncClient, n: int, ip: str) -> int:
    payload = {
        "email": f"v{n}@example.com",
        "password": "correct horse battery",
        "full_name": "Visitor",
        "phone": "254712345678",
        "role": "seeker",
    }
    r = await c.post("/api/auth/signup", json=payload, headers={"X-Forwarded-For": ip})
    return r.status_code


async def test_two_visitors_behind_one_proxy_get_separate_buckets(
    via_proxy: httpx.AsyncClient,
) -> None:
    first = [await signup(via_proxy, i, VISITOR) for i in range(6)]
    assert first == [201] * 5 + [429]
    # Before the fix both shared the proxy's bucket, so this one was refused too.
    assert await signup(via_proxy, 100, OTHER_VISITOR) == 201


async def test_a_visitor_cannot_escape_the_limit_by_rotating_forwarded_headers() -> None:
    transport = httpx.ASGITransport(app=app, client=(STRANGER, 40000))
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
        codes = [await signup(c, i, f"198.51.100.{i}") for i in range(6)]
    assert codes == [201] * 5 + [429]
