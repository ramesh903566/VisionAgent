"""Dual-Model Orchestrator coordinating mandatory Local Privacy (Model A) and optional Cloud Reasoning (Model B)."""

from __future__ import annotations

import asyncio

from visionagent_api.core.config import Settings
from visionagent_api.core.logging import get_logger
from visionagent_api.errors import (
    InvalidRequestError,
    PrivacyViolationError,
    ProviderRateLimitError,
    ProviderTimeoutError,
    ProviderUnavailableError,
)
from visionagent_api.privacy.context_sanitizer import OutboundPrivacyGuard
from visionagent_api.privacy.deterministic_detector import DeterministicDetector
from visionagent_api.privacy.local_privacy_engine import LocalPrivacyEngine
from visionagent_api.privacy.privacy_schemas import PrivacyDecision
from visionagent_api.providers.base import BaseReasoningProvider
from visionagent_api.providers.factory import get_provider
from visionagent_api.providers.ollama_provider import OllamaProvider
from visionagent_api.schemas.actions import ActionProposal
from visionagent_api.schemas.reasoning import ReasoningRequest, ReasoningResponse
from visionagent_api.services.action_validator import ActionValidator
from visionagent_api.services.model_preferences import RuntimeModelRegistry

logger = get_logger("visionagent.services.dual_model_orchestrator")


