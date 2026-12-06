"""Comprehensive unit tests for AI providers (Gemini, OpenAI, Anthropic, Ollama)."""

import json
import uuid

import httpx
import pytest

from visionagent_api.core.config import Settings
from visionagent_api.errors import (
    ActionValidationError,
    InvalidModelOutputError,
    PrivacyViolationError,
    ProviderRateLimitError,
    ProviderTimeoutError,
    ProviderUnavailableError,
)
from visionagent_api.privacy.local_privacy_engine import LocalPrivacyEngine
from visionagent_api.providers.anthropic_provider import AnthropicProvider
from visionagent_api.providers.base import BaseReasoningProvider
from visionagent_api.providers.factory import get_provider
from visionagent_api.providers.gemini_provider import GeminiProvider
from visionagent_api.providers.ollama_provider import OllamaProvider
from visionagent_api.providers.openai_provider import OpenAIProvider
from visionagent_api.providers.prompt_builder import build_user_prompt
from visionagent_api.schemas.actions import ActionKind, ActionProposal
from visionagent_api.schemas.context import SanitizedContext, SanitizedElement
from visionagent_api.schemas.reasoning import ImagePayload, OCRRegion, ReasoningRequest
from visionagent_api.services.dual_model_orchestrator import DualModelOrchestrator
from visionagent_api.services.privacy_guard import PrivacyGuard
from visionagent_api.services.reasoning_service import ReasoningService


def _mock_ollama_privacy_client() -> httpx.AsyncClient:
    payload = {
        "safe_for_cloud": True,
        "prompt_injection_detected": False,
        "sensitive_categories": [],
        "sensitive_element_ids": [],
        "explanation": "Sanitized clean request.",
    }

    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.path == "/api/tags":
            return httpx.Response(200, json={"models": [{"name": "llama3.2-vision:latest"}]})
        if req.url.path == "/api/chat":
            return httpx.Response(
                200,
                json={"message": {"role": "assistant", "content": json.dumps(payload)}},
            )
        return httpx.Response(404)

    return httpx.AsyncClient(transport=httpx.MockTransport(handler))


def create_sample_request() -> ReasoningRequest:
    return ReasoningRequest(
        conversation_id=str(uuid.uuid4()),
        task_id=str(uuid.uuid4()),
        target_tab_id="tab-1",
        task="Click the submit button",
        context=SanitizedContext(
            page_title="Test Page",
            url_sanitized="https://example.com/form",
            elements=[
                SanitizedElement(id=1, type="button", label="Submit", bounds=[10, 20, 100, 40]),
                SanitizedElement(id=2, type="input", label="Query", bounds=[10, 80, 200, 30]),
            ],
            image_included=True,
        ),
        screenshot=ImagePayload(
            mime_type="image/jpeg",
            data_base64="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
            width=1280,
            height=800,
            tab_id="tab-1",
        ),
    )


# ==========================================
# Gemini Provider Tests
# ==========================================


@pytest.mark.asyncio
async def test_gemini_provider_success():
    """Verify GeminiProvider parses candidate response and returns ActionProposal."""
    settings = Settings(
        provider="gemini",
        gemini_api_key="test-key",
        gemini_model="gemini-3.8-flash",
    )

    valid_proposal_json = json.dumps(
        {
            "action": "click",
            "element_id": 1,
            "confidence": 0.95,
            "reason": "Clicking the submit button",
        }
    )

    mock_resp = httpx.Response(
        200,
        json={
            "candidates": [
                {
                    "content": {
                        "parts": [{"text": valid_proposal_json}],
                    }
                }
            ]
        },
    )

    client = httpx.AsyncClient(transport=httpx.MockTransport(lambda req: mock_resp))
    provider = GeminiProvider(settings, http_client=client)

    proposal = await provider.reason(create_sample_request())
    assert proposal.action == ActionKind.CLICK
    assert proposal.element_id == 1
    assert proposal.confidence == 0.95


@pytest.mark.asyncio
async def test_gemini_provider_missing_key():
    settings = Settings(provider="gemini", gemini_api_key=None)
    provider = GeminiProvider(settings)
    with pytest.raises(ProviderUnavailableError):
        await provider.reason(create_sample_request())


