"""Unit tests for Python reference modules under src/visionagent/."""

import ast
from pathlib import Path
from unittest.mock import MagicMock

import numpy as np
import pytest
from visionagent_api.errors import ActionValidationError
from visionagent_api.schemas.actions import ActionKind, ActionProposal
from visionagent_api.schemas.context import SanitizedContext, SanitizedElement
from visionagent_api.schemas.reasoning import OCRRegion

from visionagent.action import (
    LocalActionValidator,
    PlaywrightActionExecutor,
    PythonActionVerifier,
)
from visionagent.boundary import ContextSanitizer, IndependentLeakScanner
from visionagent.cli import main as cli_main
from visionagent.perception import PerceptionFusion, UIDetector, VisualPerceiver
from visionagent.privacy import PrivacyPolicyEngine
from visionagent.reasoning import LLMReasoner, RuleReasonerFallback


def test_boundary_leak_scanner_is_independent_of_pii_detector():
    """Architectural invariant (PRIVACY_SPEC.md §8): boundary sanitizer must not import privacy PII detector."""
    sanitizer_path = Path("src/visionagent/boundary/sanitizer.py")
    tree = ast.parse(sanitizer_path.read_text(encoding="utf-8"))
    imported_modules: list[str] = []
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom) and node.module:
            imported_modules.append(node.module)
        elif isinstance(node, ast.Import):
            imported_modules.extend(alias.name for alias in node.names)

    assert not any("visionagent.privacy" in mod for mod in imported_modules)


def test_privacy_policy_engine_defaults_and_fail_closed():
    policy = PrivacyPolicyEngine()
    assert policy.evaluate("email").action == "placeholder"
    assert policy.evaluate("password").must_mask_screenshot is True
    unknown = policy.evaluate("custom_biometric")
    assert unknown.action == "redact"
    assert unknown.must_mask_screenshot is True


def test_independent_leak_scanner_blocks_raw_email_and_known_secrets():
    scanner = IndependentLeakScanner(known_sensitive_values=["TopSecretToken99"])
    sanitizer = ContextSanitizer(scanner)

    clean_ctx = SanitizedContext(
        page_title="Portal",
        url_sanitized="https://example.com/form",
        elements=[SanitizedElement(id=1, type="input", label="Email", value="[EMAIL_1]")],
    )
    assert sanitizer.verify_and_build(clean_ctx, "Submit email [EMAIL_1]").passed is True

    leaked_ctx = SanitizedContext(
        page_title="Portal",
        url_sanitized="https://example.com/form",
        elements=[SanitizedElement(id=1, type="input", label="Email", value="alice@corp.com")],
    )
    res_email = sanitizer.verify_and_build(leaked_ctx, "Submit email")
    assert res_email.passed is False
    assert any(f.category == "EMAIL" for f in res_email.findings)

    res_known = sanitizer.verify_and_build(clean_ctx, "Use TopSecretToken99")
    assert res_known.passed is False
    assert any(f.category == "KNOWN_PROFILE_SECRET" for f in res_known.findings)


def test_ui_detector_and_perception_fusion():
    img = np.full((240, 320, 3), 255, dtype=np.uint8)
    # Draw dark rectangular button candidate
    img[60:100, 40:180] = 20

    detector = UIDetector(min_area=100)
    boxes = detector.detect(img)
    assert len(boxes) >= 1

    dom_elems = [
        SanitizedElement(id=1, type="button", label=None, bounds=[40, 60, 140, 40]),
    ]
    ocr_regions = [
        OCRRegion(text="Submit", box=[50, 65, 90, 25], confidence=0.95, region_type="button"),
    ]
    fusion = PerceptionFusion(perceiver=VisualPerceiver(ocr_engine=False))
    fused, grounded_ocr = fusion.fuse(dom_elems, ocr_regions, boxes)
    assert grounded_ocr[0].mapped_element_id == 1
    assert fused[0].label == "Submit"


