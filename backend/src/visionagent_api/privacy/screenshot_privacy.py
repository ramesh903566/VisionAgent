"""Server-side screenshot OCR inspection, pixel masking, and post-mask verification.

Enforces that text sanitization is never treated as pixel sanitization,
associates OCR-detected secrets with screenshot coordinates, and verifies
visual masking via pixel checks and server-side OCR reinspection.
"""

from __future__ import annotations

import base64
import binascii
import io
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

import numpy as np
from PIL import Image, UnidentifiedImageError

from visionagent_api.core.logging import get_logger
from visionagent_api.schemas.reasoning import ImagePayload

logger = get_logger("visionagent.privacy.screenshot")

_CACHED_RAPID_OCR: Any = None


def _get_rapid_ocr_instance() -> Any:
    """Lazily initialize and cache RapidOCR engine."""
    global _CACHED_RAPID_OCR
    if _CACHED_RAPID_OCR is None:
        from rapidocr_onnxruntime import RapidOCR

        _CACHED_RAPID_OCR = RapidOCR()
    return _CACHED_RAPID_OCR


@dataclass
class OCRTextBox:
    """OCR-extracted text paired with its screenshot bounding box [x, y, w, h]."""

    text: str
    box: list[int] | None
    confidence: float


def _normalize_ocr_box(raw_box: Any) -> list[int] | None:
    """Normalize either [x, y, w, h] or RapidOCR 4-point polygon into [x, y, w, h]."""
    if not raw_box:
        return None
    if isinstance(raw_box, (list, tuple)) and len(raw_box) == 4:
        # Check if 4 ints/floats [x, y, w, h]
        if all(isinstance(v, (int, float)) for v in raw_box):
            x, y, w, h = (int(raw_box[0]), int(raw_box[1]), int(raw_box[2]), int(raw_box[3]))
            if w <= 0 or h <= 0:
                return None
            return [x, y, w, h]
        # Check if 4-point polygon [[x1,y1], [x2,y2], [x3,y3], [x4,y4]]
        if all(isinstance(pt, (list, tuple)) and len(pt) >= 2 for pt in raw_box):
            xs = [float(pt[0]) for pt in raw_box]
            ys = [float(pt[1]) for pt in raw_box]
            min_x, max_x = int(min(xs)), int(max(xs))
            min_y, max_y = int(min(ys)), int(max(ys))
            w = max_x - min_x
            h = max_y - min_y
            if w <= 0 or h <= 0:
                return None
            return [min_x, min_y, w, h]
    return None


