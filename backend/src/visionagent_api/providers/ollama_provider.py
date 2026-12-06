"""Ollama local reasoning provider supporting local vision models and structured JSON outputs."""

import httpx

from visionagent_api.core.config import Settings
from visionagent_api.core.logging import get_logger
from visionagent_api.errors import (
    InvalidModelOutputError,
    ProviderRateLimitError,
    ProviderUnavailableError,
)
from visionagent_api.providers.base import BaseReasoningProvider
from visionagent_api.providers.http_utils import post_with_retry
from visionagent_api.providers.prompt_builder import (
    SYSTEM_PROMPT,
    build_user_prompt,
    parse_action_proposal,
)
from visionagent_api.schemas.actions import ActionProposal
from visionagent_api.schemas.reasoning import ReasoningRequest

logger = get_logger("visionagent.providers.ollama")


class OllamaProvider(BaseReasoningProvider):
    """Local Ollama reasoning provider using local multimodal models (e.g. Llama 3.2 Vision)."""

    name = "ollama"

    def __init__(self, settings: Settings, http_client: httpx.AsyncClient | None = None):
        self.base_url = (settings.ollama_base_url or "http://localhost:11434").rstrip("/")
        self.model = settings.ollama_model or "llama3.2-vision"
        self.timeout_seconds = settings.timeout_seconds
        self._client = http_client

    async def check_health(self) -> bool:
        """Verify whether local Ollama daemon is reachable and responding."""
        url = f"{self.base_url}/api/tags"
        try:
            client = self._client or httpx.AsyncClient(timeout=3.0)
            close_client = self._client is None
            try:
                res = await client.get(url)
                return res.status_code == 200
            finally:
                if close_client:
                    await client.aclose()
        except (httpx.HTTPError, OSError):
            return False

    async def reason(self, request: ReasoningRequest) -> ActionProposal:
        """Execute local reasoning via Ollama and return a validated ActionProposal."""
        url = f"{self.base_url}/api/chat"

        user_message: dict = {
            "role": "user",
            "content": build_user_prompt(request),
        }

        if request.screenshot:
            user_message["images"] = [request.screenshot.data_base64]

        payload = {
            "model": self.model,
            "messages": [
                {"role": "system", "content": SYSTEM_PROMPT},
                user_message,
            ],
            "format": "json",
            "stream": False,
            "options": {
                "temperature": 0.1,
            },
        }

        client = self._client or httpx.AsyncClient(timeout=self.timeout_seconds)
        close_client = self._client is None
        try:
            response = await post_with_retry(
                client,
                url,
                provider_name=self.name,
                timeout_seconds=self.timeout_seconds,
                json=payload,
            )
        finally:
            if close_client:
                await client.aclose()

        if response.status_code == 404:
            raise ProviderUnavailableError(
                f"Ollama model '{self.model}' not found on {self.base_url}. Pull it via: ollama pull {self.model}",
                details={"provider": self.name, "model": self.model, "status_code": 404},
            )
        if response.status_code == 429:
            retry_after = response.headers.get("retry-after")
            details = {"provider": self.name, "status_code": 429}
            if retry_after:
                details["retry_after"] = retry_after
            raise ProviderRateLimitError(
                "Ollama daemon rate limit exceeded.",
                details=details,
            )
        if response.status_code != 200:
            raise ProviderUnavailableError(
                f"Ollama daemon returned HTTP {response.status_code}",
                details={"provider": self.name, "status_code": response.status_code},
            )

        data = response.json()
        try:
            raw_text = data.get("message", {}).get("content", "")
            if not raw_text:
                raise InvalidModelOutputError("Ollama response contained empty content")
            parsed = parse_action_proposal(raw_text)
            proposal = ActionProposal.model_validate(parsed)
            return proposal
        except (KeyError, IndexError, ValueError) as exc:
            logger.error("ollama_output_parsing_failed", extra={"error": str(exc)})
            raise InvalidModelOutputError(
                f"Ollama returned invalid action output: {exc}",
                details={"provider": self.name},
            ) from exc
