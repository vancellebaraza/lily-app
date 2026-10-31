"""Fills the DEVELOPMENT database with sample people, jobs and courses.

Run from apps/api:  python -m scripts.seed_dev
Safe to run twice. Refuses to run in production. Every account uses the password
"Password123!". Admins are never seeded; use  python -m scripts.create_admin.
"""

import asyncio
import uuid

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection, create_async_engine

from app.config import get_settings
from app.security import hash_email, hash_password

PASSWORD = "Password123!"  # noqa: S105

# email, name, phone, headline, location, expected salary, [(skill, years)]
SEEKERS = [
    (
        "amina@example.com",
        "Amina Wanjiru",
        "254711000001",
        "Accountant",
        "Nairobi",
        90000,
        [("excel", 5), ("accounting", 6), ("quickbooks", 3)],
    ),
    (
        "brian@example.com",
        "Brian Otieno",
        "254711000002",
        "Backend developer",
        "Mombasa",
        150000,
        [("python", 4), ("postgresql", 3), ("docker", 2)],
    ),
    (
        "cynthia@example.com",
        "Cynthia Achieng",
        "254711000003",
        "Sales executive",
        "Nairobi",
        70000,
        [("sales", 4), ("negotiation", 3)],
    ),
    (
        "daniel@example.com",
        "Daniel Kiprop",
        "254711000004",
        "Data analyst",
        "Kisumu",
        110000,
        [("excel", 3), ("sql", 4), ("python", 2)],
    ),
]
EMPLOYERS = [
    ("hr@acme.example", "Grace Mwangi", "254722000001", "Acme Ltd", "Finance", "Nairobi"),
    (
        "jobs@savanna.example",
        "Peter Njoroge",
        "254722000002",
        "Savanna Tech",
        "Software",
        "Mombasa",
    ),
]
COURSES = [
    ("Excel for Office Work", "Spreadsheets from scratch.", 1500),
    ("Interview Skills", "Prepare and perform in interviews.", 800),
]


async def _skill(conn: AsyncConnection, name: str) -> uuid.UUID:
    row = await conn.execute(
        text(
            "INSERT INTO skills (name) VALUES (:n) "
            "ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name RETURNING id"
        ),
        {"n": name},
    )
    skill_id: uuid.UUID = row.scalar_one()
    return skill_id


async def _user(
    conn: AsyncConnection, email: str, name: str, phone: str, role: str
) -> uuid.UUID | None:
    existing = await conn.execute(
        text("SELECT id FROM users WHERE email_hash = :h"), {"h": hash_email(email)}
    )
    if existing.first():
        return None
    uid = uuid.uuid4()
    seeker = role == "seeker"
    await conn.execute(
        text(
            "INSERT INTO users (id, email_hash, email, phone, password_hash, full_name, role, "
            "email_verified, approval_status) VALUES (:id, :h, :e, :p, :pw, :n, :r, true, :a)"
        ),
        {
            "id": uid,
            "h": hash_email(email),
            "e": None if seeker else email,
            "p": None if seeker else phone,
            "pw": hash_password(PASSWORD),
            "n": name,
            "r": role,
            "a": "approved" if role == "employer" else None,
        },
    )
    return uid


async def main() -> None:
    settings = get_settings()
    if settings.is_production:
        raise SystemExit("Refusing to seed a production database.")
    engine = create_async_engine(settings.migrator_database_url)
    async with engine.begin() as conn:
        for email, name, phone, headline, location, salary, skills in SEEKERS:
            uid = await _user(conn, email, name, phone, "seeker")
            if uid is None:
                continue
            await conn.execute(
                text(
                    "INSERT INTO seeker_profiles (user_id, headline, summary, location, "
                    "expected_salary, availability, completeness, years_experience, status, "
                    "skill_names) VALUES (:id, :h, 'Sample profile for development.', :l, :s, "
                    "'now', 80, :y, 'approved', :sk)"
                ),
                {
                    "id": uid,
                    "h": headline,
                    "l": location,
                    "s": salary,
                    "y": max(y for _, y in skills),
                    "sk": [s for s, _ in skills],
                },
            )
            for skill, years in skills:
                await conn.execute(
                    text(
                        "INSERT INTO seeker_skills (seeker_id, skill_id, years) VALUES (:u, :k, :y)"
                    ),
                    {"u": uid, "k": await _skill(conn, skill), "y": years},
                )
            await conn.execute(
                text("SELECT upsert_seeker_contact(:id, :e, :p)"),
                {"id": uid, "e": email, "p": phone},
            )
        for email, name, phone, company, industry, location in EMPLOYERS:
            uid = await _user(conn, email, name, phone, "employer")
            if uid is None:
                continue
            await conn.execute(
                text(
                    "INSERT INTO employer_profiles (user_id, company_name, industry, location) "
                    "VALUES (:u, :c, :i, :l)"
                ),
                {"u": uid, "c": company, "i": industry, "l": location},
            )
            job = (
                await conn.execute(
                    text(
                        "INSERT INTO jobs (employer_id, title, description, location, "
                        "salary_max, status, min_experience_years) VALUES (:u, :t, "
                        "'Sample job for development.', :l, 160000, 'open', 2) RETURNING id"
                    ),
                    {"u": uid, "t": f"{industry} specialist", "l": location},
                )
            ).scalar_one()
            await conn.execute(
                text("INSERT INTO job_skills (job_id, skill_id, min_years) VALUES (:j, :k, 2)"),
                {"j": job, "k": await _skill(conn, "excel")},
            )
        for title, description, price in COURSES:
            await conn.execute(
                text(
                    "INSERT INTO courses (title, description, price_kes, published) "
                    "SELECT :t, :d, :p, true "
                    "WHERE NOT EXISTS (SELECT 1 FROM courses WHERE title = :t)"
                ),
                {"t": title, "d": description, "p": price},
            )
    await engine.dispose()
    print(f"Seeded. Log in with any seeded email and the password {PASSWORD}")


if __name__ == "__main__":
    asyncio.run(main())
