"""Local multimodal perception fusion combining visual detections, OCR, and DOM signals."""

from __future__ import annotations

from visionagent_api.schemas.context import SanitizedElement
from visionagent_api.schemas.reasoning import OCRRegion

from visionagent.perception.detector import DetectedUIBox
from visionagent.perception.ocr import VisualPerceiver, calculate_iou


class PerceptionFusion:
    """Fuses screenshot OCR/UI detections with local DOM elements without leaking raw DOM."""

    def __init__(self, perceiver: VisualPerceiver | None = None) -> None:
        self.perceiver = perceiver or VisualPerceiver()

    def fuse(
        self,
        dom_elements: list[SanitizedElement],
        ocr_regions: list[OCRRegion],
        ui_boxes: list[DetectedUIBox] | None = None,
    ) -> tuple[list[SanitizedElement], list[OCRRegion]]:
        """Ground OCR regions onto DOM elements and enrich unlabelled icon targets visually."""
        grounded_ocr = self.perceiver.ground_regions_to_dom(list(ocr_regions), dom_elements)

        fused_elements: list[SanitizedElement] = [el.model_copy() for el in dom_elements]
        by_id = {el.id: el for el in fused_elements}

        # Enrich unlabelled DOM elements if a grounded OCR label matches
        for region in grounded_ocr:
            if region.mapped_element_id is not None and region.mapped_element_id in by_id:
                elem = by_id[region.mapped_element_id]
                if not elem.label and region.text:
                    elem.label = region.text[:256]

        # Optionally promote unmatched visual UI boxes as grounded generic targets
        if ui_boxes:
            next_id = (max(by_id.keys()) + 1) if by_id else 1
            for det in ui_boxes:
                overlaps_existing = any(
                    el.bounds and calculate_iou(det.box, el.bounds) >= 0.3 for el in fused_elements
                )
                if not overlaps_existing and len(fused_elements) < 500:
                    fused_elements.append(
                        SanitizedElement(
                            id=next_id,
                            type=det.element_type,
                            label=None,
                            value=None,
                            bounds=det.box,
                        )
                    )
                    next_id += 1

        return fused_elements, grounded_ocr
