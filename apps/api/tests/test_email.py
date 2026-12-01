"""Email: settings, the Resend provider, templates, the worker job and the preview script."""

import json
import logging
from pathlib import Path
from typing import Any

import httpx
import pytest
from pydantic import ValidationError

from app.celery_app import celery_app
from app.config import Settings, get_settings
from app.email_templates import BLUE, BRAND, TEMPLATES, render
from app.integrations.email import get_email
from app.integrations.email.base import EmailError, EmailMessage, EmailRejected
from app.integrations.email.mock import MockEmail
from app.integrations.email.resend import ResendEmailProvider
from app.jobs import emails as jobs
from scripts.preview_emails import SAMPLES, write_previews
from tests.test_config import PROD

KEY = "re_test_key_that_must_never_show"
MESSAGE = EmailMessage(
    to="jane@example.com",
    subject="Reset your password",
    text="secret link token=abc123",
    html="<p>secret link</p>",
    idempotency_key="id-1",
    template="reset_password",
)
RESEND = {
    "email_provider": "resend",
    "resend_api_key": KEY,
    "email_from": "Aptitude-Talent <no-reply@aptitude-talent.com>",
    "app_base_url": "https://app.example.com",
}


def settings(**over: object) -> Settings:
    return Settings(_env_file=None, **{**PROD, **over})


# --- settings ---------------------------------------------------------------------------------


def test_the_mock_is_the_default() -> None:
    assert Settings(_env_file=None, app_env="development").email_provider == "mock"
    assert isinstance(get_email(), MockEmail)


def test_production_accepts_a_complete_resend_setup() -> None:
    assert settings(**RESEND).email_provider == "resend"


@pytest.mark.parametrize(
    "changes",
    [
        {"resend_api_key": ""},
        {"resend_api_key": "   "},
        {"email_from": ""},
        {"email_from": "Aptitude-Talent"},
    ],
)
def test_production_refuses_resend_without_a_key_or_sender(changes: dict[str, str]) -> None:
    with pytest.raises(ValidationError, match="RESEND_API_KEY and EMAIL_FROM") as caught:
        settings(**{**RESEND, **changes})
    assert KEY not in str(caught.value)


def test_production_refuses_resend_without_the_website_address(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.delenv("APP_BASE_URL", raising=False)
    without = {k: v for k, v in RESEND.items() if k != "app_base_url"}
    with pytest.raises(ValidationError, match="APP_BASE_URL"):
        settings(**without)


# --- the Resend provider ----------------------------------------------------------------------


def provider(handler: Any, reply_to: str = "help@example.com") -> ResendEmailProvider:
    return ResendEmailProvider(
        KEY, "A <no-reply@example.com>", reply_to, transport=httpx.MockTransport(handler)
    )


async def test_resend_gets_the_documented_request() -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json={"id": "x"})

    await provider(handler).send(MESSAGE)
    [request] = seen
    assert (request.method, str(request.url)) == ("POST", "https://api.resend.com/emails")
    assert request.headers["authorization"] == f"Bearer {KEY}"
    assert request.headers["idempotency-key"] == "id-1"
    assert json.loads(request.content) == {
        "from": "A <no-reply@example.com>",
        "to": ["jane@example.com"],
        "subject": "Reset your password",
        "html": "<p>secret link</p>",
        "text": "secret link token=abc123",
        "reply_to": "help@example.com",
    }


async def test_no_reply_to_is_sent_when_none_is_set() -> None:
    bodies: list[dict[str, Any]] = []

    def handler(request: httpx.Request) -> httpx.Response:
        bodies.append(json.loads(request.content))
        return httpx.Response(200, json={"id": "x"})

    await provider(handler, reply_to="").send(MESSAGE)
    assert "reply_to" not in bodies[0]


@pytest.mark.parametrize(
    ("status", "name", "retry"),
    [
        (500, "application_error", True),
        (503, "service_unavailable", True),
        (408, "", True),
        (429, "rate_limit_exceeded", True),
        (429, "daily_quota_exceeded", False),
        (429, "monthly_quota_exceeded", False),
        (409, "concurrent_idempotent_requests", True),
        (409, "invalid_idempotent_request", False),
        (400, "validation_error", False),
        (401, "missing_api_key", False),
        (403, "validation_error", False),
        (422, "missing_required_field", False),
    ],
)
async def test_which_resend_errors_are_retried_and_nothing_secret_leaks(
    status: int, name: str, retry: bool, caplog: pytest.LogCaptureFixture
) -> None:
    echo = f"bad request for jane@example.com with {KEY}"

    def handler(_: httpx.Request) -> httpx.Response:
        return httpx.Response(status, json={"name": name, "message": echo})

    caplog.set_level(logging.DEBUG)
    with pytest.raises(EmailError) as caught:
        await provider(handler).send(MESSAGE)
    assert isinstance(caught.value, EmailRejected) is not retry
    shown = str(caught.value) + caplog.text
    assert str(status) in str(caught.value)
    for secret in (KEY, "jane@example.com", "token=abc123"):
        assert secret not in shown


async def test_an_unreachable_resend_is_retried_without_quoting_the_request() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError(f"cannot connect with {KEY}", request=request)

    with pytest.raises(EmailError) as caught:
        await provider(handler).send(MESSAGE)
    assert not isinstance(caught.value, EmailRejected) and KEY not in str(caught.value)
    assert caught.value.__cause__ is None and caught.value.__suppress_context__


