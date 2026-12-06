"""Reasoning service orchestrating privacy checks, provider dispatch, and action validation."""

import asyncio

from visionagent_api.core.config import Settings
from visionagent_api.core.logging import get_logger
from visionagent_api.errors import (
    InvalidRequestError,
    PrivacyViolationError,
    ProviderTimeoutError,
    ProviderUnavailableError,
)
from visionagent_api.providers.base import BaseReasoningProvider
from visionagent_api.providers.factory import get_provider
from visionagent_api.schemas.actions import ActionProposal
from visionagent_api.schemas.reasoning import ReasoningRequest, ReasoningResponse
from visionagent_api.services.action_validator import ActionValidator
from visionagent_api.services.dual_model_orchestrator import DualModelOrchestrator
from visionagent_api.services.model_preferences import RuntimeModelRegistry
from visionagent_api.services.privacy_guard import PrivacyGuard

logger = get_logger("visionagent.reasoning_service")

CLOUD_PROVIDERS = frozenset({"gemini", "openai", "anthropic"})


class ReasoningService:
    """Service handling reasoning lifecycle, privacy checks, and action validation."""

    def __init__(
        self,
        settings: Settings,
        provider: BaseReasoningProvider | None = None,
        privacy_guard: PrivacyGuard | None = None,
        action_validator: ActionValidator | None = None,
        dual_orchestrator: DualModelOrchestrator | None = None,
        registry: RuntimeModelRegistry | None = None,
    ):
        self.settings = settings
        self._explicit_provider = provider
        self.provider = provider or get_provider(settings)
        self.privacy_guard = privacy_guard or PrivacyGuard()
        self.action_validator = action_validator or ActionValidator()
        self.registry = registry
        self.dual_orchestrator = dual_orchestrator

    def _is_cloud_requested(self) -> bool:
        """Return True if any configuration or injected provider targets a cloud AI service."""
        provider_name = (self.settings.provider or "").strip().lower()
        cloud_name = (self.settings.cloud_provider or "").strip().lower()
        instance_name = (getattr(self.provider, "name", "") or "").strip().lower()
        registry_cloud = (
            (self.registry.state.cloud_provider or "").strip().lower() if self.registry else ""
        )
        return (
            self.settings.operating_mode == "cloud_assisted"
            or provider_name in CLOUD_PROVIDERS
            or cloud_name in CLOUD_PROVIDERS
            or instance_name in CLOUD_PROVIDERS
            or registry_cloud in CLOUD_PROVIDERS
        )

    def _requires_dual_orchestrator(self) -> bool:
        """Determine whether the request must execute through DualModelOrchestrator.

        Invariants:
        - EVERY cloud reasoning request MUST pass through DualModelOrchestrator regardless of
          dual_model_enabled=False or operating_mode='auto'.
        - Explicit 'local_only' or 'cloud_assisted' modes always use DualModelOrchestrator.
        - Configured 'ollama' provider with dual_model_enabled=True uses DualModelOrchestrator.
        """
        if self.dual_orchestrator is not None:
            return True
        if self._is_cloud_requested():
            return True
        if self.settings.operating_mode in ("local_only", "cloud_assisted"):
            return True
        provider_name = (self.settings.provider or "").strip().lower()
        if (
            self.settings.dual_model_enabled
            and provider_name == "ollama"
            and self._explicit_provider is None
        ):
            return True
        return False

    async def execute_reasoning(self, request: ReasoningRequest) -> ReasoningResponse:
        """Process reasoning request end-to-end with privacy protection and safety checks."""
        # Delegate to DualModelOrchestrator for all cloud reasoning and dual-model modes
        if self._requires_dual_orchestrator():
            explicit_name = (
                (getattr(self._explicit_provider, "name", "") or "").strip().lower()
                if self._explicit_provider is not None
                else ""
            )
            orch = self.dual_orchestrator or DualModelOrchestrator(
                settings=self.settings,
                local_reasoning_provider=(
                    self._explicit_provider if explicit_name == "ollama" else None
                ),
                cloud_provider=(
                    self._explicit_provider if explicit_name in CLOUD_PROVIDERS else None
                ),
                action_validator=self.action_validator,
                registry=self.registry,
            )
            return await orch.execute_reasoning(request)

        # Defense-in-depth invariant: cloud providers are strictly prohibited on the legacy path
        if (
            getattr(self.provider, "name", "").strip().lower() in CLOUD_PROVIDERS
            or self._is_cloud_requested()
        ):
            raise PrivacyViolationError(
                message="Direct cloud provider invocation without DualModelOrchestrator is forbidden.",
                details={
                    "code": "DIRECT_CLOUD_BYPASS_BLOCKED",
                    "provider": getattr(self.provider, "name", "unknown"),
                },
            )

        # 1. Enforce payload size limits
        if len(request.context.elements) > self.settings.max_elements:
            raise InvalidRequestError(
                f"Payload exceeds maximum allowed element count ({len(request.context.elements)} > {self.settings.max_elements})",
                details={
                    "max_elements": self.settings.max_elements,
                    "count": len(request.context.elements),
                },
            )
        if len(request.task) > self.settings.max_task_length:
            raise InvalidRequestError(
                f"Task text exceeds maximum allowed length ({len(request.task)} > {self.settings.max_task_length})",
                details={
                    "max_task_length": self.settings.max_task_length,
                    "length": len(request.task),
                },
            )

        # 2. Defense-in-depth privacy inspection (fail-closed before provider call)
        try:
            self.privacy_guard.inspect_request(request)
        except PrivacyViolationError:
            if self.registry:
                self.registry.record_privacy_result(
                    passed=False,
                    inspection_id=None,
                    local_llm_verified=False,
                    prompt_injection_detected=False,
                    violations_count=1,
                    explanation="Ingress privacy guard blocked request.",
                )
            raise
        except Exception as exc:
            logger.error("privacy_guard_unexpected_failure", extra={"error": type(exc).__name__})
            if self.registry:
                self.registry.record_privacy_result(
                    passed=False,
                    inspection_id=None,
                    local_llm_verified=False,
                    prompt_injection_detected=False,
                    violations_count=1,
                    explanation="Privacy guard failed closed due to an unexpected error.",
                )
            raise PrivacyViolationError(
                message="Privacy inspection failed closed due to an unexpected error.",
                details={"code": "PRIVACY_INSPECTION_FAILED", "error_type": type(exc).__name__},
            ) from exc

        # 3. Time-bounded provider invocation
        provider_used = self.provider.name
        try:
            proposal: ActionProposal = await asyncio.wait_for(
                self.provider.reason(request),
                timeout=self.settings.timeout_seconds,
            )
        except TimeoutError:
            logger.error(
                "provider_timeout",
                extra={"provider": self.provider.name, "timeout": self.settings.timeout_seconds},
            )
            raise ProviderTimeoutError(
                f"Reasoning provider '{self.provider.name}' timed out after {self.settings.timeout_seconds} seconds"
            )
        except ProviderUnavailableError as exc:
            if self.settings.fallback_to_rule and self.provider.name != "rule":
                logger.warning(
                    "provider_unavailable_falling_back_to_rule",
                    extra={"provider": self.provider.name, "reason": str(exc)},
                )
                from visionagent_api.providers.rule_provider import RuleProvider

                rule_provider = RuleProvider()
                proposal = await rule_provider.reason(request)
                provider_used = "rule"
            else:
                raise
        except Exception as exc:
            logger.error(
                "provider_execution_error",
                extra={"provider": self.provider.name, "error": type(exc).__name__},
            )
            raise

        # 4. Action consistency and context validation
        self.action_validator.validate_proposal(proposal, request.context)

        logger.info(
            "reasoning_proposal_generated",
            extra={
                "action": proposal.action.value,
                "confidence": proposal.confidence,
                "provider": provider_used,
            },
        )

        # 5. Build response
        return ReasoningResponse.from_proposal(proposal, provider=provider_used)
