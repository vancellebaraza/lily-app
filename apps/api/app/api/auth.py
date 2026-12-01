from typing import Annotated

from fastapi import BackgroundTasks, Depends, Request, Response

from app import ratelimit
from app.access import COOKIE_NAME, DB, any_user, public
from app.config import get_settings
from app.errors import unauthenticated
from app.jobs.schedule import schedule_email
from app.principal import Principal
from app.repositories.accounts import AccountRepository
from app.route_check import LilyRouter
from app.schemas.auth import (
    LoginIn,
    ResetIn,
    ResetRequestIn,
    SessionOut,
    SignupIn,
    StatusOut,
    TokenIn,
)
from app.security import csrf_for_session, hash_email
from app.services.auth import AuthService, NewSession, Outgoing

router = LilyRouter(prefix="/auth", tags=["auth"])

Me = Annotated[Principal, Depends(any_user)]


def _send_later(background: BackgroundTasks, email: Outgoing | None) -> None:
    """Queue the email once the response is on its way, so it can neither fail nor slow it."""
    if email is not None:
        background.add_task(schedule_email, email.to, email.template, email.data)


def _set_cookie(response: Response, token: str) -> None:
    settings = get_settings()
    response.set_cookie(
        COOKIE_NAME,
        token,
        max_age=settings.session_ttl_hours * 3600,
        httponly=True,
        secure=settings.is_production,
        samesite="lax",
        path="/",
    )


async def _session_response(
    service: AuthService, new: NewSession, response: Response
) -> SessionOut:
    _set_cookie(response, new.token)
    return SessionOut(user=await service.user_out(new.user), csrf_token=csrf_for_session(new.token))


@router.post("/signup", status_code=201, response_model=SessionOut, dependencies=[Depends(public)])
async def signup(
    data: SignupIn, request: Request, response: Response, background: BackgroundTasks, db: DB
) -> SessionOut:
    await ratelimit.hit(f"signup:{ratelimit.client_ip(request)}", 5, 3600)
    service = AuthService(db)
    new = await service.signup(data, request.headers.get("user-agent"))
    _send_later(background, new.email)
    return await _session_response(service, new, response)


@router.post("/verify-email", response_model=StatusOut, dependencies=[Depends(public)])
async def verify_email(data: TokenIn, request: Request, db: DB) -> StatusOut:
    await ratelimit.hit(f"verify:{ratelimit.client_ip(request)}", 20, 3600)
    await AuthService(db).verify_email(data.token)
    return StatusOut(status="verified")


@router.post("/resend-verification", status_code=202, response_model=StatusOut)
async def resend_verification(
    me: Me, request: Request, background: BackgroundTasks, db: DB
) -> StatusOut:
    await ratelimit.hit(f"resend:user:{me.user_id}", 3, 3600)
    await ratelimit.hit(f"resend:ip:{ratelimit.client_ip(request)}", 10, 3600)
    _send_later(background, await AuthService(db).resend_verification(me))
    return StatusOut(status="accepted")


@router.post("/login", response_model=SessionOut, dependencies=[Depends(public)])
async def login(data: LoginIn, request: Request, response: Response, db: DB) -> SessionOut:
    await ratelimit.hit(f"login:{ratelimit.client_ip(request)}", 20, 60)
    service = AuthService(db)
    new = await service.login(data, request.headers.get("user-agent"))
    return await _session_response(service, new, response)


@router.post("/logout", status_code=204)
async def logout(me: Me, db: DB) -> Response:
    await AccountRepository(db).delete_session(me)
    await db.commit()
    response = Response(status_code=204)
    response.delete_cookie(COOKIE_NAME, path="/")
    return response


@router.post(
    "/reset-request", status_code=202, response_model=StatusOut, dependencies=[Depends(public)]
)
async def reset_request(
    data: ResetRequestIn, request: Request, background: BackgroundTasks, db: DB
) -> StatusOut:
    await ratelimit.hit(f"reset:{ratelimit.client_ip(request)}", 5, 3600)
    await ratelimit.hit(f"reset-email:{hash_email(data.email)}", 3, 3600)
    _send_later(background, await AuthService(db).request_reset(data.email))
    return StatusOut(status="accepted")


@router.post("/reset", response_model=StatusOut, dependencies=[Depends(public)])
async def reset(data: ResetIn, request: Request, background: BackgroundTasks, db: DB) -> StatusOut:
    await ratelimit.hit(f"reset-submit:{ratelimit.client_ip(request)}", 10, 3600)
    _send_later(background, await AuthService(db).reset_password(data))
    return StatusOut(status="password_changed")


@router.get("/me", response_model=SessionOut)
async def me(me: Me, db: DB) -> SessionOut:
    service = AuthService(db)
    user = await service.accounts.get_self(me)
    if user is None:
        raise unauthenticated()
    return SessionOut(
        user=await service.user_out(user), csrf_token=csrf_for_session(me.session_token)
    )
