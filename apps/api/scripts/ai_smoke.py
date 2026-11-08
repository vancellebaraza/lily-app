"""Check the real AI provider once the key is set: python -m scripts.ai_smoke

Runs every AI feature once on made-up data (CV review, CV rewrite, job post draft, candidate
summary, employer summary), through the same steps the API uses: contact details removed, the
prompt files, the answer checked against the schemas and the no-invention rules. It needs no
database and writes nothing. It makes five real requests (a few US cents). With AI_PROVIDER=mock it
refuses to run unless you pass --allow-mock.

    AI_PROVIDER=anthropic ANTHROPIC_API_KEY=sk-ant-... python -m scripts.ai_smoke
Exit code 0 when every check passes, 1 otherwise.
"""

import argparse
import asyncio
import sys
import time
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from pydantic import BaseModel

from app.config import get_settings
from app.integrations.ai import get_ai_provider
from app.integrations.ai.base import AiProviderError, Feature
from app.schemas.ai import (
    JobDraftIn,
    ModelCandidateSummary,
    ModelCv,
    ModelEmployerSummary,
    ModelJobDraft,
    ModelReview,
)
from app.services.ai_admin import INTRO as EMPLOYER_INTRO
from app.services.ai_admin import summary_problems as employer_problems
from app.services.ai_core import SPECS, AiRunner, estimate_cost, validate
from app.services.ai_cv import CV_INTRO, invented_facts
from app.services.ai_employer import (
    NOTES_INTRO,
    SUMMARY_INTRO,
    job_draft_problems,
    notes_text,
    summary_problems,
)

SAMPLE_CV = """Grace Achieng
Phone 0712 345 678, email grace.achieng@gmail.com, linkedin.com/in/graceachieng
Summary
Office administrator with experiance in record keeping and customer service.
Experience
Office Administrator at Lakeview Traders (2018 - 2023)
- Managed filing for 3 departments and recieved supplier invoices
- Organized staff meetings
Receptionist at Kisumu Dental Clinic (2015 - 2018)
Education
Diploma in Business Administration, Kisumu Polytechnic (2013 - 2015)
Skills
Microsoft Excel, Customer service, Filing
"""

SAMPLE_NOTES = JobDraftIn(
    role="Shop assistant",
    location="Kisumu",
    duties="Serve customers\nKeep the shelves stocked",
    must_haves="Good customer service, 2 years experience, can use M-Pesa",
    pay="Up to 25,000 a month",
)

SAMPLE_JOB = """Title: Shop assistant
Description: Serve customers and keep the shelves stocked.
Location: Kisumu
Minimum experience years: 2
Maximum salary: 25000
Required skill: customer service (at least 1 years)
Required skill: m-pesa (at least 0 years)"""

SAMPLE_CANDIDATE = """Headline: Retail assistant
Summary: Friendly, reliable and quick with customers.
Location: Kisumu
Availability: now
Years of experience: 3
Expected salary: 22000
Skill: customer service (3 years)
Experience: Shop assistant at Lakeview Traders, 2020-01-01 to 2023-06-30: Served customers.
Education: Certificate in Retail, Kisumu Polytechnic, 2018"""

SAMPLE_EMPLOYER = """Company name: Lakeview Traders
Industry: Retail
Size: 11-50
Location: Kisumu
Website: given
Description: We run three grocery shops in Kisumu and hire shop assistants and cashiers.
Check already done: Signed up with a personal email address, not a company one."""


@dataclass
class Case:
    feature: Feature
    blocks: list[tuple[str, str]]
    intro: str
    what: str
    schema: type[BaseModel]
    check: Callable[[str, Any], list[str]] | None


CASES = [
    Case("cv_review", [("cv_text", SAMPLE_CV)], CV_INTRO, "CV", ModelReview, None),
    Case("cv_rewrite", [("cv_text", SAMPLE_CV)], CV_INTRO, "CV", ModelCv, invented_facts),
    Case(
        "job_draft",
        [("notes", notes_text(SAMPLE_NOTES))],
        NOTES_INTRO,
        "notes",
        ModelJobDraft,
        job_draft_problems,
    ),
    Case(
        "candidate_summary",
        [("candidate", SAMPLE_CANDIDATE), ("job", SAMPLE_JOB)],
        SUMMARY_INTRO,
        "profile",
        ModelCandidateSummary,
        summary_problems,
    ),
    Case(
        "employer_summary",
        [("employer", SAMPLE_EMPLOYER)],
        EMPLOYER_INTRO,
        "details",
        ModelEmployerSummary,
        employer_problems,
    ),
]


async def run(case: Case) -> bool:
    started = time.monotonic()
    prepared = AiRunner.prepare(case.feature, case.blocks, case.intro, case.what)
    request = prepared.request
    label = f"{case.feature} ({request.model}, prompt {request.prompt_version})"
    try:
        response = await get_ai_provider().complete(request)
    except AiProviderError as exc:
        print(f"FAIL {label}: provider error {exc.kind}/{exc.code}")
        return False
    cost = estimate_cost(SPECS[case.feature].tier, response.input_tokens, response.output_tokens)
    outcome = validate(response.text, response.truncated, case.schema, case.check, prepared.source)
    usage = (
        f"{response.input_tokens} in / {response.output_tokens} out, about ${cost}, "
        f"{time.monotonic() - started:.1f}s"
    )
    if isinstance(outcome, str):
        print(f"FAIL {label}: answer rejected ({outcome}); {usage}")
        return False
    print(f"ok   {label}: {usage}")
    return True


async def main(allow_mock: bool) -> int:
    settings = get_settings()
    print(
        f"provider={settings.ai_provider} small={settings.ai_model_small} "
        f"mid={settings.ai_model_mid}"
    )
    if settings.ai_provider == "mock" and not allow_mock:
        print(
            "AI_PROVIDER is mock. Set AI_PROVIDER=anthropic and ANTHROPIC_API_KEY, "
            "or pass --allow-mock."
        )
        return 1
    results = [await run(case) for case in CASES]
    print("PASSED" if all(results) else "FAILED")
    return 0 if all(results) else 1


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Smoke test for the AI provider")
    parser.add_argument("--allow-mock", action="store_true", help="run against the mock provider")
    sys.exit(asyncio.run(main(parser.parse_args().allow_mock)))
