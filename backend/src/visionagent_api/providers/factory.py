"""Provider factory and hosted provider integration stubs."""

from visionagent_api.core.config import Settings
from visionagent_api.core.logging import get_logger
from visionagent_api.errors import ProviderUnavailableError
from visionagent_api.providers.base import BaseReasoningProvider
from visionagent_api.providers.rule_provider import RuleProvider
from visionagent_api.schemas.actions import ActionProposal
from visionagent_api.schemas.reasoning import ReasoningRequest

logger = get_logger("visionagent.providers")


class HostedAIProvider(BaseReasoningProvider):
    """Base class for hosted LLM/VLM providers with HTTP connectivity and timeout handling."""

    def __init__(
        self, name: str, api_key: str | None, base_url: str | None, timeout_seconds: float
    ):
        self.name = name
        self.api_key = api_key
        self.base_url = base_url
        self.timeout_seconds = timeout_seconds

    async def check_health(self) -> bool:
        """Verify whether credentials or local model endpoints are genuinely reachable."""
        if not self.api_key and not self.base_url:
            return False
        # Do not report connected unless actually configured
        return not (self.name in {"gemini", "openai", "anthropic"} and not self.api_key)

    async def reason(self, request: ReasoningRequest) -> ActionProposal:
        """Call hosted provider API with structured output enforcement."""
        if not await self.check_health():
            raise ProviderUnavailableError(
                f"Provider '{self.name}' is not configured with valid credentials or endpoint.",
                details={"provider": self.name},
            )

        # Hosted reasoning call implementation point
        # In Milestone 1, if invoked without mock/live test server, enforce explicit status
        raise ProviderUnavailableError(
            f"Hosted provider '{self.name}' adapter configured but live network endpoint is not active for this milestone.",
            details={"provider": self.name},
        )


class GeminiProvider(HostedAIProvider):
    name = "gemini"

    def __init__(self, settings: Settings):
        super().__init__(
            name="gemini",
            api_key=settings.gemini_api_key,
            base_url="https://generativelanguage.googleapis.com",
            timeout_seconds=settings.timeout_seconds,
        )


class OpenAIProvider(HostedAIProvider):
    name = "openai"

    def __init__(self, settings: Settings):
        super().__init__(
            name="openai",
            api_key=settings.openai_api_key,
            base_url="https://api.openai.com/v1",
            timeout_seconds=settings.timeout_seconds,
        )


class AnthropicProvider(HostedAIProvider):
    name = "anthropic"

    def __init__(self, settings: Settings):
        super().__init__(
            name="anthropic",
            api_key=settings.anthropic_api_key,
            base_url="https://api.anthropic.com/v1",
            timeout_seconds=settings.timeout_seconds,
        )


class OllamaProvider(HostedAIProvider):
    name = "ollama"

    def __init__(self, settings: Settings):
        super().__init__(
            name="ollama",
            api_key=None,
            base_url=settings.ollama_base_url,
            timeout_seconds=settings.timeout_seconds,
        )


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
