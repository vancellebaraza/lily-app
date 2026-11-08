"""The admin's AI helper: a short summary of an employer's signup details to speed up approval.

Advisory only. This module has no import of the approval decision code and never writes to users,
employer_profiles or the audit log; the only write is the ai_usage row made by the shared runner.
The employer's phone and email are never sent: only the kind of email domain (personal or not) is
worked out here, from the address, and told to the model as a finished check.
"""

import re
import uuid
from urllib.parse import urlparse

from sqlalchemy.ext.asyncio import AsyncSession

from app.integrations.ai.base import AiProvider
from app.principal import Principal
from app.repositories.approvals import ApprovalRepository
from app.schemas.ai import EmployerFlagOut, EmployerSummaryOut, ModelEmployerSummary
from app.schemas.approvals import ApprovalItem
from app.services.ai_core import AiRunner, strings_of, unsupported_numbers, usage_out

INTRO = "The employer's signup details are below, between the tags."

PERSONAL_EMAIL_DOMAINS = frozenset(
    {
        "gmail.com", "googlemail.com", "yahoo.com", "yahoo.co.uk", "yahoo.co.ke", "outlook.com",
        "hotmail.com", "hotmail.co.uk", "live.com", "msn.com", "icloud.com", "me.com", "aol.com",
        "proton.me", "protonmail.com", "mail.com", "gmx.com", "yandex.com", "zoho.com",
    }
)  # fmt: skip
_COMPANY_FILLER = frozenset(
    {"ltd", "limited", "company", "the", "and", "inc", "llc", "plc", "group", "services",
     "kenya", "africa", "east", "enterprises", "solutions", "holdings", "investments"}
)  # fmt: skip
_SECOND_LEVEL = frozenset({"co", "com", "or", "ac", "go", "ne", "org", "sc"})
_DECISION_WORDS = re.compile(
    r"\b(approv\w*|reject\w*|declin\w*|den(y|ied|ial)|trust\w*|reliab\w*|legitimate|scam\w*|"
    r"fraud\w*|fake|suspicious)\b",
    re.I,
)


def _one_line(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


def website_label(url: str) -> str | None:
    host = (urlparse(url).hostname or "").lower().removeprefix("www.")
    parts = [p for p in host.split(".") if p]
    if len(parts) < 2:
        return None
    return parts[-3] if len(parts) >= 3 and parts[-2] in _SECOND_LEVEL else parts[-2]


def rule_flags(item: ApprovalItem) -> list[EmployerFlagOut]:
    """Checks that need no AI, so they are always right and cost nothing."""
    flags: list[EmployerFlagOut] = []
    company = item.company

    def add(kind: str, message: str) -> None:
        flags.append(EmployerFlagOut(kind=kind, source="rule", message=message))

    domain = (item.email or "").rsplit("@", 1)[-1].lower()
    if domain in PERSONAL_EMAIL_DOMAINS:
        add("personal_email_domain", "Signed up with a personal email address, not a company one.")
    if not company.company_name.strip():
        add("incomplete_profile", "The company name has not been filled in.")
    words = len(company.description.split())
    if words == 0:
        add("no_company_description", "There is no company description.")
    elif words < 15:
        add("vague_description", "The company description is very short or vague.")
    if not company.website.strip():
        add("no_website", "No website was given.")
    elif company.company_name.strip():
        label = website_label(company.website)
        tokens = [
            t
            for t in re.findall(r"[a-z0-9]{3,}", company.company_name.lower())
            if t not in _COMPANY_FILLER
        ]
        joined = "".join(re.findall(r"[a-z0-9]+", company.company_name.lower()))
        if label and tokens and not (any(t in label for t in tokens) or label in joined):
            add("website_mismatch", "The website address does not seem to match the company name.")
    return flags


def employer_text(item: ApprovalItem, flags: list[EmployerFlagOut]) -> str:
    c = item.company
    lines = [
        f"Company name: {_one_line(c.company_name)}",
        f"Industry: {_one_line(c.industry)}",
        f"Size: {_one_line(c.size)}",
        f"Location: {_one_line(c.location)}",
        f"Website: {'given' if c.website.strip() else 'not given'}",
        f"Description: {_one_line(c.description)}",
    ]
    lines += [f"Check already done: {f.message}" for f in flags]
    return "\n".join(x for x in lines if not x.endswith(": "))


def summary_problems(source: str, summary: ModelEmployerSummary) -> list[str]:
    problems = unsupported_numbers(source, summary)
    if any(_DECISION_WORDS.search(t) for t in strings_of(summary)):
        problems.append("a recommendation or an accusation")
    return problems


class AiAdminService:
    def __init__(self, db: AsyncSession, provider: AiProvider | None = None) -> None:
        self.db = db
        self.runner = AiRunner(db, provider)

    async def employer_summary(
        self, actor: Principal, employer_id: uuid.UUID
    ) -> EmployerSummaryOut:
        used = await self.runner.gate(actor, "employer_summary")
        item = await ApprovalRepository(self.db).get_employer(actor, employer_id)  # 404 if none
        flags = rule_flags(item)
        result = await self.runner.ask(
            actor,
            "employer_summary",
            [("employer", employer_text(item, flags))],
            INTRO,
            "details",
            ModelEmployerSummary,
            summary_problems,
        )
        known = {f.kind for f in flags}
        flags += [
            EmployerFlagOut(kind=f.kind, source="ai", message=f.message)
            for f in result.flags
            if f.kind not in known
        ]
        return EmployerSummaryOut(
            employer_id=employer_id,
            company_name=item.company.company_name,
            summary=result.summary,
            flags=flags,
            usage=usage_out(used + 1, "employer_summary"),
        )
