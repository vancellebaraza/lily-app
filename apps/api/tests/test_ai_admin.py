"""Admin AI: advisory summary of an employer's signup details. It must never decide anything."""

import json
import uuid
from datetime import UTC, datetime
from typing import Any

import httpx
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from app.schemas.approvals import ApprovalItem
from app.schemas.employer import EmployerProfileOut
from app.services.ai_admin import rule_flags, website_label
from tests.actors import Actor, make_actor
from tests.ai_helpers import AiEnv, ScriptedProvider
from tests.test_ai import error_code, usage_rows

PHONE = "254711000222"


def url(employer_id: uuid.UUID) -> str:
    return f"/api/admin/ai/employers/{employer_id}/summary"


async def employer(
    engine: AsyncEngine,
    *,
    email: str | None = None,
    approval: str = "pending",
    **company: str,
) -> Actor:
    boss = await make_actor(engine, "employer", approval=approval)
    details = {
        "company_name": "Lakeview Traders",
        "industry": "Retail",
        "size": "11-50",
        "location": "Kisumu",
        "website": "https://www.lakeview.co.ke",
        "description": "We run three grocery shops in Kisumu and hire shop assistants and "
        "cashiers across the lakeside region every year.",
    }
    details.update(company)
    email = email or f"owner.{boss.user_id.hex[:8]}@lakeview.co.ke"
    async with engine.begin() as conn:
        await conn.execute(
            text("UPDATE users SET email = :e, phone = :p WHERE id = :u"),
            {"e": email, "p": PHONE, "u": boss.user_id},
        )
        await conn.execute(
            text(
                "UPDATE employer_profiles SET company_name = :company_name, industry = :industry, "
                "size = :size, location = :location, website = :website, "
                "description = :description WHERE user_id = :u"
            ),
            {**details, "u": boss.user_id},
        )
    return boss


async def snapshot(engine: AsyncEngine) -> dict[str, Any]:
    async with engine.connect() as conn:
        users = (await conn.execute(text("SELECT * FROM users ORDER BY id"))).all()
        profiles = (await conn.execute(text("SELECT * FROM employer_profiles ORDER BY 1"))).all()
        audit = (await conn.execute(text("SELECT count(*) FROM audit_log"))).scalar_one()
    return {
        "users": [tuple(r) for r in users],
        "profiles": [tuple(r) for r in profiles],
        "audit": audit,
    }


async def test_summary_is_advisory_and_never_changes_approval_state(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, ai: AiEnv
) -> None:
    admin = await make_actor(owner_engine, "admin")
    boss = await employer(owner_engine)
    other = await employer(owner_engine, approval="rejected")
    before = await snapshot(owner_engine)
    for who in (boss, other):
        r = await client.post(url(who.user_id), headers=admin.headers())
        assert r.status_code == 200, r.text
        body = r.json()
        assert body["advisory"] is True and body["employer_id"] == str(who.user_id)
        assert body["company_name"] == "Lakeview Traders"
        assert "Lakeview Traders" in body["summary"] and "Retail" in body["summary"]
        assert set(body) == {"employer_id", "company_name", "summary", "flags", "advisory", "usage"}
    assert await snapshot(owner_engine) == before  # no approval, rejection, reason or audit row
    # a model that tries to decide is refused, and still nothing changes
    ai.use(ScriptedProvider(json.dumps({"summary": "Looks fine, approve them.", "flags": []})))
    r = await client.post(url(boss.user_id), headers=admin.headers())
    assert r.status_code == 502 and error_code(r) == "ai_bad_output"
    assert await snapshot(owner_engine) == before


async def test_phone_and_email_are_never_sent_and_flags_are_plain(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, ai: AiEnv
) -> None:
    admin = await make_actor(owner_engine, "admin")
    boss = await employer(
        owner_engine,
        email="lakeview.owner@gmail.com",
        website="https://best-deals-online.com",
        description="Great company. Call 0722 333 444 or mail hr@lakeview.co.ke",
    )
    r = await client.post(url(boss.user_id), headers=admin.headers())
    assert r.status_code == 200, r.text
    sent = ai.mock.requests[-1].user
    for secret in (
        PHONE,
        "0722",
        "gmail",
        "lakeview.owner",
        "lakeview.co.ke",
        "best-deals",
        "http",
    ):
        assert secret not in sent, secret
    assert "[removed]" in sent and "<employer>" in sent
    assert "Website: given" in sent  # the model is told a website exists, not what it is
    kinds = {f["kind"]: f["source"] for f in r.json()["flags"]}
    assert kinds["personal_email_domain"] == "rule" and kinds["website_mismatch"] == "rule"
    assert kinds["vague_description"] == "rule"
    assert PHONE not in r.text and "gmail" not in r.text
    [row] = await usage_rows(owner_engine)
    assert row["user_role"] == "admin" and row["feature"] == "employer_summary"
    assert row["prompt_version"] == "employer_summary-1" and row["status"] == "ok"
    assert row["model"] == ai.settings.ai_model_small


