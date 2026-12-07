"""On-device UI region detector for visual perception.

Supports:
1. Local YOLOv8n ONNXRuntime inference (with letterbox preprocessing & NMS).
2. Local Ultralytics YOLOv8n PyTorch inference when `.pt` weights are provided.
3. OpenCV morphological/contour analysis + NMS fallback/augmentation so local
   detection always runs deterministically without external calls.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any

import cv2
import numpy as np

DEFAULT_UI_CLASS_MAP: dict[int, str] = {
    0: "button",
    1: "input",
    2: "link",
    3: "checkbox",
    4: "select",
    5: "generic",
}

_REPO_MODELS_DIR = Path(__file__).resolve().parents[3] / "models"


@dataclass
class DetectedUIBox:
    """Visual UI element box extracted from a screenshot frame."""

    box: list[int]  # [x, y, width, height]
    element_type: str
    confidence: float


def _box_iou(a: list[int], b: list[int]) -> float:
    ax, ay, aw, ah = a
    bx, by, bw, bh = b
    ix1 = max(ax, bx)
    iy1 = max(ay, by)
    ix2 = min(ax + aw, bx + bw)
    iy2 = min(ay + ah, by + bh)
    iw = max(0, ix2 - ix1)
    ih = max(0, iy2 - iy1)
    inter = iw * ih
    union = max(1, aw * ah + bw * bh - inter)
    return inter / float(union)


def _apply_nms(
    detections: list[DetectedUIBox],
    conf_threshold: float,
    iou_threshold: float,
) -> list[DetectedUIBox]:
    if not detections:
        return []
    boxes = [d.box for d in detections]
    scores = [float(d.confidence) for d in detections]
    indices = cv2.dnn.NMSBoxes(boxes, scores, conf_threshold, iou_threshold)
    if len(indices) == 0:
        return []
    flat = indices.flatten().tolist() if hasattr(indices, "flatten") else [int(i) for i in indices]
    kept = [detections[i] for i in flat]
    kept.sort(key=lambda d: (d.box[1], d.box[0]))
    return kept


class UIDetector:
    """Lightweight on-device UI control & container detector (YOLOv8n ONNX + OpenCV NMS)."""

    def __init__(
        self,
        onnx_session: Any = None,
        min_area: int = 160,
        *,
        model_path: str | Path | None = None,
        conf_threshold: float = 0.25,
        iou_threshold: float = 0.45,
        class_names: dict[int, str] | None = None,
        enable_contour_fallback: bool = True,
    ) -> None:
        self.onnx_session = onnx_session
        self.yolo_model: Any = None
        self.min_area = min_area
        self.conf_threshold = conf_threshold
        self.iou_threshold = iou_threshold
        self.class_names = class_names or dict(DEFAULT_UI_CLASS_MAP)
        self.enable_contour_fallback = enable_contour_fallback
        self.backend_used: str = "onnx" if onnx_session is not None else "opencv"

        if self.onnx_session is None:
            resolved = self._resolve_default_model_path(model_path)
            if resolved is not None:
                self._load_model_file(resolved)

    @staticmethod
    def _resolve_default_model_path(model_path: str | Path | None) -> Path | None:
        if model_path is not None:
            p = Path(model_path)
            return p if p.exists() else None
        for candidate in (
            _REPO_MODELS_DIR / "yolov8n_ui.onnx",
            _REPO_MODELS_DIR / "yolov8n_ui.pt",
        ):
            if candidate.exists():
                return candidate
        return None

    def _load_model_file(self, path: Path) -> None:
        suffix = path.suffix.lower()
        if suffix == ".onnx":
            try:
                import onnxruntime as ort

                self.onnx_session = ort.InferenceSession(
                    str(path), providers=["CPUExecutionProvider"]
                )
                self.backend_used = "onnx"
            except (ImportError, OSError, RuntimeError):
                self.onnx_session = None
        elif suffix == ".pt":
            try:
                from ultralytics import YOLO

                self.yolo_model = YOLO(str(path))
                self.backend_used = "yolov8n_pt"
            except (ImportError, OSError, RuntimeError):
                self.yolo_model = None

    @staticmethod
    def _letterbox(image: np.ndarray, target_size: int = 640) -> tuple[np.ndarray, float, int, int]:
        img_h, img_w = image.shape[:2]
        scale = min(target_size / float(max(1, img_w)), target_size / float(max(1, img_h)))
        new_w = max(1, int(round(img_w * scale)))
        new_h = max(1, int(round(img_h * scale)))
        resized = cv2.resize(image, (new_w, new_h), interpolation=cv2.INTER_LINEAR)
        canvas = np.full((target_size, target_size, 3), 114, dtype=np.uint8)
        pad_x = (target_size - new_w) // 2
        pad_y = (target_size - new_h) // 2
        canvas[pad_y : pad_y + new_h, pad_x : pad_x + new_w] = resized
        return canvas, scale, pad_x, pad_y

    def _detect_onnx(self, image: np.ndarray) -> list[DetectedUIBox]:
        assert self.onnx_session is not None
        rgb = cv2.cvtColor(image, cv2.COLOR_GRAY2RGB) if image.ndim == 2 else image[:, :, :3]
        img_h, img_w = rgb.shape[:2]

        inputs = self.onnx_session.get_inputs()
        input_name = inputs[0].name
        input_shape = inputs[0].shape
        target_size = (
            int(input_shape[2])
            if len(input_shape) >= 4 and isinstance(input_shape[2], int) and input_shape[2] > 0
            else 640
        )

        padded, scale, pad_x, pad_y = self._letterbox(rgb, target_size=target_size)
        tensor = padded.astype(np.float32) / 255.0
        tensor = np.transpose(tensor, (2, 0, 1))[None, ...]  # NCHW

        outputs = self.onnx_session.run(None, {input_name: tensor})
        if not outputs:
            return []

        raw = np.asarray(outputs[0])
        if raw.ndim == 3:
            raw = raw[0]
        if raw.ndim != 2:
            return []

        # YOLOv8 ONNX output is typically (4 + num_classes, N); transpose to (N, 4 + num_classes)
        expected_cols = 4 + len(self.class_names)
        if raw.shape[0] == expected_cols and raw.shape[1] != expected_cols:
            preds = raw.T
        elif raw.shape[0] < raw.shape[1] and raw.shape[0] >= 5:
            preds = raw.T
        else:
            preds = raw

        if preds.shape[1] < 5:
            return []

        detections: list[DetectedUIBox] = []
        for row in preds:
            cx, cy, bw, bh = float(row[0]), float(row[1]), float(row[2]), float(row[3])
            class_scores = row[4:]
            cls_idx = int(np.argmax(class_scores))
            conf = float(class_scores[cls_idx])
            if conf < self.conf_threshold or bw <= 1 or bh <= 1:
                continue

            # Map back from letterbox coordinates to original image coordinates
            x1 = round(((cx - bw / 2.0) - pad_x) / scale)
            y1 = round(((cy - bh / 2.0) - pad_y) / scale)
            x2 = round(((cx + bw / 2.0) - pad_x) / scale)
            y2 = round(((cy + bh / 2.0) - pad_y) / scale)

            x1 = max(0, min(img_w - 1, x1))
            y1 = max(0, min(img_h - 1, y1))
            x2 = max(x1 + 1, min(img_w, x2))
            y2 = max(y1 + 1, min(img_h, y2))

            w = x2 - x1
            h = y2 - y1
            if w * h < self.min_area:
                continue

            elem_type = self.class_names.get(cls_idx, "generic")
            detections.append(
                DetectedUIBox(
                    box=[x1, y1, w, h],
                    element_type=elem_type,
                    confidence=round(min(1.0, conf), 3),
                )
            )

        return _apply_nms(detections, self.conf_threshold, self.iou_threshold)

    def _detect_yolo_pt(self, image: np.ndarray) -> list[DetectedUIBox]:
        assert self.yolo_model is not None
        rgb = cv2.cvtColor(image, cv2.COLOR_GRAY2RGB) if image.ndim == 2 else image[:, :, :3]
        results = self.yolo_model.predict(
            rgb,
            conf=self.conf_threshold,
            iou=self.iou_threshold,
            verbose=False,
        )
        detections: list[DetectedUIBox] = []
        for res in results:
            if res.boxes is None:
                continue
            xyxy = res.boxes.xyxy.cpu().numpy()
            confs = res.boxes.conf.cpu().numpy()
            clss = res.boxes.cls.cpu().numpy()
            names = getattr(res, "names", self.class_names) or self.class_names
            for box, conf, cls_id in zip(xyxy, confs, clss):
                x1, y1, x2, y2 = int(box[0]), int(box[1]), int(box[2]), int(box[3])
                w = max(1, x2 - x1)
                h = max(1, y2 - y1)
                if w * h < self.min_area:
                    continue
                raw_name = (
                    names.get(int(cls_id), "generic")
                    if isinstance(names, dict)
                    else self.class_names.get(int(cls_id), "generic")
                )
                detections.append(
                    DetectedUIBox(
                        box=[x1, y1, w, h],
                        element_type=str(raw_name),
                        confidence=round(float(conf), 3),
                    )
                )
        return _apply_nms(detections, self.conf_threshold, self.iou_threshold)

    def _detect_contours(self, image: np.ndarray) -> list[DetectedUIBox]:
        gray = cv2.cvtColor(image, cv2.COLOR_RGB2GRAY) if image.ndim == 3 else image
        edges = cv2.Canny(gray, 40, 140)
        kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (5, 3))
        dilated = cv2.dilate(edges, kernel, iterations=1)

        contours, _ = cv2.findContours(dilated, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)
        img_h, img_w = gray.shape[:2]
        img_area = max(1, img_h * img_w)

        detections: list[DetectedUIBox] = []
        for cnt in contours:
            x, y, w, h = cv2.boundingRect(cnt)
            area = w * h
            if area < self.min_area or area > img_area * 0.45:
                continue
            if w < 12 or h < 12:
                continue

            aspect = w / float(h)
            roi = gray[y : y + h, x : x + w]
            mean_luma = float(np.mean(roi)) if roi.size else 255.0
            elem_type = (
                "input"
                if (aspect >= 4.5 or (aspect >= 3.2 and mean_luma > 235.0)) and h <= 64
                else "button"
                if aspect >= 1.2
                else "generic"
            )
            conf = min(0.95, max(0.35, 0.5 + (area / float(img_area)) * 2.0))
            detections.append(
                DetectedUIBox(
                    box=[int(x), int(y), int(w), int(h)],
                    element_type=elem_type,
                    confidence=round(conf, 3),
                )
            )

        return _apply_nms(detections, 0.3, self.iou_threshold)

    def detect(self, image: np.ndarray, max_detections: int = 100) -> list[DetectedUIBox]:
        """Detect candidate interactive UI boxes [x, y, width, height] in an RGB screenshot."""
        if image is None or image.size == 0:
            return []

        model_detections: list[DetectedUIBox] = []
        if self.onnx_session is not None:
            self.backend_used = "onnx"
            model_detections = self._detect_onnx(image)
        elif self.yolo_model is not None:
            self.backend_used = "yolov8n_pt"
            model_detections = self._detect_yolo_pt(image)

        if model_detections:
            if self.enable_contour_fallback:
                contour_dets = self._detect_contours(image)
                merged = list(model_detections)
                for cd in contour_dets:
                    if not any(_box_iou(cd.box, md.box) >= 0.3 for md in merged):
                        merged.append(cd)
                merged.sort(key=lambda d: (d.box[1], d.box[0]))
                return merged[:max_detections]
            model_detections.sort(key=lambda d: (d.box[1], d.box[0]))
            return model_detections[:max_detections]

        if not self.enable_contour_fallback:
            return []

        contour_dets = self._detect_contours(image)
        contour_dets.sort(key=lambda d: (d.box[1], d.box[0]))
        return contour_dets[:max_detections]
