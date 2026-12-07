# VisionAgent — Model and Data Specification

## 1. Vision Model
Implemented local UI detector (`UIDetector` in `src/visionagent/perception/detector.py`):
- YOLOv8n (`models/yolov8n_ui.pt` via Ultralytics, and ONNXRuntime inference hook for `.onnx` models) with letterbox preprocessing and `cv2.dnn.NMSBoxes` non-max suppression.
- Fused with OpenCV morphological/contour region proposals + NMS for deterministic local UI box extraction across dynamically rendered and `<canvas>` elements.

## 2. OCR
Implemented local OCR (`VisualPerceiver` in `src/visionagent/perception/ocr.py` and `ScreenshotPrivacyProcessor` in `backend/src/visionagent_api/privacy/screenshot_privacy.py`):
- **Active default**: RapidOCR (`rapidocr-onnxruntime`, ONNXRuntime PP-OCRv3 detection + recognition models) for offline CPU inference.
- **Pluggable interface**: Supports `easyocr` backend selection (`ocr_backend="easyocr"`) when EasyOCR weights/package are installed, alongside `rapidocr` and `auto`.

## 3. PII Detection
MVP uses:
- email regex
- Indian phone detection
- Aadhaar + Verhoeff validation
- PAN format
- card + Luhn validation
- IFSC
- PIN code
- DOB
- password/context detection
- label/context signals
- local DOM sensitivity hints

Optional later:
- NER for free-text names/addresses
- face detector
- multilingual OCR

## 4. Reasoning Model
Use a pluggable Reasoner interface:
- hosted LLM/VLM for normal reasoning
- RuleReasoner as offline fallback

The model must output structured actions rather than arbitrary browser commands.

## 5. Dataset
Initial target:
- 500–1,000 diverse screenshots

Testbed:
- job application
- login
- checkout
- noisy content page

Variation:
- viewport
- zoom
- layout
- theme
- fonts
- labels
- element size
- PII types

Split by site template to test generalization to unseen layouts.

## 6. Data Contracts
Core contracts:
- Element
- PIIFinding
- SanitizedContext
- Action
- StepResult
- TabState
- Conversation
- AgentTask
