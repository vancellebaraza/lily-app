"""A provider that needs no network and no key. It is deterministic: the same CV text gives the same
answer. It does what the prompts ask of the real model, in a crude way: it only ever re-uses words
from the text it was given, writes "[add detail]" where something is missing, fixes a few common
spelling mistakes and switches common American spellings to British ones."""

import json
import re

from app.integrations.ai.base import AiProvider, AiRequest, AiResponse
from app.schemas.ai import MAX_BULLET, MAX_BULLETS
from app.schemas.profile import (
    MAX_EDUCATION,
    MAX_EXPERIENCE,
    MAX_SKILL_NAME,
    MAX_SKILLS,
    MAX_SUMMARY,
)

PLACEHOLDER = "[add detail]"

_FIXES = {
    "recieve": "receive",
    "recieved": "received",
    "managment": "management",
    "responsibile": "responsible",
    "responsable": "responsible",
    "experiance": "experience",
    "sucessful": "successful",
    "succesful": "successful",
    "teh": "the",
    "adress": "address",
    "organization": "organisation",
    "organizations": "organisations",
    "organized": "organised",
    "program": "programme",
    "programs": "programmes",
    "analyze": "analyse",
    "analyzed": "analysed",
    "center": "centre",
    "license": "licence",
    "labor": "labour",
}
_WORD = re.compile(r"[A-Za-z]+")
_HEADINGS = {
    "summary": "summary",
    "profile": "summary",
    "objective": "summary",
    "personal statement": "summary",
    "experience": "experience",
    "work experience": "experience",
    "work history": "experience",
    "employment": "experience",
    "employment history": "experience",
    "education": "education",
    "qualifications": "education",
    "skills": "skills",
    "key skills": "skills",
}
_BULLET = re.compile(r"^\s*(?:[-*•]+|\d+[.)])\s*")
_YEAR = re.compile(r"(?:19|20)\d\d")
_JOB = re.compile(
    r"^(?P<title>.+?)\s+(?:at|@|-|,|–)\s+(?P<company>[A-Za-z][^()\[\]]*?)"
    r"(?:\s*[(\[]?(?P<dates>(?:(?:[A-Za-z]{3,9}\s+)?(?:19|20)\d\d).*?)[)\]]?)?$"
)
_EDU = re.compile(
    r"^(?P<qual>.+?)\s*(?:,|-|–|at|from)\s+(?P<school>[^()\[\]]+?)"
    r"(?:\s*[(\[]?(?P<dates>(?:19|20)\d\d.*?)[)\]]?)?$"
)


_MONTH_NAMES = (
    "january february march april may june july august september october november december"
).split()
_DATE = re.compile(
    r"(?:(?P<mon>[A-Za-z]{3,9})\.?,?\s+|(?P<num>\d{1,2})\s*[/.-]\s*)?(?P<year>(?:19|20)\d\d)"
)
_PRESENT = re.compile(r"\b(?:present|current|currently|to date|ongoing)\b", re.I)


def _month_number(word: str | None, number: str | None) -> int | None:
    if number is not None and 1 <= int(number) <= 12:
        return int(number)
    if word is not None and len(word) >= 3:
        for i, name in enumerate(_MONTH_NAMES, 1):
            if name.startswith(word.lower()):
                return i
    return None


def parse_dates(text: str, lone_year_is_end: bool = False) -> tuple[str | None, str | None, bool]:
    """(start, end, current) as "YYYY-MM", "YYYY" or None. A month is used only when the text
    names it; a year alone stays a year. One year alone is the start of a job, the end of a
    qualification."""
    found: list[str] = []
    for m in _DATE.finditer(text):
        month = _month_number(m["mon"], m["num"])
        found.append(f"{m['year']}-{month:02d}" if month else m["year"])
    current = _PRESENT.search(text) is not None
    if current:
        return (found[0] if found else None), None, True
    if len(found) == 1 and lone_year_is_end:
        return None, found[0], False
    return (found[0] if found else None), (found[1] if len(found) > 1 else None), False


