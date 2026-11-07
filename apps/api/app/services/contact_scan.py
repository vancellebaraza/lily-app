"""Find contact details hidden in free text.

Employers pay to unlock a seeker's phone and email, so a seeker must not be able to put them in
the headline, summary, job descriptions and so on. This module answers one question about a piece
of text: does it hold a phone number, an email address, a social media handle or a link?

It is a set of heuristics, tuned to keep false positives low: years, salary figures, dates, version
numbers and technology names (ASP.NET, Node.js, Socket.io) must pass. It will never be perfect.
Someone determined enough can always describe a number in a way no pattern catches; the aim is to
stop the obvious and the lightly disguised attempts without annoying honest users. The corpus in
tests/contact_corpus.py records what is caught, what is let through and the known misses.

Kinds returned: "phone", "email", "handle", "link".
"""

import re
import unicodedata
from collections.abc import Iterator, Mapping
from typing import Any

from app.errors import validation_error

PHONE, EMAIL, HANDLE, LINK = "phone", "email", "handle", "link"
MAX_SCANNED_CHARS = 20_000  # a field is at most 5,000 long; this only bounds the work

# --- clean-up ---------------------------------------------------------------------------------

_INVISIBLE = dict.fromkeys(map(ord, "​‌‍‎‏⁠⁢⁣﻿­️⃣"))


def _normalise(text: str) -> str:
    """Fold look-alikes into plain characters: full-width and Arabic-Indic digits, non-breaking
    spaces, zero-width characters. Whitespace runs become one space."""
    text = unicodedata.normalize("NFKC", text[:MAX_SCANNED_CHARS]).translate(_INVISIBLE)
    if not text.isascii():
        text = "".join(
            str(unicodedata.decimal(c, "")) if not c.isascii() and c.isdigit() else c for c in text
        )
    return re.sub(r"\s+", " ", text)


# --- phone numbers ----------------------------------------------------------------------------

# Dates, year ranges and postal box numbers look like phone digits when joined, so they are
# replaced by a plain word before the digits are read.
_NOT_PHONE = [
    # 07/12/2020, 7-12-2020
    re.compile(r"(?<![\d/.\-])\d{1,2}[/.\-]\d{1,2}[/.\-](?:19|20)\d{2}(?!\d|[/.\-]\d)"),
    # 2020-12-07
    re.compile(r"(?<![\d/.\-])(?:19|20)\d{2}[/.\-]\d{1,2}[/.\-]\d{1,2}(?!\d|[/.\-]\d)"),
    # 03/2019
    re.compile(r"(?<![\d/.\-])\d{1,2}[/.\-](?:19|20)\d{2}(?!\d|[/.\-]\d)"),
    # 2019 - 2023, 2019 to 23
    re.compile(r"(?i)(?<!\d)(?:19|20)\d{2} ?(?:[-–—/]|to|until) ?(?:(?:19|20)\d{2}|\d{2})(?!\d)"),
    # P.O. Box 7010-00100, Box 12
    re.compile(r"(?i)\b(?:p\.? ?o\.? ?)?box (?:no\.? ?)?\d{1,6}(?: ?- ?\d{4,5})?"),
]

_WORD_DIGIT = {
    "zero": "0", "oh": "0", "o": "0", "nought": "0", "naught": "0", "nil": "0", "sifuri": "0",
    "one": "1", "moja": "1", "two": "2", "mbili": "2", "three": "3", "tatu": "3",
    "four": "4", "nne": "4", "five": "5", "tano": "5", "six": "6", "sita": "6",
    "seven": "7", "saba": "7", "eight": "8", "nane": "8", "nine": "9", "tisa": "9",
}  # fmt: skip
_COMPOUND_PART = re.compile(
    r"zero|nought|naught|sifuri|three|seven|eight|mbili|moja|tatu|tano|sita|saba|nane|tisa"
    r"|one|two|four|five|six|nine|nne|oh"
)
_COMPOUND = re.compile(rf"(?:{_COMPOUND_PART.pattern}|\d)+")
_COMPOUND_PIECE = re.compile(rf"{_COMPOUND_PART.pattern}|\d")
_MULTIPLIER = {"double": 2, "dbl": 2, "triple": 3}
# Letters people swap in for digits: O712, 07l2, 3S5, B for 8.
_LEET = {"o": "0", "i": "1", "l": "1", "s": "5", "b": "8", "z": "2", "g": "9", "e": "3"}

