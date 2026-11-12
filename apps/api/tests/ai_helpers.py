"""Shared pieces for the AI tests: fake CV files, settings overrides, scripted providers."""

import io
import json
import zipfile
from collections.abc import Callable
from typing import Any

import pytest

from app.config import Settings, get_settings
from app.integrations.ai import get_ai_provider
from app.integrations.ai.base import AiProvider, AiProviderError, AiRequest, AiResponse
from app.integrations.ai.mock import MockAiProvider

JANE_CV = """Jane Wanjiku
0712 345 678 | jane.wanjiku@gmail.com | linkedin.com/in/janew
Summary
Experienced sales assistant with good communication skills and a recieved award for service.
Experience
Sales Assistant at Naivas Supermarket (2019 - 2022)
- Served customers and recieved payments
- Trained 3 new staff
Cashier at Quickmart (2017 - 2019)
Education
BCom, Kenyatta University (2013 - 2017)
Skills
Customer service, Cash handling
"""

DOCX_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"


def make_docx(text: str, extra_xml: str = "") -> bytes:
    paragraphs = "".join(
        f'<w:p><w:r><w:t xml:space="preserve">{line}</w:t></w:r></w:p>'
        for line in text.replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .splitlines()
    )
    xml = f'{extra_xml}<w:document xmlns:w="{DOCX_NS}"><w:body>{paragraphs}</w:body></w:document>'
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("word/document.xml", xml)
    return buf.getvalue()


def make_pdf(pages: list[str]) -> bytes:
    """A small valid PDF with the given text, one string per page (lines split on newlines)."""

    def esc(s: str) -> str:
        return s.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")

    objects: list[bytes] = []
    n = len(pages)
    kids = " ".join(f"{4 + 2 * i} 0 R" for i in range(n))
    objects.append(b"<< /Type /Catalog /Pages 2 0 R >>")
    objects.append(f"<< /Type /Pages /Kids [{kids}] /Count {n} >>".encode())
    objects.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    for i, page in enumerate(pages):
        lines = page.splitlines() or [""]
        ops = "BT /F1 11 Tf 50 750 Td 14 TL " + " ".join(f"({esc(x)}) Tj T*" for x in lines) + " ET"
        objects.append(
            f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents {5 + 2 * i} 0 R "
            f"/Resources << /Font << /F1 3 0 R >> >> >>".encode()
        )
        objects.append(f"<< /Length {len(ops)} >>\nstream\n{ops}\nendstream".encode())
    out = io.BytesIO()
    out.write(b"%PDF-1.4\n")
    offsets = []
    for i, body in enumerate(objects, start=1):
        offsets.append(out.tell())
        out.write(f"{i} 0 obj\n".encode() + body + b"\nendobj\n")
    xref = out.tell()
    out.write(f"xref\n0 {len(objects) + 1}\n0000000000 65535 f \n".encode())
    for off in offsets:
        out.write(f"{off:010d} 00000 n \n".encode())
    out.write(
        f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode()
    )
    return out.getvalue()


class ScriptedProvider(AiProvider):
    """Answers from a list, one item per call: a string (the model's text), an AiProviderError or
    other exception to raise, or a callable taking the request."""

    def __init__(self, *script: Any, tokens: tuple[int, int] = (1000, 500)) -> None:
        self.script = list(script)
        self.tokens = tokens
        self.requests: list[AiRequest] = []

    async def complete(self, request: AiRequest) -> AiResponse:
        self.requests.append(request)
        item = self.script.pop(0) if len(self.script) > 1 else self.script[0]
        if callable(item) and not isinstance(item, type):
            item = item(request)
        if isinstance(item, Exception):
            raise item
        if isinstance(item, AiResponse):
            return item
        return AiResponse(text=item, input_tokens=self.tokens[0], output_tokens=self.tokens[1])


def good_cv(**over: Any) -> str:
    cv: dict[str, Any] = {
        "summary": "Sales assistant with good communication skills.",
        "headline_suggestion": "Sales Assistant",
        "experience": [
            {
                "title": "Sales Assistant",
                "company": "Naivas Supermarket",
                "start": "2019",
                "end": "2022",
                "current": False,
                "bullets": ["Served customers.", "Trained 3 new staff."],
            }
        ],
        "education": [
            {
                "qualification": "BCom",
                "school": "Kenyatta University",
                "start": "2013",
                "end": "2017",
            }
        ],
        "skills": ["Customer service", "Cash handling"],
    }
    cv.update(over)
    return json.dumps(cv)


def good_review() -> str:
    return json.dumps(
        {
            "suggestions": [
                {
                    "area": "summary",
                    "problem": "Too general.",
                    "suggested_fix": "Name your strongest skill.",
                    "priority": "high",
                }
            ]
        }
    )


class AiEnv:
    def __init__(self, monkeypatch: pytest.MonkeyPatch) -> None:
        self.mp = monkeypatch
        self.settings: Settings = get_settings()
        get_ai_provider.cache_clear()
        mock = get_ai_provider()
        assert isinstance(mock, MockAiProvider)
        mock.requests.clear()
        self.mock = mock

    def set(self, **changes: Any) -> None:
        self.settings = self.settings.model_copy(update=changes)
        for module in ("app.services.ai_core", "app.integrations.ai"):
            self.mp.setattr(f"{module}.get_settings", lambda: self.settings)

    def use(self, provider: AiProvider) -> AiProvider:
        self.mp.setattr("app.services.ai_core.get_ai_provider", lambda: provider)
        return provider


Handler = Callable[[AiRequest], str]
__all__ = [
    "AiEnv",
    "JANE_CV",
    "AiProviderError",
    "ScriptedProvider",
    "good_cv",
    "good_review",
    "make_docx",
    "make_pdf",
]
