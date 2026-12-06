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
        configured_models={
            "rule": "deterministic-rule-v1",
            "gemini": settings.gemini_model,
            "openai": settings.openai_model,
            "anthropic": settings.anthropic_model,
            "ollama": settings.ollama_model,
        },
        configured_providers={
            "rule": True,
            "gemini": bool(settings.gemini_api_key and settings.gemini_api_key.strip()),
            "openai": bool(settings.openai_api_key and settings.openai_api_key.strip()),
            "anthropic": bool(settings.anthropic_api_key and settings.anthropic_api_key.strip()),
            "ollama": bool(settings.ollama_base_url and settings.ollama_base_url.strip()),
        },
        max_elements=settings.max_elements,
        max_task_length=settings.max_task_length,
    )
