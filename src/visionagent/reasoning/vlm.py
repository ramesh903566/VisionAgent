"""Multimodal VLM reasoner wrapper accepting sanitized screenshots and OCR regions."""

from __future__ import annotations

from visionagent_api.core.config import Settings, get_settings
from visionagent_api.providers.factory import get_provider
from visionagent_api.schemas.actions import ActionProposal
from visionagent_api.schemas.reasoning import ImagePayload, OCRRegion, ReasoningRequest
from visionagent_api.services.reasoning_service import ReasoningService


class VLMReasoner:
    """Multimodal reasoner enforcing DualModelOrchestrator & privacy verification before inference."""

    def __init__(self, settings: Settings | None = None) -> None:
        self.settings = settings or get_settings()
        self.provider = get_provider(self.settings)
        self.service = ReasoningService(settings=self.settings)

    async def reason_multimodal(
        self,
        request: ReasoningRequest,
        screenshot: ImagePayload | None = None,
        ocr_regions: list[OCRRegion] | None = None,
    ) -> ActionProposal:
        req = request.model_copy(
            update={
                "screenshot": screenshot if screenshot is not None else request.screenshot,
                "ocr_regions": ocr_regions if ocr_regions is not None else request.ocr_regions,
            }
        )
        response = await self.service.execute_reasoning(req)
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
