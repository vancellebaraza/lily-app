"""Source scans that fail the build when a security rule is broken in code."""

import re
from pathlib import Path

API = Path(__file__).resolve().parent.parent
APP_CODE = [*API.glob("app/**/*.py"), *API.glob("scripts/**/*.py")]


def _hits(pattern: str, files: list[Path]) -> list[str]:
    rx = re.compile(pattern)
    return [str(p.relative_to(API)) for p in files if rx.search(p.read_text(encoding="utf-8"))]


def test_no_code_references_seeker_contacts() -> None:
    """Only SQL in migrations may name the table; the app reaches it through SQL functions."""
    assert _hits(r"seeker_contacts", APP_CODE) == []


def test_only_payment_service_runs_fulfil_payment() -> None:
    allowed = {"app\\services\\payments.py", "app/services/payments.py"}
    offenders = [h for h in _hits(r"fulfil_payment", APP_CODE) if h not in allowed]
    assert offenders == []


def test_contact_function_used_only_by_contact_repository() -> None:
    allowed = {"app\\repositories\\contacts.py", "app/repositories/contacts.py"}
    offenders = [
        h
        for h in _hits(r"get_unlocked_contact|upsert_seeker_contact", list(API.glob("app/**/*.py")))
        if h not in allowed
    ]
    assert offenders == []


def test_nothing_creates_unlocks_or_marks_payments_paid_outside_the_database_function() -> None:
    """Unlocks and enrollments come only from fulfil_payment(); nothing in the app writes them,
    and nothing sets a payment to paid by hand (the database trigger refuses it as well)."""
    patterns = (
        r"(?i)insert\s+into\s+(unlocks|enrollments)",
        r"(?i)status\s*=\s*'paid'\s*(,|where|$)",
        r"(?i)set\s+status\s*=\s*'paid'",
        r"(?i)set_config\(\s*'lily\.fulfilling'",
    )
    for pattern in patterns:
        assert _hits(pattern, APP_CODE) == [], pattern


def test_routes_and_jobs_reach_fulfilment_only_through_the_payment_service() -> None:
    """The api layer, the repositories and the jobs never name the SQL function or its helpers."""
    callers = [
        *API.glob("app/api/**/*.py"),
        *API.glob("app/repositories/**/*.py"),
        *API.glob("app/jobs/**/*.py"),
        *API.glob("app/integrations/**/*.py"),
    ]
    assert _hits(r"fulfil", callers) == []


def test_the_payment_service_is_the_only_caller_of_the_provider_query_and_push() -> None:
    allowed = {
        "app\services\payments.py",
        "app/services/payments.py",
        "app\integrations\payments\mock.py",
        "app/integrations/payments/mock.py",
        "app\integrations\payments\base.py",
        "app/integrations/payments/base.py",
        "app\\integrations\\payments\\daraja.py",
        "app/integrations/payments/daraja.py",
        # The sandbox smoke script: refuses any environment but the sandbox, uses no database.
        "scripts\\daraja_sandbox_smoke.py",
        "scripts/daraja_sandbox_smoke.py",
    }
    offenders = [h for h in _hits(r"\.(start_push|query_status)\(", APP_CODE) if h not in allowed]
    assert offenders == []
