"""CV upload payloads."""

import re
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

MAX_CV_BYTES = 5 * 1024 * 1024
PDF = "application/pdf"
DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
EXTENSIONS = {PDF: "pdf", DOCX: "docx"}

_CONTROL = re.compile(r"[\x00-\x1f\x7f]")


class UploadUrlIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    filename: str
    content_type: str
    size: int = Field(strict=True)

    @field_validator("filename")
    @classmethod
    def _filename(cls, v: str) -> str:
        # Only a display name: no folders, no control characters. The stored key never uses it.
        name = _CONTROL.sub("", v.replace("\\", "/").split("/")[-1]).strip()
        if not name:
            raise ValueError("Give the file a name.")
        if len(name) > 200:
            raise ValueError("The file name is too long (200 characters at most).")
        return name

    @field_validator("content_type")
    @classmethod
    def _type(cls, v: str) -> str:
        if v not in EXTENSIONS:
            raise ValueError("Only PDF and Word (.docx) files are allowed.")
        return v

    @field_validator("size")
    @classmethod
    def _size(cls, v: int) -> int:
        if v < 1:
            raise ValueError("The file is empty.")
        if v > MAX_CV_BYTES:
            raise ValueError("The file must be 5 MB or smaller.")
        return v


class UploadUrlOut(BaseModel):
    upload_url: str
    method: Literal["PUT"] = "PUT"
    headers: dict[str, str]
    expires_in: int


class DownloadUrlOut(BaseModel):
    download_url: str
    expires_in: int