_TOKEN = re.compile(r"[^\W_]+")
_SEPARATOR = re.compile(r"[ \-.()_/·•*+|~]*")
_PLUS_BEFORE = re.compile(r"(?<![+\w])\+ ?$")


def _digits_of(token: str) -> str | None:
    """The digits a token stands for (1234, 'seven', 'O7l2'), or None for an ordinary word."""
    if token.isdigit():
        return token
    low = token.lower()
    if low in _WORD_DIGIT:
        return _WORD_DIGIT[low]
    if len(low) > 3 and _COMPOUND.fullmatch(low):
        return "".join(_WORD_DIGIT.get(w, w) for w in _COMPOUND_PIECE.findall(low))
    if any(c.isdigit() for c in token) and all(c.isdigit() or c.lower() in _LEET for c in token):
        return "".join(c if c.isdigit() else _LEET[c.lower()] for c in token)
    return None


_KENYA_INTL = re.compile(r"254(?:0)?[17]\d{8}")
_KENYA_NATIONAL = re.compile(r"0[1-9]\d{8}")  # 07.. and 01.. mobiles, 020.. and other landlines
_KENYA_BARE = re.compile(r"7\d{8}")  # 712 345 678, without the leading 0 (07xx only)


def _is_phone(digits: str, plus: bool, separators: list[int], groups: list[int]) -> bool:
    if digits.startswith("00254"):
        digits = digits[2:]
    if _KENYA_INTL.fullmatch(digits) or _KENYA_NATIONAL.fullmatch(digits):
        return True
    if _KENYA_BARE.fullmatch(digits):
        # Without a leading 0 or 254 only a tightly written number counts: groups of three or
        # more digits (712 345 678) or one digit at a time (7 1 2 ...), one separator character
        # between them, and never one that ends in six zeros: "100 000 000" is money.
        shaped = all(g >= 3 for g in groups) or all(g == 1 for g in groups)
        return shaped and all(s <= 1 for s in separators) and not digits.endswith("000000")
    # Any other international number, written with a leading +.
    return plus and 9 <= len(digits) <= 15 and digits[0] != "0"


def _run_has_phone(run: list[tuple[str, bool, int]]) -> bool:
    """Try every stretch of whole groups in a run of digit groups (e.g. 0712 | 345 | 678)."""
    for i in range(len(run)):
        digits = ""
        seps: list[int] = []
        groups: list[int] = []
        for j in range(i, min(len(run), i + 16)):
            if j > i:
                seps.append(run[j][2])
            digits += run[j][0]
            groups.append(len(run[j][0]))
            if len(digits) > 15:
                break
            if _is_phone(digits, run[i][1], seps, groups):
                return True
    return False


def has_phone(text: str) -> bool:
    for pattern in _NOT_PHONE:
        text = pattern.sub(" DATE ", text)
    run: list[tuple[str, bool, int]] = []  # (digits, preceded by +, separator length before it)
    last_end = 0
    multiplier = 1
    multiplier_span: tuple[int, int] | None = None
    for m in _TOKEN.finditer(text):
        token = m.group()
        if token.lower() in _MULTIPLIER:  # "double seven" means 77; it does not end the run
            multiplier, multiplier_span = _MULTIPLIER[token.lower()], (m.start(), m.end())
            continue
        digits = _digits_of(token) if len(token) <= 80 else None
        if digits is None:
            if _run_has_phone(run):
                return True
            run, multiplier, multiplier_span = [], 1, None
            continue
        gap = text[last_end : m.start()]
        if multiplier_span is not None:
            gap = text[last_end : multiplier_span[0]] + text[multiplier_span[1] : m.start()]
        if run and (len(gap) > 3 or not _SEPARATOR.fullmatch(gap)):
            if _run_has_phone(run):
                return True
            run = []
        if multiplier_span is not None and len(digits) == 1:
            digits *= multiplier
        multiplier, multiplier_span = 1, None
        plus = _PLUS_BEFORE.search(text[max(0, m.start() - 3) : m.start()]) is not None
        run.append((digits, plus, len(gap) if run else 0))
        last_end = m.end()
    return _run_has_phone(run)