class ScreenshotPrivacyProcessor:
    """Decodes screenshots, runs server-side OCR, verifies pixel masking, and masks/re-verifies."""

    def __init__(
        self,
        ocr_fn: Callable[[np.ndarray], list[tuple[Any, str, float]] | None] | None = None,
    ) -> None:
        self._ocr_fn = ocr_fn

    def decode_image(self, payload: ImagePayload) -> np.ndarray:
        """Decode base64 ImagePayload into RGB numpy array. Raises ValueError on failure."""
        try:
            raw_bytes = base64.b64decode(payload.data_base64, validate=True)
        except (binascii.Error, ValueError) as exc:
            raise ValueError(f"Invalid base64 image payload: {type(exc).__name__}") from exc
        try:
            image = Image.open(io.BytesIO(raw_bytes)).convert("RGB")
        except (UnidentifiedImageError, OSError, ValueError) as exc:
            raise ValueError(f"Invalid image bytes: {type(exc).__name__}") from exc
        arr = np.array(image)
        if arr.size == 0 or arr.ndim < 2:
            raise ValueError("Decoded image is empty")
        return arr

    def encode_image(self, img_np: np.ndarray, mime_type: str = "image/jpeg") -> str:
        """Encode RGB numpy array into base64 string matching mime_type."""
        image = Image.fromarray(img_np.astype(np.uint8))
        buf = io.BytesIO()
        fmt = "PNG" if "png" in mime_type.lower() else "JPEG"
        if fmt == "JPEG":
            image.save(buf, format="JPEG", quality=85)
        else:
            image.save(buf, format="PNG")
        return base64.b64encode(buf.getvalue()).decode("ascii")

    def extract_ocr(self, img_np: np.ndarray) -> list[OCRTextBox]:
        """Run server-side OCR on image numpy array. Fails closed (raises) on OCR errors."""
        try:
            if self._ocr_fn is not None:
                raw_results = self._ocr_fn(img_np)
            else:
                engine = _get_rapid_ocr_instance()
                raw_results, _ = engine(img_np)
        except Exception as exc:
            logger.warning("server_ocr_execution_failed", extra={"error": type(exc).__name__})
            raise RuntimeError(f"Server OCR inspection failed: {type(exc).__name__}") from exc

        if not raw_results:
            return []

        boxes: list[OCRTextBox] = []
        for item in raw_results:
            if not isinstance(item, (list, tuple)) or len(item) < 2:
                raise RuntimeError("Malformed OCR engine output entry")
            raw_box = item[0]
            text = str(item[1] or "").strip()
            conf = float(item[2]) if len(item) >= 3 else 1.0
            if not text:
                continue
            boxes.append(
                OCRTextBox(
                    text=text,
                    box=_normalize_ocr_box(raw_box),
                    confidence=conf,
                )
            )
        return boxes

    @staticmethod
    def _scale_box(
        box: list[int], img_w: int, img_h: int, declared_w: int, declared_h: int
    ) -> tuple[int, int, int, int] | None:
        if not box or len(box) != 4 or box[2] <= 0 or box[3] <= 0:
            return None
        scale_x = (img_w / declared_w) if declared_w > 0 else 1.0
        scale_y = (img_h / declared_h) if declared_h > 0 else 1.0
        x, y, bw, bh = box
        x1 = max(0, min(img_w, int(x * scale_x)))
        y1 = max(0, min(img_h, int(y * scale_y)))
        x2 = max(0, min(img_w, int((x + bw) * scale_x + 0.999)))
        y2 = max(0, min(img_h, int((y + bh) * scale_y + 0.999)))
        if x2 <= x1 or y2 <= y1:
            return None
        return (x1, y1, x2, y2)

    def are_regions_masked(
        self,
        img_np: np.ndarray,
        boxes: list[list[int] | None],
        declared_width: int,
        declared_height: int,
    ) -> tuple[bool, list[str]]:
        """Verify that every specified region exists with valid coords and contains solid dark mask pixels."""
        img_h, img_w = img_np.shape[:2]
        issues: list[str] = []
        for idx, box in enumerate(boxes):
            if not box or len(box) != 4 or box[2] <= 0 or box[3] <= 0:
                issues.append(f"region_{idx}:missing_or_invalid_bounds")
                continue
            scaled = self._scale_box(box, img_w, img_h, declared_width, declared_height)
            if scaled is None:
                issues.append(f"region_{idx}:out_of_bounds")
                continue
            x1, y1, x2, y2 = scaled
            region = img_np[y1:y2, x1:x2]
            if region.size == 0:
                issues.append(f"region_{idx}:empty_region")
                continue
            mean_val = float(region.mean())
            p95_val = float(np.percentile(region, 95))
            # Allow minimal JPEG 8x8 block ringing at edges while rejecting any unmasked content
            if mean_val > 10.0 or p95_val > 25.0:
                issues.append(f"region_{idx}:unmasked_pixels")
        return len(issues) == 0, issues

    def mask_regions_on_image(
        self,
        img_np: np.ndarray,
        boxes: list[list[int]],
        declared_width: int,
        declared_height: int,
    ) -> np.ndarray:
        """Draw solid black (#000000) masks over all coordinates scaled to image dimensions."""
        masked = img_np.copy()
        img_h, img_w = masked.shape[:2]
        for box in boxes:
            scaled = self._scale_box(box, img_w, img_h, declared_width, declared_height)
            if scaled is None:
                raise ValueError("Cannot mask region with missing or invalid coordinates")
            x1, y1, x2, y2 = scaled
            masked[y1:y2, x1:x2] = 0
        return masked

    def mask_and_verify(
        self,
        payload: ImagePayload,
        boxes: list[list[int] | None],
        has_secret_fn: Callable[[str], bool],
    ) -> tuple[bool, ImagePayload | None, str]:
        """Mask sensitive regions on screenshot, re-encode, and verify via pixels + OCR reinspection.

        Fail-closed: returns (False, None, reason_code) if any box lacks coordinates,
        masking throws, pixel check fails, or post-mask OCR still finds secrets.
        """
        valid_boxes: list[list[int]] = []
        for box in boxes:
            if not box or len(box) != 4 or box[2] <= 0 or box[3] <= 0:
                return False, None, "OCR_SECRET_MISSING_COORDS"
            valid_boxes.append(box)

        try:
            img_np = self.decode_image(payload)
        except Exception:
            return False, None, "SCREENSHOT_DECODE_FAILED"

        try:
            masked_np = self.mask_regions_on_image(
                img_np, valid_boxes, payload.width, payload.height
            )
            encoded_b64 = self.encode_image(masked_np, mime_type=payload.mime_type)
            masked_payload = payload.model_copy(update={"data_base64": encoded_b64})
        except Exception as exc:
            logger.warning("screenshot_masking_failed", extra={"error": type(exc).__name__})
            return False, None, "SCREENSHOT_MASKING_FAILED"

        # Re-decode encoded payload and verify pixels + run server-side OCR reinspection
        try:
            redecoded_np = self.decode_image(masked_payload)
            pixels_ok, _issues = self.are_regions_masked(
                redecoded_np, valid_boxes, masked_payload.width, masked_payload.height
            )
            if not pixels_ok:
                return False, None, "MASK_PIXEL_VERIFICATION_FAILED"

            post_ocr_boxes = self.extract_ocr(redecoded_np)
            for ocr_item in post_ocr_boxes:
                if has_secret_fn(ocr_item.text):
                    return False, None, "POST_MASK_OCR_SECRET_REMAINS"
        except Exception as exc:
            logger.warning(
                "screenshot_post_mask_verification_failed", extra={"error": type(exc).__name__}
            )
            return False, None, "POST_MASK_VERIFICATION_FAILED"

        return True, masked_payload, "MASK_VERIFIED"

    def detect_and_mask_pii(
        self,
        payload: ImagePayload,
        has_secret_fn: Callable[[str], bool],
        extra_sensitive_boxes: list[list[int] | None] | None = None,
    ) -> tuple[bool, ImagePayload | None, list[OCRTextBox], int, str]:
        """Run OCR on screenshot, locate sensitive text boxes, mask + re-run OCR + leakage gate.

        Returns (ok, masked_payload_or_none, clean_ocr_boxes, masked_count, reason_code).
        Fail-closed if any sensitive box lacks valid coordinates or post-mask OCR still finds PII.
        """
        try:
            img_np = self.decode_image(payload)
        except (ValueError, OSError):
            return False, None, [], 0, "SCREENSHOT_DECODE_FAILED"

        img_h, img_w = img_np.shape[:2]
        declared_w = payload.width if payload.width > 0 else img_w
        declared_h = payload.height if payload.height > 0 else img_h
        inv_scale_x = declared_w / float(img_w) if img_w > 0 else 1.0
        inv_scale_y = declared_h / float(img_h) if img_h > 0 else 1.0

        try:
            ocr_boxes = self.extract_ocr(img_np)
        except (RuntimeError, ValueError, OSError):
            return False, None, [], 0, "OCR_INSPECTION_FAILED"

        boxes_to_mask: list[list[int] | None] = list(extra_sensitive_boxes or [])
        for item in ocr_boxes:
            if has_secret_fn(item.text):
                if not item.box or len(item.box) != 4 or item.box[2] <= 0 or item.box[3] <= 0:
                    return False, None, [], 0, "OCR_SECRET_MISSING_COORDS"
                # Convert bitmap pixel coords to declared viewport space for mask_and_verify
                bx, by, bw, bh = item.box
                pad = 2
                vx = max(0, int((bx - pad) * inv_scale_x))
                vy = max(0, int((by - pad) * inv_scale_y))
                vw = max(1, int((bw + 2 * pad) * inv_scale_x + 0.999))
                vh = max(1, int((bh + 2 * pad) * inv_scale_y + 0.999))
                boxes_to_mask.append([vx, vy, vw, vh])

        if not boxes_to_mask:
            return True, payload, ocr_boxes, 0, "NO_PII_DETECTED"

        ok, masked_payload, code = self.mask_and_verify(payload, boxes_to_mask, has_secret_fn)
        if not ok or masked_payload is None:
            return False, None, [], len(boxes_to_mask), code

        try:
            redecoded_np = self.decode_image(masked_payload)
            post_ocr_boxes = self.extract_ocr(redecoded_np)
        except (RuntimeError, ValueError, OSError):
            return False, None, [], len(boxes_to_mask), "POST_MASK_VERIFICATION_FAILED"

        for item in post_ocr_boxes:
            if has_secret_fn(item.text):
                return False, None, [], len(boxes_to_mask), "POST_MASK_OCR_SECRET_REMAINS"

        return True, masked_payload, post_ocr_boxes, len(boxes_to_mask), "MASK_VERIFIED"
