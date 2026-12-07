"""On-device loopback visual perception, OCR, fusion, and screenshot PII redaction route.

This endpoint runs strictly locally (127.0.0.1) and never forwards raw screenshots or
unredacted PII to external cloud models. It performs:
1. Local UI box detection (UIDetector: YOLOv8n + NMS / OpenCV).
2. Local OCR text extraction (VisualPerceiver / RapidOCR).
3. Visual-to-DOM element fusion.
4. Local PII detection, pixel masking, post-mask OCR re-inspection, and leakage gate.
"""

from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict, Field

from visionagent_api.privacy.deterministic_detector import has_sensitive_text
from visionagent_api.privacy.screenshot_privacy import ScreenshotPrivacyProcessor
from visionagent_api.schemas.context import SanitizedElement
from visionagent_api.schemas.reasoning import ImagePayload, OCRRegion

router = APIRouter(prefix="/v1", tags=["Local Perception"])


class LocalPerceptionRequest(BaseModel):
    """Inbound local perception request from the Chromium extension."""

    model_config = ConfigDict(extra="forbid")

    screenshot: ImagePayload
    elements: list[SanitizedElement] = Field(default_factory=list)
    sensitive_boxes: list[list[int]] = Field(default_factory=list)


class LocalPerceptionResponse(BaseModel):
    """Sanitized visual+DOM perception result with leakage-gate verification status."""

    model_config = ConfigDict(extra="forbid")

    ok: bool
    elements: list[SanitizedElement]
    ocr_regions: list[OCRRegion]
    ui_boxes_count: int
    pii_redacted_count: int
    leakage_gate_passed: bool
    reason_code: str
    redacted_screenshot: ImagePayload | None = None


@router.post(
    "/perceive/local",
    response_model=LocalPerceptionResponse,
    summary="Run Local Visual Detection, OCR, Grounding & Screenshot PII Redaction",
)
async def perceive_local(body: LocalPerceptionRequest) -> LocalPerceptionResponse:
    """Execute on-device visual perception and local screenshot redaction + leakage gate."""
    processor = ScreenshotPrivacyProcessor()
    try:
        img_np = processor.decode_image(body.screenshot)
    except ValueError:
        return LocalPerceptionResponse(
            ok=False,
            elements=body.elements,
            ocr_regions=[],
            ui_boxes_count=0,
            pii_redacted_count=0,
            leakage_gate_passed=False,
            reason_code="SCREENSHOT_DECODE_FAILED",
            redacted_screenshot=None,
        )

    # 1. Local visual detection + OCR + visual/DOM grounding
    ui_boxes_count = 0
    fused_elements = list(body.elements)
    grounded_ocr: list[OCRRegion] = []
    try:
        from visionagent.perception.detector import UIDetector
        from visionagent.perception.fusion import PerceptionFusion
        from visionagent.perception.ocr import VisualPerceiver
        from visionagent.privacy.redaction import redact_elements

        detector = UIDetector()
        perceiver = VisualPerceiver()
        ui_boxes = detector.detect(img_np)
        ui_boxes_count = len(ui_boxes)
        raw_ocr = perceiver.extract_ocr_regions(img_np)
        fused_elements, grounded_ocr = PerceptionFusion(perceiver).fuse(
            body.elements, raw_ocr, ui_boxes
        )
        fused_elements, _ = redact_elements(fused_elements)
    except ImportError:
        # Minimal fallback if standalone backend package runs without src/ on PYTHONPATH
        ocr_boxes = processor.extract_ocr(img_np)
        grounded_ocr = [
            OCRRegion(
                text=b.text,
                box=b.box or [0, 0, 1, 1],
                confidence=round(min(1.0, max(0.0, b.confidence)), 3),
                region_type="text",
            )
            for b in ocr_boxes
        ]

    # 2. Local screenshot PII redaction + OCR re-check leakage gate
    extra_boxes: list[list[int] | None] = [list(b) for b in body.sensitive_boxes]
    ok_mask, masked_shot, clean_ocr_boxes, masked_count, reason_code = (
        processor.detect_and_mask_pii(
            body.screenshot,
            has_sensitive_text,
            extra_sensitive_boxes=extra_boxes,
        )
    )

    # Filter/sanitize OCR regions returned for reasoning
    safe_ocr_regions: list[OCRRegion] = []
    if ok_mask:
        for reg in grounded_ocr:
            if not has_sensitive_text(reg.text):
                safe_ocr_regions.append(reg)
            else:
                safe_ocr_regions.append(reg.model_copy(update={"text": "[PII_REDACTED]"}))
        # Ensure post-mask OCR boxes are clean
        for b in clean_ocr_boxes:
            if has_sensitive_text(b.text):
                ok_mask = False
                masked_shot = None
                reason_code = "POST_MASK_OCR_SECRET_REMAINS"
                break

    return LocalPerceptionResponse(
        ok=ok_mask,
        elements=fused_elements,
        ocr_regions=safe_ocr_regions if ok_mask else [],
        ui_boxes_count=ui_boxes_count,
        pii_redacted_count=masked_count,
        leakage_gate_passed=ok_mask,
        reason_code=reason_code,
        redacted_screenshot=masked_shot if ok_mask else None,
    )