# --- email addresses --------------------------------------------------------------------------

_BRACKET_AT = re.compile(r"(?i)\s*[\[({<]\s*at\s*[\])}>]\s*")
_BRACKET_DOT = re.compile(r"(?i)\s*[\[({<]\s*(?:dot|period)\s*[\])}>]\s*")
_MAIL_CHARS = r"[a-z0-9._%+\-]"
_LOCAL = rf"(?<!{_MAIL_CHARS})[a-z0-9]{_MAIL_CHARS}*"
_LABEL = r"[a-z0-9][a-z0-9\-]*"
# Domain whose dots may be written "." or " dot ".
_DOMAIN_WORDS = rf"{_LABEL}(?:(?:\.| dot ){_LABEL})*(?:\.| dot )[a-z]{{2,}}"
_PROVIDERS = r"(?:gmail|googlemail|hotmail|outlook|yahoo|ymail|icloud|protonmail|proton|live|aol)"
_EMAIL_PATTERNS = [
    # name@site.com, name @ site . com (after "(at)" and "[dot]" were turned into symbols)
    re.compile(rf"(?i){_LOCAL} ?@ ?{_DOMAIN_WORDS}"),
    re.compile(rf"(?i){_LOCAL} ?@ ?{_LABEL} \. (?:com|net|org|co ?\.? ?ke)\b"),
    # name@gmail, with no ending
    re.compile(rf"(?i){_LOCAL} ?@ ?(?:gmail|googlemail|hotmail|icloud|protonmail|ymail)\b"),
    # name at site dot com (the word "dot" proves it is an address, not a sentence)
    re.compile(rf"(?i){_LOCAL} at {_LABEL}(?:(?:\.| dot ){_LABEL})* dot [a-z]{{2,}}"),
    # name at gmail.com / name at gmail dot com
    re.compile(rf"(?i){_LOCAL} at {_PROVIDERS}(?:\.| dot )[a-z]{{2,}}"),
    # name at gmail (no ending). Not yahoo or outlook: "worked at Yahoo", "good at Outlook".
    re.compile(rf"(?i){_LOCAL} at (?:gmail|googlemail|hotmail|icloud|protonmail|ymail)\b"),
]


def has_email(text: str) -> bool:
    deobfuscated = _BRACKET_DOT.sub(".", _BRACKET_AT.sub("@", text))
    return any(p.search(deobfuscated) for p in _EMAIL_PATTERNS)


# --- links ------------------------------------------------------------------------------------

