"""Capabilities endpoint exposing supported actions, element types, and model constraints."""

from fastapi import APIRouter, Depends

from visionagent_api.core.config import Settings, get_settings
from visionagent_api.schemas.reasoning import CapabilitiesResponse

router = APIRouter(prefix="/v1", tags=["Capabilities"])


@router.get(
    "/capabilities", response_model=CapabilitiesResponse, summary="Retrieve Reasoning Capabilities"
)
async def get_capabilities(settings: Settings = Depends(get_settings)) -> CapabilitiesResponse:
    """Return backend capabilities, supported actions, element constraints, and privacy boundaries."""
    return CapabilitiesResponse(
        active_provider=settings.provider,
        max_elements=settings.max_elements,
        max_task_length=settings.max_task_length,
    )
