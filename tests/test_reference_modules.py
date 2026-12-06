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