# --- the templates ----------------------------------------------------------------------------


def test_the_six_templates_exist_and_have_sample_data() -> None:
    assert (
        set(TEMPLATES)
        == set(SAMPLES)
        == {
            "verify_email",
            "reset_password",
            "password_changed",
            "employer_approved",
            "employer_rejected",
            "payment_received",
        }
    )


@pytest.mark.parametrize("name", sorted(TEMPLATES))
def test_each_template_has_branded_html_and_plain_text(name: str) -> None:
    email = render(name, SAMPLES[name])
    assert email == render(name, SAMPLES[name])  # the same body on every retry
    assert email.subject and "\n" not in email.subject
    assert BRAND in email.html and BRAND in email.text and "Lily" not in email.html + email.text
    assert email.html.startswith("<!doctype html>") and BLUE in email.html
    assert "<" not in email.text


@pytest.mark.parametrize(
    ("name", "path"),
    [
        ("verify_email", "/verify-email?token=sample-token"),
        ("reset_password", "/reset-password?token=sample-token"),
        ("password_changed", "/forgot-password"),
        ("employer_approved", "/login"),
        ("employer_rejected", "/login"),
        ("payment_received", "/employer"),
    ],
)
def test_links_start_with_the_app_base_url(
    name: str, path: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "app_base_url", "https://app.example.com/")
    email = render(name, SAMPLES[name])
    assert f"https://app.example.com{path}" in email.text
    assert f"https://app.example.com{path}" in email.html


def test_expiry_wording_follows_the_real_link_lifetimes() -> None:
    assert "expires in 1 hour." in render("reset_password", SAMPLES["reset_password"]).text
    assert "expires in 3 days." in render("verify_email", SAMPLES["verify_email"]).text


def test_the_logo_comes_from_logo_url_with_the_name_as_fallback(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    assert "<img" not in render("password_changed", {}).html
    monkeypatch.setattr(get_settings(), "logo_url", 'https://cdn.example.com/logo.png?a=1&b="')
    html = render("password_changed", {}).html
    assert 'src="https://cdn.example.com/logo.png?a=1&amp;b=&quot;"' in html
    assert f'alt="{BRAND}"' in html


def test_the_rejection_reason_is_shown_and_escaped() -> None:
    reason = '<script>alert("x")</script>\nSecond line'
    email = render("employer_rejected", {"reason": reason})
    assert reason in email.text
    assert "<script>" not in email.html
    assert "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;<br>Second line" in email.html


def test_the_payment_email_shows_amount_receipt_and_nairobi_time() -> None:
    email = render("payment_received", SAMPLES["payment_received"])
    for part in ("KES 1,500", "SFT1234ABC", "1 December 2026, 12:30"):
        assert part in email.text and part in email.html


# --- the worker job ---------------------------------------------------------------------------


class Flaky:
    def __init__(self, *errors: Exception) -> None:
        self.errors = list(errors)
        self.attempts: list[EmailMessage] = []

    async def send(self, message: EmailMessage) -> None:
        self.attempts.append(message)
        if self.errors:
            raise self.errors.pop(0)


PAYLOAD = {
    "to": "jane@example.com",
    "template": "reset_password",
    "data": {"token": "very-secret-token"},
    "key": "email-key-1",
}


def run_task(sender: Flaky, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(jobs, "get_email", lambda: sender)
    jobs.send_email.apply(args=(PAYLOAD,)).get()


def test_the_worker_knows_the_task() -> None:
    assert "app.jobs.emails" in celery_app.conf.include
    assert "email.send" in celery_app.tasks


def test_a_failed_send_is_retried_with_the_same_key_until_it_works(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sender = Flaky(EmailError("down"), RuntimeError("surprise"))
    run_task(sender, monkeypatch)
    assert [m.idempotency_key for m in sender.attempts] == ["email-key-1"] * 3
    assert len({(m.subject, m.text, m.html) for m in sender.attempts}) == 1


def test_retries_stop_and_nothing_private_is_logged(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    private = RuntimeError("jane@example.com very-secret-token")
    sender = Flaky(*[private] * 20)
    caplog.set_level(logging.DEBUG)
    run_task(sender, monkeypatch)
    assert len(sender.attempts) == len(jobs.RETRY_DELAYS) + 1
    logged = caplog.text + json.dumps([str(getattr(r, "ctx", "")) for r in caplog.records])
    assert "email given up" in logged
    assert "very-secret-token" not in logged and "jane@example.com" not in logged


def test_a_refused_email_is_not_retried(monkeypatch: pytest.MonkeyPatch) -> None:
    sender = Flaky(EmailRejected("HTTP 422"))
    run_task(sender, monkeypatch)
    assert len(sender.attempts) == 1


def test_the_retries_fit_inside_the_life_of_a_reset_link() -> None:
    assert len(jobs.RETRY_DELAYS) >= 3 and sum(jobs.RETRY_DELAYS) < 3600


# --- preview ----------------------------------------------------------------------------------


def test_the_preview_script_writes_every_template(tmp_path: Path) -> None:
    written = write_previews(tmp_path)
    assert {p.name for p in written} == {"index.html", *(f"{n}.html" for n in TEMPLATES)}
    index = (tmp_path / "index.html").read_text(encoding="utf-8")
    for name in TEMPLATES:
        assert f"{name}.html" in index
        assert (tmp_path / f"{name}.txt").read_text(encoding="utf-8")
