"""Reasoning service orchestrating privacy checks, provider dispatch, and action validation."""

import asyncio

from visionagent_api.core.config import Settings
from visionagent_api.core.logging import get_logger
from visionagent_api.errors import (
    InvalidRequestError,
    ProviderTimeoutError,
    ProviderUnavailableError,
)
from visionagent_api.providers.base import BaseReasoningProvider
from visionagent_api.providers.factory import get_provider
from visionagent_api.schemas.actions import ActionProposal
from visionagent_api.schemas.reasoning import ReasoningRequest, ReasoningResponse
from visionagent_api.services.action_validator import ActionValidator
from visionagent_api.services.privacy_guard import PrivacyGuard

logger = get_logger("visionagent.reasoning_service")


class ReasoningService:
    """Service handling reasoning lifecycle, privacy checks, and action validation."""

    def __init__(
        self,
        settings: Settings,
        provider: BaseReasoningProvider | None = None,
        privacy_guard: PrivacyGuard | None = None,
        action_validator: ActionValidator | None = None,
    ):
        self.settings = settings
        self.provider = provider or get_provider(settings)
        self.privacy_guard = privacy_guard or PrivacyGuard()
        self.action_validator = action_validator or ActionValidator()

    async def execute_reasoning(self, request: ReasoningRequest) -> ReasoningResponse:
        """Process reasoning request end-to-end with privacy protection and safety checks."""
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
        self.privacy_guard.inspect_request(request)

        # 3. Time-bounded provider invocation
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
        except ProviderUnavailableError:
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
                "provider": self.provider.name,
            },
        )

        # 5. Build response
        return ReasoningResponse.from_proposal(proposal, provider=self.provider.name)
