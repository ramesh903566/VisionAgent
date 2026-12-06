"""Unit tests for OCR visual perception and screenshot processing."""

import numpy as np
from visionagent.capture.screenshot import ScreenshotProcessor
from visionagent.perception.ocr import (
    VisualPerceiver,
    calculate_iou,
    calculate_overlap_ratio,
)

from visionagent_api.schemas.context import SanitizedElement
from visionagent_api.schemas.reasoning import ImagePayload, OCRRegion


def test_calculate_iou_and_overlap():
    """Verify geometric intersection-over-union and containment calculation."""
    box_a = [100, 100, 100, 100]
    box_b = [100, 100, 100, 100]
    # Identical boxes -> IoU = 1.0
    assert calculate_iou(box_a, box_b) == 1.0

    # Non-overlapping boxes -> IoU = 0.0
    box_c = [300, 300, 50, 50]
    assert calculate_iou(box_a, box_c) == 0.0

    # Partial overlap
    box_d = [150, 100, 100, 100]  # Overlap 50x100 = 5000, union = 10000 + 10000 - 5000 = 15000
    iou = calculate_iou(box_a, box_d)
    assert abs(iou - (5000 / 15000)) < 0.01

    # Containment: inner is fully inside outer
    inner = [120, 120, 40, 40]
    assert calculate_overlap_ratio(inner, box_a) == 1.0


def test_visual_grounding_to_dom():
    """Verify OCR regions ground to interactive DOM elements using geometric & text alignment."""
    perceiver = VisualPerceiver(ocr_engine=False)

    ocr_regions = [
        OCRRegion(
            text="Search",
            box=[100, 200, 80, 30],
            confidence=0.95,
            region_type="button",
        ),
        OCRRegion(
            text="Unrelated Icon",
            box=[900, 900, 20, 20],
            confidence=0.8,
            region_type="text",
        ),
    ]

    dom_elements = [
        SanitizedElement(
            id=42,
            type="button",
            label="Search Google",
            bounds=[95, 195, 90, 40],  # Close match to OCR box
        ),
        SanitizedElement(
            id=99,
            type="input",
            label="Username",
            bounds=[100, 50, 200, 30],
        ),
    ]

    grounded = perceiver.ground_regions_to_dom(ocr_regions, dom_elements)

    # First OCR region should ground to DOM element 42
    assert grounded[0].mapped_element_id == 42
    # Second OCR region has no overlap, should remain unmapped
    assert grounded[1].mapped_element_id is None


def test_mask_sensitive_regions():
    """Verify sensitive bounding boxes are blacked out on the image array."""
    perceiver = VisualPerceiver(ocr_engine=False)
    # 200x200 white image
    img = np.ones((200, 200, 3), dtype=np.uint8) * 255

    # Mask a 50x50 box at [10, 10]
    masked = perceiver.mask_sensitive_regions(img, [[10, 10, 50, 50]])

    # Pixel inside box should be 0 (black)
    assert np.all(masked[20:40, 20:40] == 0)
    # Pixel outside box should be 255 (white)
    assert np.all(masked[100:150, 100:150] == 255)


def test_screenshot_processor_encode_decode():
    """Verify ScreenshotProcessor decodes and encodes base64 arrays."""
    # Create simple 100x100 RGB image
    arr = np.zeros((100, 100, 3), dtype=np.uint8)
    arr[:, :] = [100, 150, 200]

    b64 = ScreenshotProcessor.encode_to_base64(arr, mime_type="image/jpeg")
    assert isinstance(b64, str)
    assert len(b64) > 50

    payload = ImagePayload(
        mime_type="image/jpeg",
        data_base64=b64,
        width=100,
        height=100,
    )

    decoded = ScreenshotProcessor.decode_to_numpy(payload)
    assert decoded.shape == (100, 100, 3)
