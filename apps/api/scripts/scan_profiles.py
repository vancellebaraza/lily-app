"""Lists the existing seeker profiles that the contact-detail rule would now refuse.

Run from apps/api:  python -m scripts.scan_profiles

READ ONLY. It runs inside a read-only transaction (the database itself refuses any write) and
contains no INSERT, UPDATE or DELETE. It prints, for each profile that would be rejected, the
user id and the fields involved with the kind of contact detail found. It does not print the
phone numbers, emails or handles themselves, and it changes nothing: the seekers stay as they are
until they next save their profile, when the new rule applies.

Options:  --limit N   stop listing after N profiles (the total is still counted)
"""

import argparse
import asyncio
import sys
import uuid
from collections import defaultdict
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine, create_async_engine

from app.config import get_settings
from app.services.contact_scan import field_label, scan_profile

BATCH = 500


@dataclass
class ScanResult:
    scanned: int = 0
    flagged: list[tuple[uuid.UUID, dict[str, list[str]]]] = field(default_factory=list)


async def scan_profiles(engine: AsyncEngine) -> ScanResult:
    """Check every seeker profile. Reads only; the transaction is read only."""
    result = ScanResult()
    async with engine.connect() as conn:
        await conn.execute(text("SET TRANSACTION READ ONLY"))  # first statement of the transaction
        last: uuid.UUID | None = None
        while True:
            rows = (
                await conn.execute(
                    text(
                        "SELECT user_id, headline, summary, location FROM seeker_profiles "
                        "WHERE (CAST(:last AS uuid) IS NULL OR user_id > CAST(:last AS uuid)) "
                        "ORDER BY user_id LIMIT :n"
                    ),
                    {"last": last, "n": BATCH},
                )
            ).all()
            if not rows:
                break
            ids = [r[0] for r in rows]
            skills, jobs, studies = await _children(conn, ids)
            for user_id, headline, summary, location in rows:
                found = scan_profile(
                    {
                        "headline": headline,
                        "summary": summary,
                        "location": location,
                        "skills": skills[user_id],
                        "experience": jobs[user_id],
                        "education": studies[user_id],
                    }
                )
                result.scanned += 1
                if found:
                    result.flagged.append((user_id, found))
            last = ids[-1]
    return result


async def _children(conn: Any, ids: list[uuid.UUID]) -> tuple[Any, Any, Any]:
    """Skills, experience and education of a batch of profiles, in the order the profile shows
    them (the position in the list is what the field paths use)."""
    skills: dict[uuid.UUID, list[dict[str, str]]] = defaultdict(list)
    jobs: dict[uuid.UUID, list[dict[str, str]]] = defaultdict(list)
    studies: dict[uuid.UUID, list[dict[str, str]]] = defaultdict(list)
    for seeker_id, name in await conn.execute(
        text(
            "SELECT ss.seeker_id, s.name FROM seeker_skills ss JOIN skills s ON s.id = ss.skill_id "
            "WHERE ss.seeker_id = ANY(:ids) ORDER BY ss.years DESC, s.name"
        ),
        {"ids": ids},
    ):
        skills[seeker_id].append({"name": name})
    for seeker_id, company, title, description in await conn.execute(
        text(
            "SELECT seeker_id, company, title, description FROM experiences "
            "WHERE seeker_id = ANY(:ids) ORDER BY start_date DESC, id"
        ),
        {"ids": ids},
    ):
        jobs[seeker_id].append({"company": company, "title": title, "description": description})
    for seeker_id, school, qualification in await conn.execute(
        text(
            "SELECT seeker_id, school, qualification FROM education "
            "WHERE seeker_id = ANY(:ids) ORDER BY start_date DESC NULLS LAST, id"
        ),
        {"ids": ids},
    ):
        studies[seeker_id].append({"school": school, "qualification": qualification})
    return skills, jobs, studies


def report(result: ScanResult, limit: int | None = None) -> str:
    lines = []
    for user_id, found in result.flagged[:limit]:
        lines.append(f"{user_id}")
        for path, kinds in found.items():
            lines.append(f"    {path:<28} ({field_label(path)}): {', '.join(kinds)}")
    lines.append("")
    lines.append(
        f"{len(result.flagged)} of {result.scanned} profiles would be rejected on their next save."
    )
    if limit is not None and len(result.flagged) > limit:
        lines.append(f"(listed the first {limit}; use --limit to change this)")
    return "\n".join(lines)


async def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--limit", type=int, default=None, help="list at most N profiles")
    args = parser.parse_args(argv)
    engine = create_async_engine(
        get_settings().database_url,
        connect_args={"server_settings": {"default_transaction_read_only": "on"}},
    )
    try:
        result = await scan_profiles(engine)
    finally:
        await engine.dispose()
    print(report(result, args.limit))
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main(sys.argv[1:])))
