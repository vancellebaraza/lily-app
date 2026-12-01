import logging
import uuid
from typing import Annotated

from fastapi import Depends, Request, Response

from app import ratelimit
from app.access import DB, employer_approved, public
from app.config import get_settings
from app.integrations.payments import get_payment_provider
from app.integrations.payments.base import PaymentProvider
from app.principal import Principal
from app.route_check import LilyRouter
from app.schemas.payments import (
    CallbackAck,
    PaymentStarted,
    PaymentStatusOut,
    StartPaymentIn,
    UnlockPriceOut,
)
from app.services.payments import PaymentService, is_checking

log = logging.getLogger(__name__)

router = LilyRouter(prefix="/payments", tags=["payments"])

Me = Annotated[Principal, Depends(employer_approved)]
Provider = Annotated[PaymentProvider, Depends(get_payment_provider)]


@router.get("/unlock-price", response_model=UnlockPriceOut)
async def unlock_price(me: Me) -> UnlockPriceOut:
    return UnlockPriceOut(amount_kes=get_settings().unlock_fee_kes)


@router.post("/stk", response_model=PaymentStarted, status_code=201)
async def start_payment(
    body: StartPaymentIn, response: Response, me: Me, db: DB, provider: Provider
) -> PaymentStarted:
    payment, created = await PaymentService(db, provider).start(me, body.candidate_id, body.phone)
    if not created:
        response.status_code = 200  # the push that is already running
    return PaymentStarted(
        payment_id=payment.id,
        status="pending",
        checking=is_checking(payment),
        amount_kes=payment.amount_kes,
        expires_at=payment.expires_at,
    )


@router.get("/{payment_id}/status", response_model=PaymentStatusOut)
async def payment_status(
    payment_id: uuid.UUID, me: Me, db: DB, provider: Provider
) -> PaymentStatusOut:
    return await PaymentService(db, provider).status(me, payment_id)


@router.post("/callback/{secret}", response_model=CallbackAck, dependencies=[Depends(public)])
async def payment_callback(
    secret: str, request: Request, db: DB, provider: Provider
) -> CallbackAck:
    """For the payment provider only. Wrong secret: 404. Otherwise always 200."""
    ip = ratelimit.client_ip(request)
    try:
        await PaymentService(db, provider).receive_callback(secret, await request.body())
    except Exception as exc:
        if getattr(exc, "status", None) == 404:  # wrong secret: slow down guessers
            await ratelimit.hit(f"cb-bad:{ip}", 30, 60)
        raise
    return CallbackAck(status="ok")
