"""Application settings, read from environment variables (and apps/api/.env in development)."""

import ipaddress
import re
from functools import lru_cache
from typing import Literal
from urllib.parse import urlsplit

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

# The shared development bucket. Production must never be pointed at it.
DEV_BUCKET = "lily-dev"

# PLACEHOLDER: the unlock fee is an open decision for the owner (plan.md section 13). This value is
# only a development default; production refuses to start unless UNLOCK_FEE_KES is set explicitly.
PLACEHOLDER_UNLOCK_FEE_KES = 500

DEFAULT_TRUSTED_PROXY_CIDRS = "10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,127.0.0.0/8,::1/128"

# Cloudflare's edge ranges, copied 2026-12-06 from https://www.cloudflare.com/ips-v4 and
# https://www.cloudflare.com/ips-v6. Cloudflare changes them rarely; override with CLOUDFLARE_CIDRS.
DEFAULT_CLOUDFLARE_CIDRS = ",".join(
    [
        "173.245.48.0/20",
        "103.21.244.0/22",
        "103.22.200.0/22",
        "103.31.4.0/22",
        "141.101.64.0/18",
        "108.162.192.0/18",
        "190.93.240.0/20",
        "188.114.96.0/20",
        "197.234.240.0/22",
        "198.41.128.0/17",
        "162.158.0.0/15",
        "104.16.0.0/13",
        "104.24.0.0/14",
        "172.64.0.0/13",
        "131.0.72.0/22",
        "2400:cb00::/32",
        "2606:4700::/32",
        "2803:f800::/32",
        "2405:b500::/32",
        "2405:8100::/32",
        "2a06:98c0::/29",
        "2c0f:f248::/32",
    ]
)


def parse_cidrs(
    value: str, name: str = "TRUSTED_PROXY_CIDRS"
) -> tuple[ipaddress.IPv4Network | ipaddress.IPv6Network, ...]:
    """Comma-separated IPs or CIDRs. Raises ValueError naming the setting and the bad entry."""
    networks = []
    for item in (part.strip() for part in value.split(",")):
        if not item:
            continue
        try:
            networks.append(ipaddress.ip_network(item, strict=False))
        except ValueError:
            raise ValueError(f"{name}: {item!r} is not an IP or CIDR") from None
    return tuple(networks)


