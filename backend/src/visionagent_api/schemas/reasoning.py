"""Reasoning endpoint request and response schemas, health and capabilities."""

import uuid
from datetime import UTC, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from visionagent_api.schemas.actions import ActionKind, ActionProposal, ScrollDirection
from visionagent_api.schemas.context import VALID_ELEMENT_TYPES, SanitizedContext


class ImagePayload(BaseModel):
    """Sanitized, local browser viewport screenshot payload."""

    model_config = ConfigDict(extra="forbid")

    mime_type: Literal["image/png", "image/jpeg", "image/webp"] = Field(
        default="image/jpeg", description="Permitted image MIME type"
    )
    data_base64: str = Field(
        ...,
        description="Base64-encoded raw image bytes (data URL prefix stripped)",
        min_length=20,
        max_length=4_000_000,
    )
    width: int = Field(..., ge=50, le=8000, description="Viewport width in pixels")
    height: int = Field(..., ge=50, le=8000, description="Viewport height in pixels")
    timestamp: float = Field(
        default_factory=lambda: datetime.now(UTC).timestamp(),
        description="UTC epoch timestamp of capture",
    )
    tab_id: str | None = Field(
        default=None, description="Originating tab ID associated with capture"
    )
    generation: int | None = Field(
        default=None, ge=1, description="Perception generation sequence number"
    )

    @field_validator("data_base64")
    @classmethod
    def validate_no_url(cls, v: str) -> str:
        trimmed = v.strip()
        if trimmed.startswith(("http://", "https://", "data:")):
            raise ValueError(
                "Image payload must contain pure base64 data, not remote URLs or data URI schemes."
            )
        return trimmed


class OCRRegion(BaseModel):
    """Visual text or icon region extracted by local visual perception."""

    model_config = ConfigDict(extra="forbid")

    text: str = Field(..., max_length=256, description="Recognized text or icon label")
    box: list[int] = Field(
        ...,
        description="Viewport bounding box [x, y, width, height] in pixels",
    )
    confidence: float = Field(..., ge=0.0, le=1.0, description="Detection confidence score")
    region_type: str = Field(
        default="text",
        description="Semantic region classification: text, button, icon, input, generic",
    )
    mapped_element_id: int | None = Field(
        default=None,
        description="Monotonic DOM element ID this visual region maps to, if grounded",
        ge=0,
    )

    @field_validator("box")
    @classmethod
    def validate_box(cls, v: list[int]) -> list[int]:
        if len(v) != 4:
            raise ValueError("OCR bounding box must be exactly [x, y, width, height]")
        if v[2] < 0 or v[3] < 0:
            raise ValueError("Bounding box width and height must be non-negative")
        return v


class ReasoningRequest(BaseModel):
    """Client request containing sanitized perception context for browser action reasoning."""

    model_config = ConfigDict(extra="forbid")

    conversation_id: str = Field(..., description="Unique conversation UUID")
    task_id: str = Field(..., description="Unique task execution UUID")
    target_tab_id: str = Field(
        ..., description="Target tab identifier (e.g. 'tab-2')", min_length=1, max_length=64
    )
    task: str = Field(
        ..., description="Natural language user goal or instruction", min_length=1, max_length=2000
    )
    context: SanitizedContext = Field(..., description="Sanitized perception context")
    screenshot: ImagePayload | None = Field(
        default=None, description="Optional sanitized screenshot for multimodal perception"
    )
    ocr_regions: list[OCRRegion] | None = Field(
        default=None, description="Optional local visual OCR text/icon regions", max_length=200
    )
    generation: int | None = Field(
        default=None, ge=1, description="Perception generation sequence number"
    )
    previous_action: ActionProposal | None = Field(
        default=None, description="Previous action executed, for multi-step or recovery reasoning"
    )
    verification_feedback: str | None = Field(
        default=None,
        description="Verification result or explanation from previous step (e.g. why an action failed)",
        max_length=1000,
    )

    @field_validator("conversation_id", "task_id")
    @classmethod
    def validate_uuid(cls, v: str) -> str:
        try:
            uuid.UUID(v)
        except ValueError:
            raise ValueError(f"Value '{v}' must be a valid UUID")
        return v

    @field_validator("task")
    @classmethod
    def validate_task_text(cls, v: str) -> str:
        trimmed = v.strip()
        if not trimmed:
            raise ValueError("task prompt cannot be empty or whitespace only")
        return trimmed


