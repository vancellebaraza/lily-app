from typing import Any
from urllib.parse import urlparse

import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from app.integrations.storage import get_storage
from app.integrations.storage.mock import MemoryStorage
from app.schemas.cv import DOCX, MAX_CV_BYTES, PDF
from tests.actors import Actor, make_actor
from tests.test_seeker_profile import FULL

BASE = "/api/seekers/me/cv"


@pytest.fixture(autouse=True)
def storage() -> MemoryStorage:
    store = get_storage()
    assert isinstance(store, MemoryStorage)
    store.objects.clear()
    return store


async def seeker(engine: AsyncEngine) -> Actor:
    return await make_actor(engine, "seeker")


async def ask(
    client: httpx.AsyncClient,
    actor: Actor,
    *,
    filename: str = "cv.pdf",
    content_type: str = PDF,
    size: int = 1000,
) -> httpx.Response:
    body = {"filename": filename, "content_type": content_type, "size": size}
    return await client.post(f"{BASE}/upload-url", json=body, headers=actor.headers())


def key_of(upload_url: str) -> str:
    return urlparse(upload_url).path.removeprefix("/")


async def upload(
    client: httpx.AsyncClient,
    store: MemoryStorage,
    actor: Actor,
    *,
    filename: str = "cv.pdf",
    content_type: str = PDF,
    data: bytes = b"x" * 1000,
) -> str:
    """The whole browser journey up to, but not including, confirm. Returns the object key."""
    r = await ask(client, actor, filename=filename, content_type=content_type, size=len(data))
    assert r.status_code == 200, r.text
    key = key_of(r.json()["upload_url"])
    store.put(key, data, content_type)
    return key


async def confirm(client: httpx.AsyncClient, actor: Actor) -> httpx.Response:
    return await client.post(f"{BASE}/confirm", headers=actor.headers())


# --- upload-url -----------------------------------------------------------------------


