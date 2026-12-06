"""Anthropic Claude reasoning provider with multimodal vision and tool-use structured outputs."""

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

logger = get_logger("visionagent.providers.anthropic")

ACTION_TOOL_SCHEMA = {
    "name": "propose_browser_action",
    "description": "Propose the single next browser automation action to execute.",
    "input_schema": {
        "type": "object",
        "properties": {
            "action": {
                "type": "string",
                "enum": ["click", "type", "scroll", "select", "wait", "done", "fail", "ask_user"],
                "description": "Browser action kind",
            },
            "element_id": {
                "type": ["integer", "null"],
                "description": "Monotonic ID of target interactive DOM element",
            },
            "value_ref": {
                "type": ["string", "null"],
                "description": "Symbolic profile reference key for typing (e.g. 'profile.query')",
            },
            "direction": {
                "type": ["string", "null"],
                "enum": ["up", "down", "left", "right"],
                "description": "Scroll direction",
            },
            "amount": {
                "type": ["integer", "null"],
                "description": "Scroll distance in CSS pixels (50-2000)",
            },
            "option": {
                "type": ["string", "null"],
                "description": "Dropdown option label or value for select action",
            },
            "duration_ms": {
                "type": ["integer", "null"],
                "description": "Wait duration in ms (100-30000)",
            },
            "reason": {
                "type": ["string", "null"],
                "description": "Explanatory rationale or user prompt",
            },
            "confidence": {
                "type": "number",
                "minimum": 0.0,
                "maximum": 1.0,
                "description": "Action confidence score",
            },
        },
        "required": ["action", "confidence"],
    },
}


class AnthropicProvider(BaseReasoningProvider):
    """Anthropic reasoning provider using Messages API with Claude 3.5 Sonnet."""

    name = "anthropic"

    def __init__(self, settings: Settings, http_client: httpx.AsyncClient | None = None):
        self.api_key = settings.anthropic_api_key
        self.model = settings.anthropic_model or "claude-sonnet-5-5"
        self.timeout_seconds = settings.timeout_seconds
        self.base_url = "https://api.anthropic.com/v1"
        self._client = http_client

    async def check_health(self) -> bool:
        """Verify whether Anthropic credentials are configured."""
        # Anthropic does not provide a free GET /models endpoint without auth charges,
        # so check non-empty key format
        return bool(self.api_key and self.api_key.strip().startswith("sk-ant-"))

    async def reason(self, request: ReasoningRequest) -> ActionProposal:
        """Execute multimodal reasoning with Claude and return a validated ActionProposal."""
        if not self.api_key or not self.api_key.strip():
            raise ProviderUnavailableError(
                "Anthropic API key is not configured. Set ANTHROPIC_API_KEY environment variable.",
                details={"provider": self.name},
            )

        # Mandatory final outbound privacy guard immediately before external cloud HTTP call
        OutboundPrivacyGuard().enforce(request)

        url = f"{self.base_url}/messages"
        headers = {
            "x-api-key": self.api_key,
            "anthropic-version": "2023-06-01",
            "Content-Type": "application/json",
        }

        user_content: list[dict] = []

        if request.screenshot:
            user_content.append(
                {
                    "type": "image",
                    "source": {
                        "type": "base64",
                        "media_type": request.screenshot.mime_type,
                        "data": request.screenshot.data_base64,
                    },
                }
            )

        user_text = build_user_prompt(request)
        user_content.append({"type": "text", "text": user_text})

        payload = {
            "model": self.model,
            "max_tokens": 1024,
            "system": SYSTEM_PROMPT,
            "messages": [
                {"role": "user", "content": user_content},
            ],
            "tools": [ACTION_TOOL_SCHEMA],
            "tool_choice": {"type": "tool", "name": "propose_browser_action"},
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
                "Anthropic API authentication failed. Verify ANTHROPIC_API_KEY.",
                details={"provider": self.name, "status_code": response.status_code},
            )
        if response.status_code == 404:
            raise ProviderUnavailableError(
                f"Anthropic model '{self.model}' not found or unsupported.",
                details={"provider": self.name, "model": self.model, "status_code": 404},
            )
        if response.status_code == 429:
            retry_after = response.headers.get("retry-after")
            details = {"provider": self.name, "status_code": 429}
            if retry_after:
                details["retry_after"] = retry_after
            raise ProviderRateLimitError(
                "Anthropic API rate limit exceeded.",
                details=details,
            )
        if response.status_code != 200:
            raise ProviderUnavailableError(
                f"Anthropic API returned error HTTP {response.status_code}",
                details={"provider": self.name, "status_code": response.status_code},
            )

        data = response.json()
        try:
            content_blocks = data.get("content", [])
            tool_use_block = next((b for b in content_blocks if b.get("type") == "tool_use"), None)
            if tool_use_block:
                parsed = tool_use_block.get("input", {})
            else:
                text_block = next((b for b in content_blocks if b.get("type") == "text"), None)
                if not text_block:
                    raise InvalidModelOutputError(
                        "Anthropic response contained no tool_use or text block"
                    )
                parsed = parse_action_proposal(text_block.get("text", ""))

            proposal = ActionProposal.model_validate(parsed)
            return proposal
        except (KeyError, IndexError, ValueError) as exc:
            logger.error("anthropic_output_parsing_failed", extra={"error": str(exc)})
            raise InvalidModelOutputError(
                f"Anthropic returned invalid action output: {exc}",
                details={"provider": self.name},
            ) from exc
