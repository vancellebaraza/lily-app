import pytest
from pydantic import ValidationError

from app.config import Settings
from tests.daraja_helpers import DARAJA

PROD = {
    "app_env": "production",
    "storage_provider": "r2",
    "payments_provider": "mpesa",
    "r2_bucket": "lily-prod",
    "secret_key": "k" * 40,
    "unlock_fee_kes": 500,
    "ai_enabled": False,
    **DARAJA,  # includes the long payment_callback_secret
}

AI_PROD = {
    "ai_enabled": True,
    "ai_provider": "anthropic",
    "anthropic_api_key": "sk-test-not-real",
    "ai_price_small_input_per_mtok": 1.0,
    "ai_price_small_output_per_mtok": 5.0,
    "ai_price_mid_input_per_mtok": 3.0,
    "ai_price_mid_output_per_mtok": 15.0,
}


def make(**over: object) -> Settings:
    return Settings(_env_file=None, **{**PROD, **over})


def test_good_production_settings_load() -> None:
    assert make().r2_bucket == "lily-prod"


def test_mock_payments_refused_in_production() -> None:
    with pytest.raises(ValidationError, match="PAYMENTS_PROVIDER=mock"):
        make(payments_provider="mock")


def test_production_cannot_use_dev_bucket() -> None:
    with pytest.raises(ValidationError, match="development bucket"):
        make(r2_bucket="lily-dev")
    with pytest.raises(ValidationError, match="development bucket"):
        make(r2_bucket="")


def test_production_needs_real_storage() -> None:
    with pytest.raises(ValidationError, match="STORAGE_PROVIDER=r2"):
        make(storage_provider="memory")


def test_production_needs_callback_secret() -> None:
    with pytest.raises(ValidationError, match="PAYMENT_CALLBACK_SECRET"):
        make(payment_callback_secret="dev-callback-secret")


def test_production_needs_secret_key() -> None:
    with pytest.raises(ValidationError, match="SECRET_KEY"):
        make(secret_key="short")


def test_development_defaults() -> None:
    s = Settings(_env_file=None, app_env="development")
    assert s.api_port == 8010
    assert s.r2_bucket == "lily-dev"
    assert "http://localhost:3010" in s.cors_origins
    assert ":5433/" in s.database_url
    assert ":6380/" in s.redis_url


def test_production_may_run_without_ai() -> None:
    assert make(ai_enabled=False).ai_enabled is False


def test_production_with_ai_needs_the_real_provider_a_key_and_prices() -> None:
    assert make(**AI_PROD).ai_provider == "anthropic"
    with pytest.raises(ValidationError, match="AI_PROVIDER=anthropic"):
        make(**{**AI_PROD, "ai_provider": "mock"})
    with pytest.raises(ValidationError, match="ANTHROPIC_API_KEY"):
        make(**{**AI_PROD, "anthropic_api_key": ""})
    no_price = {k: v for k, v in AI_PROD.items() if k != "ai_price_mid_output_per_mtok"}
    with pytest.raises(ValidationError, match="AI_PRICE"):
        make(**no_price)


def test_ai_defaults_in_development() -> None:
    s = Settings(_env_file=None, app_env="development")
    assert s.ai_enabled is True and s.ai_provider == "mock" and s.anthropic_api_key == ""
    assert s.ai_model_small == "claude-haiku-5-5" and s.ai_model_mid == "claude-sonnet-5-5"