@pytest.mark.asyncio
async def test_gemini_provider_auth_error():
    settings = Settings(provider="gemini", gemini_api_key="bad-key")
    mock_resp = httpx.Response(401, json={"error": "Invalid API key"})
    client = httpx.AsyncClient(transport=httpx.MockTransport(lambda req: mock_resp))
    provider = GeminiProvider(settings, http_client=client)

    with pytest.raises(ProviderUnavailableError) as exc_info:
        await provider.reason(create_sample_request())
    assert "authentication failed" in exc_info.value.message.lower()


@pytest.mark.asyncio
async def test_gemini_provider_rate_limit():
    settings = Settings(provider="gemini", gemini_api_key="key")
    mock_resp = httpx.Response(429, json={"error": "Resource exhausted"})
    client = httpx.AsyncClient(transport=httpx.MockTransport(lambda req: mock_resp))
    provider = GeminiProvider(settings, http_client=client)

    with pytest.raises(ProviderUnavailableError) as exc_info:
        await provider.reason(create_sample_request())
    assert "rate limit" in exc_info.value.message.lower()


@pytest.mark.asyncio
async def test_gemini_provider_invalid_json():
    settings = Settings(provider="gemini", gemini_api_key="key")
    mock_resp = httpx.Response(
        200,
        json={"candidates": [{"content": {"parts": [{"text": "Not valid JSON output"}]}}]},
    )
    client = httpx.AsyncClient(transport=httpx.MockTransport(lambda req: mock_resp))
    provider = GeminiProvider(settings, http_client=client)

    with pytest.raises(InvalidModelOutputError):
        await provider.reason(create_sample_request())


# ==========================================
# OpenAI Provider Tests
# ==========================================


@pytest.mark.asyncio
async def test_openai_provider_success():
    """Verify OpenAIProvider parses chat completion and returns ActionProposal."""
    settings = Settings(
        provider="openai",
        openai_api_key="sk-test-key",
        openai_model="gpt-4o",
    )

    valid_proposal_json = json.dumps(
        {
            "action": "type",
            "element_id": 2,
            "value_ref": "profile.query",
            "confidence": 0.9,
            "reason": "Enter search query",
        }
    )

    mock_resp = httpx.Response(
        200,
        json={
            "choices": [
                {
                    "message": {
                        "content": valid_proposal_json,
                    }
                }
            ]
        },
    )

    client = httpx.AsyncClient(transport=httpx.MockTransport(lambda req: mock_resp))
    provider = OpenAIProvider(settings, http_client=client)

    proposal = await provider.reason(create_sample_request())
    assert proposal.action == ActionKind.TYPE
    assert proposal.element_id == 2
    assert proposal.value_ref == "profile.query"


@pytest.mark.asyncio
async def test_openai_provider_missing_key():
    settings = Settings(provider="openai", openai_api_key=None)
    provider = OpenAIProvider(settings)
    with pytest.raises(ProviderUnavailableError):
        await provider.reason(create_sample_request())


@pytest.mark.asyncio
async def test_openai_provider_auth_error():
    settings = Settings(provider="openai", openai_api_key="sk-bad")
    mock_resp = httpx.Response(401, json={"error": {"message": "Incorrect API key"}})
    client = httpx.AsyncClient(transport=httpx.MockTransport(lambda req: mock_resp))
    provider = OpenAIProvider(settings, http_client=client)

    with pytest.raises(ProviderUnavailableError):
        await provider.reason(create_sample_request())


# ==========================================
# Anthropic Provider Tests
# ==========================================


@pytest.mark.asyncio
async def test_anthropic_provider_tool_use_success():
    """Verify AnthropicProvider parses tool_use block into ActionProposal."""
    settings = Settings(
        provider="anthropic",
        anthropic_api_key="sk-ant-test-key",
        anthropic_model="claude-sonnet-5-5",
    )

    mock_resp = httpx.Response(
        200,
        json={
            "content": [
                {
                    "type": "tool_use",
                    "id": "toolu_01",
                    "name": "propose_browser_action",
                    "input": {
                        "action": "scroll",
                        "direction": "down",
                        "amount": 400,
                        "confidence": 0.88,
                        "reason": "Scroll to see more content",
                    },
                }
            ]
        },
    )

    client = httpx.AsyncClient(transport=httpx.MockTransport(lambda req: mock_resp))
    provider = AnthropicProvider(settings, http_client=client)

    proposal = await provider.reason(create_sample_request())
    assert proposal.action == ActionKind.SCROLL
    assert proposal.direction.value == "down"
    assert proposal.amount == 400


