from typing import Annotated

from fastapi import Depends, Request, Response

from app import ratelimit
from app.access import COOKIE_NAME, DB, any_user, public
from app.config import get_settings
from app.errors import unauthenticated
from app.principal import Principal
from app.repositories.accounts import AccountRepository
from app.route_check import LilyRouter
from app.schemas.auth import (
    LoginIn,
    SessionOut,
    SignupIn,
)
from app.security import csrf_for_session
from app.services.auth import AuthService, NewSession

router = LilyRouter(prefix="/auth", tags=["auth"])

Me = Annotated[Principal, Depends(any_user)]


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
async def signup(data: SignupIn, request: Request, response: Response, db: DB) -> SessionOut:
    await ratelimit.hit(f"signup:{ratelimit.client_ip(request)}", 5, 3600)
    service = AuthService(db)
    new = await service.signup(data, request.headers.get("user-agent"))
    return await _session_response(service, new, response)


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


@router.get("/me", response_model=SessionOut)
async def me(me: Me, db: DB) -> SessionOut:
    service = AuthService(db)
    user = await service.accounts.get_self(me)
    if user is None:
        raise unauthenticated()
    return SessionOut(
        user=await service.user_out(user), csrf_token=csrf_for_session(me.session_token)
    )
