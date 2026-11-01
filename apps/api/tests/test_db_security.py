import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError, IntegrityError, ProgrammingError
from sqlalchemy.ext.asyncio import AsyncEngine, create_async_engine

from tests.helpers import make_payment, make_seeker_with_contact, make_user


async def _count(conn, sql: str, **params) -> int:  # type: ignore[no-untyped-def]
    return int((await conn.execute(text(sql), params)).scalar_one())


# --- rule 2: lily_app has no access to seeker_contacts -----------------------------------


async def test_app_login_cannot_touch_seeker_contacts(
    owner_engine: AsyncEngine, app_engine: AsyncEngine
) -> None:
    async with owner_engine.begin() as conn:
        sid = await make_seeker_with_contact(conn)
    for sql in (
        "SELECT * FROM seeker_contacts",
        "SELECT count(*) FROM seeker_contacts",
        "INSERT INTO seeker_contacts (seeker_id, email, phone) VALUES (gen_random_uuid(), 'a', '254700000000')",
        "UPDATE seeker_contacts SET email = 'x'",
        "DELETE FROM seeker_contacts",
    ):
        async with app_engine.connect() as conn:
            with pytest.raises(ProgrammingError, match="permission denied"):
                await conn.execute(text(sql))
    assert sid  # the row exists; lily_app just cannot see it


async def test_readonly_login_cannot_read_contacts_or_password_hashes() -> None:
    engine = create_async_engine(
        "postgresql+asyncpg://lily_readonly:lily_readonly_dev@127.0.0.1:5433/lily_test"
    )
    try:
        for sql in (
            "SELECT * FROM seeker_contacts",
            "SELECT password_hash FROM users",
            "SELECT * FROM sessions",
            "SELECT email FROM users",
        ):
            async with engine.connect() as conn:
                with pytest.raises(ProgrammingError, match="permission denied"):
                    await conn.execute(text(sql))
        async with engine.connect() as conn:
            assert await _count(conn, "SELECT count(*) FROM users") == 0
    finally:
        await engine.dispose()


# --- rule 3: contact only through get_unlocked_contact ----------------------------------


async def test_contact_needs_unlock_and_is_audited(
    owner_engine: AsyncEngine, app_engine: AsyncEngine
) -> None:
    async with owner_engine.begin() as conn:
        seeker = await make_seeker_with_contact(conn, "jane@example.com", "254711111111")
        employer = await make_user(conn, "employer")

    async with app_engine.begin() as conn:
        rows = (
            await conn.execute(
                text("SELECT * FROM get_unlocked_contact(:e, :s)"), {"e": employer, "s": seeker}
            )
        ).all()
        assert rows == []

    async with owner_engine.begin() as conn:
        pid = await make_payment(conn, employer, "unlock", seeker)
        await conn.execute(text("SELECT fulfil_payment('ws_CO_1', 'RCPT1')"))
        assert pid

    async with app_engine.begin() as conn:
        rows = (
            await conn.execute(
                text("SELECT email, phone FROM get_unlocked_contact(:e, :s)"),
                {"e": employer, "s": seeker},
            )
        ).all()
        assert [tuple(r) for r in rows] == [("jane@example.com", "254711111111")]
        logged = await _count(
            conn,
            "SELECT count(*) FROM audit_log WHERE action = 'contact.view' AND actor_id = :e",
            e=employer,
        )
        assert logged == 1


async def test_other_employer_does_not_get_contact(
    owner_engine: AsyncEngine, app_engine: AsyncEngine
) -> None:
    async with owner_engine.begin() as conn:
        seeker = await make_seeker_with_contact(conn)
        paying = await make_user(conn, "employer")
        other = await make_user(conn, "employer")
        await make_payment(conn, paying, "unlock", seeker)
        await conn.execute(text("SELECT fulfil_payment('ws_CO_1', 'R')"))
    async with app_engine.begin() as conn:
        rows = (
            await conn.execute(
                text("SELECT * FROM get_unlocked_contact(:e, :s)"), {"e": other, "s": seeker}
            )
        ).all()
        assert rows == []


async def test_seeker_can_read_own_contact(
    owner_engine: AsyncEngine, app_engine: AsyncEngine
) -> None:
    async with owner_engine.begin() as conn:
        seeker = await make_seeker_with_contact(conn, "me@example.com", "254722222222")
    async with app_engine.begin() as conn:
        rows = (
            await conn.execute(
                text("SELECT email FROM get_unlocked_contact(:s, :s)"), {"s": seeker}
            )
        ).all()
        assert [tuple(r) for r in rows] == [("me@example.com",)]


async def test_upsert_contact_rejects_non_seeker(
    app_engine: AsyncEngine, owner_engine: AsyncEngine
) -> None:
    async with owner_engine.begin() as conn:
        employer = await make_user(conn, "employer")
    async with app_engine.connect() as conn:
        with pytest.raises(DBAPIError, match="not a seeker"):
            await conn.execute(
                text("SELECT upsert_seeker_contact(:id, 'a@b.co', '254700000000')"),
                {"id": employer},
            )


# --- rule 4: fulfil_payment ----------------------------------------------------------------


