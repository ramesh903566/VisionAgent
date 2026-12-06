"""Deterministic offline rule-based reasoner fallback wrapper."""

from __future__ import annotations

from visionagent_api.providers.rule_provider import RuleProvider
from visionagent_api.schemas.actions import ActionProposal
from visionagent_api.schemas.reasoning import ReasoningRequest


class RuleReasonerFallback:
    """Offline deterministic rule reasoner safe when network/API keys are unavailable."""

    def __init__(self) -> None:
        self._provider = RuleProvider()

    async def reason(self, request: ReasoningRequest) -> ActionProposal:
        return await self._provider.reason(request)

    async def check_health(self) -> bool:
        return await self._provider.check_health()
