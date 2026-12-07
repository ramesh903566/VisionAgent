"""Strict Pydantic schemas for the Dual-Model Privacy Engine (Model A)."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt, StrictStr

from visionagent_api.schemas.reasoning import ReasoningRequest


class OllamaInspectionResponse(BaseModel):
    """Strict Pydantic v2 schema for untrusted local Ollama privacy inspection JSON."""

    model_config = ConfigDict(extra="forbid")

    safe_for_cloud: StrictBool
    prompt_injection_detected: StrictBool
    sensitive_categories: list[StrictStr]
    sensitive_element_ids: list[StrictInt]
    explanation: StrictStr


class SensitiveRegion(BaseModel):
    """A detected sensitive DOM element, text field, or visual screenshot region."""

    model_config = ConfigDict(extra="forbid")

    category: str = Field(
        ...,
        description="Sensitivity category (PASSWORD, OTP, API_KEY, CARD, BANK, PII, PROMPT_INJECTION, etc.)",
    )
    location: str = Field(..., description="Field or element location descriptor")
    element_id: int | None = Field(default=None, ge=0, description="Associated DOM element ID")
    bounds: list[int] | None = Field(
        default=None, description="Bounding box [x, y, width, height] if visual"
    )
    risk_level: Literal["low", "medium", "high", "critical"] = Field(
        default="high", description="Assessed privacy/security risk severity"
    )
    masked: bool = Field(
        default=False, description="Whether region/value has been redacted or visually masked"
    )
    reason: str = Field(..., description="Safe explanation without exposing secret literals")


class PrivacyViolation(BaseModel):
    """Structured privacy or security violation discovered during inspection or outbound scan."""

    model_config = ConfigDict(extra="forbid")

    code: str = Field(..., description="Machine-readable violation code")
    category: str = Field(..., description="Violation category")
    location: str = Field(..., description="Payload path where violation occurred")
    severity: Literal["warning", "high", "critical"] = Field(default="critical")
    message: str = Field(..., description="Safe diagnostic summary without leaking secrets")


class PrivacyInspectionResult(BaseModel):
    """Result returned by LocalPrivacyEngine.inspect_request combining Ollama + deterministic rules."""

    model_config = ConfigDict(extra="forbid")

    inspection_id: str = Field(
        default_factory=lambda: str(uuid.uuid4()),
        description="Unique inspection trace identifier",
    )
    local_llm_provider: Literal["ollama"] = Field(
        default="ollama", description="Mandatory local runtime identifier"
    )
    local_llm_model: str = Field(..., description="Configured Ollama model ID used for inspection")
    local_llm_verified: bool = Field(
        ..., description="True only if local Ollama model genuinely completed inspection"
    )
    local_llm_safe: bool = Field(
        default=True,
        description="True only if local Ollama model itself assessed the request safe for cloud",
    )
    deterministic_verified: bool = Field(
        ..., description="True if deterministic checks completed without unhandled errors"
    )
    safe_for_cloud: bool = Field(
        ...,
        description="True only when BOTH local LLM and deterministic gates verify external safety",
    )
    prompt_injection_detected: bool = Field(
        default=False, description="True if untrusted webpage prompt-injection patterns were found"
    )
    unresolved_sensitive_screenshot: bool = Field(
        default=False,
        description="True if screenshot contains sensitive regions without verified masking",
    )
    sensitive_regions: list[SensitiveRegion] = Field(default_factory=list)
    violations: list[PrivacyViolation] = Field(default_factory=list)
    explanation: str = Field(..., description="Human-readable privacy assessment summary")
    inspected_at: str = Field(default_factory=lambda: datetime.now(UTC).isoformat())


class SanitizedReasoningRequest(BaseModel):
    """Validated, sanitized request safe to cross to Model B (subject to consent)."""

    model_config = ConfigDict(extra="forbid")

    inspection_id: str = Field(..., description="Originating LocalPrivacyEngine inspection UUID")
    request: ReasoningRequest = Field(..., description="Sanitized reasoning payload")
    redacted_tokens_count: int = Field(default=0, ge=0)
    hidden_fields_removed: int = Field(default=0, ge=0)
    ocr_regions_removed: int = Field(default=0, ge=0)
    screenshot_included: bool = Field(default=False)
    text_sanitized: bool = Field(default=True)
    local_privacy_verified: bool = Field(default=False)


class PrivacyDecision(BaseModel):
    """Authorization decision governing external cloud transmission and fallback routing."""

    model_config = ConfigDict(extra="forbid")

    inspection_id: str = Field(..., description="Originating inspection ID")
    permitted_for_cloud: bool = Field(
        ..., description="True if request may be sent to external cloud provider"
    )
    text_context_permitted: bool = Field(
        ..., description="True if sanitized text context is authorized for cloud transmission"
    )
    screenshot_permitted: bool = Field(
        ..., description="True if masked screenshot is authorized for remote vision"
    )
    route_mode: Literal["local_only", "cloud_assisted", "local_fallback", "blocked"] = Field(
        ..., description="Selected execution route based on configuration, health, and consent"
    )
    reason_code: str = Field(..., description="Decision reason code")
    explanation: str = Field(..., description="Decision explanation")
