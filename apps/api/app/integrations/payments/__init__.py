from functools import lru_cache

from app.config import get_settings
from app.integrations.payments.base import PaymentProvider
from app.integrations.payments.daraja import DarajaConfig, DarajaProvider
from app.integrations.payments.mock import MockPaymentProvider


@lru_cache
def get_payment_provider() -> PaymentProvider:
    settings = get_settings()
    if settings.payments_provider == "mock":
        from app.services.payments import mock_callback_sink

        return MockPaymentProvider(callback_sink=mock_callback_sink)
    return DarajaProvider(DarajaConfig.from_settings(settings))
