"""Renders every email to HTML and text files you can open. Sends nothing.

Run from apps/api:  python -m scripts.preview_emails [--out FOLDER]
Uses sample data, plus APP_BASE_URL and LOGO_URL from your settings. No database, Redis or network.
"""

import argparse
from html import escape
from pathlib import Path

from app.email_templates import BRAND, TEMPLATES, render

DEFAULT_OUT = Path(__file__).resolve().parent.parent / ".email-preview"

SAMPLES: dict[str, dict[str, str]] = {
    "verify_email": {"token": "sample-token"},
    "reset_password": {"token": "sample-token"},
    "password_changed": {},
    "employer_approved": {},
    "employer_rejected": {
        "reason": "We could not confirm your company registration.\nPlease send the certificate."
    },
    "payment_received": {
        "amount_kes": "1500",
        "receipt": "SFT1234ABC",
        "paid_at": "2026-12-01T09:30:00+00:00",
    },
}


def write_previews(out: Path) -> list[Path]:
    out.mkdir(parents=True, exist_ok=True)
    pages: list[Path] = []
    rows: list[str] = []
    for name in TEMPLATES:
        email = render(name, SAMPLES[name])
        page = out / f"{name}.html"
        page.write_text(email.html, encoding="utf-8")
        (out / f"{name}.txt").write_text(email.text, encoding="utf-8")
        pages.append(page)
        rows.append(
            f'<li><a href="{name}.html">{escape(email.subject)}</a> '
            f'(<a href="{name}.txt">plain text</a>)</li>'
        )
    index = out / "index.html"
    index.write_text(
        f'<!doctype html><meta charset="utf-8"><title>{BRAND} emails</title>'
        f"<h1>{BRAND} emails</h1><ul>{''.join(rows)}</ul>",
        encoding="utf-8",
    )
    return [index, *pages]


def main() -> None:
    parser = argparse.ArgumentParser(description="Render every email to files. Sends nothing.")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT, help="folder to write to")
    for path in write_previews(parser.parse_args().out):
        print(path)


if __name__ == "__main__":
    main()
