"""The real provider: Anthropic's Messages API through the official async SDK.

The client is built with max_retries=0 on purpose: a retry here would be invisible to the usage
log and the budget. The service decides whether to ask again.
"""

import logging
from typing import Literal

import anthropic
from anthropic import AsyncAnthropic

from app.integrations.ai.base import AiProvider, AiProviderError, AiRequest, AiResponse

log = logging.getLogger(__name__)


class AnthropicProvider(AiProvider):
    def __init__(self, api_key: str, timeout: float, client: AsyncAnthropic | None = None) -> None:
        # `client` is for tests, which hand in one wired to a fake transport.
        self.client = client or AsyncAnthropic(api_key=api_key, timeout=timeout, max_retries=0)

    async def complete(self, request: AiRequest) -> AiResponse:
        try:
            message = await self.client.messages.create(
                model=request.model,
                max_tokens=request.max_tokens,
                system=request.system,
                messages=[{"role": "user", "content": request.user}],
            )
        except anthropic.APITimeoutError:
            raise AiProviderError("unavailable", "timeout") from None
        except anthropic.APIConnectionError:
            raise AiProviderError("unavailable", "connection") from None
        except anthropic.APIStatusError as exc:
            # 429 and 5xx (including 529 overloaded) pass; 4xx means our request or key is wrong.
            kind: Literal["unavailable", "failed"] = (
                "unavailable"
                if exc.status_code in (408, 409, 429) or exc.status_code >= 500
                else "failed"
            )
            log.warning(
                "anthropic request failed",
                extra={"ctx": {"status": exc.status_code, "model": request.model}},
            )
            raise AiProviderError(kind, f"http_{exc.status_code}") from None
        except anthropic.AnthropicError as exc:
            log.warning("anthropic error", extra={"ctx": {"type": type(exc).__name__}})
            raise AiProviderError("failed", "sdk_error") from None
        text = "".join(block.text for block in message.content if block.type == "text")
        return AiResponse(
            text=text,
            input_tokens=message.usage.input_tokens,
            output_tokens=message.usage.output_tokens,
            truncated=message.stop_reason == "max_tokens",
        )