class Settings(BaseSettings):
    # hide_input_in_errors: a refused start must never print keys or secrets.
    # env_ignore_empty: a variable passed through empty (docker compose does that for unset ones)
    # counts as not set, so defaults apply and "must be set explicitly" checks still work.
    model_config = SettingsConfigDict(
        env_file=".env", env_ignore_empty=True, extra="ignore", hide_input_in_errors=True
    )

    # staging is a public test server: every production safety rule applies, except that it may
    # use mock payments, the Daraja sandbox and the mock AI provider. It never reaches real money.
    app_env: Literal["development", "test", "staging", "production"] = "development"
    log_level: str = "INFO"
    api_port: int = 8010

    # Runtime login (lily_app) and the migrations-only login (lily_migrator).
    database_url: str = "postgresql+asyncpg://lily_app:lily_app_dev@127.0.0.1:5433/lily"
    migrator_database_url: str = (
        "postgresql+asyncpg://lily_migrator:lily_migrator_dev@127.0.0.1:5433/lily"
    )
    redis_url: str = "redis://127.0.0.1:6380/0"

    # Origins allowed for CORS and the chat WebSocket.
    cors_origins: list[str] = Field(
        default_factory=lambda: ["http://localhost:3000", "http://localhost:3010"]
    )

    # Cloudflare R2 (S3 compatible). Values come from the environment only.
    r2_account_id: str = ""
    r2_access_key_id: str = ""
    r2_secret_access_key: str = ""
    r2_bucket: str = DEV_BUCKET
    storage_provider: Literal["r2", "memory"] = "r2"

    # --- Email. mock sends nothing; resend is the real provider. ---
    email_provider: Literal["mock", "resend"] = "mock"
    resend_api_key: str = ""
    email_from: str = ""  # for example: Aptitude-Talent <no-reply@your-domain>
    email_reply_to: str = ""
    logo_url: str = ""  # a public PNG or JPG shown at the top of emails; empty shows the name

    payments_provider: Literal["mock", "mpesa"] = "mock"
    payment_callback_secret: str = "dev-callback-secret"  # noqa: S105
    # --- M-Pesa Daraja (PAYMENTS_PROVIDER=mpesa). From the environment only; never logged. ---
    daraja_env: Literal["", "sandbox", "production"] = ""  # picks the Safaricom base URL
    daraja_consumer_key: str = ""
    daraja_consumer_secret: str = ""
    daraja_shortcode: str = ""  # the Till number, or the Paybill number
    daraja_passkey: str = ""
    # Full public HTTPS address ending in /api/payments/callback/<PAYMENT_CALLBACK_SECRET>.
    daraja_callback_url: str = ""
    daraja_mode: Literal["", "till", "paybill"] = ""
    # Only if Safaricom gives a Till a separate head-office (store) number: it signs the password.
    daraja_head_office_shortcode: str = ""
    # What an employer pays to unlock one candidate, whole KES. Placeholder default (see above).
    unlock_fee_kes: int = Field(default=PLACEHOLDER_UNLOCK_FEE_KES, ge=1, le=150_000)
    # Mock provider only: finish a push about 3 seconds after it starts, through the real
    # callback handler. Tests turn this off and complete requests with a hook instead.
    mock_payment_auto_callback: bool = True
    mock_payment_delay_seconds: float = 3.0

    # --- AI helper (CV review, rewrite, create) ---
    # Off switch for every AI feature. In production AI_ENABLED=false runs without a key.
    ai_enabled: bool = True
    ai_provider: Literal["mock", "anthropic"] = "mock"
    anthropic_api_key: str = ""
    ai_model_small: str = "claude-haiku-5-5"  # cheap tier: reviews
    ai_model_mid: str = "claude-sonnet-5-5"  # better writing: rewrite and create
    ai_timeout_seconds: float = Field(default=60.0, gt=0, le=300)
    # Spend cap for ALL users together, per calendar month (UTC), in US dollars. When the month's
    # estimated cost reaches it, every AI feature answers 503 until the month changes.
    ai_monthly_budget_usd: float = Field(default=50.0, ge=0)
    # Per seeker, per calendar month. A request that fails on our side never counts.
    ai_limit_cv_review_per_month: int = Field(default=10, ge=0)
    ai_limit_cv_rewrite_per_month: int = Field(default=5, ge=0)
    ai_limit_cv_create_per_month: int = Field(default=5, ge=0)
    # Employers (approved) per month, and admins per month (generous: it speeds up approvals).
    ai_limit_job_draft_per_month: int = Field(default=20, ge=0)
    ai_limit_candidate_summary_per_month: int = Field(default=100, ge=0)
    ai_limit_admin_employer_summary_per_month: int = Field(default=500, ge=0)
    # US dollars per million tokens. PLACEHOLDERS for development: prices change, so production
    # refuses to start with the real provider unless all four are set explicitly. Check them
    # against the provider's current price list before relying on the budget cap.
    ai_price_small_input_per_mtok: float = Field(default=1.0, ge=0)
    ai_price_small_output_per_mtok: float = Field(default=5.0, ge=0)
    ai_price_mid_input_per_mtok: float = Field(default=3.0, ge=0)
    ai_price_mid_output_per_mtok: float = Field(default=15.0, ge=0)

    # Proxies whose forwarded headers (X-Forwarded-For, CF-Connecting-IP) are believed when they
    # are the direct peer. Comma-separated IPs or CIDRs. Default: loopback and the private ranges
    # Docker uses, where Coolify's Traefik sits. See docs/deploy-api.md, "The visitor's IP".
    trusted_proxy_cidrs: str = DEFAULT_TRUSTED_PROXY_CIDRS
    # CF-Connecting-IP is believed only when the address Traefik saw is in these ranges.
    cloudflare_cidrs: str = DEFAULT_CLOUDFLARE_CIDRS

    session_ttl_hours: int = 24 * 14
    # The website's address: the links in emails start with it.
    app_base_url: str = "http://localhost:3010"
    # Key for the keyed hash of emails (login lookup) and CSRF tokens.
    secret_key: str = "dev-secret-key-change-me"  # noqa: S105

    @property
    def is_production(self) -> bool:
        """True in production AND staging: every safety switch follows production in both.

        Only the three staging allowances in this file (mock payments, the Daraja sandbox, mock
        AI) check for real production, APP_ENV=production.
        """
        return self.app_env in ("production", "staging")

    @property
    def is_staging(self) -> bool:
        return self.app_env == "staging"

    @property
    def r2_endpoint(self) -> str:
        return f"https://{self.r2_account_id}.r2.cloudflarestorage.com"

    @model_validator(mode="after")
    def _check_trusted_proxies(self) -> "Settings":
        parse_cidrs(self.trusted_proxy_cidrs)  # a typo refuses to start instead of trusting less
        parse_cidrs(self.cloudflare_cidrs, "CLOUDFLARE_CIDRS")
        return self

    @model_validator(mode="after")
    def _check_daraja(self) -> "Settings":
        if self.payments_provider != "mpesa":
            return self
        problems = daraja_problems(self)
        if self.app_env == "production" and self.daraja_env == "sandbox":
            problems.append("DARAJA_ENV=sandbox is not allowed when APP_ENV=production")
        if problems:
            raise ValueError("M-Pesa is not set up: " + "; ".join(problems))
        return self

    @model_validator(mode="after")
    def _refuse_real_money_in_staging(self) -> "Settings":
        """Staging never reaches real money, whichever payments provider is on."""
        if not self.is_staging:
            return self
        if self.daraja_env == "production":
            raise ValueError("DARAJA_ENV=production is not allowed when APP_ENV=staging")
        if self.payments_provider == "mpesa" and self.daraja_env != "sandbox":
            raise ValueError(
                "APP_ENV=staging with PAYMENTS_PROVIDER=mpesa needs DARAJA_ENV=sandbox"
            )
        return self

    @model_validator(mode="after")
    def _refuse_unsafe_production(self) -> "Settings":
        """Production and staging. Messages name the environment: "production" or "staging"."""
        if not self.is_production:
            return self
        env = self.app_env
        if self.payments_provider == "mock" and env == "production":
            raise ValueError("PAYMENTS_PROVIDER=mock is not allowed when APP_ENV=production")
        if self.storage_provider != "r2":
            raise ValueError(f"{env} must use STORAGE_PROVIDER=r2")
        if not self.r2_bucket or self.r2_bucket == DEV_BUCKET or "dev" in self.r2_bucket:
            raise ValueError(f"{env} cannot use the development bucket; set R2_BUCKET")
        if self.payment_callback_secret == "dev-callback-secret":  # noqa: S105
            raise ValueError(f"set PAYMENT_CALLBACK_SECRET in {env}")
        if "unlock_fee_kes" not in self.model_fields_set:
            raise ValueError(f"set UNLOCK_FEE_KES explicitly in {env} (the fee is not decided)")
        if self.secret_key == "dev-secret-key-change-me" or len(self.secret_key) < 32:  # noqa: S105
            raise ValueError(f"set SECRET_KEY (32+ characters) in {env}")
        if self.email_provider == "resend":
            if not self.resend_api_key.strip() or "@" not in self.email_from:
                raise ValueError(
                    "EMAIL_PROVIDER=resend needs RESEND_API_KEY and EMAIL_FROM (a sender address)"
                )
            if "app_base_url" not in self.model_fields_set:
                raise ValueError(f"set APP_BASE_URL in {env}: email links start with it")
        # Staging may use the mock AI provider; with the real one it needs the key and prices.
        if self.ai_enabled and not (env == "staging" and self.ai_provider == "mock"):
            if self.ai_provider != "anthropic":
                raise ValueError(
                    f"{env} needs AI_PROVIDER=anthropic (or AI_ENABLED=false to run without AI)"
                )
            if not self.anthropic_api_key:
                raise ValueError(f"set ANTHROPIC_API_KEY in {env} (or AI_ENABLED=false)")
            prices = (
                "ai_price_small_input_per_mtok",
                "ai_price_small_output_per_mtok",
                "ai_price_mid_input_per_mtok",
                "ai_price_mid_output_per_mtok",
            )
            if any(name not in self.model_fields_set for name in prices):
                raise ValueError(f"set the four AI_PRICE_*_PER_MTOK values in {env}")
        return self


