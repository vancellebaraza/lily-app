"""A provider that needs no network and no key. It is deterministic: the same CV text gives the same
answer. It does what the prompts ask of the real model, in a crude way: it only ever re-uses words
from the text it was given, writes "[add detail]" where something is missing, fixes a few common
spelling mistakes and switches common American spellings to British ones."""

import json
import re

from app.integrations.ai.base import AiProvider, AiRequest, AiResponse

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
        jobs.append(
            {
                "title": tidy(title) or PLACEHOLDER,
                "company": tidy(company) if company else PLACEHOLDER,
                "dates": tidy(dates) if dates else PLACEHOLDER,
                "bullets": [b for b in bullets if b][:10],
            }
        )
    return jobs[:20]


def _education(lines: list[str]) -> list[dict[str, str]]:
    rows: list[dict[str, str]] = []
    for line in lines:
        text = tidy(_BULLET.sub("", line))
        if not text:
            continue
        m = _EDU.match(text)
        rows.append(
            {
                "qualification": tidy(m["qual"]) if m else text,
                "school": tidy(m["school"]) if m else PLACEHOLDER,
                "dates": tidy(m["dates"]) if m and m["dates"] else PLACEHOLDER,
            }
        )
    return rows[:10]


def _skills(lines: list[str]) -> list[str]:
    out: list[str] = []
    for line in lines:
        for part in re.split(r"[,;•\n]", _BULLET.sub("", line)):
            skill = tidy(part)
            if skill and skill.lower() not in (s.lower() for s in out):
                out.append(skill[:80])
    return out[:40]


def write_cv(text: str) -> dict[str, object]:
    sections = split_sections(text)
    summary_lines = sections.get("summary", [])
    summary = tidy(" ".join(summary_lines)) if summary_lines else ""
    return {
        "summary": summary[:1500] or PLACEHOLDER,
        "experience": _experience(sections.get("experience", [])),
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


class MockAiProvider(AiProvider):
    def __init__(self) -> None:
        self.requests: list[AiRequest] = []  # what the "model" was sent, for tests

    async def complete(self, request: AiRequest) -> AiResponse:
        self.requests.append(request)
        text = cv_block(request.user)
        result = review_cv(text) if request.feature == "cv_review" else write_cv(text)
        out = json.dumps(result)
        return AiResponse(
            text=out,
            input_tokens=(len(request.system) + len(request.user)) // 4,
            output_tokens=len(out) // 4,
        )
