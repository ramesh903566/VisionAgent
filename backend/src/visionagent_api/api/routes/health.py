"""Health endpoint distinguishing process health from AI provider readiness."""

import time

from fastapi import APIRouter, Depends

from visionagent_api.core.config import Settings, get_settings
from visionagent_api.providers.factory import get_provider
from visionagent_api.schemas.reasoning import HealthResponse

router = APIRouter(tags=["Health"])

START_TIME = time.time()


@router.get("/health", response_model=HealthResponse, summary="Service and Provider Health Check")
async def get_health(settings: Settings = Depends(get_settings)) -> HealthResponse:
    """Return backend health and distinguish AI provider connection status."""
    uptime = time.time() - START_TIME
    provider = get_provider(settings)
    provider_connected = await provider.check_health()

    status = "ok" if provider_connected else "degraded"

    return HealthResponse(
        status=status,
        service="visionagent-backend",
        version="0.1.0",
        provider=provider.name,
        provider_connected=provider_connected,
        uptime_seconds=round(uptime, 2),
    )
