"""On-device redaction, screenshot PII masking, leakage gate, and local token vault."""

from __future__ import annotations

import re
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import ClassVar

import numpy as np
from visionagent_api.schemas.context import SanitizedElement
from visionagent_api.schemas.reasoning import OCRRegion

from visionagent.boundary.sanitizer import IndependentLeakScanner
from visionagent.privacy.pii_detector import PIIDetector

_SENSITIVE_FIELD_KEYWORDS = (
    "password",
    "passwd",
    "passphrase",
    "otp",
    "cvv",
    "cvc",
    "pin",
    "secret",
    "api key",
    "apikey",
    "token",
    "card",
    "aadhaar",
    "pan",
    "ssn",
)


@dataclass
class ScreenshotRedactionResult:
    """Result of local screenshot PII detection, masking, OCR re-check, and leakage gate."""

    passed: bool
    redacted_image: np.ndarray | None
    masked_boxes: list[list[int]] = field(default_factory=list)
    redacted_ocr_regions: list[OCRRegion] = field(default_factory=list)
    post_mask_ocr_regions: list[OCRRegion] = field(default_factory=list)
    pii_count: int = 0
    reason: str = "MASK_VERIFIED"


class TokenVault:
    """Local-only in-memory storage mapping symbolic tokens to raw values."""

    _instance: ClassVar[TokenVault | None] = None

    def __init__(self) -> None:
        self.vault: dict[str, str] = {}
        self.reverse_vault: dict[str, str] = {}
        self.counters: dict[str, int] = {
            "EMAIL": 0,
            "PHONE": 0,
            "CARD": 0,
            "ID": 0,
            "SECRET": 0,
            "VALUE": 0,
        }

    @classmethod
    def get_instance(cls) -> TokenVault:
        if cls._instance is None:
            cls._instance = cls()
        return cls._instance

    def tokenize(self, category: str, raw_value: str) -> str:
        trimmed = raw_value.strip()
        if trimmed in self.reverse_vault:
            return self.reverse_vault[trimmed]

        self.counters[category] = self.counters.get(category, 0) + 1
        token = f"[{category}_{self.counters[category]}]"
        self.vault[token] = trimmed
        self.reverse_vault[trimmed] = token
        return token

    def resolve(self, token: str) -> str | None:
        return self.vault.get(token)

    def clear(self) -> None:
        self.vault.clear()
        self.reverse_vault.clear()
        self.counters = {k: 0 for k in self.counters}


class LocalRedactor:
    """Performs deterministic local redaction of PII before transmission."""

    @classmethod
    def redact(cls, text: str) -> tuple[str, int]:
        """Redact sensitive PII and return (redacted_text, tokens_count)."""
        if not text:
            return text, 0

        vault = TokenVault.get_instance()
        matches = PIIDetector.find_all(text)
        if not matches:
            return text, 0

        # Replace from end to start to preserve indices
        result = list(text)
        tokens_count = len(matches)
        for m in reversed(matches):
            token = vault.tokenize(m.pii_type, m.value)
            result[m.start : m.end] = list(token)

        return "".join(result), tokens_count

    @classmethod
    def sanitize_url(cls, raw_url: str) -> str:
        """Strip sensitive credentials from URL query parameters."""
        if not raw_url:
            return "https://example.com"
        sensitive_pattern = re.compile(
            r"([?&])(?:token|access_token|auth|api_key|password|passwd|secret|session|key)=[^&#]*",
            re.IGNORECASE,
        )
        cleaned = sensitive_pattern.sub(r"\1", raw_url)
        cleaned = re.sub(r"[?&]+$", "", cleaned)
        cleaned = cleaned.replace("?&", "?").replace("&&", "&")
        return cleaned


