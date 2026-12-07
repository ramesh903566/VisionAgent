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
        """Ground OCR regions onto DOM elements and promote/label visual UI targets."""
        fused_elements: list[SanitizedElement] = [el.model_copy() for el in dom_elements]
        by_id = {el.id: el for el in fused_elements}

        # Promote unmatched visual UI boxes first so screenshot-only mode can label & ground OCR onto them
        if ui_boxes:
            next_id = (max(by_id.keys()) + 1) if by_id else 1
            for det in ui_boxes:
                overlaps_existing = any(
                    el.bounds and calculate_iou(det.box, el.bounds) >= 0.3 for el in fused_elements
                )
                if not overlaps_existing and len(fused_elements) < 500:
                    new_el = SanitizedElement(
                        id=next_id,
                        type=det.element_type,
                        label=None,
                        value=None,
                        bounds=det.box,
                    )
                    fused_elements.append(new_el)
                    by_id[next_id] = new_el
                    next_id += 1

        grounded_ocr = self.perceiver.ground_regions_to_dom(list(ocr_regions), fused_elements)

        # Enrich unlabelled elements (DOM or promoted visual boxes) with grounded OCR text
        for region in grounded_ocr:
            if region.mapped_element_id is not None and region.mapped_element_id in by_id:
                elem = by_id[region.mapped_element_id]
                if not elem.label and region.text:
                    elem.label = region.text[:256]

        # If an OCR region was not mapped onto any element (e.g. canvas/borderless visual button),
        # promote compact OCR controls as clickable visual targets.
        next_id = (max(by_id.keys()) + 1) if by_id else 1
        for region in grounded_ocr:
            if (
                region.mapped_element_id is None
                and region.text
                and len(region.text.strip()) <= 48
                and region.box
                and len(region.box) == 4
                and region.box[2] >= 20
                and region.box[3] >= 12
                and len(fused_elements) < 500
            ):
                el_type = (
                    region.region_type if region.region_type in {"button", "input"} else "button"
                )
                new_el = SanitizedElement(
                    id=next_id,
                    type=el_type,
                    label=region.text.strip()[:256],
                    value=None,
                    bounds=list(region.box),
                )
                fused_elements.append(new_el)
                by_id[next_id] = new_el
                region.mapped_element_id = next_id
                next_id += 1

        return fused_elements, grounded_ocr
