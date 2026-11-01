import pytest
from fastapi import Depends, FastAPI

from app.access import admin_only, public
from app.route_check import LilyRouter, declare_and_check_routes
from scripts.export_openapi import OPENAPI_PATH, render


def test_app_refuses_to_start_when_a_route_has_no_access_declaration() -> None:
    app = FastAPI()

    @app.get("/api/forgotten")
    async def forgotten() -> dict[str, str]:
        return {}

    with pytest.raises(RuntimeError, match="forgotten"):
        declare_and_check_routes(app)


def test_router_rejects_a_route_without_declaration_at_definition_time() -> None:
    router = LilyRouter()
    with pytest.raises(RuntimeError, match="no access declaration"):

        @router.get("/api/oops")
        async def oops() -> dict[str, str]:
            return {}


def test_declared_routes_pass_and_are_described_in_openapi() -> None:
    app = FastAPI()
    router = LilyRouter(prefix="/api")

    @router.get("/open", dependencies=[Depends(public)])
    async def open_route() -> dict[str, str]:
        return {}

    @router.get("/secret", dependencies=[Depends(admin_only)])
    async def secret() -> dict[str, str]:
        return {}

    app.include_router(router)
    declare_and_check_routes(app)
    paths = app.openapi()["paths"]
    assert paths["/api/open"]["get"]["x-roles"] == ["public"]
    assert paths["/api/secret"]["get"]["x-roles"] == ["admin"]


def test_committed_openapi_file_is_current() -> None:
    assert OPENAPI_PATH.read_text(encoding="utf-8") == render(), (
        "openapi.json is out of date. Run: python -m scripts.export_openapi"
    )