@pytest.mark.asyncio
async def test_anthropic_provider_missing_key():
    settings = Settings(provider="anthropic", anthropic_api_key=None)
    provider = AnthropicProvider(settings)
    with pytest.raises(ProviderUnavailableError):
        await provider.reason(create_sample_request())


# ==========================================
# Ollama Provider Tests
# ==========================================


@pytest.mark.asyncio
async def test_ollama_provider_success():
    """Verify OllamaProvider parses local JSON response."""
    settings = Settings(
        provider="ollama",
        ollama_base_url="http://localhost:11434",
        ollama_model="llama3.2-vision",
    )

    valid_proposal_json = json.dumps(
        {
            "action": "click",
            "element_id": 1,
            "confidence": 0.85,
            "reason": "Local model proposing click on submit",
        }
    )

    mock_resp = httpx.Response(
        200,
        json={
            "message": {
                "role": "assistant",
                "content": valid_proposal_json,
            }
        },
    )

    client = httpx.AsyncClient(transport=httpx.MockTransport(lambda req: mock_resp))
    provider = OllamaProvider(settings, http_client=client)

    proposal = await provider.reason(create_sample_request())
    assert proposal.action == ActionKind.CLICK
    assert proposal.element_id == 1


@pytest.mark.asyncio
async def test_ollama_provider_daemon_offline():
    settings = Settings(provider="ollama", ollama_base_url="http://localhost:9999")

    def raise_connect_error(req):
        raise httpx.ConnectError("Connection refused")

    client = httpx.AsyncClient(transport=httpx.MockTransport(raise_connect_error))
    provider = OllamaProvider(settings, http_client=client)

    with pytest.raises(ProviderUnavailableError):
        await provider.reason(create_sample_request())


# ==========================================
# Factory and Fallback Tests
# ==========================================


def test_factory_registration():
    """Verify get_provider instantiates correct classes."""
    assert get_provider(Settings(provider="rule")).name == "rule"
    assert get_provider(Settings(provider="gemini")).name == "gemini"
    assert get_provider(Settings(provider="openai")).name == "openai"
    assert get_provider(Settings(provider="anthropic")).name == "anthropic"
    assert get_provider(Settings(provider="ollama")).name == "ollama"


@pytest.mark.asyncio
async def test_reasoning_service_fallback_to_rule():
    """Verify ReasoningService gracefully falls back to RuleProvider for non-cloud offline providers."""
    class OfflineLocalProvider(BaseReasoningProvider):
        name = "local_offline"

        async def check_health(self) -> bool:
            return False

        async def reason(self, request: ReasoningRequest) -> ActionProposal:
            raise ProviderUnavailableError("Local runtime offline")

    settings = Settings(
        provider="rule",
        dual_model_enabled=False,
        operating_mode="auto",
        fallback_to_rule=True,
    )

    service = ReasoningService(settings=settings, provider=OfflineLocalProvider())
    response = await service.execute_reasoning(create_sample_request())

    # Fallback must be reported truthfully as "rule"
    assert response.provider == "rule"
    assert response.action in [ActionKind.CLICK, ActionKind.DONE, ActionKind.ASK_USER]


# ==========================================
# Transient Retries and Edge Case Tests
# ==========================================


@pytest.mark.asyncio
async def test_gemini_provider_transient_retry_success():
    """GeminiProvider retries on transient 503 and succeeds on subsequent attempt."""
    settings = Settings(provider="gemini", gemini_api_key="test-key")
    attempts = 0

    def mock_handler(request):
        nonlocal attempts
        attempts += 1
        if attempts == 1:
            return httpx.Response(503, json={"error": "Service unavailable"})
        return httpx.Response(
            200,
            json={
                "candidates": [
                    {
                        "content": {
                            "parts": [
                                {
                                    "text": json.dumps(
                                        {"action": "click", "element_id": 1, "confidence": 0.9}
                                    )
                                }
                            ]
                        }
                    }
                ]
            },
        )

    client = httpx.AsyncClient(transport=httpx.MockTransport(mock_handler))
    provider = GeminiProvider(settings, http_client=client)

    proposal = await provider.reason(create_sample_request())
    assert attempts == 2
    assert proposal.action == ActionKind.CLICK
    assert proposal.element_id == 1