def _fix_word(m: re.Match[str]) -> str:
    word = m.group()
    fixed = _FIXES.get(word.lower())
    if fixed is None:
        return word
    return fixed.capitalize() if word[0].isupper() else fixed


def tidy(text: str) -> str:
    return re.sub(r"\s+", " ", _WORD.sub(_fix_word, text)).strip(" ,;")


def cv_block(user: str) -> str:
    m = re.search(r"<cv_text>\n?(.*?)\n?</cv_text>", user, re.S)
    return m.group(1) if m else ""


def split_sections(text: str) -> dict[str, list[str]]:
    sections: dict[str, list[str]] = {"head": []}
    current = "head"
    for raw in text.splitlines():
        key = _HEADINGS.get(raw.strip().rstrip(":").strip().lower())
        if key is not None:
            current = key
            sections.setdefault(current, [])
        else:
            sections[current].append(raw)
    return sections


def _blocks(lines: list[str]) -> list[list[str]]:
    """Entries are separated by blank lines. With no blank lines, every line that is not a bullet
    and carries a year starts a new entry."""
    blocks: list[list[str]] = [[]]
    for line in lines:
        if not line.strip():
            if blocks[-1]:
                blocks.append([])
            continue
        is_header = not _BULLET.match(line) and _YEAR.search(line) is not None
        if is_header and blocks[-1] and _YEAR.search(blocks[-1][0]):
            blocks.append([])  # the block so far already has its dated header line
        blocks[-1].append(line.strip())
    return [b for b in blocks if b]


def _experience(lines: list[str]) -> list[dict[str, object]]:
    jobs: list[dict[str, object]] = []
    for block in _blocks(lines):
        first = tidy(block[0])
        m = _JOB.match(first)
        title, company, dates = (m["title"], m["company"], m["dates"]) if m else (first, None, None)
        if dates is None:
            found = _YEAR.findall(first)
            dates = None if not found else tidy(first[first.index(found[0]) :])
        bullets = [tidy(_BULLET.sub("", line)) for line in block[1:] if line.strip()]
        start, end, current = parse_dates(dates or "")
        jobs.append(
            {
                "title": tidy(title) or PLACEHOLDER,
                "company": tidy(company) if company else PLACEHOLDER,
                "start": start,
                "end": end,
                "current": current,
                "bullets": [b[:MAX_BULLET] for b in bullets if b][:MAX_BULLETS],
            }
        )
    return jobs[:MAX_EXPERIENCE]


def _education(lines: list[str]) -> list[dict[str, str | None]]:
    rows: list[dict[str, str | None]] = []
    for line in lines:
        text = tidy(_BULLET.sub("", line))
        if not text:
            continue
        m = _EDU.match(text)
        start, end, _ = parse_dates(m["dates"] if m and m["dates"] else "", lone_year_is_end=True)
        rows.append(
            {
                "qualification": tidy(m["qual"]) if m else text,
                "school": tidy(m["school"]) if m else PLACEHOLDER,
                "start": start,
                "end": end,
            }
        )
    return rows[:MAX_EDUCATION]


def _skills(lines: list[str]) -> list[str]:
    out: list[str] = []
    for line in lines:
        for part in re.split(r"[,;•\n]", _BULLET.sub("", line)):
            skill = tidy(part)
            if skill and skill.lower() not in (s.lower() for s in out):
                out.append(skill[:MAX_SKILL_NAME])
    return out[:MAX_SKILLS]


def write_cv(text: str) -> dict[str, object]:
    sections = split_sections(text)
    summary_lines = sections.get("summary", [])
    summary = tidy(" ".join(summary_lines)) if summary_lines else ""
    experience = _experience(sections.get("experience", []))
    first_title = str(experience[0]["title"]) if experience else PLACEHOLDER
    return {
        "summary": summary[:MAX_SUMMARY] or PLACEHOLDER,
        # the most recent job title, as given; nothing when there is none
        "headline_suggestion": None if first_title == PLACEHOLDER else first_title,
        "experience": experience,
        "education": _education(sections.get("education", [])),
        "skills": _skills(sections.get("skills", [])),
    }