@pytest.mark.asyncio
async def test_reasoning_wrappers_work_with_rule_provider():
    ctx = SanitizedContext(
        page_title="Form",
        url_sanitized="https://example.com",
        elements=[SanitizedElement(id=1, type="button", label="Submit")],
    )
    fallback = RuleReasonerFallback()
    assert await fallback.check_health() is True

    llm = LLMReasoner()
    from visionagent_api.schemas.reasoning import ReasoningRequest

    req = ReasoningRequest(
        conversation_id="e2a4a350-13b3-4f8e-8a21-93c6f8b501d2",
        task_id="9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
        target_tab_id="tab-1",
        task="Click Submit",
        context=ctx,
    )
    prop = await llm.reason(req)
    assert prop.action == ActionKind.CLICK
    assert prop.element_id == 1


def test_action_validator_executor_and_verifier():
    validator = LocalActionValidator()
    ctx_before = SanitizedContext(
        page_title="Checkout",
        url_sanitized="https://shop.example.com/cart",
        elements=[
            SanitizedElement(
                id=1, type="input", label="Coupon", value="", bounds=[10, 10, 120, 30]
            ),
            SanitizedElement(id=2, type="button", label="Delete Order", bounds=[10, 60, 100, 30]),
        ],
    )
    type_prop = ActionProposal(
        action=ActionKind.TYPE,
        element_id=1,
        value_ref="profile.coupon",
        confidence=0.9,
        reason="Apply coupon",
    )

    with pytest.raises(ActionValidationError, match="does not exist in local profile store"):
        validator.validate(type_prop, ctx_before, profile_store={})

    mock_page = MagicMock()
    executor = PlaywrightActionExecutor(validator=validator)
    res_type = executor.execute(
        mock_page, type_prop, ctx_before, profile_store={"profile.coupon": "SAVE10"}
    )
    assert res_type.success is True
    mock_page.keyboard.type.assert_called_once_with("SAVE10")

    del_prop = ActionProposal(
        action=ActionKind.CLICK,
        element_id=2,
        confidence=0.9,
        reason="Delete order permanently",
    )
    res_del = executor.execute(mock_page, del_prop, ctx_before, user_confirmed=False)
    assert res_del.status == "AWAITING_CONFIRMATION"

    ctx_after = SanitizedContext(
        page_title="Checkout",
        url_sanitized="https://shop.example.com/cart",
        elements=[
            SanitizedElement(
                id=1, type="input", label="Coupon", value="SAVE10", bounds=[10, 10, 120, 30]
            ),
            SanitizedElement(id=2, type="button", label="Delete Order", bounds=[10, 60, 100, 30]),
        ],
    )
    verifier = PythonActionVerifier()
    report = verifier.verify(type_prop, ctx_before, ctx_after)
    assert report.is_verified is True

    noop_report = verifier.verify(del_prop, ctx_before, ctx_before)
    assert noop_report.is_verified is False
    assert noop_report.retry_eligible is False


def test_cli_health_and_dry_run():
    assert cli_main(["health", "--reasoner", "rule"]) == 0
    assert (
        cli_main(
            [
                "run",
                "--task",
                "Click Submit Application",
                "--url",
                "https://example.com/apply",
                "--dry-run",
            ]
        )
        == 0
    )
    # Leak scanner blocks unredacted email via CLI
    assert (
        cli_main(
            [
                "run",
                "--task",
                "Email user@corp.com now",
                "--url",
                "https://example.com/apply",
                "--dry-run",
            ]
        )
        == 2
    )


