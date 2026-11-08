"""In-memory storage used by every automated test. Never touches the network."""

from app.integrations.storage.base import Storage, StoredObject


class MemoryStorage(Storage):
    def __init__(self) -> None:
        self.objects: dict[str, tuple[bytes, str]] = {}

    def presign_put(self, key: str, content_type: str, size: int, expires: int = 300) -> str:
        return f"memory://upload/{key}?type={content_type}&size={size}&expires={expires}"

    def presign_get(self, key: str, expires: int = 300) -> str:
        return f"memory://download/{key}?expires={expires}"

    def head(self, key: str) -> StoredObject | None:
        item = self.objects.get(key)
        return None if item is None else StoredObject(len(item[0]), item[1])

    def put(self, key: str, data: bytes, content_type: str) -> None:
        self.objects[key] = (data, content_type)

    def get(self, key: str, max_bytes: int) -> bytes | None:
        item = self.objects.get(key)
        if item is None:
            return None
        if len(item[0]) > max_bytes:
            raise ValueError("object is too large")
        return item[0]

    def delete(self, key: str) -> None:
        self.objects.pop(key, None)
