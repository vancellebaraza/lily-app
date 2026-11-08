"""File storage interface. Real storage is Cloudflare R2; tests use the in-memory fake."""

from abc import ABC, abstractmethod
from dataclasses import dataclass

UPLOAD_URL_TTL_SECONDS = 300
DOWNLOAD_URL_TTL_SECONDS = 300


@dataclass(frozen=True)
class StoredObject:
    size: int
    content_type: str


class Storage(ABC):
    @abstractmethod
    def presign_put(
        self,
        key: str,
        content_type: str,
        size: int,
        expires: int = UPLOAD_URL_TTL_SECONDS,
    ) -> str:
        """URL the browser PUTs the file to. Type and exact size are part of the signature."""

    @abstractmethod
    def presign_get(self, key: str, expires: int = DOWNLOAD_URL_TTL_SECONDS) -> str:
        """Short-lived URL for downloading a private object."""

    @abstractmethod
    def head(self, key: str) -> StoredObject | None:
        """Size and type of a stored object, or None if it is not there."""

    @abstractmethod
    def put(self, key: str, data: bytes, content_type: str) -> None:
        """Write bytes directly (used by scripts and tests, not by browsers)."""

    @abstractmethod
    def get(self, key: str, max_bytes: int) -> bytes | None:
        """The object's bytes, or None if it is not there. Raises ValueError if it is bigger than
        max_bytes (never reads more than that)."""

    @abstractmethod
    def delete(self, key: str) -> None:
        """Remove an object. Deleting a missing key is not an error."""
