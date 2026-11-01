"""A seeker's CV file rows. Every method takes the acting user and only touches that user's rows.

A `files` row is 'pending' from the moment an upload link is issued until the upload is
confirmed. The seeker's profile points at the active (ready) one through cv_file_id.
"""

import uuid
from datetime import UTC, datetime

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.errors import forbidden
from app.models import SeekerProfile, StoredFile
from app.principal import Principal


class CvRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    @staticmethod
    def _require_seeker(actor: Principal) -> None:
        if actor.role != "seeker":
            raise forbidden()

    async def pending_for(self, actor: Principal) -> StoredFile | None:
        self._require_seeker(actor)
        return (
            await self.db.execute(
                select(StoredFile).where(
                    StoredFile.owner_id == actor.user_id,
                    StoredFile.kind == "cv",
                    StoredFile.status == "pending",
                )
            )
        ).scalar_one_or_none()

    async def active_for(self, actor: Principal) -> StoredFile | None:
        self._require_seeker(actor)
        return (
            await self.db.execute(
                select(StoredFile)
                .join(SeekerProfile, SeekerProfile.cv_file_id == StoredFile.id)
                .where(
                    SeekerProfile.user_id == actor.user_id,
                    StoredFile.owner_id == actor.user_id,
                    StoredFile.status == "ready",
                )
            )
        ).scalar_one_or_none()

    async def discard_pending(self, actor: Principal) -> str | None:
        """Remove the pending row and return its object key, so the caller can delete the object."""
        pending = await self.pending_for(actor)
        if pending is None:
            return None
        key = pending.object_key
        await self.db.execute(delete(StoredFile).where(StoredFile.id == pending.id))
        await self.db.flush()
        return key

    async def create_pending(
        self, actor: Principal, key: str, filename: str, content_type: str, size: int
    ) -> StoredFile:
        self._require_seeker(actor)
        row = StoredFile(
            owner_id=actor.user_id,
            kind="cv",
            object_key=key,
            filename=filename,
            content_type=content_type,
            size_bytes=size,
            status="pending",
        )
        self.db.add(row)
        await self.db.flush()
        return row

    async def activate(self, actor: Principal, pending: StoredFile, size: int) -> str | None:
        """Make the pending file the active CV. Returns the old CV's object key, if any."""
        self._require_seeker(actor)
        profile = (
            await self.db.execute(
                select(SeekerProfile)
                .where(SeekerProfile.user_id == actor.user_id)
                .with_for_update()
            )
        ).scalar_one()
        old_key = None
        old_id: uuid.UUID | None = profile.cv_file_id
        if old_id is not None:
            old = (
                await self.db.execute(
                    select(StoredFile).where(
                        StoredFile.id == old_id, StoredFile.owner_id == actor.user_id
                    )
                )
            ).scalar_one_or_none()
            old_key = old.object_key if old else None
        pending.status = "ready"
        pending.size_bytes = size
        pending.uploaded_at = datetime.now(UTC)
        profile.cv_file_id = pending.id
        await self.db.flush()
        if old_id is not None:
            await self.db.execute(
                delete(StoredFile).where(
                    StoredFile.id == old_id, StoredFile.owner_id == actor.user_id
                )
            )
            await self.db.flush()
        return old_key

    async def clear(self, actor: Principal) -> list[str]:
        """Remove the active CV and any pending upload. Returns the object keys to delete."""
        self._require_seeker(actor)
        keys: list[str] = []
        profile = (
            await self.db.execute(
                select(SeekerProfile)
                .where(SeekerProfile.user_id == actor.user_id)
                .with_for_update()
            )
        ).scalar_one()
        profile.cv_file_id = None
        await self.db.flush()
        rows = (
            await self.db.execute(
                delete(StoredFile)
                .where(StoredFile.owner_id == actor.user_id, StoredFile.kind == "cv")
                .returning(StoredFile.object_key)
            )
        ).scalars()
        keys.extend(rows)
        await self.db.flush()
        return keys