class DualModelOrchestrator:
    """Enforces Dual-LLM workflow across Mode A (Local Only), Mode B (Cloud Assisted), and Mode C (Fallback).

    Invariants:
    - Model A (Local Ollama + deterministic checks) is MANDATORY for every reasoning iteration.
    - If Ollama is unavailable or inspection fails, external cloud calls are strictly blocked.
    - Text context consent and screenshot consent are enforced independently and default to False.
    - OutboundPrivacyGuard runs deterministically before ANY cloud adapter HTTP request.
    - Cloud unavailability falls back ONLY to local Ollama (when configured), NEVER silently switching cloud providers.
    """

    def __init__(
        self,
        settings: Settings,
        local_privacy_engine: LocalPrivacyEngine | None = None,
        local_reasoning_provider: BaseReasoningProvider | None = None,
        cloud_provider: BaseReasoningProvider | None = None,
        action_validator: ActionValidator | None = None,
        registry: RuntimeModelRegistry | None = None,
    ) -> None:
        self.settings = settings
        self.local_privacy_engine = local_privacy_engine or LocalPrivacyEngine(settings)
        self.local_reasoning_provider = local_reasoning_provider or OllamaProvider(settings)
        self._explicit_cloud_provider = cloud_provider
        self.action_validator = action_validator or ActionValidator()
        self.outbound_guard = OutboundPrivacyGuard()
        self.post_sanitize_detector = DeterministicDetector()
        self.registry = registry

    def _resolve_operating_mode(self) -> str:
        if self.settings.operating_mode in ("local_only", "cloud_assisted"):
            return self.settings.operating_mode
        cloud_name = (self.settings.cloud_provider or "").strip().lower()
        if cloud_name in ("gemini", "openai", "anthropic"):
            return "cloud_assisted"
        if self.settings.provider in ("gemini", "openai", "anthropic"):
            return "cloud_assisted"
        return "local_only"

    def _resolve_cloud_provider(self) -> BaseReasoningProvider | None:
        if self._explicit_cloud_provider is not None:
            return self._explicit_cloud_provider
        target_name = (
            self.settings.cloud_provider
            if self.settings.cloud_provider in ("gemini", "openai", "anthropic")
            else (
                self.settings.provider
                if self.settings.provider in ("gemini", "openai", "anthropic")
                else None
            )
        )
        if not target_name:
            return None
        cloud_settings = self.settings.model_copy(update={"provider": target_name})
        return get_provider(cloud_settings)

    async def execute_reasoning(
        self,
        request: ReasoningRequest,
        *,
        text_consent: bool | None = None,
        screenshot_consent: bool | None = None,
    ) -> ReasoningResponse:
        """Run the full Dual-LLM pipeline and return a strictly validated ReasoningResponse."""
        # 0. Payload bounds check
        if len(request.context.elements) > self.settings.max_elements:
            raise InvalidRequestError(
                f"Payload exceeds maximum allowed element count ({len(request.context.elements)} > {self.settings.max_elements})"
            )
        if len(request.task) > self.settings.max_task_length:
            raise InvalidRequestError(
                f"Task text exceeds maximum allowed length ({len(request.task)} > {self.settings.max_task_length})"
            )

        mode = self._resolve_operating_mode()
        cloud_adapter = self._resolve_cloud_provider() if mode == "cloud_assisted" else None
        cloud_selected = cloud_adapter is not None

        effective_text_consent = (
            self.settings.allow_cloud_text_context if text_consent is None else text_consent
        )
        effective_screenshot_consent = (
            self.settings.allow_remote_screenshots
            if screenshot_consent is None
            else screenshot_consent
        )

        # 1. MANDATORY Model A: Local Privacy & Security Inspection (Ollama + Deterministic)
        inspection = await self.local_privacy_engine.inspect_request(request)

        if not inspection.local_llm_verified:
            if self.registry:
                self.registry.record_privacy_result(
                    passed=False,
                    inspection_id=inspection.inspection_id,
                    local_llm_verified=False,
                    prompt_injection_detected=inspection.prompt_injection_detected,
                    violations_count=len(inspection.violations),
                    explanation=inspection.explanation,
                )
            raise ProviderUnavailableError(
                f"Protected automation unavailable: {inspection.explanation}",
                details={
                    "code": "LOCAL_PRIVACY_UNAVAILABLE",
                    "local_privacy_model": inspection.local_llm_model,
                    "inspection_id": inspection.inspection_id,
                },
            )

        # Prompt-injection detection in Mode B blocks external cloud escalation
        if cloud_selected and inspection.prompt_injection_detected:
            if self.registry:
                self.registry.record_privacy_result(
                    passed=False,
                    inspection_id=inspection.inspection_id,
                    local_llm_verified=True,
                    prompt_injection_detected=True,
                    violations_count=len(inspection.violations),
                    explanation="Blocked external transmission due to untrusted webpage prompt injection.",
                )
            raise PrivacyViolationError(
                message="Prompt injection attempt detected in untrusted webpage content; external cloud reasoning blocked.",
                details={
                    "code": "PROMPT_INJECTION_BLOCKED",
                    "inspection_id": inspection.inspection_id,
                },
            )

        # 2. Local Context Sanitization (redact PII/secrets, strip hidden fields & unapproved screenshots)
        can_consider_screenshot = (
            effective_screenshot_consent is True
            and request.screenshot is not None
            and not inspection.unresolved_sensitive_screenshot
        )
        # In local-only Mode A, keep local screenshot if supplied and bound properly to this tab
        allow_shot_for_sanitized = (
            can_consider_screenshot
            if cloud_selected
            else (request.screenshot is not None and not inspection.unresolved_sensitive_screenshot)
        )

        sanitized = await self.local_privacy_engine.sanitize_context(
            request,
            inspection,
            allow_screenshot=allow_shot_for_sanitized,
        )

        # Verify post-sanitization payload deterministically
        post_report = self.post_sanitize_detector.scan(
            sanitized.request,
            require_masked_screenshot=(sanitized.request.screenshot is not None),
        )

        # 3. Authorize external cloud processing (independent text & screenshot consent)
        decision: PrivacyDecision = await self.local_privacy_engine.authorize_external_processing(
            inspection,
            text_consent=effective_text_consent is True,
            screenshot_consent=effective_screenshot_consent is True,
            has_screenshot=(request.screenshot is not None),
            cloud_selected=cloud_selected,
            post_sanitize_violations=post_report.violations,
        )

        if self.registry:
            self.registry.record_privacy_result(
                passed=(len(post_report.violations) == 0),
                inspection_id=inspection.inspection_id,
                local_llm_verified=True,
                prompt_injection_detected=inspection.prompt_injection_detected,
                violations_count=len(post_report.violations),
                explanation=decision.explanation,
            )

        # Enforce Mode A: Local Only
        if not cloud_selected:
            proposal = await self._invoke_local_reasoner(sanitized.request)
            self.action_validator.validate_proposal(proposal, sanitized.request.context)
            return ReasoningResponse.from_proposal(
                proposal,
                provider=self.local_reasoning_provider.name,
                privacy_verified=True,
                local_privacy_model=inspection.local_llm_model,
                reasoning_mode="local_only",
                fallback_used=False,
                inspection_id=inspection.inspection_id,
                redacted_tokens_count=sanitized.redacted_tokens_count,
            )

        # Enforce Fail-Closed Authorization before Mode B Cloud Call
        if not decision.permitted_for_cloud:
            raise PrivacyViolationError(
                message=decision.explanation,
                details={
                    "code": decision.reason_code,
                    "inspection_id": inspection.inspection_id,
                    "text_consent": effective_text_consent,
                    "screenshot_consent": effective_screenshot_consent,
                },
            )

        # 4. Final Outbound Privacy Guard immediately prior to Model B Cloud call
        self.outbound_guard.enforce(sanitized.request)

        # 5. Mode B -> Mode C: Cloud Reasoning with optional Local Fallback
        assert cloud_adapter is not None
        try:
            proposal = await asyncio.wait_for(
                cloud_adapter.reason(sanitized.request),
                timeout=self.settings.timeout_seconds,
            )
            self.action_validator.validate_proposal(proposal, sanitized.request.context)
            return ReasoningResponse.from_proposal(
                proposal,
                provider=cloud_adapter.name,
                privacy_verified=True,
                local_privacy_model=inspection.local_llm_model,
                reasoning_mode="cloud_assisted",
                fallback_used=False,
                inspection_id=inspection.inspection_id,
                redacted_tokens_count=sanitized.redacted_tokens_count,
            )
        except (
            TimeoutError,
            ProviderTimeoutError,
            ProviderUnavailableError,
            ProviderRateLimitError,
        ) as exc:
            if not self.settings.local_fallback_enabled:
                if isinstance(exc, TimeoutError):
                    raise ProviderTimeoutError(
                        f"Selected cloud provider '{cloud_adapter.name}' timed out after {self.settings.timeout_seconds}s"
                    ) from exc
                raise

            # Mode C: Transparent fallback ONLY to verified local Ollama reasoner (never to another cloud!)
            reason_msg = (
                f"Cloud provider '{cloud_adapter.name}' unavailable ({type(exc).__name__}); "
                "switched cleanly to local Ollama reasoning while preserving local privacy checks."
            )
            logger.warning(
                "cloud_provider_unavailable_local_fallback",
                extra={"cloud_provider": cloud_adapter.name, "error_type": type(exc).__name__},
            )
            proposal = await self._invoke_local_reasoner(sanitized.request)
            self.action_validator.validate_proposal(proposal, sanitized.request.context)
            return ReasoningResponse.from_proposal(
                proposal,
                provider=self.local_reasoning_provider.name,
                privacy_verified=True,
                local_privacy_model=inspection.local_llm_model,
                reasoning_mode="local_fallback",
                fallback_used=True,
                fallback_reason=reason_msg,
                inspection_id=inspection.inspection_id,
                redacted_tokens_count=sanitized.redacted_tokens_count,
            )

    async def _invoke_local_reasoner(self, request: ReasoningRequest) -> ActionProposal:
        try:
            return await asyncio.wait_for(
                self.local_reasoning_provider.reason(request),
                timeout=self.settings.timeout_seconds,
            )
        except TimeoutError as exc:
            raise ProviderTimeoutError(
                f"Local Ollama reasoning timed out after {self.settings.timeout_seconds}s"
            ) from exc
