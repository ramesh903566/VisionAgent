"""Unit tests for multimodal schemas and privacy boundary enforcement on visual inputs."""

import uuid

import pytest
from pydantic import ValidationError

from visionagent_api.errors import PrivacyViolationError
from visionagent_api.schemas.context import SanitizedContext, SanitizedElement
from visionagent_api.schemas.reasoning import ImagePayload, OCRRegion, ReasoningRequest
from visionagent_api.services.privacy_guard import PrivacyGuard


def test_image_payload_validation():
    """Verify ImagePayload validates mime types and base64 constraints."""
    valid_base64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
    payload = ImagePayload(
        mime_type="image/jpeg",
        data_base64=valid_base64,
        width=1280,
        height=720,
        tab_id="tab-1",
        generation=1,
    )
    assert payload.mime_type == "image/jpeg"
    assert payload.width == 1280
    assert payload.height == 720

    # Reject remote URLs
    with pytest.raises(ValidationError):
        ImagePayload(
            mime_type="image/jpeg",
            data_base64="https://malicious.site/image.png",
            width=1280,
            height=720,
        )

    # Reject invalid mime type
    with pytest.raises(ValidationError):
        ImagePayload(
            mime_type="image/gif",  # type: ignore
            data_base64=valid_base64,
            width=1280,
            height=720,
        )


def test_ocr_region_validation():
    """Verify OCRRegion bounds and properties."""
    ocr = OCRRegion(
        text="Submit Application",
        box=[100, 200, 150, 40],
        confidence=0.98,
        region_type="button",
        mapped_element_id=1,
    )
    assert ocr.text == "Submit Application"
    assert ocr.box == [100, 200, 150, 40]
    assert ocr.mapped_element_id == 1

    # Reject box with invalid length
    with pytest.raises(ValidationError):
        OCRRegion(text="Invalid", box=[100, 200], confidence=0.9)


def test_privacy_guard_detects_cross_tab_screenshot_mismatch():
    """PrivacyGuard must reject when screenshot tab_id differs from request target_tab_id."""
    guard = PrivacyGuard()
    req = ReasoningRequest(
        conversation_id=str(uuid.uuid4()),
        task_id=str(uuid.uuid4()),
        target_tab_id="tab-1",
        task="Click search",
        context=SanitizedContext(
            page_title="Example",
            url_sanitized="https://example.com",
            elements=[SanitizedElement(id=1, type="button", label="Search")],
        ),
        screenshot=ImagePayload(
            mime_type="image/jpeg",
            data_base64="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
            width=1280,
            height=720,
            tab_id="tab-999",  # Cross-tab mismatch!
        ),
    )

    with pytest.raises(PrivacyViolationError) as exc_info:
        guard.inspect_request(req)
    assert "cross-tab" in str(exc_info.value.message).lower()


def test_privacy_guard_detects_unredacted_pii_in_ocr_regions():
    """PrivacyGuard must inspect and reject raw sensitive PII in OCR text."""
    guard = PrivacyGuard()
    req = ReasoningRequest(
        conversation_id=str(uuid.uuid4()),
        task_id=str(uuid.uuid4()),
        target_tab_id="tab-1",
        task="Click search",
        context=SanitizedContext(
            page_title="Example",
            url_sanitized="https://example.com",
            elements=[SanitizedElement(id=1, type="button", label="Search")],
        ),
        ocr_regions=[
            OCRRegion(
                text="Customer email: user@secret-corp.com",  # Unredacted email in OCR!
                box=[50, 50, 200, 30],
                confidence=0.99,
            )
        ],
    )

    with pytest.raises(PrivacyViolationError) as exc_info:
        guard.inspect_request(req)
    assert "email" in str(exc_info.value.message).lower()
