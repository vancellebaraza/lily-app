"""One place that turns every failure into the contract error shape."""

import logging
from typing import Any

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

log = logging.getLogger(__name__)

_STATUS_CODES = {
    401: "unauthenticated",
    403: "forbidden",
    404: "not_found",
    409: "conflict",
    422: "validation_error",
    429: "rate_limited",
}


class AppError(Exception):
    def __init__(
        self,
        status: int,
        code: str,
        message: str,
        fields: dict[str, str] | None = None,
        headers: dict[str, str] | None = None,
    ) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message
        self.fields = fields
        self.headers = headers


def unauthenticated(message: str = "Please log in.") -> AppError:
    return AppError(401, "unauthenticated", message)


def forbidden(message: str = "You are not allowed to do that.") -> AppError:
    return AppError(403, "forbidden", message)


def not_approved() -> AppError:
    return AppError(403, "not_approved", "Your employer account is not approved yet.")


def not_unlocked() -> AppError:
    return AppError(403, "not_unlocked", "Unlock this candidate to see contact details.")


def not_found(message: str = "Not found.") -> AppError:
    return AppError(404, "not_found", message)


def conflict(message: str, fields: dict[str, str] | None = None) -> AppError:
    return AppError(409, "conflict", message, fields)


def validation_error(message: str, fields: dict[str, str] | None = None) -> AppError:
    return AppError(422, "validation_error", message, fields)


def rate_limited(retry_after: int = 60) -> AppError:
    return AppError(
        429,
        "rate_limited",
        "Too many attempts. Try again later.",
        headers={"Retry-After": str(retry_after)},
    )


def error_body(code: str, message: str, fields: dict[str, str] | None = None) -> dict[str, Any]:
    body: dict[str, Any] = {"code": code, "message": message}
    if fields:
        body["fields"] = fields
    return {"error": body}


def install_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(AppError)
    async def _app_error(_: Request, exc: AppError) -> JSONResponse:
        return JSONResponse(
            error_body(exc.code, exc.message, exc.fields), exc.status, headers=exc.headers
        )

    @app.exception_handler(RequestValidationError)
    async def _validation(_: Request, exc: RequestValidationError) -> JSONResponse:
        fields: dict[str, str] = {}
        for err in exc.errors():
            loc = [str(p) for p in err["loc"] if p not in ("body", "query", "path")]
            fields.setdefault(".".join(loc) or "request", str(err["msg"]))
        return JSONResponse(error_body("validation_error", "Some fields are invalid.", fields), 422)

    @app.exception_handler(StarletteHTTPException)
    async def _http(_: Request, exc: StarletteHTTPException) -> JSONResponse:
        code = _STATUS_CODES.get(exc.status_code, "error")
        return JSONResponse(error_body(code, str(exc.detail)), exc.status_code)

    @app.exception_handler(Exception)
    async def _unhandled(_: Request, exc: Exception) -> JSONResponse:
        log.exception("unhandled error", extra={"ctx": {"type": type(exc).__name__}})
        return JSONResponse(error_body("internal_error", "Something went wrong."), 500)