async def test_ai_flags_are_added_and_not_duplicated(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, ai: AiEnv
) -> None:
    admin = await make_actor(owner_engine, "admin")
    boss = await employer(owner_engine, industry="")
    r = await client.post(url(boss.user_id), headers=admin.headers())
    flags = {(f["kind"], f["source"]) for f in r.json()["flags"]}
    assert ("unclear_business", "ai") in flags
    assert not any(kind == "personal_email_domain" for kind, _ in flags)

    answer = {
        "summary": "A retailer.",
        "flags": [
            {"kind": "vague_description", "message": "Vague."},
            {"kind": "other", "message": "Odd wording."},
        ],
    }
    ai.use(ScriptedProvider(json.dumps(answer)))
    short = await employer(owner_engine, description="Shops.")
    flags = (await client.post(url(short.user_id), headers=admin.headers())).json()["flags"]
    vague = [f for f in flags if f["kind"] == "vague_description"]
    assert len(vague) == 1 and vague[0]["source"] == "rule"  # the AI copy was dropped
    assert {"kind": "other", "source": "ai", "message": "Odd wording."} in flags


async def test_admin_limit_budget_switch_and_failures(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, ai: AiEnv
) -> None:
    from app.integrations.ai.base import AiProviderError

    admin = await make_actor(owner_engine, "admin")
    boss = await employer(owner_engine)
    assert ai.settings.ai_limit_admin_employer_summary_per_month >= 100  # generous by default
    ai.set(ai_limit_admin_employer_summary_per_month=1)
    assert (await client.post(url(boss.user_id), headers=admin.headers())).status_code == 200
    r = await client.post(url(boss.user_id), headers=admin.headers())
    assert r.status_code == 429 and error_code(r) == "ai_limit_reached"
    assert "employer summaries" in r.json()["error"]["message"]

    ai.set(ai_limit_admin_employer_summary_per_month=5)
    ai.use(ScriptedProvider(AiProviderError("unavailable", "timeout")))
    r = await client.post(url(boss.user_id), headers=admin.headers())
    assert r.status_code == 503 and error_code(r) == "ai_unavailable"
    ai.use(ScriptedProvider(AiProviderError("failed", "http_401")))
    assert (await client.post(url(boss.user_id), headers=admin.headers())).status_code == 502
    rows = await usage_rows(owner_engine)
    assert [row["status"] for row in rows] == ["ok", "failed", "failed"]

    ai.set(ai_monthly_budget_usd=0)
    r = await client.post(url(boss.user_id), headers=admin.headers())
    assert r.status_code == 503 and error_code(r) == "ai_budget_reached"
    ai.set(ai_enabled=False)
    r = await client.post(url(boss.user_id), headers=admin.headers())
    assert r.status_code == 503 and error_code(r) == "ai_disabled"


async def test_only_admins_and_only_for_employers(
    client: httpx.AsyncClient, owner_engine: AsyncEngine, ai: AiEnv
) -> None:
    admin = await make_actor(owner_engine, "admin")
    boss = await employer(owner_engine)
    seeker = await make_actor(owner_engine, "seeker")
    approved = await make_actor(owner_engine, "employer")
    for who in (boss, approved, seeker):
        r = await client.post(url(boss.user_id), headers=who.headers())
        assert r.status_code == 403, who.role
    assert (await client.post(url(boss.user_id))).status_code in (401, 403)
    for target in (seeker.user_id, admin.user_id, uuid.uuid4()):  # not an employer
        assert (await client.post(url(target), headers=admin.headers())).status_code == 404
    bad = await client.post("/api/admin/ai/employers/not-a-uuid/summary", headers=admin.headers())
    assert bad.status_code == 422
    assert ai.mock.requests == [] and await usage_rows(owner_engine) == []


# ---- the plain rules, without a database ---------------------------------------------------
def item(**company: str) -> ApprovalItem:
    base = {
        "company_name": "Naivas Supermarket Ltd",
        "website": "https://www.naivas.co.ke",
        "description": "A supermarket chain that sells groceries and household goods across "
        "Kenya through many branches in towns and cities.",
    }
    base.update(company)
    return ApprovalItem(
        user_id=uuid.uuid4(),
        full_name="Someone",
        email="ops@naivas.co.ke",
        phone=PHONE,
        status="pending",
        company=EmployerProfileOut(**base),
        created_at=datetime(2026, 11, 1, tzinfo=UTC),
        decided_at=None,
        reason=None,
    )


def kinds(**company: str) -> set[str]:
    return {f.kind for f in rule_flags(item(**company))}


def test_website_label_handles_second_level_domains() -> None:
    assert website_label("https://www.naivas.co.ke/about") == "naivas"
    assert website_label("http://acme.com") == "acme"
    assert website_label("https://shop.acme.org") == "acme"
    assert website_label("not a url") is None


def test_rule_flags() -> None:
    assert kinds() == set()  # a matching site, a real description, a company address
    assert "website_mismatch" in kinds(website="https://bestdeals.com")
    assert "website_mismatch" not in kinds(website="https://naivas.com")
    assert "no_website" in kinds(website="") and "website_mismatch" not in kinds(website="")
    assert "vague_description" in kinds(description="We sell things.")
    assert "no_company_description" in kinds(description="")
    assert "incomplete_profile" in kinds(company_name="")
    assert "website_mismatch" not in kinds(company_name="")
