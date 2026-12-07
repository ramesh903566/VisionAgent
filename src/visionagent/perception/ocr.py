"""Local visual perception and OCR extraction engine using RapidOCR and OpenCV."""

import base64
import io
import logging
from typing import Any

import numpy as np
from PIL import Image
from visionagent_api.schemas.context import SanitizedElement
from visionagent_api.schemas.reasoning import OCRRegion

logger = logging.getLogger("visionagent.perception.ocr")


def calculate_iou(box1: list[int], box2: list[int]) -> float:
    """Compute Intersection-over-Union (IoU) between two bounding boxes [x, y, w, h]."""
    x1, y1, w1, h1 = box1
    x2, y2, w2, h2 = box2

    xi1 = max(x1, x2)
    yi1 = max(y1, y2)
    xi2 = min(x1 + w1, x2 + w2)
    yi2 = min(y1 + h1, y2 + h2)

    inter_w = max(0, xi2 - xi1)
    inter_h = max(0, yi2 - yi1)
    inter_area = inter_w * inter_h

    area1 = max(0, w1) * max(0, h1)
    area2 = max(0, w2) * max(0, h2)
    union_area = area1 + area2 - inter_area

    if union_area <= 0:
        return 0.0
    return inter_area / union_area


def calculate_overlap_ratio(inner: list[int], outer: list[int]) -> float:
    """Calculate what fraction of `inner` [x, y, w, h] is covered by `outer` [x, y, w, h]."""
    x1, y1, w1, h1 = inner
    x2, y2, w2, h2 = outer

    xi1 = max(x1, x2)
    yi1 = max(y1, y2)
    xi2 = min(x1 + w1, x2 + w2)
    yi2 = min(y1 + h1, y2 + h2)

    inter_w = max(0, xi2 - xi1)
    inter_h = max(0, yi2 - yi1)
    inter_area = inter_w * inter_h

    inner_area = max(1, w1 * h1)
    return inter_area / inner_area


