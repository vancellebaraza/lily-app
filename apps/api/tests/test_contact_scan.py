"""The contact-detail scan: the corpus, the edge cases, the cost, and the 422 messages."""

import random
import time
from collections.abc import Callable

import pytest

from app.errors import AppError
from app.services.contact_scan import (
    ensure_no_contact_details,
    field_label,
    find_contact_details,
    scan_profile,
)
from tests.contact_corpus import (
    KNOWN_FALSE_POSITIVES,
    KNOWN_MISSES,
    NEGATIVE,
    POSITIVE,
    results,
)

# --- the corpus -----------------------------------------------------------------------------


def test_the_corpus_is_big_enough_and_balanced() -> None:
    assert len(POSITIVE) >= 40 and len(NEGATIVE) >= 40
    assert len({t for t, _ in POSITIVE}) == len(POSITIVE)  # no example counted twice
    assert len(set(NEGATIVE)) == len(NEGATIVE)
    kinds = {k for _, k in POSITIVE}
    assert kinds == {"phone", "email", "handle", "link"}  # every kind has examples


def test_nothing_is_missed_or_wrongly_refused_beyond_the_known_cases() -> None:
    missed, flagged = results()
    new_misses = [(t, k, found) for t, k, found in missed if t not in KNOWN_MISSES]
    new_flags = [(t, found) for t, found in flagged if t not in KNOWN_FALSE_POSITIVES]
    assert new_misses == [], "false negatives that are not on the known list"
    assert new_flags == [], "false positives that are not on the known list"


def test_the_known_cases_really_are_in_the_corpus() -> None:
    assert KNOWN_MISSES <= {t for t, _ in POSITIVE}
    assert KNOWN_FALSE_POSITIVES <= set(NEGATIVE)


# --- generated text full of numbers must pass ---------------------------------------------------


def _grouped(n: int) -> str:
    return f"{n:,}".replace(",", " ")


def test_years_dates_and_money_never_look_like_phone_numbers() -> None:
    rng = random.Random(2026)
    makers: list[Callable[[], str]] = [
        lambda: f"{rng.randint(1990, 2024)} - {rng.randint(1990, 2025)}",
        lambda: f"{rng.randint(1990, 2024)} to {rng.randint(1990, 2025)}",
        lambda: f"{rng.randint(1, 28):02d}/{rng.randint(1, 12):02d}/{rng.randint(1990, 2025)}",
        lambda: f"{rng.randint(1, 28):02d}-{rng.randint(1, 12):02d}-{rng.randint(1990, 2025)}",
        lambda: f"{rng.randint(1, 28):02d}.{rng.randint(1, 12):02d}.{rng.randint(1990, 2025)}",
        lambda: f"{rng.randint(2005, 2025)}-{rng.randint(1, 12):02d}-{rng.randint(1, 28):02d}",
        lambda: f"KES {rng.randint(10, 999) * 1000:,}",
        lambda: f"Ksh {_grouped(rng.randint(10, 999) * 1000)}",
        lambda: (
            f"{_grouped(rng.randint(10, 500) * 1000)} - {_grouped(rng.randint(10, 500) * 1000)}"
        ),
        lambda: f"{rng.randint(10, 500) * 1000}-{rng.randint(10, 500) * 1000} per month",
        lambda: f"a budget of {_grouped(rng.randint(1, 999) * 1_000_000)}",
        lambda: (
            f"{rng.randint(1, 12):02d}/{rng.randint(2000, 2024)} to {rng.randint(1, 12):02d}/2025"
        ),
        lambda: f"P.O. Box {rng.randint(1, 99999)}-{rng.randint(0, 99999):05d}",
        lambda: " ".join(str(rng.randint(1990, 2024)) for _ in range(rng.randint(2, 6))),
        lambda: (
            f"{rng.randint(1, 40)} years, {rng.randint(1, 9)} projects, {rng.randint(1, 500)} clients"
        ),
    ]
    wrong = [t for make in makers for t in (make() for _ in range(300)) if find_contact_details(t)]
    assert wrong == []


# --- details ----------------------------------------------------------------------------------


def test_what_is_found_is_reported_by_kind() -> None:
    assert find_contact_details("0712345678 and jane@gmail.com") == ["email", "phone"]
    assert find_contact_details("https://x.com/jane") == ["link"]
    assert find_contact_details("") == [] and find_contact_details("   ") == []


@pytest.mark.parametrize(
    "text",
    [
        "0712345678",  # plain
        "0712 345 678",  # non-breaking spaces
        "٠٧١٢٣٤٥٦٧٨",  # Arabic-Indic digits
        "0712​345678",  # zero-width space
        "0712\n345\n678",  # line breaks
        "CALL 0712 345 678 NOW",
    ],
)
def test_disguised_whitespace_and_digits_are_seen_through(text: str) -> None:
    assert "phone" in find_contact_details(text)


def test_a_double_digit_is_two_digits() -> None:
    assert "phone" in find_contact_details("zero seven double one two three four five six seven")
    assert "phone" in find_contact_details("0 7 triple 1 2 3 4 5 6")  # 0711123456
    assert find_contact_details("double or nothing") == []


def test_a_plus_prefixed_international_number_is_a_phone_but_c_plus_plus_is_not() -> None:
    assert "phone" in find_contact_details("+33 6 12 34 56 78")
    assert find_contact_details("C++ 2019 2020 2021") == []


@pytest.mark.parametrize(
    "text",
    ["Skilled at Outlook", "Worked at Yahoo", "Developer @Safaricom", "Intern @ Google"],
)
def test_company_and_product_names_after_at_pass(text: str) -> None:
    assert find_contact_details(text) == []