def review_cv(text: str) -> dict[str, object]:
    sections = split_sections(text)
    found: list[dict[str, str]] = []

    def add(area: str, problem: str, fix: str, priority: str) -> None:
        found.append({"area": area, "problem": problem, "suggested_fix": fix, "priority": priority})

    if not "".join(sections.get("summary", [])).strip():
        add(
            "summary",
            "The CV has no short summary at the top.",
            "Add two or three sentences about who you are, your main strengths and the kind of "
            "work you want.",
            "high",
        )
    if not "".join(sections.get("skills", [])).strip():
        add(
            "skills",
            "There is no skills section.",
            "List the skills you really have, for example the tools, languages or licences "
            "you use at work.",
            "high",
        )
    experience = " ".join(sections.get("experience", []))
    if experience.strip() and not re.search(r"\d", re.sub(r"(?:19|20)\d\d", "", experience)):
        add(
            "experience",
            "The experience section has no figures that show results.",
            "Where you know them, add numbers such as how many people you served or managed. "
            "Only use figures you can stand behind.",
            "medium",
        )
    if not experience.strip():
        add(
            "experience",
            "No work experience section was found.",
            "Add your jobs with the employer, your title and dates. Include volunteering "
            "and attachments if you have little paid work.",
            "high",
        )
    if not "".join(sections.get("education", [])).strip():
        add(
            "education",
            "No education section was found.",
            "Add your school, college or university with the qualification and year.",
            "medium",
        )
    mistakes = sorted({w.lower() for w in _WORD.findall(text) if w.lower() in _FIXES})
    if mistakes:
        add(
            "language",
            "Some words are spelt wrongly or in American spelling: "
            + ", ".join(mistakes[:5])
            + ".",
            "Correct the spelling and use British English.",
            "low",
        )
    if len(text.strip()) < 300:
        add(
            "overall",
            "The CV is very short.",
            "Add more detail about what you did in each role and what you achieved.",
            "medium",
        )
    if not found:
        add(
            "overall",
            "The CV is in good shape.",
            "Tailor the summary to each job you apply for.",
            "low",
        )
    order = {"high": 0, "medium": 1, "low": 2}
    found.sort(key=lambda s: order[s["priority"]])
    return {"suggestions": found[:12]}


# ---- employer and admin features ----------------------------------------------------------------
def block(user: str, tag: str) -> str:
    m = re.search(rf"<{tag}>\n?(.*?)\n?</{tag}>", user, re.S)
    return m.group(1) if m else ""


def values(text: str, label: str) -> list[str]:
    """What follows "Label:" on each line that starts with it."""
    found = []
    for line in text.splitlines():
        head, sep, rest = line.partition(":")
        if sep and head.strip().lower() == label.lower() and rest.strip():
            found.append(rest.strip())
    return found


def first(text: str, label: str) -> str:
    got = values(text, label)
    return got[0] if got else ""


_YEARS = re.compile(r"(\d+(?:\.\d)?)\s*\+?\s*years?", re.I)


def draft_job(notes: str) -> dict[str, object]:
    duties = [tidy(x) for x in values(notes, "Duty")]
    musts = [tidy(x) for x in values(notes, "Must-have")]
    pay = first(notes, "Pay")
    years = [float(m.group(1)) for x in musts for m in _YEARS.finditer(x)]
    amounts = [
        int(float(m.group(1).replace(",", "")) * (1000 if m.group(2) else 1))
        for m in re.finditer(r"(\d[\d,]*(?:\.\d+)?)\s*(k)?\b", pay, re.I)
    ]
    skills: list[dict[str, object]] = []
    for item in musts:
        name = item.lower().strip(" .")
        if _YEARS.search(name) or not name or len(name.split()) > 5 or len(name) > 80:
            continue
        if name not in (str(x["name"]) for x in skills):
            skills.append({"name": name, "min_years": 0})

    def bullets(items: list[str]) -> str:
        return ("\n").join("- " + x for x in items) if items else PLACEHOLDER

    return {
        "title": (tidy(first(notes, "Role")) or PLACEHOLDER)[:200],
        "description": f"Duties:\n{bullets(duties)}\n\nRequirements:\n{bullets(musts)}"[:5000],
        "location": (tidy(first(notes, "Location")) or PLACEHOLDER)[:100],
        "min_experience_years": max(years) if years else 0,
        "salary_max": max(amounts) if amounts else None,
        "skills": skills[:20],
    }


