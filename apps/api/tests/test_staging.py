"""APP_ENV=staging: production's safety rules, with mock payments, the Daraja sandbox and mock AI
allowed, and never real money."""

import re
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi import Response
from pydantic import ValidationError

from app.api import auth as auth_routes
from app.config import Settings
from app.email_templates import render
from app.integrations.email import mock as mock_email
from app.integrations.email.base import EmailMessage, EmailSender
from app.jobs import emails as email_jobs
from scripts import check_r2, seed_dev
from tests.test_config import AI_PROD, PROD

API_DIR = Path(__file__).resolve().parent.parent

STAGING: dict[str, Any] = {**PROD, "app_env": "staging", "daraja_env": "sandbox"}
BASE = {"production": PROD, "staging": STAGING}


def make(env: str, **over: object) -> Settings:
    return Settings(_env_file=None, **{**BASE[env], **over})


# --- what staging allows and refuses -----------------------------------------------------------


def test_good_staging_settings_load() -> None:
    s = make("staging")
    assert s.is_staging and s.is_production and s.daraja_env == "sandbox"


def test_staging_accepts_mock_payments() -> None:
    assert make("staging", payments_provider="mock").payments_provider == "mock"
    # With mock payments the Daraja values may be left out entirely.
    assert make("staging", payments_provider="mock", daraja_env="").daraja_env == ""


def test_staging_accepts_the_daraja_sandbox_with_mpesa() -> None:
    assert make("staging", payments_provider="mpesa").daraja_env == "sandbox"


def test_staging_accepts_mock_ai() -> None:
    s = make("staging", ai_enabled=True, ai_provider="mock")
    assert s.ai_enabled and s.ai_provider == "mock"


@pytest.mark.parametrize("provider", ["mock", "mpesa"])
def test_staging_refuses_daraja_production(provider: str) -> None:
    with pytest.raises(ValidationError, match="DARAJA_ENV=production is not allowed"):
        make("staging", payments_provider=provider, daraja_env="production")


def test_staging_refuses_mpesa_without_the_sandbox() -> None:
    with pytest.raises(ValidationError, match="DARAJA_ENV"):
        make("staging", payments_provider="mpesa", daraja_env="")


def test_production_still_refuses_mock_payments() -> None:
    with pytest.raises(ValidationError, match="PAYMENTS_PROVIDER=mock is not allowed"):
        make("production", payments_provider="mock")


def test_production_still_refuses_the_daraja_sandbox() -> None:
    with pytest.raises(ValidationError, match="DARAJA_ENV=sandbox is not allowed"):
        make("production", daraja_env="sandbox")


def test_production_still_refuses_mock_ai() -> None:
    with pytest.raises(ValidationError, match="AI_PROVIDER=anthropic"):
        make("production", **{**AI_PROD, "ai_provider": "mock"})


# --- every production check also applies in staging ---------------------------------------------

NO_PRICE = {k: v for k, v in AI_PROD.items() if k != "ai_price_small_input_per_mtok"}
RESEND = {
    "email_provider": "resend",
    "resend_api_key": "re_test",
    "email_from": "Aptitude-Talent <no-reply@example.com>",
    "app_base_url": "https://app.example.com",
}
UNSAFE: list[tuple[dict[str, Any], str]] = [
    ({"storage_provider": "memory"}, "STORAGE_PROVIDER=r2"),
    ({"r2_bucket": "lily-dev"}, "development bucket"),
    ({"r2_bucket": "lily-dev-2"}, "development bucket"),
    ({"r2_bucket": ""}, "development bucket"),
    ({"secret_key": "short"}, "SECRET_KEY"),
    ({"secret_key": "dev-secret-key-change-me"}, "SECRET_KEY"),
    (
        {"resend_api_key": "", **{k: v for k, v in RESEND.items() if k != "resend_api_key"}},
        "RESEND",
    ),
    ({**RESEND, "email_from": "no address"}, "EMAIL_FROM"),
    ({k: v for k, v in RESEND.items() if k != "app_base_url"}, "APP_BASE_URL"),
    ({**AI_PROD, "anthropic_api_key": ""}, "ANTHROPIC_API_KEY"),
    (NO_PRICE, "AI_PRICE"),
]


