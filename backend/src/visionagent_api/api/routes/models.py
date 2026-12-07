"""Model configuration, local Ollama health checks, provider connectivity test, and privacy status routes."""

from __future__ import annotations

import ipaddress
from typing import Literal
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict, Field

from visionagent_api.core.config import Settings, get_settings
from visionagent_api.privacy.local_privacy_engine import LocalPrivacyEngine
from visionagent_api.providers.factory import get_provider
from visionagent_api.schemas.reasoning import ReasoningRequest, ReasoningResponse
from visionagent_api.services.dual_model_orchestrator import DualModelOrchestrator
from visionagent_api.services.model_preferences import (
    PreferencesUpdateRequest,
    get_runtime_registry,
)

router = APIRouter(prefix="/v1", tags=["Models & Privacy"])


class ProviderTestRequest(BaseModel):
    """Test connectivity for a specific provider using server-side credentials."""

    model_config = ConfigDict(extra="forbid")

    provider: Literal["ollama", "gemini", "openai", "anthropic", "rule"]
    model: str | None = None
    base_url: str | None = Field(default=None, max_length=2048)


def _validate_local_ollama_base_url(base_url: str) -> str:
    try:
        parsed = urlsplit(base_url)
        hostname = parsed.hostname
        port = parsed.port
    except ValueError as exc:
        raise HTTPException(status_code=422, detail="Invalid Ollama endpoint URL.") from exc

    is_loopback = hostname == "localhost"
    if hostname and not is_loopback:
        try:
            is_loopback = ipaddress.ip_address(hostname).is_loopback
        except ValueError:
            is_loopback = False

    if (
        parsed.scheme not in {"http", "https"}
        or not hostname
        or not is_loopback
        or parsed.username is not None
        or parsed.password is not None
        or (port is not None and not 1 <= port <= 65535)
        or parsed.path not in {"", "/"}
        or parsed.query
        or parsed.fragment
    ):
        raise HTTPException(
            status_code=422,
            detail="Ollama connection tests only support HTTP(S) loopback endpoints.",
        )

    return base_url.rstrip("/")


@router.get("/models/config", summary="Get Current Dual-Model Configuration & Consent Status")
async def get_model_config(settings: Settings = Depends(get_settings)) -> dict:
    registry = get_runtime_registry(settings)
    effective = registry.to_effective_settings(settings)
    return {
        "preferences": registry.state.model_dump(),
        "configured_models": {
            "ollama": effective.ollama_model,
            "local_privacy": effective.local_privacy_model,
            "gemini": effective.gemini_model,
            "openai": effective.openai_model,
            "anthropic": effective.anthropic_model,
            "rule": "deterministic-rule-v1",
        },
        "cloud_credentials_configured": {
            "gemini": bool(settings.gemini_api_key and settings.gemini_api_key.strip()),
            "openai": bool(settings.openai_api_key and settings.openai_api_key.strip()),
            "anthropic": bool(settings.anthropic_api_key and settings.anthropic_api_key.strip()),
        },
        "privacy_status": registry.last_privacy_status.model_dump(),
    }


@router.post(
    "/models/preferences", summary="Update Non-Secret Model Selection & Consent Preferences"
)
async def update_model_preferences(
    body: PreferencesUpdateRequest,
    settings: Settings = Depends(get_settings),
) -> dict:
    registry = get_runtime_registry(settings)
    updated = registry.apply_update(body, settings)
    return {"ok": True, "preferences": updated.model_dump()}


@router.get("/models/health", summary="Inspect Local Ollama Privacy Model & Cloud Provider Health")
async def get_models_health(settings: Settings = Depends(get_settings)) -> dict:
    registry = get_runtime_registry(settings)
    effective = registry.to_effective_settings(settings)
    privacy_engine = LocalPrivacyEngine(effective)
    ollama_health = await privacy_engine.check_health()

    cloud_status = {"provider": registry.state.cloud_provider, "connected": False}
    if registry.state.cloud_provider in ("gemini", "openai", "anthropic"):
        prov = get_provider(
            effective.model_copy(update={"provider": registry.state.cloud_provider})
        )
        cloud_status["connected"] = await prov.check_health()

    return {
        "local_privacy_engine": {
            "mandatory": True,
            "provider": "ollama",
            **ollama_health,
            "privacy_engine_status": (
                "ready"
                if (ollama_health.get("available") and ollama_health.get("model_available"))
                else "unavailable"
            ),
        },
        "cloud_reasoning": cloud_status,
        "operating_mode": registry.state.operating_mode,
    }


@router.post(
    "/models/test", summary="Test Connectivity for Local Ollama or Configured Cloud Provider"
)
async def test_provider_connection(
    body: ProviderTestRequest,
    settings: Settings = Depends(get_settings),
) -> dict:
    overrides: dict = {"provider": body.provider}
    if body.base_url:
        if body.provider != "ollama":
            raise HTTPException(
                status_code=422,
                detail="A custom endpoint URL is only supported for Ollama tests.",
            )
        overrides["ollama_base_url"] = _validate_local_ollama_base_url(body.base_url)

    if body.model:
        if body.provider == "ollama":
            overrides["ollama_model"] = body.model
            overrides["local_privacy_model"] = body.model
        elif body.provider == "gemini":
            overrides["gemini_model"] = body.model
        elif body.provider == "openai":
            overrides["openai_model"] = body.model
        elif body.provider == "anthropic":
            overrides["anthropic_model"] = body.model

    effective = settings.model_copy(update=overrides)
    if body.provider == "ollama":
        engine = LocalPrivacyEngine(effective)
        health = await engine.check_health()
        connected = bool(health.get("available") and health.get("model_available"))
        return {
            "provider": "ollama",
            "model": effective.ollama_model,
            "connected": connected,
            "details": health,
        }

    prov = get_provider(effective)
    connected = await prov.check_health()
    return {
        "provider": prov.name,
        "model": body.model or getattr(prov, "model", None),
        "connected": connected,
    }


@router.get("/privacy/status", summary="Get Latest Local Privacy Inspection Status")
async def get_privacy_status(settings: Settings = Depends(get_settings)) -> dict:
    registry = get_runtime_registry(settings)
    return registry.last_privacy_status.model_dump()


@router.post(
    "/dual/reason",
    response_model=ReasoningResponse,
    summary="Execute Dual-LLM Reasoning (Mandatory Local Privacy -> Optional Cloud / Fallback)",
)
async def dual_reason(
    request: ReasoningRequest,
    settings: Settings = Depends(get_settings),
) -> ReasoningResponse:
    registry = get_runtime_registry(settings)
    effective = registry.to_effective_settings(settings)
    orchestrator = DualModelOrchestrator(settings=effective, registry=registry)
    return await orchestrator.execute_reasoning(request)