def _skill_years(line: str) -> tuple[str, str]:
    m = re.match(r"\s*(.+?)\s*\((?:at least )?([\d.]+) years?\)\s*$", line)
    return (m.group(1).lower(), m.group(2)) if m else (line.strip().lower(), "")


def summarise_candidate(user: str) -> dict[str, object]:
    job, cand = block(user, "job"), block(user, "candidate")
    wanted = dict(_skill_years(x) for x in values(job, "Required skill"))
    have = dict(_skill_years(x) for x in values(cand, "Skill"))
    strong: list[str] = []
    gaps: list[str] = []
    for name, need in wanted.items():
        if name not in have:
            gaps.append(f"No {name} on the profile.")
        elif need and have[name] and float(have[name]) < float(need):
            gaps.append(f"{name}: {have[name]} years shown, the job asks for {need}.")
        else:
            strong.append(f"Has {name}" + (f" ({have[name]} years)." if have[name] else "."))
    need_years = first(job, "Minimum experience years")
    has_years = first(cand, "Years of experience")
    if need_years and has_years and float(need_years) > 0:
        if float(has_years) >= float(need_years):
            strong.append(f"{has_years} years of experience; the job asks for {need_years}.")
        else:
            gaps.append(f"{has_years} years of experience; the job asks for {need_years}.")
    job_place, cand_place = first(job, "Location"), first(cand, "Location")
    if job_place and cand_place:
        if job_place.lower() == cand_place.lower():
            strong.append(f"Based in {cand_place}, where the job is.")
        else:
            gaps.append(f"Based in {cand_place}; the job is in {job_place}.")
    matched = [n for n in wanted if n in have]
    if matched:
        text = "The profile shows these skills the job asks for: " + ", ".join(matched) + "."
    else:
        text = "The profile does not show the skills the job asks for."
    missing = [n for n in wanted if n not in have]
    if missing:
        text += " Not shown: " + ", ".join(missing) + "."
    return {"text": text[:800], "strongest_points": strong[:5], "gaps": gaps[:5]}


def summarise_employer(user: str) -> dict[str, object]:
    text = block(user, "employer")
    company = first(text, "Company name") or "The company"
    industry, place = first(text, "Industry"), first(text, "Location")
    about = tidy(first(text, "Description"))
    summary = company
    if industry:
        summary += f" describes itself as a {industry} business"
    if place:
        summary += f" based in {place}"
    summary += "."
    if about:
        summary += " " + re.split(r"(?<=[.!?])\s", about)[0][:300]
    flags: list[dict[str, str]] = []
    if not industry:
        flags.append({"kind": "unclear_business", "message": "The industry is not stated."})
    return {"summary": summary[:600], "flags": flags}


class MockAiProvider(AiProvider):
    def __init__(self) -> None:
        self.requests: list[AiRequest] = []  # what the "model" was sent, for tests

    async def complete(self, request: AiRequest) -> AiResponse:
        self.requests.append(request)
        user = request.user
        result: dict[str, object]
        if request.feature == "cv_review":
            result = review_cv(cv_block(user))
        elif request.feature == "job_draft":
            result = draft_job(block(user, "notes"))
        elif request.feature == "candidate_summary":
            result = summarise_candidate(user)
        elif request.feature == "employer_summary":
            result = summarise_employer(user)
        else:
            result = write_cv(cv_block(user))
        out = json.dumps(result)
        return AiResponse(
            text=out,
            input_tokens=(len(request.system) + len(user)) // 4,
            output_tokens=len(out) // 4,
        )