class ReasoningResponse(BaseModel):
    """Reasoning API response returning a proposed browser action."""

    model_config = ConfigDict(extra="forbid")

    action_id: str = Field(..., description="Unique action proposal UUID")
    action: ActionKind = Field(..., description="Proposed action kind")
    element_id: int | None = Field(default=None, description="Target element ID")
    value_ref: str | None = Field(default=None, description="Local profile reference key")
    direction: ScrollDirection | None = Field(default=None, description="Scroll direction")
    amount: int | None = Field(default=None, description="Scroll amount in CSS pixels")
    option: str | None = Field(default=None, description="Select option label/value")
    duration_ms: int | None = Field(default=None, description="Wait duration in milliseconds")
    reason: str | None = Field(
        default=None, description="Model explanation or confirmation message"
    )
    confidence: float = Field(..., description="Confidence score from 0.0 to 1.0", ge=0.0, le=1.0)
    provider: str = Field(
        ..., description="Identifier of the reasoning provider that produced this response"
    )
    created_at: str = Field(
        default_factory=lambda: datetime.now(UTC).isoformat(),
        description="ISO 8601 UTC timestamp",
    )
    privacy_verified: bool = Field(
        default=True,
        description="True when privacy boundary checks verified safe context before reasoning",
    )
    local_privacy_model: str | None = Field(
        default=None,
        description="Local Ollama privacy model used for Model A inspection, if active",
    )
    reasoning_mode: str = Field(
        default="standard",
        description="Execution mode: local_only, cloud_assisted, local_fallback, or standard",
    )
    fallback_used: bool = Field(
        default=False,
        description="True if cloud reasoning failed and transparently fell back to local Ollama reasoning",
    )
    fallback_reason: str | None = Field(
        default=None,
        description="Reason local fallback was triggered, if applicable",
    )
    inspection_id: str | None = Field(
        default=None,
        description="Audit UUID from LocalPrivacyEngine inspection",
    )
    redacted_tokens_count: int = Field(
        default=0,
        ge=0,
        description="Number of sensitive items redacted or stripped prior to reasoning",
    )

    @classmethod
    def from_proposal(
        cls,
        proposal: ActionProposal,
        provider: str,
        *,
        privacy_verified: bool = True,
        local_privacy_model: str | None = None,
        reasoning_mode: str = "standard",
        fallback_used: bool = False,
        fallback_reason: str | None = None,
        inspection_id: str | None = None,
        redacted_tokens_count: int = 0,
    ) -> "ReasoningResponse":
        return cls(
            action_id=proposal.action_id,
            action=proposal.action,
            element_id=proposal.element_id,
            value_ref=proposal.value_ref,
            direction=proposal.direction,
            amount=proposal.amount,
            option=proposal.option,
            duration_ms=proposal.duration_ms,
            reason=proposal.reason,
            confidence=proposal.confidence,
            provider=provider,
            privacy_verified=privacy_verified,
            local_privacy_model=local_privacy_model,
            reasoning_mode=reasoning_mode,
            fallback_used=fallback_used,
            fallback_reason=fallback_reason,
            inspection_id=inspection_id,
            redacted_tokens_count=redacted_tokens_count,
        )


class HealthResponse(BaseModel):
    """Backend service health check response."""

    status: Literal["ok", "degraded", "error"] = Field(..., description="Overall service status")
    service: str = Field(default="visionagent-backend", description="Service identifier")
    version: str = Field(default="0.1.0", description="API version")
    provider: str = Field(..., description="Configured reasoning provider")
    provider_connected: bool = Field(
        ...,
        description="True only if AI provider connectivity has been genuinely verified; false otherwise.",
    )
    uptime_seconds: float = Field(..., description="Server uptime in seconds", ge=0.0)


class CapabilitiesResponse(BaseModel):
    """Backend reasoning capabilities and constraints."""

    supported_actions: list[str] = Field(
        default=[a.value for a in ActionKind],
        description="Action kinds that can be proposed",
    )
    supported_element_types: list[str] = Field(
        default=sorted(VALID_ELEMENT_TYPES),
        description="Supported UI element semantic types",
    )
    active_provider: str = Field(..., description="Currently active reasoning provider")
    available_providers: list[str] = Field(
        default=["rule", "gemini", "openai", "anthropic", "ollama"],
        description="Available reasoning provider engines",
    )
    configured_models: dict[str, str] = Field(
        default_factory=dict,
        description="Configured model identifiers per provider from server environment",
    )
    configured_providers: dict[str, bool] = Field(
        default_factory=dict,
        description="Whether each provider has server credentials/configuration available",
    )
    privacy_boundary: str = Field(
        default="sanitized_context_only",
        description="Boundary enforcement guarantee: no raw screenshots, no credentials, no raw DOM",
    )
    max_elements: int = Field(default=500, description="Maximum elements accepted per context")
    max_task_length: int = Field(default=2000, description="Maximum task character count")
