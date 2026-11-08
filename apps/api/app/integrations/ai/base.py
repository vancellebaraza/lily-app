"""The AI provider interface. Everything the app needs from a model is one call: text in, text out,
with the token counts so the cost can be recorded."""

from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Literal

Feature = Literal[
    "cv_review",
    "cv_rewrite",
    "cv_create",
    "job_draft",
    "candidate_summary",
    "employer_summary",
]
Tier = Literal["small", "mid"]


@dataclass(frozen=True)
class AiRequest:
    feature: Feature
    prompt_version: str
    model: str
    system: str
    user: str
    max_tokens: int


@dataclass(frozen=True)
class AiResponse:
    text: str
    input_tokens: int
    output_tokens: int
    # True when the model stopped because it ran out of room, so the text is cut off.
    truncated: bool = False


class AiProviderError(Exception):
    """The provider could not answer. `kind` decides what the seeker is told:
    'unavailable' (timeout, network, overloaded, rate limited: try again soon) or
    'failed' (the provider refused or rejected the request: a fault on our side)."""

    def __init__(self, kind: Literal["unavailable", "failed"], code: str) -> None:
        super().__init__(code)
        self.kind = kind
        self.code = code


class AiProvider(ABC):
    @abstractmethod
    async def complete(self, request: AiRequest) -> AiResponse:
        """Raises AiProviderError. Must never log or return the request text in an error."""
