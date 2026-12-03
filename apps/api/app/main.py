import logging
import re
import time
import uuid
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware

from app.access import COOKIE_NAME
from app.api import (
    admin,
    admin_ai,
    ai,
    announcements,
    auth,
    candidates,
    employers,
    health,
    jobs,
    payments,
    search,
    seekers,
    staff_chat,
    superadmin,
)
from app.config import get_settings
from app.db import dispose_engine
from app.errors import install_error_handlers
from app.logging_setup import configure_logging, loggable_path, request_id_var
from app.redis_client import close_redis
from app.route_check import declare_and_check_routes

log = logging.getLogger("lily.request")

_JOB_BOARD_PATH = re.compile(r"^/api/jobs(/[0-9a-fA-F-]{36})?/?$")


def is_job_board_path(path: str) -> bool:
    """GET /api/jobs and GET /api/jobs/{id} (not /apply, which is a POST anyway)."""
    return _JOB_BOARD_PATH.match(path) is not None


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    yield
    await dispose_engine()
    await close_redis()


def create_app() -> FastAPI:
    settings = get_settings()  # fails fast on unsafe production settings
    configure_logging(settings.log_level)
    # No /docs, /redoc or /openapi.json in production and staging. app.openapi() still builds the
    # schema in every environment: the route check and scripts.export_openapi read it from there.
    docs_on = not settings.is_production
    app = FastAPI(
        title="Lily API",
        version="0.1.0",
        lifespan=lifespan,
        docs_url="/docs" if docs_on else None,
        redoc_url="/redoc" if docs_on else None,
        openapi_url="/openapi.json" if docs_on else None,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
        allow_headers=["Content-Type", "X-CSRF-Token"],
    )

    @app.middleware("http")
    async def request_log(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        request_id_var.set(uuid.uuid4().hex[:12])
        started = time.perf_counter()
        response = await call_next(request)
        log.info(
            "request",
            extra={
                "ctx": {
                    "method": request.method,
                    "path": loggable_path(request.url.path),
                    "status": response.status_code,
                    "ms": round((time.perf_counter() - started) * 1000),
                }
            },
        )
        return response

    @app.middleware("http")
    async def job_board_cache_headers(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        """Keep a shared cache (Cloudflare) from storing anything personal on the job routes.

        The job list and detail show `applied` to a signed-in seeker, and a closed job only to
        a seeker who applied. A request that carries a session cookie therefore gets
        `private, no-store`, on errors too (a 404 for one person is a 200 for another). Every
        answer says `Vary: Cookie`. A request with no cookie gets the anonymous answer, which
        is the same for everyone, and its cache headers are left alone.
        """
        response = await call_next(request)
        if request.method in ("GET", "HEAD") and is_job_board_path(request.url.path):
            vary = [v.strip() for v in response.headers.get("vary", "").split(",") if v.strip()]
            if "cookie" not in {v.lower() for v in vary}:
                response.headers["Vary"] = ", ".join([*vary, "Cookie"])
            if COOKIE_NAME in request.cookies:
                response.headers["Cache-Control"] = "private, no-store"
        return response

    install_error_handlers(app)
    app.include_router(health.root_router)
    app.include_router(health.router, prefix="/api")
    app.include_router(auth.router, prefix="/api")
    app.include_router(seekers.router, prefix="/api")
    app.include_router(employers.router, prefix="/api")
    app.include_router(admin.router, prefix="/api")
    app.include_router(jobs.router, prefix="/api")
    app.include_router(search.router, prefix="/api")
    app.include_router(candidates.router, prefix="/api")
    app.include_router(payments.router, prefix="/api")
    app.include_router(ai.router, prefix="/api")
    app.include_router(admin_ai.router, prefix="/api")
    app.include_router(superadmin.router, prefix="/api")
    app.include_router(announcements.staff_router, prefix="/api")
    app.include_router(announcements.seeker_router, prefix="/api")
    app.include_router(staff_chat.router, prefix="/api")
    declare_and_check_routes(app)
    return app


app = create_app()
