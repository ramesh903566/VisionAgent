"""Provider factory for reasoning engines."""

from visionagent_api.core.config import Settings
from visionagent_api.core.logging import get_logger
from visionagent_api.errors import ProviderUnavailableError
from visionagent_api.providers.anthropic_provider import AnthropicProvider
from visionagent_api.providers.base import BaseReasoningProvider
from visionagent_api.providers.gemini_provider import GeminiProvider
from visionagent_api.providers.ollama_provider import OllamaProvider
from visionagent_api.providers.openai_provider import OpenAIProvider
from visionagent_api.providers.rule_provider import RuleProvider

logger = get_logger("visionagent.providers")

PROVIDER_REGISTRY: dict[str, type[BaseReasoningProvider]] = {
    "rule": RuleProvider,
    "gemini": GeminiProvider,
    "openai": OpenAIProvider,
    "anthropic": AnthropicProvider,
    "ollama": OllamaProvider,
}


def get_provider(settings: Settings) -> BaseReasoningProvider:
    """Instantiate and return the configured reasoning provider."""
    provider_name = settings.provider.lower().strip()
    provider_cls = PROVIDER_REGISTRY.get(provider_name)
    if not provider_cls:
        logger.error("unknown_provider_requested", extra={"provider": provider_name})
        raise ProviderUnavailableError(
            f"Unsupported or unknown reasoning provider '{provider_name}'. Supported: {list(PROVIDER_REGISTRY.keys())}",
            details={"provider": provider_name},
        )

    if provider_name == "rule":
        return RuleProvider()
    return provider_cls(settings)
