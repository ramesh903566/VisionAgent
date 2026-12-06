"""Google Gemini reasoning provider with multimodal vision and structured output support."""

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

logger = get_logger("visionagent.providers.gemini")


class GeminiProvider(BaseReasoningProvider):
    """Google Gemini reasoning provider using Google Generative Language API."""

    name = "gemini"

    def __init__(self, settings: Settings, http_client: httpx.AsyncClient | None = None):
        self.api_key = settings.gemini_api_key
        self.model = settings.gemini_model or "gemini-3.8-flash"
        self.timeout_seconds = settings.timeout_seconds
        self.base_url = "https://generativelanguage.googleapis.com/v1beta"
        self._client = http_client

    async def check_health(self) -> bool:
        """Verify whether Gemini API key is configured and endpoint is reachable."""
        if not self.api_key or not self.api_key.strip():
            return False

        url = f"{self.base_url}/models?key={self.api_key}&pageSize=1"
        try:
            client = self._client or httpx.AsyncClient(timeout=5.0)
            close_client = self._client is None
            try:
                res = await client.get(url)
                return res.status_code == 200
            finally:
                if close_client:
                    await client.aclose()
        except (httpx.HTTPError, OSError) as exc:
            logger.warning("gemini_health_check_failed", extra={"error": type(exc).__name__})
            return False

    async def reason(self, request: ReasoningRequest) -> ActionProposal:
        """Execute multimodal reasoning with Gemini and return a validated ActionProposal."""
        if not self.api_key or not self.api_key.strip():
            raise ProviderUnavailableError(
                "Gemini API key is not configured. Set GEMINI_API_KEY environment variable.",
                details={"provider": self.name},
            )

        # Mandatory final outbound privacy guard immediately before external cloud HTTP call
        OutboundPrivacyGuard().enforce(request)

        url = f"{self.base_url}/models/{self.model}:generateContent?key={self.api_key}"

        # Construct parts for Gemini multimodal payload
        parts: list[dict] = []

        # If screenshot is provided, attach as inline_data
        if request.screenshot:
            parts.append(
                {
                    "inline_data": {
                        "mime_type": request.screenshot.mime_type,
                        "data": request.screenshot.data_base64,
                    }
                }
            )

        user_text = build_user_prompt(request)
        parts.append({"text": user_text})

        payload = {
            "system_instruction": {"parts": [{"text": SYSTEM_PROMPT}]},
            "contents": [
                {
                    "role": "user",
                    "parts": parts,
                }
            ],
            "generationConfig": {
                "response_mime_type": "application/json",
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

        if response.status_code == 401 or response.status_code == 403:
            raise ProviderUnavailableError(
                "Gemini API authentication failed. Verify GEMINI_API_KEY.",
                details={"provider": self.name, "status_code": response.status_code},
            )
        if response.status_code == 404:
            raise ProviderUnavailableError(
                f"Gemini model '{self.model}' not found or unsupported.",
                details={"provider": self.name, "model": self.model, "status_code": 404},
            )
        if response.status_code == 429:
            retry_after = response.headers.get("retry-after")
            details = {"provider": self.name, "status_code": 429}
            if retry_after:
                details["retry_after"] = retry_after
            raise ProviderRateLimitError(
                "Gemini API rate limit exceeded.",
                details=details,
            )
        if response.status_code != 200:
            raise ProviderUnavailableError(
                f"Gemini API returned error HTTP {response.status_code}",
                details={"provider": self.name, "status_code": response.status_code},
            )

        data = response.json()
        try:
            candidates = data.get("candidates", [])
            if not candidates:
                raise InvalidModelOutputError("Gemini returned empty candidate list")
            raw_text = candidates[0]["content"]["parts"][0]["text"]
            parsed = parse_action_proposal(raw_text)
            proposal = ActionProposal.model_validate(parsed)
            return proposal
        except (KeyError, IndexError, ValueError) as exc:
            logger.error("gemini_output_parsing_failed", extra={"error": str(exc)})
            raise InvalidModelOutputError(
                f"Gemini returned invalid action output: {exc}",
                details={"provider": self.name},
            ) from exc
