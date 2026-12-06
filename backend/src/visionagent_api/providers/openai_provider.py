"""OpenAI reasoning provider with multimodal vision and structured output support."""

import httpx

from visionagent_api.core.config import Settings
from visionagent_api.core.logging import get_logger
from visionagent_api.errors import (
    InvalidModelOutputError,
    ProviderRateLimitError,
    ProviderUnavailableError,
)
from visionagent_api.privacy.context_sanitizer import OutboundPrivacyGuard
from visionagent_api.providers.base import BaseReasoningProvider
from visionagent_api.providers.http_utils import post_with_retry
from visionagent_api.providers.prompt_builder import (
    SYSTEM_PROMPT,
    build_user_prompt,
    parse_action_proposal,
)
from visionagent_api.schemas.actions import ActionProposal
from visionagent_api.schemas.reasoning import ReasoningRequest

logger = get_logger("visionagent.providers.openai")


class OpenAIProvider(BaseReasoningProvider):
    """OpenAI reasoning provider using Chat Completions API with GPT-4o."""

    name = "openai"

    def __init__(self, settings: Settings, http_client: httpx.AsyncClient | None = None):
        self.api_key = settings.openai_api_key
        self.model = settings.openai_model or "gpt-4o"
        self.timeout_seconds = settings.timeout_seconds
        self.base_url = "https://api.openai.com/v1"
        self._client = http_client

    async def check_health(self) -> bool:
        """Verify whether OpenAI API key is configured and reachable."""
        if not self.api_key or not self.api_key.strip():
            return False

        headers = {"Authorization": f"Bearer {self.api_key}"}
        url = f"{self.base_url}/models"
        try:
            client = self._client or httpx.AsyncClient(timeout=5.0)
            close_client = self._client is None
            try:
                res = await client.get(url, headers=headers)
                return res.status_code == 200
            finally:
                if close_client:
                    await client.aclose()
        except (httpx.HTTPError, OSError) as exc:
            logger.warning("openai_health_check_failed", extra={"error": type(exc).__name__})
            return False

    async def reason(self, request: ReasoningRequest) -> ActionProposal:
        """Execute multimodal reasoning with OpenAI and return a validated ActionProposal."""
        if not self.api_key or not self.api_key.strip():
            raise ProviderUnavailableError(
                "OpenAI API key is not configured. Set OPENAI_API_KEY environment variable.",
                details={"provider": self.name},
            )

        # Mandatory final outbound privacy guard immediately before external cloud HTTP call
        OutboundPrivacyGuard().enforce(request)

        url = f"{self.base_url}/chat/completions"
        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
        }

        user_content: list[dict] = []
        user_text = build_user_prompt(request)
        user_content.append({"type": "text", "text": user_text})

        if request.screenshot:
            data_url = (
                f"data:{request.screenshot.mime_type};base64,{request.screenshot.data_base64}"
            )
            user_content.append(
                {
                    "type": "image_url",
                    "image_url": {"url": data_url, "detail": "high"},
                }
            )

        payload = {
            "model": self.model,
            "messages": [
                {"role": "system", "content": SYSTEM_PROMPT},
                {"role": "user", "content": user_content},
            ],
            "response_format": {"type": "json_object"},
            "temperature": 0.1,
        }

        client = self._client or httpx.AsyncClient(timeout=self.timeout_seconds)
        close_client = self._client is None
        try:
            response = await post_with_retry(
                client,
                url,
                provider_name=self.name,
                timeout_seconds=self.timeout_seconds,
                headers=headers,
                json=payload,
            )
        finally:
            if close_client:
                await client.aclose()

        if response.status_code == 401 or response.status_code == 403:
            raise ProviderUnavailableError(
                "OpenAI API authentication failed. Verify OPENAI_API_KEY.",
                details={"provider": self.name, "status_code": response.status_code},
            )
        if response.status_code == 404:
            raise ProviderUnavailableError(
                f"OpenAI model '{self.model}' not found or unsupported.",
                details={"provider": self.name, "model": self.model, "status_code": 404},
            )
        if response.status_code == 429:
            retry_after = response.headers.get("retry-after")
            details = {"provider": self.name, "status_code": 429}
            if retry_after:
                details["retry_after"] = retry_after
            raise ProviderRateLimitError(
                "OpenAI API rate limit exceeded.",
                details=details,
            )
        if response.status_code != 200:
            raise ProviderUnavailableError(
                f"OpenAI API returned error HTTP {response.status_code}",
                details={"provider": self.name, "status_code": response.status_code},
            )

        data = response.json()
        try:
            choices = data.get("choices", [])
            if not choices:
                raise InvalidModelOutputError("OpenAI returned empty choices list")
            raw_text = choices[0]["message"]["content"]
            parsed = parse_action_proposal(raw_text)
            proposal = ActionProposal.model_validate(parsed)
            return proposal
        except (KeyError, IndexError, ValueError) as exc:
            logger.error("openai_output_parsing_failed", extra={"error": str(exc)})
            raise InvalidModelOutputError(
                f"OpenAI returned invalid action output: {exc}",
                details={"provider": self.name},
            ) from exc
