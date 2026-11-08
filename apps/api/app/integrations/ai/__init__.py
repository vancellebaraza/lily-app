from functools import lru_cache

from app.config import get_settings
from app.integrations.ai.base import AiProvider
from app.integrations.ai.mock import MockAiProvider


@lru_cache
def get_ai_provider() -> AiProvider:
    """Chosen by AI_PROVIDER alone. The key comes from ANTHROPIC_API_KEY and nowhere else."""
    s = get_settings()
    if s.ai_provider == "anthropic":
        if not s.anthropic_api_key:
            raise RuntimeError("AI_PROVIDER=anthropic needs ANTHROPIC_API_KEY")
        from app.integrations.ai.anthropic_provider import AnthropicProvider

        return AnthropicProvider(s.anthropic_api_key, s.ai_timeout_seconds)
    return MockAiProvider()
