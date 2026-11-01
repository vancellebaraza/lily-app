import httpx
import pytest
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from scripts import create_admin as script

PASSWORD = "a long admin passphrase"


async def test_created_admin_can_log_in_and_is_stored_safely(
    client: httpx.AsyncClient, owner_engine: AsyncEngine
) -> None:
    assert (
        await script.create_admin("Boss@Lily.example", "Site Admin", "254711000222", PASSWORD)
        == "created"
    )

    login = await client.post(
        "/api/auth/login", json={"email": "boss@lily.example", "password": PASSWORD}
    )
    assert login.status_code == 200
    user = login.json()["user"]
    assert user["role"] == "admin" and user["approval_status"] is None
    assert user["email_verified"] is True and user["phone"] == "254711000222"

    async with owner_engine.connect() as conn:
        stored = (await conn.execute(text("SELECT password_hash FROM users"))).scalar_one()
        audit = (await conn.execute(text("SELECT action FROM audit_log"))).scalars().all()
        everything = (
            await conn.execute(text("SELECT row_to_json(a)::text FROM audit_log a"))
        ).all()
    assert stored.startswith("$argon2id$") and PASSWORD not in stored
    assert audit == ["admin.create"]
    assert PASSWORD not in str(everything)


async def test_second_run_with_same_email_changes_nothing(owner_engine: AsyncEngine) -> None:
    await script.create_admin("boss@lily.example", "Site Admin", "254711000222", PASSWORD)
    again = await script.create_admin(
        "BOSS@lily.example", "Other", "254711000333", "different passphrase!"
    )
    assert again == "exists"
    async with owner_engine.connect() as conn:
        count = (await conn.execute(text("SELECT count(*) FROM users"))).scalar_one()
    assert count == 1


@pytest.mark.parametrize(
    ("email", "name", "phone", "password"),
    [
        ("boss@lily.example", "Admin", "254711000222", "short-pass"),
        ("not-an-email", "Admin", "254711000222", PASSWORD),
        ("boss@lily.example", "   ", "254711000222", PASSWORD),
        ("boss@lily.example", "Admin", "0711000222", PASSWORD),
    ],
)
async def test_bad_input_is_rejected_before_touching_the_database(
    owner_engine: AsyncEngine, email: str, name: str, phone: str, password: str
) -> None:
    with pytest.raises(ValueError):  # noqa: PT011
        await script.create_admin(email, name, phone, password)
    async with owner_engine.connect() as conn:
        assert (await conn.execute(text("SELECT count(*) FROM users"))).scalar_one() == 0


def test_main_reads_the_password_from_the_environment(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    seen: dict[str, str] = {}

    async def fake(email: str, name: str, phone: str, password: str) -> str:
        seen.update(email=email, password=password)
        return "created"

    monkeypatch.setattr(script, "create_admin", fake)
    for key, value in {
        "ADMIN_EMAIL": "boss@lily.example",
        "ADMIN_NAME": "Admin",
        "ADMIN_PHONE": "254711000222",
        "ADMIN_PASSWORD": PASSWORD,
    }.items():
        monkeypatch.setenv(key, value)
    assert script.main() == 0
    assert seen["password"] == PASSWORD
    assert PASSWORD not in capsys.readouterr().out


def test_main_prompts_without_echo_when_no_password_is_set(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    asked: list[str] = []

    def fake_getpass(prompt: str) -> str:
        asked.append(prompt)
        return PASSWORD

    async def fake(email: str, name: str, phone: str, password: str) -> str:
        assert password == PASSWORD
        return "created"

    monkeypatch.delenv("ADMIN_PASSWORD", raising=False)
    monkeypatch.setenv("ADMIN_EMAIL", "boss@lily.example")
    monkeypatch.setenv("ADMIN_NAME", "Admin")
    monkeypatch.setenv("ADMIN_PHONE", "254711000222")
    monkeypatch.setattr("getpass.getpass", fake_getpass)
    monkeypatch.setattr(script, "create_admin", fake)
    assert script.main() == 0
    assert asked and "assword" in asked[0]
