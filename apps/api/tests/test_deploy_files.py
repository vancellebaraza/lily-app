"""The deployment files agree with the application: settings, packages and the beat heartbeat."""

import re
from pathlib import Path

import pytest
from celery.signals import after_task_publish
from pydantic import ValidationError

from app import celery_app
from app.config import Settings

API = Path(__file__).resolve().parents[1]
ROOT = API.parents[1]
COMPOSE = (ROOT / "docker-compose.production.yml").read_text(encoding="utf-8")
EXAMPLE = (ROOT / ".env.production.example").read_text(encoding="utf-8")

# Not used in the containers: the port is fixed there, and the mock provider is refused.
NOT_DEPLOYED = {"api_port", "mock_payment_auto_callback", "mock_payment_delay_seconds"}
SETTINGS = {name.upper() for name in Settings.model_fields if name not in NOT_DEPLOYED}


def test_compose_passes_every_setting_to_the_containers() -> None:
    block = COMPOSE.split("x-app-env: &app-env\n")[1].split("\n\n")[0]
    passed = set(re.findall(r"^  ([A-Z0-9_]+): \$\{\1:[-?]", block, re.M))
    assert passed == SETTINGS - {"MIGRATOR_DATABASE_URL"}
    assert "MIGRATOR_DATABASE_URL: ${MIGRATOR_DATABASE_URL:?}" in COMPOSE


def test_the_example_lists_every_setting_and_every_required_one_uncommented() -> None:
    listed = set(re.findall(r"^(?:# )?([A-Z0-9_]+)=", EXAMPLE, re.M))
    assert SETTINGS - listed == set()
    required = set(re.findall(r": \$\{([A-Z0-9_]+):\?\}", COMPOSE))  # values, not comments
    assert required - set(re.findall(r"^([A-Z0-9_]+)=", EXAMPLE, re.M)) == set()


def load_example(monkeypatch: pytest.MonkeyPatch, **changes: str) -> Settings:
    values = dict(re.findall(r"^([A-Z0-9_]+)=(.*)$", EXAMPLE, re.M)) | changes
    for name in Settings.model_fields:
        monkeypatch.delenv(name.upper(), raising=False)
    for name, value in values.items():
        monkeypatch.setenv(name, value)
    return Settings(_env_file=None)


def test_the_unfilled_example_refuses_to_start(monkeypatch: pytest.MonkeyPatch) -> None:
    with pytest.raises(ValidationError):
        load_example(monkeypatch)


def test_the_filled_example_starts_in_production(monkeypatch: pytest.MonkeyPatch) -> None:
    secret = "s" * 40
    settings = load_example(
        monkeypatch,
        R2_BUCKET="lily-prod",
        UNLOCK_FEE_KES="700",
        DARAJA_SHORTCODE="928273",
        SECRET_KEY="k" * 40,
        PAYMENT_CALLBACK_SECRET=secret,
        DARAJA_CALLBACK_URL=f"https://api.example.com/api/payments/callback/{secret}",
    )
    assert settings.is_production and settings.unlock_fee_kes == 700


def test_an_empty_variable_counts_as_not_set(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in ("LOG_LEVEL", "AI_TIMEOUT_SECONDS", "AI_PRICE_MID_INPUT_PER_MTOK"):
        monkeypatch.setenv(name, "")
    settings = Settings(_env_file=None)
    assert settings.log_level == "INFO" and settings.ai_timeout_seconds == 60
    assert "ai_price_mid_input_per_mtok" not in settings.model_fields_set


def pins(name: str) -> dict[str, str]:
    text = (API / name).read_text(encoding="utf-8")
    return {n.lower(): v for n, v in re.findall(r"^([A-Za-z0-9_.-]+)==(\S+)", text, re.M)}


def test_the_image_packages_match_the_lock_and_hold_no_dev_tools() -> None:
    image, locked = pins("requirements.prod.lock"), pins("requirements.lock")
    assert {n: v for n, v in image.items() if locked.get(n) != v and n != "uvloop"} == {}
    runtime = (API / "requirements.txt").read_text(encoding="utf-8")
    for name, version in re.findall(r"^([A-Za-z0-9_.-]+)(?:\[\w+\])?==(\S+)", runtime, re.M):
        assert image[name.lower()] == version
    dev_tools = {"pytest", "pytest-asyncio", "ruff", "mypy", "pip-audit", "celery-types"}
    assert not set(image) & dev_tools


def test_sending_a_task_updates_the_heartbeat_the_scheduler_is_checked_by(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    assert celery_app.HEARTBEAT_FILE.name == "lily-beat-heartbeat"
    assert f"find /tmp/{celery_app.HEARTBEAT_FILE.name} -mmin -3" in COMPOSE
    beat = tmp_path / "heartbeat"
    monkeypatch.setattr(celery_app, "HEARTBEAT_FILE", beat)
    after_task_publish.send(sender="payments.sweep", headers={}, body=())
    assert beat.exists()
