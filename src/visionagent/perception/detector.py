"""On-device UI region detector for visual perception.

Uses OpenCV morphological/contour analysis for deterministic local bounding-box
extraction without external calls, with optional ONNXRuntime session hook when
weights are configured locally.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

import cv2
import numpy as np


@dataclass
class DetectedUIBox:
    """Visual UI element box extracted from a screenshot frame."""

    box: list[int]  # [x, y, width, height]
    element_type: str
    confidence: float


class UIDetector:
    """Lightweight on-device UI control & container detector."""

    def __init__(self, onnx_session: Any = None, min_area: int = 160) -> None:
        self.onnx_session = onnx_session
        self.min_area = min_area

    def detect(self, image: np.ndarray, max_detections: int = 100) -> list[DetectedUIBox]:
        """Detect candidate interactive UI boxes [x, y, width, height] in an RGB screenshot."""
        if image is None or image.size == 0:
            return []

        gray = cv2.cvtColor(image, cv2.COLOR_RGB2GRAY) if image.ndim == 3 else image
        edges = cv2.Canny(gray, 40, 140)
        kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (5, 3))
        dilated = cv2.dilate(edges, kernel, iterations=1)

        contours, _ = cv2.findContours(dilated, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        img_h, img_w = gray.shape[:2]
        img_area = max(1, img_h * img_w)

        detections: list[DetectedUIBox] = []
        for cnt in contours:
            x, y, w, h = cv2.boundingRect(cnt)
            area = w * h
            if area < self.min_area or area > img_area * 0.85:
                continue
            if w < 12 or h < 12:
                continue

            aspect = w / float(h)
            elem_type = (
                "input" if aspect >= 3.2 and h <= 64 else "button" if aspect >= 1.2 else "generic"
            )
            conf = min(0.95, max(0.35, 0.5 + (area / float(img_area)) * 2.0))
            detections.append(
                DetectedUIBox(
                    box=[int(x), int(y), int(w), int(h)],
                    element_type=elem_type,
                    confidence=round(conf, 3),
                )
            )

        detections.sort(key=lambda d: (d.box[1], d.box[0]))
        return detections[:max_detections]
