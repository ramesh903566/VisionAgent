"""Structured text/context LLM reasoner wrapper backed by configured providers."""

from __future__ import annotations

from visionagent_api.core.config import Settings, get_settings
from visionagent_api.providers.factory import get_provider
from visionagent_api.schemas.actions import ActionProposal
from visionagent_api.schemas.reasoning import ReasoningRequest
from visionagent_api.services.reasoning_service import ReasoningService


class LLMReasoner:
    """Reasoning interface delegating to ReasoningService (enforces DualModelOrchestrator for cloud)."""

    def __init__(self, settings: Settings | None = None) -> None:
        self.settings = settings or get_settings()
        self.provider = get_provider(self.settings)
        self.service = ReasoningService(settings=self.settings)

    async def reason(self, request: ReasoningRequest) -> ActionProposal:
        response = await self.service.execute_reasoning(request)
        return ActionProposal(
            action_id=response.action_id,
            action=response.action,
            element_id=response.element_id,
            value_ref=response.value_ref,
            direction=response.direction,
            amount=response.amount,
            option=response.option,
            duration_ms=response.duration_ms,
            reason=response.reason,
            confidence=response.confidence,
        )

    async def check_health(self) -> bool:
        return await self.provider.check_health()