def test_ui_detector_onnx_session_inference_and_nms():
    """Verify UIDetector executes ONNXRuntime letterbox inference, decoding, and NMS."""

    class FakeInput:
        name = "images"
        shape = (1, 3, 640, 640)

    class FakeOnnxSession:
        def __init__(self) -> None:
            self.called = False

        def get_inputs(self):
            return [FakeInput()]

        def run(self, _outputs, feed):
            self.called = True
            tensor = feed["images"]
            assert tensor.shape == (1, 3, 640, 640)
            # YOLOv8 format: (1, 4 + 6, 3) -> two overlapping button boxes + one input box
            out = np.zeros((1, 10, 3), dtype=np.float32)
            # Det 0: button at center (200, 100), 120x40, conf 0.92
            out[0, 0:4, 0] = [200.0, 100.0, 120.0, 40.0]
            out[0, 4, 0] = 0.92
            # Det 1: overlapping duplicate button, lower conf 0.70 (should be suppressed by NMS)
            out[0, 0:4, 1] = [204.0, 102.0, 118.0, 40.0]
            out[0, 4, 1] = 0.70
            # Det 2: input at center (300, 260), 220x40, class 1 conf 0.88
            out[0, 0:4, 2] = [300.0, 260.0, 220.0, 40.0]
            out[0, 5, 2] = 0.88
            return [out]

    fake_sess = FakeOnnxSession()
    detector = UIDetector(onnx_session=fake_sess, enable_contour_fallback=False)
    img = np.full((640, 640, 3), 255, dtype=np.uint8)
    boxes = detector.detect(img)

    assert fake_sess.called is True
    assert detector.backend_used == "onnx"
    assert len(boxes) == 2
    assert boxes[0].element_type == "button"
    assert boxes[1].element_type == "input"


def test_screenshot_redactor_and_leakage_gate():
    """Verify ScreenshotRedactor masks PII boxes, re-runs OCR, and blocks residual leaks."""
    from visionagent.privacy.redaction import ScreenshotRedactor, TokenVault

    TokenVault.get_instance().clear()
    img = np.full((200, 400, 3), 255, dtype=np.uint8)
    ocr_before = [
        OCRRegion(text="Compose", box=[20, 20, 90, 30], confidence=0.98, region_type="button"),
        OCRRegion(
            text="Email alice@corp.com",
            box=[40, 90, 200, 30],
            confidence=0.97,
            region_type="text",
        ),
    ]

    def fake_post_ocr(arr: np.ndarray) -> list[OCRRegion]:
        if arr[95:115, 45:230].mean() < 10.0:
            return [OCRRegion(text="Compose", box=[20, 20, 90, 30], confidence=0.98)]
        return ocr_before

    redactor = ScreenshotRedactor(ocr_extractor=fake_post_ocr)
    res = redactor.redact_and_verify(img, ocr_before)
    assert res.passed is True
    assert res.reason == "MASK_VERIFIED"
    assert res.redacted_image is not None
    assert np.all(res.redacted_image[95:115, 45:230] == 0)
    assert any("[EMAIL_1]" in r.text for r in res.redacted_ocr_regions)

    # Verify fail-closed when post-mask OCR still exposes raw PII
    leaky_redactor = ScreenshotRedactor(ocr_extractor=lambda _arr: ocr_before)
    res_fail = leaky_redactor.redact_and_verify(img, ocr_before)
    assert res_fail.passed is False
    assert res_fail.redacted_image is None


def test_python_action_verifier_detects_screenshot_and_ocr_changes():
    """Verify PythonActionVerifier detects visual screen changes and new OCR labels."""
    verifier = PythonActionVerifier()
    pre_ctx = SanitizedContext(
        page_title="Inbox",
        url_sanitized="https://mail.example.com",
        elements=[SanitizedElement(id=1, type="button", label="Compose", bounds=[10, 10, 80, 30])],
    )
    prop = ActionProposal(
        action=ActionKind.CLICK, element_id=1, confidence=0.9, reason="Click Compose"
    )

    pre_img = np.full((100, 100, 3), 255, dtype=np.uint8)
    post_img = pre_img.copy()
    post_img[20:70, 20:70] = 30  # Visual modal opened

    rep = verifier.verify(
        prop,
        pre_ctx,
        pre_ctx,
        pre_image=pre_img,
        post_image=post_img,
        pre_ocr=[OCRRegion(text="Compose", box=[10, 10, 80, 30], confidence=0.95)],
        post_ocr=[
            OCRRegion(text="Compose", box=[10, 10, 80, 30], confidence=0.95),
            OCRRegion(text="New Message", box=[20, 20, 60, 20], confidence=0.95),
        ],
    )
    assert rep.is_verified is True
    assert rep.pixel_change_ratio > 0.1
    assert "New Message" in rep.new_ocr_texts
