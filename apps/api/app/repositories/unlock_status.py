"""How far a candidate is from being unlocked, for the calling employer.

One query for any number of candidates, so a search page costs one extra query, not one per row.
Priority when several apply: unlocked, then a payment being reviewed, then a running payment.
"""

import uuid
from typing import cast

from sqlalchemy import ARRAY, bindparam, text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.ext.asyncio import AsyncSession

from app.errors import forbidden
from app.principal import Principal
from app.schemas.search import UnlockStatus

_SQL = text(
    """
    SELECT s.id,
           CASE
             WHEN EXISTS (SELECT 1 FROM unlocks u
                          WHERE u.employer_id = :e AND u.seeker_id = s.id) THEN 'unlocked'
             WHEN EXISTS (SELECT 1 FROM payments p
                          WHERE p.user_id = :e AND p.target_type = 'unlock'
                            AND p.target_id = s.id AND p.status = 'needs_review')
                  THEN 'under_review'
             WHEN EXISTS (SELECT 1 FROM payments p
                          WHERE p.user_id = :e AND p.target_type = 'unlock'
                            AND p.target_id = s.id AND p.status = 'pending'
                            AND (p.expires_at > now()
                                 -- still being checked: unclear push, or a success callback
                                 OR starts_with(p.checkout_request_id, 'pending:')
                                 OR EXISTS (SELECT 1 FROM payment_callbacks c
                                            WHERE c.payment_id = p.id AND c.claims_success)))
                  THEN 'pending'
             ELSE 'locked'
           END AS unlock_status
    FROM unnest(:ids) AS s(id)
    """
).bindparams(bindparam("ids", type_=ARRAY(UUID(as_uuid=True))))


async def unlock_statuses(
    db: AsyncSession, actor: Principal, seeker_ids: list[uuid.UUID]
) -> dict[uuid.UUID, UnlockStatus]:
    if not actor.is_approved_employer:
        raise forbidden()
    if not seeker_ids:
        return {}
    rows = (await db.execute(_SQL, {"e": actor.user_id, "ids": seeker_ids})).all()
    return {row[0]: cast(UnlockStatus, row[1]) for row in rows}
