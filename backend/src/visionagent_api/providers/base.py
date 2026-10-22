"""Abstract base class for pluggable reasoning providers."""

from abc import ABC, abstractmethod

from visionagent_api.schemas.actions import ActionProposal
from visionagent_api.schemas.reasoning import ReasoningRequest


class BaseReasoningProvider(ABC):
    """Abstract interface for reasoning providers that generate proposed browser actions."""

    name: str = "base"

    @abstractmethod
    async def reason(self, request: ReasoningRequest) -> ActionProposal:
        """Produce an action proposal for a given sanitized reasoning request.

        Must return an ActionProposal. Never interpret model output as executable code.
        """

    @abstractmethod
    async def check_health(self) -> bool:
        """Verify whether the provider is operational and genuinely connected."""
