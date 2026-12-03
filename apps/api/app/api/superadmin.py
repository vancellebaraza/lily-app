"""Superadmin: manage admin accounts. Superadmins themselves are made only by
scripts.create_superadmin; no route creates, promotes to, or changes one."""

import uuid
from typing import Annotated

from fastapi import Depends, Query, Response

from app.access import DB, superadmin_only
from app.models import User
from app.principal import Principal
from app.repositories.admin_accounts import AdminAccountRepository, AuditLogRepository
from app.route_check import LilyRouter
from app.schemas.superadmin import AdminCreateIn, AdminList, AdminOut, AuditPage
from app.security import hash_email, hash_password, normalise_email

router = LilyRouter(prefix="/superadmin", tags=["superadmin"])

Superadmin = Annotated[Principal, Depends(superadmin_only)]


def _out(user: User) -> AdminOut:
    return AdminOut(
        id=user.id,
        email=user.email or "",
        full_name=user.full_name,
        phone=user.phone or "",
        is_active=user.is_active,
        created_at=user.created_at,
    )


@router.get("/admins", response_model=AdminList)
async def list_admins(me: Superadmin, db: DB) -> AdminList:
    return AdminList(items=[_out(u) for u in await AdminAccountRepository(db).list(me)])


@router.post("/admins", status_code=201, response_model=AdminOut)
async def create_admin(data: AdminCreateIn, me: Superadmin, db: DB) -> AdminOut:
    """Always an admin, already verified. 409 when the email has an account."""
    email = normalise_email(data.email)
    user = await AdminAccountRepository(db).create(
        me,
        email_hash=hash_email(email),
        email=email,
        full_name=data.full_name,
        phone=data.phone,
        password_hash=hash_password(data.password),
    )
    await db.commit()
    await db.refresh(user)
    return _out(user)


@router.post("/admins/{admin_id}/disable", response_model=AdminOut)
async def disable_admin(admin_id: uuid.UUID, me: Superadmin, db: DB) -> AdminOut:
    """The admin cannot log in, and their open sessions stop working at once."""
    user = await AdminAccountRepository(db).set_active(me, admin_id, False)
    await db.commit()
    return _out(user)


@router.post("/admins/{admin_id}/enable", response_model=AdminOut)
async def enable_admin(admin_id: uuid.UUID, me: Superadmin, db: DB) -> AdminOut:
    user = await AdminAccountRepository(db).set_active(me, admin_id, True)
    await db.commit()
    return _out(user)


@router.delete("/admins/{admin_id}", status_code=204)
async def remove_admin(admin_id: uuid.UUID, me: Superadmin, db: DB) -> Response:
    await AdminAccountRepository(db).remove(me, admin_id)
    await db.commit()
    return Response(status_code=204)


@router.get("/audit-log", response_model=AuditPage)
async def audit_log(
    me: Superadmin,
    db: DB,
    actor_id: uuid.UUID | None = None,
    target_id: Annotated[str | None, Query(max_length=100)] = None,
    action: Annotated[str | None, Query(max_length=100)] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    cursor: Annotated[str | None, Query(max_length=200)] = None,
) -> AuditPage:
    """Who did what to whom, newest first. Filters: actor_id, target_id, action (exact)."""
    return await AuditLogRepository(db).list(
        me, actor_id=actor_id, target_id=target_id, action=action, limit=limit, cursor=cursor
    )