@pytest.mark.parametrize("env", ["production", "staging"])
@pytest.mark.parametrize(("change", "message"), UNSAFE)
def test_each_production_check_refuses_in_both(
    env: str, change: dict[str, Any], message: str
) -> None:
    with pytest.raises(ValidationError, match=message):
        make(env, **change)


@pytest.mark.parametrize("env", ["production", "staging"])
def test_the_fee_must_be_set_explicitly_in_both(env: str) -> None:
    fee_less = {k: v for k, v in BASE[env].items() if k != "unlock_fee_kes"}
    with pytest.raises(ValidationError, match="UNLOCK_FEE_KES"):
        Settings(_env_file=None, **fee_less)


@pytest.mark.parametrize("env", ["production", "staging"])
def test_the_dev_callback_secret_is_refused_in_both(env: str) -> None:
    with pytest.raises(ValidationError, match="PAYMENT_CALLBACK_SECRET"):
        make(env, payment_callback_secret="dev-callback-secret")


def test_staging_refuses_the_dev_callback_secret_even_with_mock_payments() -> None:
    # Without M-Pesa the Daraja checks do not run, so this is the production check itself.
    no_daraja = {k: v for k, v in STAGING.items() if not k.startswith("daraja_")}
    with pytest.raises(ValidationError, match="set PAYMENT_CALLBACK_SECRET in staging"):
        Settings(
            _env_file=None,
            **{
                **no_daraja,
                "payments_provider": "mock",
                "payment_callback_secret": "dev-callback-secret",
            },
        )


def test_staging_with_the_real_ai_provider_needs_the_key_and_prices() -> None:
    assert make("staging", **AI_PROD).ai_provider == "anthropic"
    with pytest.raises(ValidationError, match="ANTHROPIC_API_KEY"):
        make("staging", **{**AI_PROD, "anthropic_api_key": ""})
    with pytest.raises(ValidationError, match="AI_PRICE"):
        make("staging", **NO_PRICE)


# --- the staging marker ------------------------------------------------------------------------


async def test_health_names_the_environment(client: httpx.AsyncClient) -> None:
    for path in ("/healthz", "/api/health"):
        assert (await client.get(path)).json()["environment"] == "test"


