from functools import lru_cache

from app.config import get_settings
from app.integrations.storage.base import Storage
from app.integrations.storage.mock import MemoryStorage
from app.integrations.storage.real import R2Storage


@lru_cache
def get_storage() -> Storage:
    s = get_settings()
    if s.storage_provider == "memory":
        return MemoryStorage()
    return R2Storage(s.r2_account_id, s.r2_access_key_id, s.r2_secret_access_key, s.r2_bucket)