@pytest.mark.asyncio
async def test_gemini_provider_timeout():
    """GeminiProvider raises ProviderTimeoutError after retries time out."""
    settings = Settings(provider="gemini", gemini_api_key="test-key", timeout_seconds=1.0)

    def mock_timeout(request):
        raise httpx.TimeoutException("Read timed out")

    client = httpx.AsyncClient(transport=httpx.MockTransport(mock_timeout))
    provider = GeminiProvider(settings, http_client=client)

    with pytest.raises(ProviderTimeoutError):
        await provider.reason(create_sample_request())


@pytest.mark.asyncio
async def test_openai_provider_rate_limit():
    """OpenAIProvider raises ProviderUnavailableError on 429 rate limit."""
    settings = Settings(provider="openai", openai_api_key="sk-test")
    mock_resp = httpx.Response(429, json={"error": {"message": "Rate limit reached"}})
    client = httpx.AsyncClient(transport=httpx.MockTransport(lambda req: mock_resp))
    provider = OpenAIProvider(settings, http_client=client)

    with pytest.raises(ProviderUnavailableError) as exc_info:
        await provider.reason(create_sample_request())
    assert "rate limit" in exc_info.value.message.lower()


@pytest.mark.asyncio
async def test_anthropic_provider_auth_error():
    """AnthropicProvider raises ProviderUnavailableError on 401 unauthorized."""
    settings = Settings(provider="anthropic", anthropic_api_key="sk-ant-bad")
    mock_resp = httpx.Response(401, json={"error": {"message": "Invalid API key"}})
    client = httpx.AsyncClient(transport=httpx.MockTransport(lambda req: mock_resp))
    provider = AnthropicProvider(settings, http_client=client)

    with pytest.raises(ProviderUnavailableError) as exc_info:
        await provider.reason(create_sample_request())
    assert "authentication failed" in exc_info.value.message.lower()


@pytest.mark.asyncio
async def test_anthropic_provider_rate_limit():
    """AnthropicProvider raises ProviderUnavailableError on 429."""
    settings = Settings(provider="anthropic", anthropic_api_key="sk-ant-test")
    mock_resp = httpx.Response(429, json={"error": {"message": "Rate limit exceeded"}})
    client = httpx.AsyncClient(transport=httpx.MockTransport(lambda req: mock_resp))
    provider = AnthropicProvider(settings, http_client=client)

    with pytest.raises(ProviderUnavailableError) as exc_info:
        await provider.reason(create_sample_request())
    assert "rate limit" in exc_info.value.message.lower()


@pytest.mark.asyncio
async def test_reasoning_service_rejects_hallucinated_element_id_from_ai():
    """ActionValidator rejects AI model output targeting non-existent element IDs."""
    settings = Settings(
        provider="gemini",
        gemini_api_key="key",
        allow_cloud_text_context=True,
        allow_remote_screenshots=True,
    )
    # Gemini returns element_id 9999 which does NOT exist in perception context
    mock_resp = httpx.Response(
        200,
        json={
            "candidates": [
                {
                    "content": {
                        "parts": [
                            {
                                "text": json.dumps(
                                    {
                                        "action": "click",
                                        "element_id": 9999,
                                        "confidence": 0.9,
                                        "reason": "Click hallucinated button",
                                    }
                                )
                            }
                        ]
                    }
                }
            ]
        },
    )

    client = httpx.AsyncClient(transport=httpx.MockTransport(lambda req: mock_resp))
    provider = GeminiProvider(settings, http_client=client)
    orch = DualModelOrchestrator(
        settings=settings,
        local_privacy_engine=LocalPrivacyEngine(settings, http_client=_mock_ollama_privacy_client()),
        cloud_provider=provider,
    )
    service = ReasoningService(settings=settings, provider=provider, dual_orchestrator=orch)

    with pytest.raises(ActionValidationError) as exc_info:
        await service.execute_reasoning(create_sample_request())
    assert "does not exist in current perception context" in exc_info.value.message


