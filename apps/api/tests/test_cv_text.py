"""Reading text out of uploaded CVs, and its limits."""

import pytest

from app.errors import AppError
from app.integrations.storage.mock import MemoryStorage
from app.schemas.cv import DOCX, MAX_CV_BYTES, PDF
from app.services import cv_text
from app.services.cv_text import MAX_PDF_PAGES, MAX_TEXT_CHARS, extract_cv_text
from tests.ai_helpers import JANE_CV, make_docx, make_pdf


def refused(data: bytes, content_type: str) -> AppError:
    with pytest.raises(AppError) as caught:
        extract_cv_text(data, content_type)
    assert caught.value.status == 422 and caught.value.fields
    return caught.value


def test_docx_text_keeps_the_lines() -> None:
    text = extract_cv_text(make_docx(JANE_CV), DOCX)
    assert "Sales Assistant at Naivas Supermarket (2019 - 2022)" in text
    assert text.splitlines()[0] == "Jane Wanjiku" and "Skills" in text.splitlines()


def test_docx_with_tabs_breaks_and_tables_is_read() -> None:
    ns = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
    xml = (
        f'<w:document xmlns:w="{ns}"><w:body><w:tbl><w:tr><w:tc>'
        "<w:p><w:r><w:t>Skills</w:t><w:tab/><w:t>Welding</w:t></w:r></w:p>"
        "</w:tc></w:tr></w:tbl></w:body></w:document>"
    )
    import io
    import zipfile

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("word/document.xml", xml)
    assert extract_cv_text(buf.getvalue(), DOCX) == "Skills Welding"


def test_pdf_text_and_page_limit() -> None:
    assert "Naivas" in extract_cv_text(make_pdf([JANE_CV]), PDF)
    assert "Page 3" in extract_cv_text(make_pdf(["Page 1", "Page 2", "Page 3"]), PDF)
    err = refused(make_pdf(["page"] * (MAX_PDF_PAGES + 1)), PDF)
    assert f"more than {MAX_PDF_PAGES} pages" in err.message


def test_a_scan_with_no_text_is_refused_kindly() -> None:
    assert "scan" in refused(make_pdf([""]), PDF).message
    assert "scan" in refused(make_docx(""), DOCX).message


def test_garbage_and_wrong_types_are_refused() -> None:
    assert "could not read" in refused(b"hello" * 50, PDF).message
    assert "could not read" in refused(b"PK\x03\x04 broken zip", DOCX).message
    assert "could not read" in refused(make_pdf(["x"]), "image/png").message
    assert "could not read" in refused(b"%PDF-1.4\n" + b"\x00" * 200, PDF).message


def test_a_zip_without_a_word_document_is_refused() -> None:
    import io
    import zipfile

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("hello.txt", "hi")
    assert "could not read" in refused(buf.getvalue(), DOCX).message


def test_xml_with_entities_is_refused() -> None:
    bomb = '<!DOCTYPE d [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;">]>'
    assert "could not read" in refused(make_docx("x", extra_xml=bomb), DOCX).message


def test_size_limits(monkeypatch: pytest.MonkeyPatch) -> None:
    assert "5 MB" in refused(b"x" * (MAX_CV_BYTES + 1), PDF).message
    assert "too long" in refused(make_docx("word " * (MAX_TEXT_CHARS // 4)), DOCX).message
    monkeypatch.setattr(cv_text, "MAX_DOCX_XML_BYTES", 100)
    assert "too large" in refused(make_docx("a long line of text " * 20), DOCX).message


def test_storage_get_reads_and_enforces_a_cap() -> None:
    store = MemoryStorage()
    store.put("k", b"12345", "text/plain")
    assert store.get("k", 10) == b"12345" and store.get("missing", 10) is None
    with pytest.raises(ValueError, match="too large"):
        store.get("k", 4)