async def test_upload_url_shape_and_server_built_key(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await seeker(owner_engine)
    r = await ask(client, me, filename="../../etc/My CV.pdf")
    assert r.status_code == 200
    body = r.json()
    assert body["method"] == "PUT" and body["expires_in"] == 600
    assert body["headers"] == {"Content-Type": PDF}
    key = key_of(body["upload_url"])
    prefix = f"cvs/{me.user_id}/"
    assert key.startswith(prefix) and key.endswith(".pdf") and "My" not in key
    async with owner_engine.connect() as conn:
        row = (await conn.execute(text("SELECT filename, status, object_key FROM files"))).one()
    assert tuple(row) == ("My CV.pdf", "pending", key)  # the folder part of the name is dropped


async def test_docx_gets_a_docx_key(client: httpx.AsyncClient, owner_engine: AsyncEngine) -> None:
    r = await ask(client, await seeker(owner_engine), filename="cv.docx", content_type=DOCX)
    assert key_of(r.json()["upload_url"]).endswith(".docx")


@pytest.mark.parametrize(
    ("change", "field"),
    [
        ({"content_type": "image/png"}, "content_type"),
        ({"content_type": "application/msword"}, "content_type"),
        ({"content_type": "text/html"}, "content_type"),
        ({"size": MAX_CV_BYTES + 1}, "size"),
        ({"size": 0}, "size"),
        ({"size": "100"}, "size"),
        ({"filename": ""}, "filename"),
        ({"filename": "x" * 201}, "filename"),
    ],
)
async def test_upload_url_rejects_bad_requests(
    client: httpx.AsyncClient,
    owner_engine: AsyncEngine,
    storage: MemoryStorage,
    change: dict[str, Any],
    field: str,
) -> None:
    me = await seeker(owner_engine)
    body = {"filename": "cv.pdf", "content_type": PDF, "size": 1000, **change}
    r = await client.post(f"{BASE}/upload-url", json=body, headers=me.headers())
    assert r.status_code == 422
    error = r.json()["error"]
    assert error["code"] == "validation_error" and field in error["fields"]
    async with owner_engine.connect() as conn:
        assert (await conn.execute(text("SELECT count(*) FROM files"))).scalar_one() == 0


async def test_exactly_five_megabytes_is_allowed(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    assert (await ask(client, await seeker(owner_engine), size=MAX_CV_BYTES)).status_code == 200


async def test_a_client_supplied_key_is_refused(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await seeker(owner_engine)
    body = {"filename": "a.pdf", "content_type": PDF, "size": 10, "key": "cvs/someone/else.pdf"}
    r = await client.post(f"{BASE}/upload-url", json=body, headers=me.headers())
    assert r.status_code == 422 and "key" in r.json()["error"]["fields"]


async def test_upload_url_is_limited_to_ten_an_hour_per_user(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    me = await seeker(owner_engine)
    codes = [(await ask(client, me)).status_code for _ in range(11)]
    assert codes == [200] * 10 + [429]
    other = await seeker(owner_engine)
    assert (await ask(client, other)).status_code == 200


async def test_a_new_upload_url_replaces_the_old_pending_one(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, storage: MemoryStorage
) -> None:
    me = await seeker(owner_engine)
    first = await upload(client, storage, me)
    second = key_of((await ask(client, me)).json()["upload_url"])
    assert first != second and first not in storage.objects
    async with owner_engine.connect() as conn:
        assert (await conn.execute(text("SELECT count(*) FROM files"))).scalar_one() == 1


# --- confirm --------------------------------------------------------------------------


async def test_confirm_makes_the_cv_active_and_returns_the_profile(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, storage: MemoryStorage
) -> None:
    me = await seeker(owner_engine)
    await client.put("/api/seekers/me", json=FULL, headers=me.headers())
    await upload(client, storage, me, data=b"y" * 2048)
    r = await confirm(client, me)
    assert r.status_code == 200
    body = r.json()
    assert set(body) == set(FULL) | {"completeness", "cv"}
    assert body["cv"]["filename"] == "cv.pdf" and body["cv"]["size"] == 2048
    assert body["cv"]["uploaded_at"].endswith(("Z", "+00:00"))
    assert body["completeness"] == 100
    assert (await client.get("/api/seekers/me", headers=me.headers())).json() == body


async def test_confirm_without_asking_for_an_upload_is_a_422(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    r = await confirm(client, await seeker(owner_engine))
    assert r.status_code == 422 and r.json()["error"]["code"] == "validation_error"


async def test_confirm_when_the_file_was_never_uploaded_is_a_422_and_can_be_retried(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, storage: MemoryStorage
) -> None:
    me = await seeker(owner_engine)
    key = key_of((await ask(client, me)).json()["upload_url"])
    assert (await confirm(client, me)).status_code == 422
    storage.put(key, b"x" * 1000, PDF)
    assert (await confirm(client, me)).status_code == 200


async def test_confirm_rejects_and_deletes_a_file_over_the_limit(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, storage: MemoryStorage
) -> None:
    me = await seeker(owner_engine)
    key = key_of((await ask(client, me)).json()["upload_url"])
    storage.put(key, b"x" * (MAX_CV_BYTES + 1), PDF)
    r = await confirm(client, me)
    assert r.status_code == 422 and "5 MB" in r.json()["error"]["message"]
    assert key not in storage.objects
    assert (await client.get("/api/seekers/me", headers=me.headers())).json()["cv"] is None


async def test_confirm_rejects_and_deletes_a_file_of_the_wrong_type(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, storage: MemoryStorage
) -> None:
    me = await seeker(owner_engine)
    key = key_of((await ask(client, me)).json()["upload_url"])
    storage.put(key, b"<html>", "text/html")
    r = await confirm(client, me)
    assert r.status_code == 422
    assert key not in storage.objects
    async with owner_engine.connect() as conn:
        assert (await conn.execute(text("SELECT count(*) FROM files"))).scalar_one() == 0


async def test_another_users_object_cannot_be_confirmed(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, storage: MemoryStorage
) -> None:
    alice, mallory = await seeker(owner_engine), await seeker(owner_engine)
    alice_key = await upload(client, storage, alice)
    # Mallory has her own pending upload but nothing in it, and tries to point at Alice's key.
    await ask(client, mallory)
    r = await client.post(f"{BASE}/confirm", json={"key": alice_key}, headers=mallory.headers())
    assert r.status_code == 422
    assert alice_key in storage.objects  # untouched
    assert (await confirm(client, alice)).status_code == 200
    mine = await client.get("/api/seekers/me", headers=mallory.headers())
    assert mine.json()["cv"] is None


async def test_replacing_a_cv_deletes_the_old_object(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, storage: MemoryStorage
) -> None:
    me = await seeker(owner_engine)
    old = await upload(client, storage, me, filename="old.pdf")
    await confirm(client, me)
    new = await upload(client, storage, me, filename="new.docx", content_type=DOCX, data=b"z" * 50)
    r = await confirm(client, me)
    assert r.status_code == 200 and r.json()["cv"]["filename"] == "new.docx"
    assert old not in storage.objects and new in storage.objects
    async with owner_engine.connect() as conn:
        assert (await conn.execute(text("SELECT count(*) FROM files"))).scalar_one() == 1


async def test_a_failed_replacement_keeps_the_current_cv(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, storage: MemoryStorage
) -> None:
    me = await seeker(owner_engine)
    old = await upload(client, storage, me, filename="keep.pdf")
    await confirm(client, me)
    key = key_of((await ask(client, me, filename="bad.pdf")).json()["upload_url"])
    storage.put(key, b"x", "text/plain")
    assert (await confirm(client, me)).status_code == 422
    body = (await client.get("/api/seekers/me", headers=me.headers())).json()
    assert body["cv"]["filename"] == "keep.pdf" and old in storage.objects


# --- download and delete --------------------------------------------------------------


async def test_download_url(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, storage: MemoryStorage
) -> None:
    me = await seeker(owner_engine)
    none = await client.get(f"{BASE}/download-url", headers=me.headers())
    assert none.status_code == 404 and none.json()["error"]["code"] == "not_found"
    key = await upload(client, storage, me)
    await confirm(client, me)
    r = await client.get(f"{BASE}/download-url", headers=me.headers())
    assert r.status_code == 200 and r.json()["expires_in"] == 300
    assert key in r.json()["download_url"]


async def test_one_seeker_cannot_get_a_download_link_for_anothers_cv(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, storage: MemoryStorage
) -> None:
    alice, bob = await seeker(owner_engine), await seeker(owner_engine)
    key = await upload(client, storage, alice)
    await confirm(client, alice)
    r = await client.get(f"{BASE}/download-url", headers=bob.headers())
    assert r.status_code == 404 and key not in r.text


async def test_delete_removes_the_object_and_clears_the_fields(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, storage: MemoryStorage
) -> None:
    me = await seeker(owner_engine)
    await client.put("/api/seekers/me", json=FULL, headers=me.headers())
    key = await upload(client, storage, me)
    assert (await confirm(client, me)).json()["completeness"] == 100
    r = await client.delete(BASE, headers=me.headers())
    assert r.status_code == 204
    assert key not in storage.objects
    body = (await client.get("/api/seekers/me", headers=me.headers())).json()
    assert body["cv"] is None and body["completeness"] == 90
    async with owner_engine.connect() as conn:
        assert (await conn.execute(text("SELECT count(*) FROM files"))).scalar_one() == 0
        cv_id = (await conn.execute(text("SELECT cv_file_id FROM seeker_profiles"))).scalar_one()
    assert cv_id is None
    assert (await client.delete(BASE, headers=me.headers())).status_code == 204  # safe to repeat


async def test_delete_needs_the_csrf_token(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, storage: MemoryStorage
) -> None:
    me = await seeker(owner_engine)
    key = await upload(client, storage, me)
    await confirm(client, me)
    r = await client.delete(BASE, headers=me.headers(write=False))
    assert r.status_code == 403
    assert key in storage.objects


# --- completeness and who may call ----------------------------------------------------


async def test_completeness_counts_the_cv_and_saving_the_profile_keeps_it(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, storage: MemoryStorage
) -> None:
    me = await seeker(owner_engine)
    await upload(client, storage, me)
    assert (await confirm(client, me)).json()["completeness"] == 10
    saved = await client.put("/api/seekers/me", json=FULL, headers=me.headers())
    assert saved.json()["completeness"] == 100
    assert saved.json()["cv"]["filename"] == "cv.pdf"
    echoed = {**saved.json()}  # a client may send back exactly what it read
    again = await client.put("/api/seekers/me", json=echoed, headers=me.headers())
    assert again.status_code == 200 and again.json()["cv"]["filename"] == "cv.pdf"


@pytest.mark.parametrize("role", ["employer", "admin"])
async def test_employer_and_admin_get_403_on_every_cv_route(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, role: str
) -> None:
    actor = await make_actor(owner_engine, role)
    body = {"filename": "cv.pdf", "content_type": PDF, "size": 10}
    calls = [
        client.post(f"{BASE}/upload-url", json=body, headers=actor.headers()),
        client.post(f"{BASE}/confirm", headers=actor.headers()),
        client.get(f"{BASE}/download-url", headers=actor.headers()),
        client.delete(BASE, headers=actor.headers()),
    ]
    for call in calls:
        r = await call
        assert r.status_code == 403 and r.json()["error"]["code"] == "forbidden"


async def test_anonymous_gets_401(client: httpx.AsyncClient) -> None:
    assert (await client.get(f"{BASE}/download-url")).status_code == 401
    assert (await client.post(f"{BASE}/confirm")).status_code == 401