def test_the_scan_stays_fast_on_hostile_input() -> None:
    """Every field is at most 5,000 characters; nothing may take long on a field full of the
    characters the patterns care about."""
    hostile = {
        "digits and spaces": "0 " * 2500,
        "one long digit string": "9" * 5000,
        "separators": "1-" * 2500,
        "ats": "a@" * 2500,
        "word at": "a at " * 1000,
        "word dot": "a dot " * 800,
        "dots": "a." * 2500,
        "digit words": "one " * 1250,
        "platform words": "ig " * 1600,
        "plus": "+1 " * 1600,
        "mail chars": "a" * 4999 + "@",
    }
    for name, text in hostile.items():
        started = time.perf_counter()
        find_contact_details(text)
        assert time.perf_counter() - started < 1.0, name


# --- the profile ------------------------------------------------------------------------------

PROFILE = {
    "headline": "Backend developer",
    "summary": "Five years building APIs.",
    "location": "Nairobi",
    "skills": [{"name": "python"}, {"name": "sql"}],
    "experience": [
        {"company": "Acme", "title": "Developer", "description": "APIs"},
        {"company": "Beta", "title": "Lead", "description": "Call 0712 345 678"},
    ],
    "education": [{"school": "UoN", "qualification": "BSc"}],
}


def test_scan_profile_names_the_fields_by_path() -> None:
    assert scan_profile(PROFILE) == {"experience.1.description": ["phone"]}


@pytest.mark.parametrize(
    ("path", "label"),
    [
        ("headline", "headline"),
        ("summary", "summary"),
        ("location", "location"),
        ("skills.0.name", "skill 1"),
        ("experience.1.description", "experience 2, description"),
        ("experience.0.title", "experience 1, job title"),
        ("experience.2.company", "experience 3, company"),
        ("education.0.school", "education 1, school"),
        ("education.3.qualification", "education 4, qualification"),
    ],
)
def test_field_labels_are_what_a_person_would_say(path: str, label: str) -> None:
    assert field_label(path) == label


def test_the_error_for_one_field_is_plain_and_does_not_repeat_the_number() -> None:
    with pytest.raises(AppError) as caught:
        ensure_no_contact_details(PROFILE)
    err = caught.value
    assert err.status == 422 and err.code == "validation_error"
    assert err.message.startswith("Your experience 2, description contains a phone number.")
    assert "remove" in err.message and "unlock" in err.message
    assert err.fields is not None and list(err.fields) == ["experience.1.description"]
    assert "0712" not in err.message and "345" not in err.message
    assert all("0712" not in v for v in err.fields.values())


def test_the_error_for_several_fields_names_each_one() -> None:
    bad = {**PROFILE, "summary": "mail me at jane@gmail.com", "headline": "IG: janedoe254"}
    with pytest.raises(AppError) as caught:
        ensure_no_contact_details(bad)
    err = caught.value
    assert err.fields is not None
    assert set(err.fields) == {"headline", "summary", "experience.1.description"}
    for part in ("headline (a social media handle)", "summary (an email address)"):
        assert part in err.message
    assert "experience 2, description (a phone number)" in err.message


def test_a_clean_profile_raises_nothing() -> None:
    ensure_no_contact_details({**PROFILE, "experience": PROFILE["experience"][:1]})


# --- redaction (used before CV text is sent to the AI provider) -----------------------------


def test_redaction_leaves_nothing_the_scan_can_find_across_the_corpus() -> None:
    from app.services.contact_scan import REMOVED, redact_contact_details

    for text, _ in POSITIVE:
        if text in KNOWN_MISSES:
            continue
        clean, found = redact_contact_details(text)
        assert find_contact_details(clean) == [], (text, clean)
        assert REMOVED in clean and sum(found.values()) >= 1, text
    for text in NEGATIVE:
        if text in KNOWN_FALSE_POSITIVES:
            continue
        clean, found = redact_contact_details(text)
        assert found == {} and clean == " ".join(text.split()), text  # untouched


def test_redaction_removes_the_whole_item_and_keeps_the_rest_and_the_lines() -> None:
    from app.services.contact_scan import redact_contact_details

    text = (
        "Jane Doe\nTel: 0712 345 678 / jane at gmail dot com\nSee https://x.co/me, (ig: @jane_d)\n"
        "Worked 2019-2022 earning KES 85,000 at Node.js shop"
    )
    clean, found = redact_contact_details(text)
    assert "Tel: [removed] / [removed]" in clean and "KES 85,000 at Node.js shop" in clean
    for gone in ("0712", "gmail", "x.co", "jane_d"):
        assert gone not in clean
    assert clean.splitlines()[0] == "Jane Doe" and clean.splitlines()[-1].startswith("Worked 2019")
    assert found["phone"] == 1 and found["email"] == 1 and found["link"] >= 1
    assert redact_contact_details("") == ("", {})


def test_a_number_split_across_lines_is_still_removed_or_refused() -> None:
    from app.services.contact_scan import RedactionError, redact_contact_details

    try:
        clean, _ = redact_contact_details("Phone\n0712\n345\n678\nSkills: Excel")
    except RedactionError:
        return  # refusing is the safe answer
    assert find_contact_details(clean) == [] and "0712" not in clean


def test_span_functions_agree_with_the_has_functions() -> None:
    from app.services import contact_scan as cs

    pairs = [
        (cs.has_phone, cs.phone_spans),
        (cs.has_email, cs.email_spans),
        (cs.has_link, cs.link_spans),
        (cs.has_handle, cs.handle_spans),
    ]
    for text in [t for t, _ in POSITIVE] + NEGATIVE:
        norm = cs._normalise(text)
        for has, spans in pairs:
            assert has(norm) == bool(spans(norm)), (text, has.__name__)
            for start, end in spans(norm):
                assert 0 <= start < end <= len(norm)
