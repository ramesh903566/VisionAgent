"""Reasoning endpoint request and response schemas, health and capabilities."""

import uuid
from datetime import UTC, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from visionagent_api.schemas.actions import ActionKind, ActionProposal, ScrollDirection
from visionagent_api.schemas.context import VALID_ELEMENT_TYPES, SanitizedContext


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

    @classmethod
    def from_proposal(cls, proposal: ActionProposal, provider: str) -> "ReasoningResponse":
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
    privacy_boundary: str = Field(
        default="sanitized_context_only",
        description="Boundary enforcement guarantee: no raw screenshots, no credentials, no raw DOM",
    )
    max_elements: int = Field(default=500, description="Maximum elements accepted per context")
    max_task_length: int = Field(default=2000, description="Maximum task character count")
