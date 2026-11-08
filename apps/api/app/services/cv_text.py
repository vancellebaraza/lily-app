"""Plain text out of an uploaded CV (PDF or Word .docx), with hard limits.

The file is untrusted. Limits: 5 MB on disk (enforced at upload and again when reading), 10 PDF
pages, 20 MB of unzipped Word XML, 30,000 characters of text. A file over a limit is refused with a
plain message rather than cut short, so the AI never reviews half a CV without the seeker knowing.
Nothing here uses the network or writes a file.
"""

import io
import logging
import re
import zipfile
from xml.etree import ElementTree

from pypdf import PdfReader
from pypdf.errors import PyPdfError

from app.errors import validation_error
from app.schemas.cv import DOCX, MAX_CV_BYTES, PDF

log = logging.getLogger(__name__)

MAX_PDF_PAGES = 10
MAX_DOCX_XML_BYTES = 20 * 1024 * 1024
MAX_TEXT_CHARS = 30_000
_W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


def _unreadable() -> Exception:
    return validation_error(
        "We could not read your CV file. Upload it again as a PDF or Word (.docx) file, "
        "or use 'create a CV' instead.",
        {"cv": "unreadable"},
    )


def _finish(text: str) -> str:
    text = re.sub(r"[ \t ]+", " ", text.replace("\x00", ""))
    text = re.sub(r"\n[ \t]*", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text).strip()
    if not text:
        raise validation_error(
            "We could not find any text in your CV. It may be a scan or a photo. "
            "Upload a PDF or Word file made on a computer, or use 'create a CV' instead.",
            {"cv": "no text"},
        )
    if len(text) > MAX_TEXT_CHARS:
        raise validation_error(
            "Your CV is too long for the AI helper. Shorten it to about 10 pages and try again.",
            {"cv": "too long"},
        )
    return text


def pdf_text(data: bytes) -> str:
    try:
        reader = PdfReader(io.BytesIO(data))
        if reader.is_encrypted:
            raise validation_error(
                "Your CV is password protected. Upload a copy without a password.",
                {"cv": "encrypted"},
            )
        if len(reader.pages) > MAX_PDF_PAGES:
            raise validation_error(
                f"Your CV has more than {MAX_PDF_PAGES} pages, which is too long for the AI "
                "helper. Shorten it and try again.",
                {"cv": "too many pages"},
            )
        parts = [page.extract_text() or "" for page in reader.pages]
    except (PyPdfError, ValueError, KeyError, TypeError, RecursionError, OSError):
        raise _unreadable() from None
    return _finish("\n\n".join(parts))


def _docx_paragraphs(root: ElementTree.Element) -> list[str]:
    paragraphs: list[str] = []
    for p in root.iter(f"{_W}p"):
        pieces: list[str] = []
        for node in p.iter():
            if node.tag == f"{_W}t":
                pieces.append(node.text or "")
            elif node.tag in (f"{_W}tab", f"{_W}br"):
                pieces.append(" ")
        paragraphs.append("".join(pieces))
    return paragraphs


def docx_text(data: bytes) -> str:
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            info = archive.getinfo("word/document.xml")
            if info.file_size > MAX_DOCX_XML_BYTES:
                raise validation_error(
                    "Your CV is too large for the AI helper. Shorten it and try again.",
                    {"cv": "too large"},
                )
            with archive.open(info) as handle:
                xml = handle.read(MAX_DOCX_XML_BYTES + 1)
        if len(xml) > MAX_DOCX_XML_BYTES:  # the header lied about the size
            raise _unreadable()
        if b"<!DOCTYPE" in xml[:2000].upper() or b"<!ENTITY" in xml.upper():
            raise _unreadable()  # no document type or entities: refuses entity-expansion tricks
        root = ElementTree.fromstring(xml)  # noqa: S314  (DOCTYPE and ENTITY are refused above)
    except (zipfile.BadZipFile, KeyError, ElementTree.ParseError, ValueError, OSError):
        raise _unreadable() from None
    return _finish("\n".join(_docx_paragraphs(root)))


def extract_cv_text(data: bytes, content_type: str) -> str:
    """The text of a stored CV. Raises a 422 AppError with a plain message if it cannot be used."""
    if len(data) > MAX_CV_BYTES:
        raise validation_error("The file must be 5 MB or smaller.", {"cv": "too big"})
    base = content_type.split(";")[0].strip().lower()
    if base == PDF:
        return pdf_text(data)
    if base == DOCX:
        return docx_text(data)
    raise _unreadable()