class VisualPerceiver:
    """Local visual perception pipeline extracting OCR text and grounding visual targets."""

    def __init__(self, ocr_engine: Any = None, *, ocr_backend: str = "auto"):
        self._ocr_engine = ocr_engine
        self.ocr_backend = ocr_backend
        self.active_ocr_backend: str = "none"

    def _get_engine(self) -> Any:
        if self._ocr_engine is not None:
            if self._ocr_engine is not False and self.active_ocr_backend == "none":
                self.active_ocr_backend = "custom"
            return self._ocr_engine

        if self.ocr_backend == "easyocr":
            try:
                import easyocr

                self._ocr_engine = easyocr.Reader(["en"], gpu=False, verbose=False)
                self.active_ocr_backend = "easyocr"
                return self._ocr_engine
            except (ImportError, RuntimeError, OSError) as exc:
                logger.warning("failed_to_initialize_easyocr", extra={"error": str(exc)})
                self._ocr_engine = False
                return self._ocr_engine

        try:
            from rapidocr_onnxruntime import RapidOCR

            self._ocr_engine = RapidOCR()
            self.active_ocr_backend = "rapidocr"
        except (ImportError, RuntimeError, OSError) as exc:
            logger.warning("failed_to_initialize_rapidocr", extra={"error": str(exc)})
            if self.ocr_backend == "auto":
                try:
                    import easyocr

                    self._ocr_engine = easyocr.Reader(["en"], gpu=False, verbose=False)
                    self.active_ocr_backend = "easyocr"
                except (ImportError, RuntimeError, OSError):
                    self._ocr_engine = False
            else:
                self._ocr_engine = False
        return self._ocr_engine

    def extract_ocr_regions(self, image_input: bytes | str | np.ndarray) -> list[OCRRegion]:
        """Extract text regions and bounding boxes from image bytes, base64 string, or numpy array.

        Returns a list of structured OCRRegion objects.
        """
        img_np: np.ndarray | None = None
        if isinstance(image_input, str):
            # Base64 string
            raw_bytes = base64.b64decode(image_input)
            pil_img = Image.open(io.BytesIO(raw_bytes)).convert("RGB")
            img_np = np.array(pil_img)
        elif isinstance(image_input, bytes):
            pil_img = Image.open(io.BytesIO(image_input)).convert("RGB")
            img_np = np.array(pil_img)
        elif isinstance(image_input, np.ndarray):
            img_np = image_input

        if img_np is None or img_np.size == 0:
            return []

        engine = self._get_engine()
        if not engine:
            logger.info("rapidocr_engine_unavailable_skipping_ocr")
            return []

        try:
            if self.active_ocr_backend == "easyocr" and hasattr(engine, "readtext"):
                results = engine.readtext(img_np)
            else:
                raw_out = engine(img_np)
                results = raw_out[0] if isinstance(raw_out, tuple) else raw_out
        except (RuntimeError, ValueError, OSError) as exc:
            logger.warning("ocr_execution_failed", extra={"error": str(exc)})
            return []

        if not results:
            return []

        ocr_regions: list[OCRRegion] = []
        for item in results:
            # RapidOCR returns: [ [ [x1,y1], [x2,y2], [x3,y3], [x4,y4] ], text, confidence ]
            dt_boxes, text, conf = item[0], str(item[1]).strip(), float(item[2])
            if not text or conf < 0.2:
                continue

            xs = [pt[0] for pt in dt_boxes]
            ys = [pt[1] for pt in dt_boxes]
            min_x, max_x = int(min(xs)), int(max(xs))
            min_y, max_y = int(min(ys)), int(max(ys))
            box = [min_x, min_y, max_x - min_x, max_y - min_y]

            # Determine region type
            region_type = "text"
            lower_text = text.lower()
            if any(
                k in lower_text
                for k in [
                    "submit",
                    "login",
                    "sign in",
                    "search",
                    "ok",
                    "cancel",
                    "apply",
                    "continue",
                ]
            ):
                region_type = "button"
            elif any(k in lower_text for k in ["search...", "enter", "type here"]):
                region_type = "input"

            ocr_regions.append(
                OCRRegion(
                    text=text,
                    box=box,
                    confidence=round(conf, 3),
                    region_type=region_type,
                    mapped_element_id=None,
                )
            )

        return ocr_regions

    def ground_regions_to_dom(
        self, ocr_regions: list[OCRRegion], elements: list[SanitizedElement]
    ) -> list[OCRRegion]:
        """Correlate visual OCR regions with existing interactive DOM elements.

        Matches based on geometric overlap (IoU or containment) and text/label similarity.
        """
        elements_with_bounds = [e for e in elements if e.bounds and len(e.bounds) == 4]
        if not elements_with_bounds:
            return ocr_regions

        for region in ocr_regions:
            best_id: int | None = None
            best_score = 0.0

            for elem in elements_with_bounds:
                elem_box = elem.bounds  # [x, y, w, h]
                assert elem_box is not None

                # Compute IoU and containment (prefer tightest bounding element over huge containers)
                iou = calculate_iou(region.box, elem_box)
                containment = calculate_overlap_ratio(region.box, elem_box)
                reg_area = max(1, region.box[2] * region.box[3])
                el_area = max(1, elem_box[2] * elem_box[3])
                size_penalty = 0.35 if el_area > reg_area * 12 else 0.0

                # Text similarity bonus
                text_match = bool(
                    elem.label
                    and (
                        region.text.lower() in elem.label.lower()
                        or elem.label.lower() in region.text.lower()
                    )
                )

                score = max(iou * 1.5, containment * 0.55 + iou) - size_penalty
                if text_match:
                    score += 0.4

                if score > best_score and score >= 0.25:
                    best_score = score
                    best_id = elem.id

            if best_id is not None:
                region.mapped_element_id = best_id

        return ocr_regions

    def mask_sensitive_regions(
        self, img_np: np.ndarray, sensitive_bounds: list[list[int]]
    ) -> np.ndarray:
        """Apply solid black visual masks over sensitive bounding boxes."""
        masked = img_np.copy()
        h, w = masked.shape[:2]
        for box in sensitive_bounds:
            if len(box) != 4:
                continue
            x, y, bw, bh = box
            x1 = max(0, min(w, x))
            y1 = max(0, min(h, y))
            x2 = max(0, min(w, x + bw))
            y2 = max(0, min(h, y + bh))
            masked[y1:y2, x1:x2] = 0
        return masked

    def perceive_screenshot(
        self,
        image_input: bytes | str | np.ndarray,
        *,
        detector: Any = None,
        dom_elements: list[SanitizedElement] | None = None,
    ) -> tuple[list[SanitizedElement], list[OCRRegion], list[Any]]:
        """Run screenshot-first local perception: UI detection + OCR + visual/DOM fusion."""
        from visionagent.perception.detector import UIDetector
        from visionagent.perception.fusion import PerceptionFusion

        img_np: np.ndarray | None = None
        if isinstance(image_input, str):
            raw_bytes = base64.b64decode(image_input)
            img_np = np.array(Image.open(io.BytesIO(raw_bytes)).convert("RGB"))
        elif isinstance(image_input, bytes):
            img_np = np.array(Image.open(io.BytesIO(image_input)).convert("RGB"))
        elif isinstance(image_input, np.ndarray):
            img_np = image_input

        if img_np is None or img_np.size == 0:
            return list(dom_elements or []), [], []

        ui_detector = detector or UIDetector()
        ui_boxes = ui_detector.detect(img_np)
        ocr_regions = self.extract_ocr_regions(img_np)
        fused_elements, grounded_ocr = PerceptionFusion(self).fuse(
            dom_elements or [], ocr_regions, ui_boxes
        )
        return fused_elements, grounded_ocr, ui_boxes
