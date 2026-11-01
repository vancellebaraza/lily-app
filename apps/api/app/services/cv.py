"""CV upload: the browser sends the file straight to storage; the API never sees the bytes."""

import asyncio
import logging
import uuid

from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.errors import conflict, not_found, validation_error
from app.integrations.storage import get_storage
from app.principal import Principal
from app.repositories.cv_files import CvRepository
from app.repositories.seeker_profiles import SeekerProfileRepository
from app.schemas.cv import (
    EXTENSIONS,
    MAX_CV_BYTES,
    DownloadUrlOut,
    UploadUrlIn,
    UploadUrlOut,
)
from app.schemas.profile import ProfileOut

log = logging.getLogger(__name__)

UPLOAD_URL_SECONDS = 10 * 60
DOWNLOAD_URL_SECONDS = 5 * 60


def _same_type(stored: str, wanted: str) -> bool:
    return stored.split(";")[0].strip().lower() == wanted.lower()


async def remove_objects(keys: list[str]) -> None:
    """Delete stored objects after the database change is safe. A failure is logged, not raised:
    the row is already gone, and a leftover object only wastes space."""
    storage = get_storage()
    for key in keys:
        try:
            await asyncio.to_thread(storage.delete, key)
        except Exception as exc:
            log.warning(
                "could not delete stored object", extra={"ctx": {"type": type(exc).__name__}}
            )


class CvService:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db
        self.files = CvRepository(db)
        self.profiles = SeekerProfileRepository(db)

    async def upload_url(self, actor: Principal, data: UploadUrlIn) -> UploadUrlOut:
        # The key is built here from the user id and a random id. Nothing from the client is in it.
        key = f"cvs/{actor.user_id}/{uuid.uuid4()}.{EXTENSIONS[data.content_type]}"
        try:
            stale = await self.files.discard_pending(actor)
            await self.files.create_pending(actor, key, data.filename, data.content_type, data.size)
            await self.db.commit()
        except IntegrityError:
            await self.db.rollback()
            raise conflict("An upload is already being prepared. Try again in a moment.") from None
        if stale:
            await remove_objects([stale])
        url = get_storage().presign_put(
            key, data.content_type, data.size, expires=UPLOAD_URL_SECONDS
        )
        return UploadUrlOut(
            upload_url=url,
            headers={"Content-Type": data.content_type},
            expires_in=UPLOAD_URL_SECONDS,
        )

    async def confirm(self, actor: Principal) -> ProfileOut:
        pending = await self.files.pending_for(actor)
        if pending is None:
            raise validation_error(
                "Ask for an upload link and upload the file first.", {"file": "no upload pending"}
            )
        stored = await asyncio.to_thread(get_storage().head, pending.object_key)
        if stored is None:
            raise validation_error(
                "We could not find your upload. Upload the file, then confirm.",
                {"file": "not uploaded"},
            )
        problem = None
        if stored.size < 1 or stored.size > MAX_CV_BYTES:
            problem = "The file must be 5 MB or smaller."
        elif not _same_type(stored.content_type, pending.content_type):
            problem = "The uploaded file is not the type you declared."
        if problem:
            key = await self.files.discard_pending(actor)
            await self.db.commit()
            if key:
                await remove_objects([key])
            raise validation_error(problem, {"file": problem})

        old_key = await self.files.activate(actor, pending, stored.size)
        profile = await self.profiles.refresh_completeness(actor)
        await self.db.commit()
        if old_key and old_key != pending.object_key:
            await remove_objects([old_key])
        return profile

    async def download_url(self, actor: Principal) -> DownloadUrlOut:
        active = await self.files.active_for(actor)
        if active is None:
            raise not_found("You have not uploaded a CV.")
        url = get_storage().presign_get(active.object_key, expires=DOWNLOAD_URL_SECONDS)
        return DownloadUrlOut(download_url=url, expires_in=DOWNLOAD_URL_SECONDS)

    async def delete(self, actor: Principal) -> None:
        keys = await self.files.clear(actor)
        await self.profiles.refresh_completeness(actor)
        await self.db.commit()
        await remove_objects(keys)
