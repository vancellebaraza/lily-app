import pytest
from pydantic import ValidationError

from app.config import Settings

PROD = {
    "app_env": "production",
    "storage_provider": "r2",
    "payments_provider": "mpesa",
    "r2_bucket": "lily-prod",
    "payment_callback_secret": "a-real-secret",
    "secret_key": "k" * 40,
    "unlock_fee_kes": 500,
}


def make(**over: object) -> Settings:
    return Settings(_env_file=None, **{**PROD, **over})  # type: ignore[arg-type]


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