def daraja_problems(s: Settings) -> list[str]:
    """What is wrong with the Daraja settings. Names variables only, never their values."""
    required = (
        "daraja_env",
        "daraja_consumer_key",
        "daraja_consumer_secret",
        "daraja_shortcode",
        "daraja_passkey",
        "daraja_callback_url",
        "daraja_mode",
    )
    problems = [f"set {n.upper()}" for n in required if not str(getattr(s, n)).strip()]
    for name in ("daraja_shortcode", "daraja_head_office_shortcode"):
        value = getattr(s, name)
        if value and not re.fullmatch(r"[0-9]{5,7}", value):
            problems.append(f"{name.upper()} must be 5 to 7 digits")
    secret = s.payment_callback_secret
    if not re.fullmatch(r"[A-Za-z0-9_-]{32,}", secret):
        problems.append("PAYMENT_CALLBACK_SECRET must be 32+ random letters, digits, - or _")
    if s.daraja_callback_url.strip():
        try:
            url = urlsplit(s.daraja_callback_url)
            https = url.scheme == "https" and bool(url.hostname)
        except ValueError:
            url, https = urlsplit(""), False
        if not https:
            problems.append("DARAJA_CALLBACK_URL must be an HTTPS address")
        elif url.query or url.fragment or not url.path.endswith(f"/api/payments/callback/{secret}"):
            problems.append(
                "DARAJA_CALLBACK_URL must end in /api/payments/callback/<PAYMENT_CALLBACK_SECRET>"
            )
    return problems


@lru_cache
def get_settings() -> Settings:
    return Settings()