async def test_fulfil_payment_is_idempotent_for_unlock(owner_engine: AsyncEngine) -> None:
    async with owner_engine.begin() as conn:
        seeker = await make_seeker_with_contact(conn)
        employer = await make_user(conn, "employer")
        await make_payment(conn, employer, "unlock", seeker)
        results = [
            (await conn.execute(text("SELECT fulfil_payment('ws_CO_1', 'R1')"))).scalar_one()
            for _ in range(3)
        ]
        assert results == ["fulfilled", "already_paid", "already_paid"]
        assert await _count(conn, "SELECT count(*) FROM unlocks") == 1
        assert await _count(conn, "SELECT count(*) FROM notifications") == 1
        status = (await conn.execute(text("SELECT status, mpesa_receipt FROM payments"))).one()
        assert tuple(status) == ("paid", "R1")


async def test_fulfil_payment_enrolls_once_for_course(owner_engine: AsyncEngine) -> None:
    async with owner_engine.begin() as conn:
        user = await make_user(conn, "seeker")
        course = (
            await conn.execute(
                text(
                    "INSERT INTO courses (title, price_kes, published) VALUES ('C', 1000, true) RETURNING id"
                )
            )
        ).scalar_one()
        await make_payment(conn, user, "course", course, amount=1000)
        for _ in range(2):
            await conn.execute(text("SELECT fulfil_payment('ws_CO_1', 'R')"))
        assert await _count(conn, "SELECT count(*) FROM enrollments") == 1


async def test_fulfil_payment_unknown_and_failed(owner_engine: AsyncEngine) -> None:
    async with owner_engine.begin() as conn:
        assert (
            await conn.execute(text("SELECT fulfil_payment('nope', 'R')"))
        ).scalar_one() == "not_found"
        seeker = await make_seeker_with_contact(conn)
        employer = await make_user(conn, "employer")
        await make_payment(conn, employer, "unlock", seeker)
        await conn.execute(text("UPDATE payments SET status = 'failed'"))
        assert (
            await conn.execute(text("SELECT fulfil_payment('ws_CO_1', 'R')"))
        ).scalar_one() == "failed"
        assert await _count(conn, "SELECT count(*) FROM unlocks") == 0


async def test_app_login_cannot_grant_itself_unlocks_or_mark_paid(
    owner_engine: AsyncEngine, app_engine: AsyncEngine
) -> None:
    async with owner_engine.begin() as conn:
        seeker = await make_seeker_with_contact(conn)
        employer = await make_user(conn, "employer")
        pid = await make_payment(conn, employer, "unlock", seeker)

    async with app_engine.connect() as conn:
        with pytest.raises(ProgrammingError, match="permission denied"):
            await conn.execute(
                text(
                    "INSERT INTO unlocks (employer_id, seeker_id, payment_id) VALUES (:e, :s, :p)"
                ),
                {"e": employer, "s": seeker, "p": pid},
            )
    async with app_engine.connect() as conn:
        with pytest.raises(ProgrammingError, match="permission denied"):
            await conn.execute(
                text(
                    "INSERT INTO enrollments (user_id, course_id) VALUES (gen_random_uuid(), gen_random_uuid())"
                )
            )
    # Updating status straight to 'paid' is stopped by the trigger, not just by convention.
    async with app_engine.connect() as conn:
        with pytest.raises(DBAPIError, match="fulfil_payment"):
            await conn.execute(
                text("UPDATE payments SET status = 'paid', paid_at = now() WHERE id = :p"),
                {"p": pid},
            )


async def test_audit_log_is_append_only_for_app_login(
    owner_engine: AsyncEngine, app_engine: AsyncEngine
) -> None:
    async with app_engine.begin() as conn:
        await conn.execute(text("INSERT INTO audit_log (action) VALUES ('x')"))
    for sql in ("UPDATE audit_log SET action = 'y'", "DELETE FROM audit_log"):
        async with app_engine.connect() as conn:
            with pytest.raises(ProgrammingError, match="permission denied"):
                await conn.execute(text(sql))


# --- constraints ---------------------------------------------------------------------------


async def test_check_constraints_reject_bad_rows(owner_engine: AsyncEngine) -> None:
    async with owner_engine.connect() as conn:
        with pytest.raises(IntegrityError):  # employers must have an approval status
            await conn.execute(
                text(
                    "INSERT INTO users (email_hash, email, phone, password_hash, full_name, role) "
                    "VALUES (repeat('a',64), 'a@b.co', '254700000000', 'x', 'N', 'employer')"
                )
            )
    async with owner_engine.connect() as conn:
        with pytest.raises(IntegrityError):  # bad phone shape
            await conn.execute(
                text(
                    "INSERT INTO users (email_hash, email, phone, password_hash, full_name, role) "
                    "VALUES (repeat('b',64), 'a@b.co', '0712345678', 'x', 'N', 'admin')"
                )
            )
    async with owner_engine.connect() as conn:
        with pytest.raises(IntegrityError):  # seekers may not keep contact on users
            await conn.execute(
                text(
                    "INSERT INTO users (email_hash, email, phone, password_hash, full_name, role) "
                    "VALUES (repeat('c',64), 'a@b.co', '254700000000', 'x', 'N', 'seeker')"
                )
            )
    async with owner_engine.connect() as conn:
        with pytest.raises(IntegrityError):  # money must be positive
            seeker = await make_user(conn, "seeker")
            await make_payment(conn, seeker, "course", seeker, amount=0)


async def test_scoring_weights_are_seeded(owner_engine: AsyncEngine) -> None:
    async with owner_engine.connect() as conn:
        value = (
            await conn.execute(text("SELECT value FROM settings WHERE key = 'scoring_weights'"))
        ).scalar_one()
    assert sum(value.values()) == 100
    assert value["skills"] == 40