@pytest.mark.asyncio
async def test_reasoning_service_rejects_invalid_action_kind():
    """Model output with unrecognized action kind is rejected with InvalidModelOutputError."""
    settings = Settings(provider="openai", openai_api_key="sk-test")
    mock_resp = httpx.Response(
        200,
        json={
            "choices": [
                {
                    "message": {
                        "content": json.dumps(
                            {
                                "action": "fly_to_space",  # Invalid action kind
                                "element_id": 1,
                                "confidence": 0.9,
                            }
                        )
                    }
                }
            ]
        },
    )

    client = httpx.AsyncClient(transport=httpx.MockTransport(lambda req: mock_resp))
    provider = OpenAIProvider(settings, http_client=client)

    with pytest.raises(InvalidModelOutputError):
        await provider.reason(create_sample_request())


def test_prompt_builder_includes_previous_action_and_verification():
    """Prompt builder correctly formats previous action and verification feedback."""
    req = create_sample_request()
    req.previous_action = ActionProposal(
        action=ActionKind.CLICK, element_id=1, confidence=0.8, reason="First attempt clicked submit"
    )
    req.verification_feedback = "CLICK_NO_OBSERVABLE_EFFECT: Target button had no event listener."

    prompt = build_user_prompt(req)
    assert "Previous Attempted Action: click on element ID 1" in prompt
    assert (
        "Previous Step Verification Feedback: CLICK_NO_OBSERVABLE_EFFECT: Target button had no event listener."
        in prompt
    )


@pytest.mark.asyncio
async def test_reasoning_service_no_silent_fallback_when_disabled():
    """ReasoningService does NOT silently fallback to RuleProvider when fallback_to_rule=False."""
    settings = Settings(
        provider="gemini",
        gemini_api_key=None,
        fallback_to_rule=False,  # Explicitly disabled
    )

    service = ReasoningService(settings=settings)
    with pytest.raises(ProviderUnavailableError):
        await service.execute_reasoning(create_sample_request())


@pytest.mark.asyncio
async def test_provider_retry_after_bounded_retry():
    """Provider retries boundedly when HTTP 429 contains a short Retry-After header."""
    settings = Settings(provider="gemini", gemini_api_key="test-key")
    attempts = 0

    def mock_handler(request):
        nonlocal attempts
        attempts += 1
        if attempts == 1:
            return httpx.Response(
                429, headers={"retry-after": "0.05"}, json={"error": "Rate limit"}
            )
        return httpx.Response(
            200,
            json={
                "candidates": [
                    {
                        "content": {
                            "parts": [
                                {
                                    "text": json.dumps(
                                        {"action": "click", "element_id": 1, "confidence": 0.9}
                                    )
                                }
                            ]
                        }
                    }
                ]
            },
        )

    client = httpx.AsyncClient(transport=httpx.MockTransport(mock_handler))
    provider = GeminiProvider(settings, http_client=client)

    proposal = await provider.reason(create_sample_request())
    assert attempts == 2
    assert proposal.action == ActionKind.CLICK
    assert proposal.element_id == 1


@pytest.mark.asyncio
async def test_provider_rate_limit_surfaced_when_retry_after_too_large():
    """Provider raises ProviderRateLimitError immediately when Retry-After exceeds 2.0s."""
    settings = Settings(provider="openai", openai_api_key="sk-test")
    mock_resp = httpx.Response(
        429, headers={"retry-after": "30"}, json={"error": {"message": "Rate limit"}}
    )
    client = httpx.AsyncClient(transport=httpx.MockTransport(lambda req: mock_resp))
    provider = OpenAIProvider(settings, http_client=client)

    with pytest.raises(ProviderRateLimitError) as exc_info:
        await provider.reason(create_sample_request())
    assert exc_info.value.status_code == 429
    assert exc_info.value.code == "RATE_LIMIT_EXCEEDED"
    assert exc_info.value.details.get("retry_after") == "30"


def test_privacy_guard_rejects_screenshot_tab_mismatch():
    """PrivacyGuard rejects screenshots associated with a different tab ID."""
    guard = PrivacyGuard()
    req = create_sample_request()
    req.target_tab_id = "tab-1"
    req.screenshot.tab_id = "tab-99"

    with pytest.raises(PrivacyViolationError) as exc_info:
        guard.inspect_request(req)
    assert "cross-tab visual leak" in exc_info.value.message.lower()


