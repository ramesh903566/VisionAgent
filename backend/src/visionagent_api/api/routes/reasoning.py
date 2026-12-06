"""Reasoning endpoint for generating browser action proposals."""

from fastapi import APIRouter, Depends

from visionagent_api.core.config import Settings, get_settings
from visionagent_api.schemas.reasoning import ReasoningRequest, ReasoningResponse
from visionagent_api.services.model_preferences import get_runtime_registry
from visionagent_api.services.reasoning_service import ReasoningService

router = APIRouter(prefix="/v1", tags=["Reasoning"])


def get_reasoning_service(settings: Settings = Depends(get_settings)) -> ReasoningService:
    """Dependency provider for ReasoningService using runtime dual-model configuration."""
    registry = get_runtime_registry(settings)
    effective = registry.to_effective_settings(settings)
    return ReasoningService(settings=effective, registry=registry)


@router.post(
    "/reason",
    response_model=ReasoningResponse,
    summary="Propose Browser Action from Sanitized Context",
)
async def reason(
    request: ReasoningRequest,
    service: ReasoningService = Depends(get_reasoning_service),
) -> ReasoningResponse:
    """Interpret sanitized browser perception context and propose next browser action.

    Local device responsibilities:
    - Capture, OCR, element identification, privacy redaction, and local execution.
    Server responsibilities:
    - Receive sanitized context, defense-in-depth privacy inspection, and return structured action proposal.
    """
    return await service.execute_reasoning(request)
