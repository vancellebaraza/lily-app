"""Prompt files. The first line of each is `version: <name>-<n>`; the version is saved in
ai_usage, so change it whenever the wording changes."""

import re
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

_DIR = Path(__file__).parent


@dataclass(frozen=True)
class Prompt:
    version: str
    text: str


@lru_cache
def load_prompt(name: str) -> Prompt:
    raw = (_DIR / f"{name}.txt").read_text(encoding="utf-8")
    first, _, body = raw.partition("\n")
    if not first.startswith("version:"):
        raise ValueError(f"prompt {name} has no version line")
    text = body.strip()
    if name == "cv_write":
        # the limits are quoted from the profile's own schema, never typed into the prompt
        from app.schemas.ai import CV_PROMPT_VALUES

        text = re.sub(r"\{\{(\w+)\}\}", lambda m: CV_PROMPT_VALUES[m.group(1)], text)
    if "{{" in text:
        raise ValueError(f"prompt {name} has an unfilled placeholder")
    return Prompt(version=first.removeprefix("version:").strip(), text=text)
