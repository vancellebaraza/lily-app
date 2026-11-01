"""Every /api route must declare who may call it.

Two layers, both using public FastAPI behaviour:
1. LilyRouter refuses to register a route that has no access declaration, and copies the
   declaration into the route's OpenAPI entry as x-roles.
2. declare_and_check_routes() runs at startup and reads the generated OpenAPI document, so a
   route added some other way (for example straight onto the app) still stops the app.
"""

import inspect
from collections.abc import Callable, Sequence
from typing import Annotated, Any, get_args, get_origin, get_type_hints

from fastapi import APIRouter, FastAPI
from fastapi.params import Depends as DependsParam

from app.access import Access, PublicAccess

_HTTP_METHODS = {"get", "post", "put", "patch", "delete"}


def _depends_calls(endpoint: Callable[..., Any], dependencies: Sequence[Any] | None) -> list[Any]:
    calls: list[Any] = [d.dependency for d in dependencies or [] if isinstance(d, DependsParam)]
    try:
        hints = get_type_hints(endpoint, include_extras=True)
    except Exception:
        hints = {}
    for name, param in inspect.signature(endpoint).parameters.items():
        if isinstance(param.default, DependsParam):
            calls.append(param.default.dependency)
        hint = hints.get(name)
        if hint is not None and get_origin(hint) is Annotated:
            calls.extend(m.dependency for m in get_args(hint)[1:] if isinstance(m, DependsParam))
    return calls


def access_of(endpoint: Callable[..., Any], dependencies: Sequence[Any] | None) -> Any:
    for call in _depends_calls(endpoint, dependencies):
        if isinstance(call, Access | PublicAccess):
            return call
    return None


def describe(access: Access | PublicAccess) -> dict[str, Any]:
    if access.roles:
        roles = sorted(access.roles)
    else:
        roles = ["any"] if isinstance(access, Access) else ["public"]
    return {"x-roles": roles, "x-requires-approval": access.requires_approval}


class LilyRouter(APIRouter):
    def add_api_route(
        self,
        path: str,
        endpoint: Callable[..., Any],
        *,
        dependencies: Sequence[Any] | None = None,
        openapi_extra: dict[str, Any] | None = None,
        **kwargs: Any,
    ) -> None:
        access = access_of(endpoint, dependencies)
        if access is None:
            raise RuntimeError(
                f"route {path} ({endpoint.__name__}) has no access declaration; "
                "add Depends(public) or one of the role helpers from app.access"
            )
        extra = {**(openapi_extra or {}), **describe(access)}
        super().add_api_route(
            path, endpoint, dependencies=dependencies, openapi_extra=extra, **kwargs
        )


def declare_and_check_routes(app: FastAPI) -> None:
    """Fail startup if any /api operation in the OpenAPI document lacks x-roles."""
    missing = [
        f"{method.upper()} {path}"
        for path, item in app.openapi()["paths"].items()
        if path.startswith("/api")
        for method, op in item.items()
        if method in _HTTP_METHODS and "x-roles" not in op
    ]
    if missing:
        raise RuntimeError("routes without an access declaration: " + ", ".join(missing))