_TLDS = (
    r"com|net|org|edu|gov|info|biz|co\.ke|or\.ke|go\.ke|ac\.ke|ne\.ke|sc\.ke|me\.ke"
    r"|io|app|dev|xyz|site|online|store|shop|link|ly|gl|tv"
)
_LINK_PATTERNS = [
    re.compile(r"(?i)\b(?:https?|ftp)://"),
    re.compile(r"(?i)(?<![a-z0-9])www ?\. ?[a-z0-9]"),
    re.compile(r"(?i)(?<![a-z0-9])www dot [a-z0-9]"),
    re.compile(r"(?i)(?<![a-z0-9])(?:wa|t)\.me/"),
    re.compile(
        rf"(?i)(?<![a-z0-9@._\-])[a-z0-9][a-z0-9\-]*(?:\.[a-z0-9][a-z0-9\-]*)*\.(?:{_TLDS})"
        r"(?![a-z0-9\-])"
    ),
]
# Technology names that look like domains.
_NOT_LINKS = re.compile(r"(?i)\b(?:asp|vb|ado|entity)\.net\b|\bsocket\.io\b|\bcore\.dev\b")
# "mysite dot com", but not "the dot com boom".
_DOT_WORD_LINK = re.compile(
    r"(?i)(?<![a-z0-9])([a-z0-9][a-z0-9\-]{2,}) dot (?:com|org|co dot ke|co\.ke|ke)\b"
)
_NOT_A_SITE_NAME = frozenset(
    "the and for with using from early late old new this that these those during after before "
    "our your their its his her any all some one two era bubble".split()
)


def has_link(text: str) -> bool:
    cleaned = _NOT_LINKS.sub(" ", _BRACKET_DOT.sub(".", text))
    if any(p.search(cleaned) for p in _LINK_PATTERNS):
        return True
    return any(m.group(1).lower() not in _NOT_A_SITE_NAME for m in _DOT_WORD_LINK.finditer(cleaned))


# --- social media handles ---------------------------------------------------------------------

_PLATFORM = (
    r"whats ?app|whatsap|watsapp|wa|telegram|tg|insta(?:gram)?|ig|snap(?:chat)?|tiktok|twitter"
    r"|fb|facebook|linkedin"
)
_HANDLE_CHARS = r"[a-z0-9][a-z0-9._\-]{2,29}"
# @name that is not part of an email address
_AT_HANDLE = re.compile(rf"(?i)(?<![\w@.\-/])@({_HANDLE_CHARS})")
# whatsapp: name, ig - name, insta @name, telegram username name, my ig is name
_PLATFORM_HANDLE = re.compile(
    rf"(?i)(?<![a-z0-9])(?P<platform>{_PLATFORM})(?![a-z0-9])"
    rf"(?P<glue>(?: ?(?:id|handle|user ?name|is|name))? ?(?:[:=>] ?|[–\-] ?| ))"
    rf"(?P<at>@?)(?P<handle>{_HANDLE_CHARS})(?P<after>[^a-z0-9._\-]|$)"
)
# Words that follow a platform name in ordinary writing ("Instagram: marketing").
_NOT_A_HANDLE = frozenset(
    "marketing management manager managed managing ads advertising campaign campaigns content "
    "creator creators followers engagement growth strategy handling expert specialist experience "
    "skills proficient advanced basic certified training posts page pages account accounts "
    "platforms social media business promotion promotions available anytime only preferred "
    "number call calls messaging messages chat yes none active daily weekly admin support "
    "customer customers sales selling shop store community and the for with our your this that "
    "from have has been was were are can will also using used use work worked working run "
    "running built building developed designed created creating promoted handled leading".split()
)
_PLAIN_HANDLE = re.compile(r"[a-z]{4,}")
_STRONG_GLUE = re.compile(r"(?i)id|handle|user ?name|is|name")


def has_handle(text: str) -> bool:
    mentions_platform = (
        re.search(rf"(?i)(?<![a-z0-9])(?:{_PLATFORM})(?![a-z0-9])", text) is not None
    )
    for m in _AT_HANDLE.finditer(text):
        handle = m.group(1)
        before = text[max(0, m.start() - 2) : m.start()].strip()
        if (
            mentions_platform
            or re.search(r"[0-9_.]", handle)
            or before == ""
            or before[-1] in ":-–|("
        ):
            return True  # "Developer @Safaricom" has none of these, so it passes
    for m in _PLATFORM_HANDLE.finditer(text):
        handle = m["handle"]
        if not re.search(r"[a-z]", handle, re.I):
            continue
        if m["at"]:
            return True
        glue = m["glue"]
        if re.search(r"[0-9_]", handle):
            return True
        if handle.lower() in _NOT_A_HANDLE:
            continue
        # A plain lowercase word after the name of a platform counts only when it is clearly
        # given as the account: "ig: johndoe", "my telegram is johndoe", not "Instagram marketing".
        punctuated = glue.strip()[-1:] in ":=>–-" or _STRONG_GLUE.search(glue) is not None
        if (
            punctuated
            and _PLAIN_HANDLE.fullmatch(handle)
            and (m["after"] in ",.;)" or not m["after"])
        ):
            return True
    return False