async def test_staging_health_says_staging(
    client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    from app.api import health

    monkeypatch.setattr(health, "get_settings", lambda: make("staging"))
    assert (await client.get("/healthz")).json()["environment"] == "staging"


class Recorder(EmailSender):
    def __init__(self) -> None:
        self.sent: list[EmailMessage] = []

    async def send(self, message: EmailMessage) -> None:
        self.sent.append(message)


PAYLOAD: dict[str, Any] = {
    "to": "jane@example.com",
    "template": "reset_password",
    "data": {"token": "t"},
    "key": "k",
}


@pytest.mark.parametrize(("env", "prefixed"), [("staging", True), ("production", False)])
async def test_staging_email_subjects_are_marked(
    env: str, prefixed: bool, monkeypatch: pytest.MonkeyPatch
) -> None:
    recorder = Recorder()
    monkeypatch.setattr(email_jobs, "get_email", lambda: recorder)
    monkeypatch.setattr(email_jobs, "get_settings", lambda: make(env))
    await email_jobs.send_email_job(PAYLOAD)
    plain = render(PAYLOAD["template"], PAYLOAD["data"]).subject
    assert recorder.sent[0].subject == ("[STAGING] " + plain if prefixed else plain)


# --- every place the environment changes behaviour ----------------------------------------------

# Each line in app/ and scripts/ that reads the environment. A new one fails this test until it
# is added here AND covered below, so nothing can quietly run in development mode in staging.
ENV_USES = {
    ("app/config.py", 'return self.app_env in ("production", "staging")'),
    ("app/config.py", 'return self.app_env == "staging"'),
    ("app/config.py", 'if self.app_env == "production" and self.daraja_env == "sandbox":'),
    ("app/config.py", "if not self.is_staging:"),
    ("app/config.py", "if not self.is_production:"),
    ("app/config.py", "env = self.app_env"),
    ("app/api/auth.py", "secure=settings.is_production,"),
    ("app/main.py", "docs_on = not settings.is_production"),
    ("app/api/health.py", "environment=get_settings().app_env,"),
    (
        "app/integrations/email/mock.py",
        "if settings.is_production:  # nothing is kept: it holds one-time links",
    ),
    ("app/integrations/email/mock.py", 'if settings.app_env == "development":'),
    (
        "app/jobs/emails.py",
        "return STAGING_SUBJECT_PREFIX + subject if get_settings().is_staging else subject",
    ),
    ("scripts/check_r2.py", "if s.is_production:  # production and staging"),
    ("scripts/check_r2.py", 'print(f"Refusing to run the check against {s.app_env}.")'),
    ("scripts/seed_dev.py", "if settings.is_production:"),
}


def test_the_list_of_environment_uses_is_complete() -> None:
    found = set()
    for folder in ("app", "scripts"):
        for path in (API_DIR / folder).rglob("*.py"):
            for line in path.read_text(encoding="utf-8").splitlines():
                if re.search(r"\b(is_production|is_staging|app_env)\b", line) and not re.match(
                    r"\s*(def |#|app_env: )", line
                ):
                    found.add((path.relative_to(API_DIR).as_posix(), line.strip()))
    assert found == ENV_USES


def cookie(env: str, monkeypatch: pytest.MonkeyPatch) -> str:
    monkeypatch.setattr(auth_routes, "get_settings", lambda: make(env))
    response = Response()
    auth_routes._set_cookie(response, "token")
    return response.headers["set-cookie"].lower()


def test_auth_cookie_is_secure_in_staging_like_production(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    assert "secure" in cookie("production", monkeypatch)
    assert cookie("staging", monkeypatch) == cookie("production", monkeypatch)


async def mock_outbox(env: str, monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> list[Any]:
    monkeypatch.setattr(mock_email, "get_settings", lambda: make(env))
    monkeypatch.setattr(mock_email, "OUTBOX_DIR", tmp_path / env)
    sender = mock_email.MockEmail()
    await sender.send(EmailMessage("a@example.com", "s", "link token", "<p>link</p>"))
    return [sender.outbox, (tmp_path / env).exists()]


async def test_mock_email_keeps_nothing_in_staging_like_production(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    production = await mock_outbox("production", monkeypatch, tmp_path)
    assert production == [[], False]
    assert await mock_outbox("staging", monkeypatch, tmp_path) == production


@pytest.mark.parametrize("env", ["production", "staging"])
async def test_seed_dev_refuses_staging_like_production(
    env: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(seed_dev, "get_settings", lambda: make(env))
    with pytest.raises(SystemExit, match="Refusing to seed"):
        await seed_dev.main()


@pytest.mark.parametrize("env", ["production", "staging"])
def test_check_r2_refuses_staging_like_production(
    env: str, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setattr(check_r2, "get_settings", lambda: make(env))
    assert check_r2.main() == 2
    assert f"against {env}" in capsys.readouterr().out


@pytest.mark.parametrize(
    ("env", "status"), [("production", 404), ("staging", 404), ("development", 200)]
)
async def test_api_docs_are_off_in_production_and_staging(
    env: str, status: int, monkeypatch: pytest.MonkeyPatch
) -> None:
    from app import main

    settings = make(env) if env != "development" else Settings(_env_file=None, app_env=env)
    monkeypatch.setattr(main, "get_settings", lambda: settings)
    built = main.create_app()
    transport = httpx.ASGITransport(app=built)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
        for path in ("/docs", "/redoc", "/openapi.json"):
            assert (await c.get(path)).status_code == status, path
    assert "/healthz" in built.openapi()["paths"]  # the schema itself is still built
