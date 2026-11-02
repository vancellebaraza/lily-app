"""Employer company profile payloads. No email, phone or role: those are not editable here."""

from typing import Annotated
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, StringConstraints, field_validator

MAX_WEBSITE = 300
BAD_URL = "Enter a valid web address starting with http:// or https://."


def _text(limit: int) -> object:
    return StringConstraints(strip_whitespace=True, max_length=limit)


class EmployerProfileIn(BaseModel):
    # Unknown fields are refused, so email, phone or role can never be slipped in.
    model_config = ConfigDict(extra="forbid")

    company_name: Annotated[str, _text(200)] = ""
    industry: Annotated[str, _text(100)] = ""
    size: Annotated[str, _text(50)] = ""
    location: Annotated[str, _text(100)] = ""
    website: Annotated[str, _text(MAX_WEBSITE)] = ""
    description: Annotated[str, _text(5000)] = ""

    @field_validator("website")
    @classmethod
    def _http_url(cls, v: str) -> str:
        if v == "":
            return v
        try:
            parts = urlsplit(v)
            host = parts.hostname
        except ValueError:
            raise ValueError(BAD_URL) from None
        if parts.scheme not in ("http", "https") or not host or any(ch.isspace() for ch in v):
            raise ValueError(BAD_URL)
        return v


class EmployerProfileOut(EmployerProfileIn):
    pass