# --- public interface -------------------------------------------------------------------------

_CHECKS = ((PHONE, has_phone), (EMAIL, has_email), (HANDLE, has_handle), (LINK, has_link))


def find_contact_details(text: str) -> list[str]:
    """The kinds of contact detail in this text, e.g. ['email', 'phone']. Empty when clean."""
    if not text or not text.strip():
        return []
    cleaned = _normalise(text)
    return sorted(kind for kind, check in _CHECKS if check(cleaned))


# --- seeker profile ---------------------------------------------------------------------------


def profile_text_fields(profile: Mapping[str, Any]) -> Iterator[tuple[str, str]]:
    """Every free-text field of a seeker profile as (path, text). The path matches how the
    field is named in a 422 response, for example "experience.1.description"."""
    for name in ("headline", "summary", "location"):
        yield name, str(profile.get(name) or "")
    for i, skill in enumerate(profile.get("skills") or []):
        yield f"skills.{i}.name", str(skill.get("name") or "")
    for i, job in enumerate(profile.get("experience") or []):
        for name in ("company", "title", "description"):
            yield f"experience.{i}.{name}", str(job.get(name) or "")
    for i, study in enumerate(profile.get("education") or []):
        for name in ("school", "qualification"):
            yield f"education.{i}.{name}", str(study.get(name) or "")


def scan_profile(profile: Mapping[str, Any]) -> dict[str, list[str]]:
    """Field path -> kinds of contact detail found. Only fields with a finding are included."""
    found: dict[str, list[str]] = {}
    for path, text in profile_text_fields(profile):
        kinds = find_contact_details(text)
        if kinds:
            found[path] = kinds
    return found


_NOUN = {
    PHONE: "a phone number",
    EMAIL: "an email address",
    HANDLE: "a social media handle",
    LINK: "a web link",
}
_PART = {"headline": "headline", "summary": "summary", "location": "location"}
_FIELD_WORD = {
    "company": "company",
    "title": "job title",
    "description": "description",
    "school": "school",
    "qualification": "qualification",
}
_WHY = "Employers get your contact details from Lily once they unlock your profile."


def field_label(path: str) -> str:
    """'experience.1.description' -> 'experience 2, description' (people count from 1)."""
    if path in _PART:
        return _PART[path]
    group, index, name = path.split(".")
    n = int(index) + 1
    if group == "skills":
        return f"skill {n}"
    return f"{group} {n}, {_FIELD_WORD[name]}"


def _join(kinds: list[str]) -> str:
    nouns = [_NOUN[k] for k in kinds]
    return nouns[0] if len(nouns) == 1 else ", ".join(nouns[:-1]) + " and " + nouns[-1]


def ensure_no_contact_details(profile: Mapping[str, Any]) -> None:
    """Raise a 422 naming each field that holds contact details. Does not echo what was found."""
    found = scan_profile(profile)
    if not found:
        return
    fields = {
        path: f"This looks like it contains {_join(kinds)}. Please remove it."
        for path, kinds in found.items()
    }
    if len(found) == 1:
        ((path, kinds),) = found.items()
        message = f"Your {field_label(path)} contains {_join(kinds)}. Please remove it. {_WHY}"
    else:
        listed = "; ".join(f"{field_label(p)} ({_join(k)})" for p, k in found.items())
        message = (
            f"These parts of your profile contain contact details: {listed}. "
            f"Please remove them. {_WHY}"
        )
    raise validation_error(message, fields)
