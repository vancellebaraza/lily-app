import logging
import time
import uuid
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware

from app.api import (
    admin,
    admin_ai,
    ai,
    auth,
    candidates,
    employers,
    health,
    jobs,
    payments,
    search,
    seekers,
)
from app.config import get_settings
from app.db import dispose_engine
from app.errors import install_error_handlers
from app.logging_setup import configure_logging, loggable_path, request_id_var
from app.redis_client import close_redis
from app.route_check import declare_and_check_routes

log = logging.getLogger("lily.request")


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    yield
    await dispose_engine()
    await close_redis()


def create_app() -> FastAPI:
    settings = get_settings()  # fails fast on unsafe production settings
    configure_logging(settings.log_level)
    app = FastAPI(title="Lily API", version="0.1.0", lifespan=lifespan)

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

    install_error_handlers(app)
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
    declare_and_check_routes(app)
    return app


app = create_app()