def test_privacy_guard_rejects_screenshot_generation_mismatch():
    """PrivacyGuard rejects stale screenshots from an older perception generation."""
    guard = PrivacyGuard()
    req = create_sample_request()
    req.generation = 5
    req.screenshot.generation = 4  # Stale generation

    with pytest.raises(PrivacyViolationError) as exc_info:
        guard.inspect_request(req)
    assert "stale visual evidence rejected" in exc_info.value.message.lower()


def test_privacy_guard_rejects_ocr_with_sensitive_pii():
    """PrivacyGuard inspects OCR text regions and rejects unredacted emails or cards."""
    guard = PrivacyGuard()
    req = create_sample_request()
    req.ocr_regions = [
        OCRRegion(
            text="Contact us at user@example.com for help", box=[10, 10, 200, 30], confidence=0.95
        )
    ]

    with pytest.raises(PrivacyViolationError) as exc_info:
        guard.inspect_request(req)
    assert "email" in exc_info.value.message.lower()


@pytest.mark.asyncio
async def test_unsupported_model_returns_clear_error():
    """Provider handles HTTP 404 from upstream AI API as an unsupported/not-found model error."""
    settings = Settings(provider="gemini", gemini_api_key="key", gemini_model="retired-model-v1")
    mock_resp = httpx.Response(404, json={"error": "Model not found"})
    client = httpx.AsyncClient(transport=httpx.MockTransport(lambda req: mock_resp))
    provider = GeminiProvider(settings, http_client=client)

    with pytest.raises(ProviderUnavailableError) as exc_info:
        await provider.reason(create_sample_request())
    assert "not found or unsupported" in exc_info.value.message.lower()


def test_factory_rejects_unknown_provider():
    """Provider factory raises ProviderUnavailableError for unknown provider names."""
    with pytest.raises(ProviderUnavailableError) as exc_info:
        get_provider(Settings(provider="quantum-ai"))
    assert "unsupported or unknown reasoning provider" in exc_info.value.message.lower()


def test_configured_default_model_identifiers():
    """Verify official active model identifier defaults across Settings and Providers.

    Audit Record (Verified November 14, 2026):
    - Google Gemini: 'gemini-3.8-flash' (Official recommended model per Google documentation; gemini-2.5-flash is access-limited for new users).
    - Anthropic Claude: 'claude-sonnet-5-5' (Official flagship Sonnet per Anthropic docs; replaces claude-3-5-sonnet-20241022 retired Oct 28, 2025).
    - OpenAI: 'gpt-4o' (Official multimodal model; supported through Jan 14, 2027 per OpenAI deprecation schedule).
    - Ollama: 'llama3.2-vision' (Official multimodal local model in Ollama library).
    """
    settings = Settings()

    # 1. Assert Settings defaults
    assert settings.gemini_model == "gemini-3.8-flash"
    assert settings.anthropic_model == "claude-sonnet-5-5"
    assert settings.openai_model == "gpt-4o"
    assert settings.ollama_model == "llama3.2-vision"

    # 2. Assert Provider class defaults
    gemini = GeminiProvider(settings)
    assert gemini.model == "gemini-3.8-flash"

    anthropic = AnthropicProvider(settings)
    assert anthropic.model == "claude-sonnet-5-5"

    openai = OpenAIProvider(settings)
    assert openai.model == "gpt-4o"

    ollama = OllamaProvider(settings)
    assert ollama.model == "llama3.2-vision"

    # 3. Assert custom environment / configuration overrides are respected
    custom_settings = Settings(
        gemini_model="custom-gemini-v1",
        anthropic_model="custom-claude-v1",
        openai_model="custom-gpt-v1",
        ollama_model="custom-ollama-v1",
    )
    assert GeminiProvider(custom_settings).model == "custom-gemini-v1"
    assert AnthropicProvider(custom_settings).model == "custom-claude-v1"
    assert OpenAIProvider(custom_settings).model == "custom-gpt-v1"
    assert OllamaProvider(custom_settings).model == "custom-ollama-v1"
