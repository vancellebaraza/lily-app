import uuid
from typing import Annotated

from fastapi import BackgroundTasks, Depends, Query

from app.access import DB, admin_only, admin_read
from app.integrations.payments import get_payment_provider
from app.jobs.schedule import schedule_email
from app.principal import Principal
from app.repositories.admin_payments import AdminPaymentRepository
from app.repositories.admin_stats import AdminStatsRepository
from app.repositories.approvals import ApprovalRepository
from app.route_check import LilyRouter
from app.schemas.admin_payments import (
    AdminPaymentItem,
    AdminPaymentPage,
    AdminPaymentStatus,
    ResolveIn,
)
from app.schemas.admin_stats import AdminStats
from app.schemas.approvals import ApprovalItem, ApprovalPage, ApprovalStatus, ApproveIn, RejectIn
from app.services.payments import PaymentService

router = LilyRouter(prefix="/admin", tags=["admin"])

Admin = Annotated[Principal, Depends(admin_only)]
Reader = Annotated[Principal, Depends(admin_read)]  # admin or superadmin: reads and approvals


@router.get("/approvals", response_model=ApprovalPage)
async def list_approvals(
    me: Reader,
    db: DB,
    status: ApprovalStatus = "pending",
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    cursor: Annotated[str | None, Query(max_length=200)] = None,
) -> ApprovalPage:
    return await ApprovalRepository(db).list(me, status, limit, cursor)


@router.post("/approvals/{user_id}/approve", response_model=ApprovalItem)
async def approve(
    user_id: uuid.UUID,
    me: Reader,
    db: DB,
    background: BackgroundTasks,
    data: ApproveIn | None = None,
) -> ApprovalItem:
    item = await ApprovalRepository(db).decide(
        me, user_id, "approved", data.reason if data else None
    )
    await db.commit()
    if item.email:  # an approval note is for the admin records; it is not emailed
        background.add_task(schedule_email, item.email, "employer_approved")
    return item


@router.post("/approvals/{user_id}/reject", response_model=ApprovalItem)
async def reject(
    user_id: uuid.UUID, data: RejectIn, me: Reader, db: DB, background: BackgroundTasks
) -> ApprovalItem:
    item = await ApprovalRepository(db).decide(me, user_id, "rejected", data.reason)
    await db.commit()
    if item.email:
        background.add_task(
            schedule_email, item.email, "employer_rejected", {"reason": data.reason}
        )
    return item


@router.get("/stats", response_model=AdminStats)
async def stats(me: Reader, db: DB) -> AdminStats:
    """Totals for the admin home, counted in the database (no paging)."""
    return await AdminStatsRepository(db).totals(me)


@router.get("/payments", response_model=AdminPaymentPage)
async def list_payments(
    me: Reader,
    db: DB,
    status: AdminPaymentStatus | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    cursor: Annotated[str | None, Query(max_length=200)] = None,
) -> AdminPaymentPage:
    """Newest first. `status=needs_review` lists the payments waiting for a person."""
    return await AdminPaymentRepository(db).list(me, status, limit, cursor)


@router.post("/payments/{payment_id}/resolve", response_model=AdminPaymentItem)
async def resolve_payment(
    payment_id: uuid.UUID, data: ResolveIn, me: Admin, db: DB
) -> AdminPaymentItem:
    """Settle a payment held in needs_review: confirm (unlock) or reject (no unlock)."""
    return await PaymentService(db, get_payment_provider()).resolve_held(
        me, payment_id, data.action, data.note
    )