class ScreenshotRedactor:
    """Detects PII in OCR + UI elements, masks screenshot boxes, reruns OCR, and enforces leakage gate."""

    def __init__(
        self,
        ocr_extractor: Callable[[np.ndarray], list[OCRRegion]] | None = None,
        leak_scanner: IndependentLeakScanner | None = None,
    ) -> None:
        self._ocr_extractor = ocr_extractor
        self._leak_scanner = leak_scanner or IndependentLeakScanner()

    def _run_ocr(self, img_np: np.ndarray) -> list[OCRRegion]:
        if self._ocr_extractor is not None:
            return self._ocr_extractor(img_np)
        from visionagent.perception.ocr import VisualPerceiver

        return VisualPerceiver().extract_ocr_regions(img_np)

    @staticmethod
    def _is_sensitive_ocr_or_element_text(text: str) -> bool:
        if not text:
            return False
        if PIIDetector.find_all(text):
            return True
        lower = text.lower()
        # Catch inline OTP/PIN/secret text patterns in OCR
        return bool(
            re.search(
                r"\b(?:otp|pin|cvv|passcode|verification\s+code|secret)\s*(?:is|:|=|-)?\s*[a-z0-9]{4,}\b",
                lower,
            )
        )

    @staticmethod
    def _is_sensitive_element(elem: SanitizedElement) -> bool:
        if (elem.type or "").lower() == "password":
            return True
        combined = f"{elem.label or ''} {elem.value or ''}".lower()
        if "[protected_password]" in combined or "[secret_" in combined or "[card_" in combined:
            return True
        if any(kw in combined for kw in _SENSITIVE_FIELD_KEYWORDS) and elem.value:
            return True
        if elem.label and PIIDetector.find_all(elem.label):
            return True
        return bool(elem.value and PIIDetector.find_all(elem.value))

    @staticmethod
    def _mask_boxes(img_np: np.ndarray, boxes: list[list[int]]) -> np.ndarray:
        masked = img_np.copy()
        h, w = masked.shape[:2]
        for box in boxes:
            if len(box) != 4:
                continue
            x, y, bw, bh = box
            x1 = max(0, min(w, int(x)))
            y1 = max(0, min(h, int(y)))
            x2 = max(0, min(w, int(x + bw)))
            y2 = max(0, min(h, int(y + bh)))
            if x2 > x1 and y2 > y1:
                masked[y1:y2, x1:x2] = 0
        return masked

    @staticmethod
    def _verify_boxes_black(img_np: np.ndarray, boxes: list[list[int]]) -> bool:
        h, w = img_np.shape[:2]
        for box in boxes:
            if len(box) != 4 or box[2] <= 0 or box[3] <= 0:
                return False
            x1 = max(0, min(w, int(box[0])))
            y1 = max(0, min(h, int(box[1])))
            x2 = max(0, min(w, int(box[0] + box[2])))
            y2 = max(0, min(h, int(box[1] + box[3])))
            if x2 <= x1 or y2 <= y1:
                return False
            region = img_np[y1:y2, x1:x2]
            if region.size == 0 or float(region.mean()) > 10.0:
                return False
        return True

    def redact_and_verify(
        self,
        img_np: np.ndarray,
        ocr_regions: list[OCRRegion],
        elements: list[SanitizedElement] | None = None,
        *,
        max_passes: int = 2,
    ) -> ScreenshotRedactionResult:
        """Detect PII in OCR + elements, mask image, re-run OCR, and pass independent leakage gate."""
        if img_np is None or img_np.size == 0:
            return ScreenshotRedactionResult(
                passed=False, redacted_image=None, reason="EMPTY_IMAGE"
            )

        boxes_to_mask: list[list[int]] = []
        pii_count = 0
        clean_ocr: list[OCRRegion] = []

        for reg in ocr_regions:
            red_text, n_red = LocalRedactor.redact(reg.text)
            is_pii = n_red > 0 or self._is_sensitive_ocr_or_element_text(reg.text)
            if is_pii:
                pii_count += max(1, n_red)
                if not reg.box or len(reg.box) != 4 or reg.box[2] <= 0 or reg.box[3] <= 0:
                    return ScreenshotRedactionResult(
                        passed=False,
                        redacted_image=None,
                        pii_count=pii_count,
                        reason="OCR_SECRET_MISSING_COORDS",
                    )
                bx, by, bw, bh = reg.box
                boxes_to_mask.append([max(0, bx - 2), max(0, by - 2), bw + 4, bh + 4])
            clean_ocr.append(
                OCRRegion(
                    text=red_text if n_red > 0 else ("[PII_REDACTED]" if is_pii else reg.text),
                    box=reg.box,
                    confidence=reg.confidence,
                    region_type=reg.region_type,
                    mapped_element_id=reg.mapped_element_id,
                )
            )

        for elem in elements or []:
            if self._is_sensitive_element(elem):
                pii_count += 1
                if (
                    elem.bounds
                    and len(elem.bounds) == 4
                    and elem.bounds[2] > 0
                    and elem.bounds[3] > 0
                ):
                    boxes_to_mask.append(list(elem.bounds))
                else:
                    return ScreenshotRedactionResult(
                        passed=False,
                        redacted_image=None,
                        pii_count=pii_count,
                        reason="SENSITIVE_ELEMENT_MISSING_BOUNDS",
                    )

        current_img = img_np.copy()
        post_ocr: list[OCRRegion] = []
        all_masked_boxes = list(boxes_to_mask)

        for _attempt in range(max(1, max_passes)):
            if all_masked_boxes:
                current_img = self._mask_boxes(current_img, all_masked_boxes)
                if not self._verify_boxes_black(current_img, all_masked_boxes):
                    return ScreenshotRedactionResult(
                        passed=False,
                        redacted_image=None,
                        masked_boxes=all_masked_boxes,
                        pii_count=pii_count,
                        reason="MASK_PIXEL_VERIFICATION_FAILED",
                    )

            post_ocr = self._run_ocr(current_img)
            remaining_pii_boxes: list[list[int]] = []
            leak_found = False
            for item in post_ocr:
                findings = self._leak_scanner.scan_text(item.text, location="post_mask_ocr")
                if findings or self._is_sensitive_ocr_or_element_text(item.text):
                    leak_found = True
                    if item.box and len(item.box) == 4 and item.box[2] > 0 and item.box[3] > 0:
                        remaining_pii_boxes.append(
                            [
                                max(0, item.box[0] - 2),
                                max(0, item.box[1] - 2),
                                item.box[2] + 4,
                                item.box[3] + 4,
                            ]
                        )

            if not leak_found:
                # Also verify clean_ocr passes IndependentLeakScanner
                for reg in clean_ocr:
                    if self._leak_scanner.scan_text(reg.text, location="clean_ocr"):
                        return ScreenshotRedactionResult(
                            passed=False,
                            redacted_image=None,
                            masked_boxes=all_masked_boxes,
                            pii_count=pii_count,
                            reason="CLEAN_OCR_LEAKAGE_GATE_FAILED",
                        )
                return ScreenshotRedactionResult(
                    passed=True,
                    redacted_image=current_img,
                    masked_boxes=all_masked_boxes,
                    redacted_ocr_regions=clean_ocr,
                    post_mask_ocr_regions=post_ocr,
                    pii_count=pii_count,
                    reason="MASK_VERIFIED" if all_masked_boxes else "NO_PII_DETECTED",
                )

            if not remaining_pii_boxes:
                return ScreenshotRedactionResult(
                    passed=False,
                    redacted_image=None,
                    masked_boxes=all_masked_boxes,
                    post_mask_ocr_regions=post_ocr,
                    pii_count=pii_count,
                    reason="POST_MASK_OCR_SECRET_REMAINS",
                )
            all_masked_boxes.extend(remaining_pii_boxes)

        return ScreenshotRedactionResult(
            passed=False,
            redacted_image=None,
            masked_boxes=all_masked_boxes,
            post_mask_ocr_regions=post_ocr,
            pii_count=pii_count,
            reason="LEAKAGE_GATE_FAILED_MAX_PASSES",
        )


def redact_elements(elements: list[SanitizedElement]) -> tuple[list[SanitizedElement], int]:
    """Redact PII/secrets in SanitizedElement labels and values locally."""
    total = 0
    out: list[SanitizedElement] = []
    for el in elements:
        lbl = el.label
        val = el.value
        if lbl:
            lbl, n_l = LocalRedactor.redact(lbl)
            total += n_l
        if val:
            lbl_lower = (el.label or "").lower()
            if (el.type or "").lower() == "password" or any(
                kw in lbl_lower for kw in ("password", "passwd", "cvv", "pin", "otp")
            ):
                if not val.startswith("["):
                    val = "[PROTECTED_PASSWORD]"
                    total += 1
            else:
                val, n_v = LocalRedactor.redact(val)
                total += n_v
        out.append(el.model_copy(update={"label": lbl, "value": val}))
    return out, total
