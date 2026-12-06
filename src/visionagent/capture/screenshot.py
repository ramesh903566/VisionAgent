"""Screenshot processing, validation, and privacy redaction helpers."""

import base64
import io
import logging

import numpy as np
from PIL import Image
from visionagent_api.schemas.reasoning import ImagePayload

logger = logging.getLogger("visionagent.capture.screenshot")


class ScreenshotProcessor:
    """Utilities for validating, decoding, resizing, and redacting browser screenshots."""

    @staticmethod
    def decode_to_numpy(payload: ImagePayload) -> np.ndarray:
        """Decode an ImagePayload base64 string into a RGB numpy array."""
        raw_bytes = base64.b64decode(payload.data_base64)
        image = Image.open(io.BytesIO(raw_bytes)).convert("RGB")
        return np.array(image)

    @staticmethod
    def encode_to_base64(
        img_np: np.ndarray, mime_type: str = "image/jpeg", quality: int = 80
    ) -> str:
        """Encode a numpy RGB image array into a base64 string."""
        image = Image.fromarray(img_np)
        buf = io.BytesIO()
        fmt = "JPEG" if "jpeg" in mime_type or "jpg" in mime_type else "PNG"
        if fmt == "JPEG":
            image.save(buf, format=fmt, quality=quality, optimize=True)
        else:
            image.save(buf, format=fmt, optimize=True)
        return base64.b64encode(buf.getvalue()).decode("utf-8")

    @staticmethod
    def mask_regions(img_np: np.ndarray, boxes: list[list[int]]) -> np.ndarray:
        """Draw solid black boxes over sensitive coordinates [x, y, width, height]."""
        masked = img_np.copy()
        height, width = masked.shape[:2]
        for box in boxes:
            if len(box) != 4:
                continue
            x, y, bw, bh = box
            x1 = max(0, min(width, x))
            y1 = max(0, min(height, y))
            x2 = max(0, min(width, x + bw))
            y2 = max(0, min(height, y + bh))
            masked[y1:y2, x1:x2] = 0
        return masked
