"""VisionAgent local visual perception, OCR, and multimodal fusion."""

from visionagent.perception.detector import DetectedUIBox, UIDetector
from visionagent.perception.fusion import PerceptionFusion
from visionagent.perception.ocr import VisualPerceiver, calculate_iou, calculate_overlap_ratio

__all__ = [
    "DetectedUIBox",
    "PerceptionFusion",
    "UIDetector",
    "VisualPerceiver",
    "calculate_iou",
    "calculate_overlap_ratio",
]
