"""Sanitized context and perception element schemas."""

import re

from pydantic import BaseModel, ConfigDict, Field, field_validator

# Allowed HTML/UI element types detected by local perception
VALID_ELEMENT_TYPES = {
    "input",
    "button",
    "link",
    "select",
    "checkbox",
    "radio",
    "textarea",
    "combobox",
    "text",
    "tab",
    "image",
    "generic",
}


class SanitizedElement(BaseModel):
    """A detected interactive UI element sanitized by local privacy pipeline."""

    model_config = ConfigDict(extra="forbid")

    id: int = Field(..., description="Unique integer ID assigned by local perception", ge=0)
    type: str = Field(..., description="Element semantic type (e.g. input, button, link)")
    label: str | None = Field(
        default=None, description="Non-sensitive label or accessible name", max_length=256
    )
    value: str | None = Field(
        default=None,
        description="Redacted placeholder or non-sensitive current value",
        max_length=256,
    )
    bounds: list[int] | None = Field(
        default=None,
        description="Viewport bounding box [x, y, width, height] in CSS pixels",
    )

    @field_validator("type")
    @classmethod
    def validate_type(cls, v: str) -> str:
        clean = v.strip().lower()
        if clean not in VALID_ELEMENT_TYPES:
            raise ValueError(
                f"Unsupported element type: '{v}'. Must be one of: {sorted(VALID_ELEMENT_TYPES)}"
            )
        return clean


class SanitizedContext(BaseModel):
    """Sanitized perception context transmitted from client across privacy boundary."""

    model_config = ConfigDict(extra="forbid")

    page_title: str = Field(..., description="Sanitized page title", max_length=256)
    url_sanitized: str = Field(
        ..., description="Sanitized URL with sensitive parameters stripped", max_length=2048
    )
    elements: list[SanitizedElement] = Field(
        default_factory=list,
        description="List of detected interactive elements on the page",
        max_length=500,
    )
    image_included: bool = Field(
        default=False,
        description="Whether a redacted screenshot is included. Default is False. Raw screenshots are never allowed.",
    )

    @field_validator("url_sanitized")
    @classmethod
    def validate_url(cls, v: str) -> str:
        trimmed = v.strip()
        if not trimmed:
            raise ValueError("url_sanitized cannot be empty")
        # Ensure it is a valid HTTP or HTTPS URL or an about:blank / chrome:// safe URL
        if not re.match(r"^(https?://|about:|chrome://)[^\s]+$", trimmed, re.IGNORECASE):
            raise ValueError(
                f"Invalid URL format: '{trimmed}'. Must start with http:// or https://"
            )
        return trimmed
