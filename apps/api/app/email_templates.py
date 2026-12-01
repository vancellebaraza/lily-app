"""The emails the app sends: each one as branded HTML and as plain text.

render() depends only on its data and the settings, never on the clock, so every retry of one email
has the same body (Resend refuses a reused idempotency key with a different one). Every value put
into HTML is escaped. No greeting uses the account's name: anyone can sign up with another person's
address, and a name is free text.
"""

from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from html import escape

from app.config import get_settings
from app.repositories.accounts import RESET_LINK_LIFETIME, VERIFY_LINK_LIFETIME

BRAND = "Aptitude-Talent"
BLUE = "#0066cc"  # the website's accent colour (apps/web/src/styles/tokens.css)
INK = "#1d1d1f"
INK_SOFT = "#515154"
CANVAS = "#f5f5f7"
FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"
NAIROBI = timezone(timedelta(hours=3))


@dataclass(frozen=True)
class Rendered:
    subject: str
    text: str
    html: str


@dataclass(frozen=True)
class Content:
    subject: str
    heading: str
    paragraphs: list[str]
    button: tuple[str, str] | None = None  # label, address
    note: str = ""  # small print under the button


def link(path: str) -> str:
    return get_settings().app_base_url.rstrip("/") + path


def _hours(span: timedelta) -> str:
    hours = int(span.total_seconds() // 3600)
    if hours % 24 == 0 and hours >= 48:
        return f"{hours // 24} days"
    return "1 hour" if hours == 1 else f"{hours} hours"


def _verify_email(data: Mapping[str, str]) -> Content:
    return Content(
        "Confirm your email",
        "Confirm your email",
        [f"Welcome to {BRAND}. Confirm that this email address is yours."],
        ("Confirm email", link(f"/verify-email?token={data['token']}")),
        f"The link works once and expires in {_hours(VERIFY_LINK_LIFETIME)}. "
        "If you did not sign up, ignore this email.",
    )


def _reset_password(data: Mapping[str, str]) -> Content:
    return Content(
        "Reset your password",
        "Reset your password",
        ["We received a request to reset your password."],
        ("Choose a new password", link(f"/reset-password?token={data['token']}")),
        f"The link works once and expires in {_hours(RESET_LINK_LIFETIME)}. "
        "If you did not ask for this, ignore this email. Your password stays the same.",
    )


def _password_changed(data: Mapping[str, str]) -> Content:
    return Content(
        "Your password was changed",
        "Your password was changed",
        ["Your password was changed and every device was signed out."],
        ("Sign in", link("/login")),
        f"If this was not you, reset your password now: {link('/forgot-password')}",
    )


def _employer_approved(data: Mapping[str, str]) -> Content:
    return Content(
        "Your employer account is approved",
        "You are approved",
        ["Your employer account is approved. You can now post jobs and find candidates."],
        ("Sign in", link("/login")),
    )


def _employer_rejected(data: Mapping[str, str]) -> Content:
    return Content(
        "Your employer account was not approved",
        "Your account was not approved",
        [
            "We could not approve your employer account.",
            f"Reason: {data['reason']}",
        ],
        ("Sign in", link("/login")),
        "Reply to this email if you have a question.",
    )


def _payment_received(data: Mapping[str, str]) -> Content:
    paid = datetime.fromisoformat(data["paid_at"]).astimezone(NAIROBI)
    return Content(
        "Payment received",
        "Payment received",
        [
            f"We received your payment of KES {int(data['amount_kes']):,}.",
            f"M-Pesa receipt: {data['receipt']}",
            f"Date: {paid.day} {paid:%B %Y, %H:%M} (Nairobi time)",
            "The candidate's contact details are now open in your account.",
        ],
        ("Open your account", link("/employer")),
    )


TEMPLATES: dict[str, Callable[[Mapping[str, str]], Content]] = {
    "verify_email": _verify_email,
    "reset_password": _reset_password,
    "password_changed": _password_changed,
    "employer_approved": _employer_approved,
    "employer_rejected": _employer_rejected,
    "payment_received": _payment_received,
}


def render(template: str, data: Mapping[str, str]) -> Rendered:
    content = TEMPLATES[template](data)
    return Rendered(content.subject, _text(content), _html(content))


def _text(c: Content) -> str:
    parts = [c.heading, *c.paragraphs]
    if c.button:
        parts.append(f"{c.button[0]}:\n{c.button[1]}")
    if c.note:
        parts.append(c.note)
    parts.append(f"-- \n{BRAND}")
    return "\n\n".join(parts) + "\n"


def _lines(value: str) -> str:
    return escape(value).replace("\r\n", "\n").replace("\n", "<br>")


def _logo() -> str:
    url = get_settings().logo_url
    if not url:
        return f'<span style="font-size:20px;font-weight:700;color:{BLUE}">{escape(BRAND)}</span>'
    return (
        f'<img src="{escape(url)}" alt="{escape(BRAND)}" height="40" '
        'style="display:block;border:0;height:40px;max-width:240px">'
    )


def _html(c: Content) -> str:
    body = "".join(
        f'<p style="margin:0 0 16px;font-size:16px;line-height:1.5">{_lines(p)}</p>'
        for p in c.paragraphs
    )
    if c.button:
        label, url = c.button
        body += (
            '<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 24px">'
            f'<tr><td style="background:{BLUE};border-radius:12px">'
            f'<a href="{escape(url)}" style="display:inline-block;padding:14px 24px;color:#ffffff;'
            f'font-size:16px;font-weight:600;text-decoration:none">{escape(label)}</a>'
            "</td></tr></table>"
            f'<p style="margin:0 0 16px;font-size:13px;line-height:1.5;color:{INK_SOFT};'
            'word-break:break-all">Button not working? Copy this address:<br>'
            f'<a href="{escape(url)}" style="color:{BLUE}">{escape(url)}</a></p>'
        )
    if c.note:
        body += (
            f'<p style="margin:0;font-size:13px;line-height:1.5;color:{INK_SOFT}">'
            f"{_lines(c.note)}</p>"
        )
    return (
        '<!doctype html><html lang="en"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width,initial-scale=1">'
        f"<title>{escape(c.subject)}</title></head>"
        f'<body style="margin:0;padding:0;background:{CANVAS};color:{INK};font-family:{FONT}">'
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0">'
        '<tr><td align="center" style="padding:32px 16px">'
        '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" '
        'style="max-width:520px">'
        f'<tr><td style="padding:0 8px 16px">{_logo()}</td></tr>'
        '<tr><td style="background:#ffffff;border-radius:16px;padding:32px">'
        f'<h1 style="margin:0 0 16px;font-size:22px;line-height:1.25">{escape(c.heading)}</h1>'
        f"{body}</td></tr>"
        f'<tr><td style="padding:16px 8px;font-size:12px;color:{INK_SOFT}">{escape(BRAND)}</td>'
        "</tr></table></td></tr></table></body></html>\n"
    )
