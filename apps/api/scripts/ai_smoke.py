"""Check the real AI provider once the key is set: python -m scripts.ai_smoke

Runs a CV review (small model) and a CV rewrite (mid model) on a made-up CV, through the same
steps the API uses: contact details removed, the prompt files, the answer checked against the
schemas and the no-invention rule. It needs no database and writes nothing. It makes two real
requests (a few US cents). With AI_PROVIDER=mock it refuses to run unless you pass --allow-mock.

    AI_PROVIDER=anthropic ANTHROPIC_API_KEY=sk-ant-... python -m scripts.ai_smoke
Exit code 0 when both checks pass, 1 otherwise.
"""

import argparse
import asyncio
import sys
import time

from app.config import get_settings
from app.integrations.ai import get_ai_provider
from app.integrations.ai.base import AiProviderError, AiRequest, Feature
from app.integrations.ai.prompts import load_prompt
from app.schemas.ai import ModelCv, ModelReview
from app.services.ai_cv import (
    MAX_TOKENS,
    PROMPT_FILE,
    TIER,
    AiCvService,
    estimate_cost,
    invented_facts,
    model_for,
)
from app.services.contact_scan import find_contact_details, redact_contact_details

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


async def run(feature: Feature) -> bool:
    started = time.monotonic()
    safe, _ = redact_contact_details(SAMPLE_CV)
    assert not find_contact_details(safe)
    prompt = load_prompt(PROMPT_FILE[feature])
    tier = TIER[feature]
    request = AiRequest(
        feature=feature,
        prompt_version=prompt.version,
        model=model_for(tier),
        system=prompt.text,
        user=f"The CV is below, between the tags.\n<cv_text>\n{safe}\n</cv_text>",
        max_tokens=MAX_TOKENS[feature],
    )
    label = f"{feature} ({request.model}, prompt {prompt.version})"
    try:
        response = await get_ai_provider().complete(request)
    except AiProviderError as exc:
        print(f"FAIL {label}: provider error {exc.kind}/{exc.code}")
        return False
    cost = estimate_cost(tier, response.input_tokens, response.output_tokens)
    schema = ModelReview if feature == "cv_review" else ModelCv
    check = invented_facts if feature != "cv_review" else None
    outcome = AiCvService._validate(response.text, response.truncated, schema, check, safe)  # type: ignore[arg-type]
    seconds = time.monotonic() - started
    usage = (
        f"{response.input_tokens} in / {response.output_tokens} out, about ${cost}, {seconds:.1f}s"
    )
    if isinstance(outcome, str):
        print(f"FAIL {label}: answer rejected ({outcome}); {usage}")
        return False
    print(f"ok   {label}: {usage}")
    if isinstance(outcome, ModelReview):
        for s in outcome.suggestions[:3]:
            print(f"       [{s.priority}] {s.area}: {s.problem}")
    elif isinstance(outcome, ModelCv):
        print(f"       summary: {outcome.summary[:100]}")
        print(f"       {len(outcome.experience)} jobs, {len(outcome.education)} schools, "
              f"{len(outcome.skills)} skills")  # fmt: skip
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
    results = [await run("cv_review"), await run("cv_rewrite")]
    print("PASSED" if all(results) else "FAILED")
    return 0 if all(results) else 1


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Smoke test for the AI provider")
    parser.add_argument("--allow-mock", action="store_true", help="run against the mock provider")
    sys.exit(asyncio.run(main(parser.parse_args().allow_mock)))
