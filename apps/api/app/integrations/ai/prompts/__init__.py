"""Prompt files. The first line of each is `version: <name>-<n>`; the version is saved in
ai_usage, so change it whenever the wording changes."""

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
    return Prompt(version=first.removeprefix("version:").strip(), text=body.strip())
