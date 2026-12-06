"""End-to-end browser perception test running against real headless Chromium via Playwright.

Verifies that the DOMPerceiver runs inside a real browser layout engine, computes accurate
bounding boxes, filters invisible elements, protects password values, redacts PII, and handles
duplicate labels.
"""

import asyncio
import io
import json
import re
import uuid
from pathlib import Path

import httpx
import numpy as np
import pytest
from PIL import Image
from playwright.sync_api import sync_playwright
from visionagent_api.core.config import Settings
from visionagent_api.providers.gemini_provider import GeminiProvider
from visionagent_api.schemas.context import SanitizedContext, SanitizedElement
from visionagent_api.schemas.reasoning import ImagePayload, OCRRegion, ReasoningRequest
from visionagent_api.services.reasoning_service import ReasoningService

from visionagent.capture.screenshot import ScreenshotProcessor
from visionagent.perception.ocr import VisualPerceiver

CONTROLLED_HTML_FIXTURE = """
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>VisionAgent Controlled Testbed</title>
  <style>
    body { font-family: sans-serif; margin: 20px; }
    .card { border: 1px solid #ccc; padding: 16px; margin-bottom: 12px; }
    .hidden-box { display: none; }
  </style>
</head>
<body>
  <h1>Checkout and User Settings</h1>

  <!-- Navigation -->
  <nav>
    <a href="/dashboard" id="link-dashboard">Back to Dashboard</a>
  </nav>

  <!-- Search & Icon-only Control Section -->
  <div class="search-bar" style="margin-bottom: 12px; display: flex; gap: 8px;">
    <input type="text" id="inp-search" placeholder="Search catalog..." />
    <button type="button" id="btn-search">Search</button>
    <button type="button" id="btn-icon-filter" aria-label="Filter" title="Filter options">
      <svg width="16" height="16" viewBox="0 0 16 16"><path d="M1 2h14l-5 6v6l-4-2V8z"/></svg>
    </button>
  </div>

  <!-- Canvas-rendered Visual Graphic -->
  <canvas id="chart-canvas" width="200" height="60" style="border:1px solid #ddd; margin-bottom: 12px;"></canvas>
  <script>
    const cvs = document.getElementById('chart-canvas');
    if (cvs && cvs.getContext) {
      const ctx = cvs.getContext('2d');
      ctx.fillStyle = '#f0f0f0';
      ctx.fillRect(0, 0, 200, 60);
      ctx.fillStyle = '#333';
      ctx.font = '14px sans-serif';
      ctx.fillText('Canvas Metric 99%', 10, 35);
    }
  </script>

  <!-- User Form -->
  <form id="profile-form">
    <div class="card">
      <label for="inp-email">Personal Email</label>
      <input type="text" id="inp-email" value="alex.perceiver@company.com" />

      <label for="inp-phone">Support Contact</label>
      <input type="text" id="inp-phone" value="+91 9876543210" />

      <label for="inp-password">Account Password</label>
      <input type="password" id="inp-password" value="SuperSecretPassword999!" />
    </div>

    <!-- Duplicate Labels Test: Table with multiple Edit/Delete actions -->
    <table border="1">
      <thead>
        <tr><th>Item</th><th>Actions</th></tr>
      </thead>
      <tbody>
        <tr>
          <td>Item Alpha</td>
          <td>
            <button type="button" class="action-btn" data-id="1">Delete</button>
            <button type="button" class="action-btn" data-id="1">Edit</button>
          </td>
        </tr>
        <tr>
          <td>Item Beta</td>
          <td>
            <button type="button" class="action-btn" data-id="2">Delete</button>
            <button type="button" class="action-btn" data-id="2">Edit</button>
          </td>
        </tr>
      </tbody>
    </table>

    <!-- Disabled and Invisible Elements -->
    <div>
      <button type="button" id="btn-disabled" disabled>Disabled Action</button>
      <button type="button" id="btn-display-none" class="hidden-box">Invisible Display None</button>
      <button type="button" id="btn-hidden-attr" hidden>Invisible Hidden Attr</button>
      <button type="button" id="btn-aria-hidden" aria-hidden="true">Invisible Aria Hidden</button>
      <input type="hidden" name="csrf_token" value="hidden_csrf_secret_123" />
    </div>

    <div>
      <label for="sel-shipping">Shipping Method</label>
      <select id="sel-shipping">
        <option value="std">Standard Shipping</option>
        <option value="exp">Express Shipping</option>
      </select>
    </div>

    <div>
      <button type="submit" id="btn-submit">Submit Order</button>
    </div>
  </form>
</body>
</html>
"""


@pytest.fixture(scope="module")
def browser_instance():
    """Launch headless Chromium browser for verification."""
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        yield browser
        browser.close()


def test_real_chromium_dom_perception(browser_instance):
    """Test DOM perception and privacy sanitization inside real Chromium."""
    context = browser_instance.new_context(viewport={"width": 1280, "height": 800})
    page = context.new_page()

    # Load controlled HTML fixture
    page.set_content(CONTROLLED_HTML_FIXTURE)

    # Read bundled DOM perceiver
    dist_perceiver = Path("dist/assets/dom-perceiver.js")
    assert dist_perceiver.exists(), "Production bundle dist/assets/dom-perceiver.js must exist"

    perceiver_code = dist_perceiver.read_text(encoding="utf-8")

    # Strip export statement for inline evaluation and assign to window
    match = re.search(r"export\s*\{\s*([A-Za-z0-9_]+)\s+as\s+D", perceiver_code)
    if match:
        d_name = match.group(1)
        code = re.sub(
            r"export\s*\{[^}]+\};?", f"window.DOMPerceiver = {d_name}; null;", perceiver_code
        )
    else:
        code = perceiver_code
    page.evaluate(code)

    # Execute perception inside real browser window
    snapshot = page.evaluate(
        "window.DOMPerceiver.captureSnapshot(101, document, { maxElements: 50 })"
    )

    assert snapshot["title"] == "VisionAgent Controlled Testbed"
    assert snapshot["tabId"] == 101
    assert snapshot["generationId"] >= 1
    assert snapshot["snapshotId"].startswith("snap_")

    elements = snapshot["elements"]
    assert len(elements) > 0

    # 1. Verify Invisible and Hidden elements are completely excluded
    labels = [e["label"] for e in elements if e.get("label")]
    assert "Invisible Display None" not in labels
    assert "Invisible Hidden Attr" not in labels
    assert "Invisible Aria Hidden" not in labels
    assert not any(e["attributes"].get("domId") == "btn-display-none" for e in elements)
    assert not any(e["attributes"].get("domId") == "btn-hidden-attr" for e in elements)
    assert not any(e["attributes"].get("domId") == "btn-aria-hidden" for e in elements)

    # 2. Verify Password protection
    pwd_elem = next(e for e in elements if e["attributes"].get("domId") == "inp-password")
    assert pwd_elem["value"] == "[PROTECTED_PASSWORD]"
    assert "SuperSecretPassword999!" not in json.dumps(snapshot)

    # 3. Verify PII Redaction in input values
    email_elem = next(e for e in elements if e["attributes"].get("domId") == "inp-email")
    assert "[EMAIL_1]" in email_elem["value"]
    assert "alex.perceiver@company.com" not in email_elem["value"]

    phone_elem = next(e for e in elements if e["attributes"].get("domId") == "inp-phone")
    assert "[PHONE_1]" in phone_elem["value"]
    assert "9876543210" not in phone_elem["value"]

    # 4. Verify Duplicate Labels have unique IDs and distinct bounding boxes
    delete_buttons = [e for e in elements if e.get("label") == "Delete"]
    assert len(delete_buttons) == 2
    assert delete_buttons[0]["id"] != delete_buttons[1]["id"]
    # In real browser layout, vertical positions differ
    assert delete_buttons[0]["bbox"]["y"] != delete_buttons[1]["bbox"]["y"]
    assert delete_buttons[0]["bbox"]["width"] > 0
    assert delete_buttons[0]["bbox"]["height"] > 0

    # 5. Verify Disabled Element detection
    disabled_elem = next(e for e in elements if e["attributes"].get("domId") == "btn-disabled")
    assert disabled_elem["isEnabled"] is False

    # 6. Verify conversion to Backend SanitizedContext
    backend_payload = {
        "page_title": snapshot["title"],
        "url_sanitized": snapshot["urlSanitized"],
        "elements": [
            {
                "id": el["id"],
                "type": el["type"],
                "label": el["label"],
                "value": el["value"],
            }
            for el in elements
        ],
        "image_included": False,
    }
    validated_context = SanitizedContext.model_validate(backend_payload)
    assert validated_context.page_title == "VisionAgent Controlled Testbed"
    assert len(validated_context.elements) == len(elements)

    page.close()
    context.close()


def test_real_chromium_action_execution(browser_instance):
    """Test safe local browser action execution inside real Chromium layout engine."""
    context = browser_instance.new_context(viewport={"width": 1280, "height": 800})
    page = context.new_page()

    page.set_content(CONTROLLED_HTML_FIXTURE)

    dist_perceiver = Path("dist/assets/dom-perceiver.js")
    dist_executor = Path("dist/assets/action-executor.js")
    assert dist_perceiver.exists(), "dist/assets/dom-perceiver.js must exist"
    assert dist_executor.exists(), "dist/assets/action-executor.js must exist"

    perceiver_code = dist_perceiver.read_text(encoding="utf-8")
    executor_code = dist_executor.read_text(encoding="utf-8")

    # Inject DOMPerceiver and TokenVault
    match_d = re.search(r"export\s*\{([^}]+)\};?", perceiver_code)
    if match_d:
        items = [item.strip() for item in match_d.group(1).split(",")]
        exports = []
        for item in items:
            parts = [p.strip() for p in item.split(" as ")]
            orig = parts[0]
            exported = parts[1] if len(parts) > 1 else orig
            if exported in ("D", "DOMPerceiver"):
                exports.append(f"window.DOMPerceiver = {orig};")
            elif exported in ("T", "TokenVault"):
                exports.append(f"window.TokenVault = {orig};")
        code_p = re.sub(
            r"export\s*\{[^}]+\};?",
            " ".join(exports) + " null;",
            perceiver_code,
        )
    else:
        code_p = perceiver_code
    page.evaluate(code_p)

    # Inject ActionExecutor
    import_match = re.search(r"import\s*\{([^}]+)\}\s*from", executor_code)
    replacements = []
    if import_match:
        items = [item.strip() for item in import_match.group(1).split(",")]
        for item in items:
            parts = [p.strip() for p in item.split(" as ")]
            orig = parts[0]
            local = parts[1] if len(parts) > 1 else orig
            if orig in ("T", "TokenVault"):
                replacements.append(f"const {local} = window.TokenVault;")
            elif orig in ("D", "DOMPerceiver"):
                replacements.append(f"const {local} = window.DOMPerceiver;")
        code_e = re.sub(
            r'import\s*\{[^}]*\}\s*from\s*["\'][^"\']+["\'];?',
            " ".join(replacements),
            executor_code,
        )
    else:
        code_e = executor_code

    match_e = re.search(r"export\s*\{([^}]+)\};?", code_e)
    if match_e:
        items = [item.strip() for item in match_e.group(1).split(",")]
        exports_e = []
        for item in items:
            parts = [p.strip() for p in item.split(" as ")]
            orig = parts[0]
            exported = parts[1] if len(parts) > 1 else orig
            if exported in ("ActionExecutor", "b"):
                exports_e.append(f"window.ActionExecutor = {orig};")
        code_e = re.sub(
            r"export\s*\{[^}]+\};?",
            " ".join(exports_e) + " null;",
            code_e,
        )
    page.evaluate(code_e)

    # 1. Capture snapshot inside live Chromium
    snapshot = page.evaluate("window.DOMPerceiver.captureSnapshot(200, document)")
    elements = snapshot["elements"]

    # 2. Test safe click execution on link
    link_elem = next(e for e in elements if e["attributes"].get("domId") == "link-dashboard")
    page.evaluate(
        "window.__clicked = false; document.getElementById('link-dashboard').addEventListener('click', (ev) => { ev.preventDefault(); window.__clicked = true; });"
    )
    click_res = page.evaluate(
        f"""window.ActionExecutor.executeAction({{
            action_id: 'act-click-real',
            action: 'click',
            element_id: {link_elem["id"]},
            confidence: 1.0,
            reason: 'Navigate to dashboard'
        }}, window.DOMPerceiver.captureSnapshot(200, document))"""
    )

    assert click_res["success"] is True
    assert click_res["executionStatus"] == "EXECUTED_UNVERIFIED"
    assert page.evaluate("window.__clicked") is True

    # 3. Test safe type execution into email input
    email_elem = next(e for e in elements if e["attributes"].get("domId") == "inp-email")
    type_res = page.evaluate(
        f"""window.ActionExecutor.executeAction({{
            action_id: 'act-type-real',
            action: 'type',
            element_id: {email_elem["id"]},
            value_ref: 'verified.user@chromium.local',
            confidence: 0.95,
            reason: 'Fill new email'
        }}, window.DOMPerceiver.captureSnapshot(200, document))"""
    )

    assert type_res["success"] is True
    assert type_res["executionStatus"] == "EXECUTED_UNVERIFIED"
    assert (
        page.evaluate("document.getElementById('inp-email').value")
        == "verified.user@chromium.local"
    )

    # 4. Test safe select execution on shipping dropdown
    select_elem = next(e for e in elements if e["attributes"].get("domId") == "sel-shipping")
    select_res = page.evaluate(
        f"""window.ActionExecutor.executeAction({{
            action_id: 'act-select-real',
            action: 'select',
            element_id: {select_elem["id"]},
            option: 'Express Shipping',
            confidence: 1.0,
            reason: 'Select express shipping'
        }}, window.DOMPerceiver.captureSnapshot(200, document))"""
    )

    assert select_res["success"] is True
    assert select_res["executionStatus"] == "EXECUTED_UNVERIFIED"
    assert page.evaluate("document.getElementById('sel-shipping').value") == "exp"

    # 5. Test consequential action confirmation pause (delete button)
    del_elem = next(e for e in elements if e.get("label") == "Delete")
    page.evaluate(
        "window.__deleted = false; document.querySelector('button.action-btn').addEventListener('click', () => { window.__deleted = true; });"
    )
    pause_res = page.evaluate(
        f"""window.ActionExecutor.executeAction({{
            action_id: 'act-del-real',
            action: 'click',
            element_id: {del_elem["id"]},
            confidence: 1.0,
            reason: 'Delete record permanently'
        }}, window.DOMPerceiver.captureSnapshot(200, document), {{ userConfirmed: false }})"""
    )

    assert pause_res["success"] is False
    assert pause_res["executionStatus"] == "AWAITING_CONFIRMATION"
    assert pause_res["code"] == "CONFIRMATION_REQUIRED"
    assert page.evaluate("window.__deleted") is False

    # Execute with explicit confirmation
    confirm_res = page.evaluate(
        f"""window.ActionExecutor.executeAction({{
            action_id: 'act-del-real',
            action: 'click',
            element_id: {del_elem["id"]},
            confidence: 1.0,
            reason: 'Delete record permanently'
        }}, window.DOMPerceiver.captureSnapshot(200, document), {{ userConfirmed: true }})"""
    )

    assert confirm_res["success"] is True
    assert confirm_res["executionStatus"] == "EXECUTED_UNVERIFIED"
    assert page.evaluate("window.__deleted") is True

    # 6. Test interaction rejection on disabled element
    disabled_elem = next(e for e in elements if e["attributes"].get("domId") == "btn-disabled")
    dis_res = page.evaluate(
        f"""window.ActionExecutor.executeAction({{
            action_id: 'act-dis-real',
            action: 'click',
            element_id: {disabled_elem["id"]},
            confidence: 0.9,
            reason: 'Attempt clicking disabled button'
        }}, window.DOMPerceiver.captureSnapshot(200, document))"""
    )

    assert dis_res["success"] is False
    assert dis_res["executionStatus"] == "REJECTED"
    assert dis_res["code"] == "DISABLED_ELEMENT"

    page.close()
    context.close()


def test_real_browser_action_verification(browser_instance):
    """Verify Milestone 6 ActionVerifier runs inside a real Chromium browser engine.

    Confirms real state change detection, no-op click detection, real input value verification,
    consequential action safety gates, and explicit task completion criteria checks.
    """
    context = browser_instance.new_context()
    page = context.new_page()

    page.set_content(CONTROLLED_HTML_FIXTURE)
    page.wait_for_load_state("domcontentloaded")

    # Inject built bundles
    dist_dir = Path(__file__).resolve().parent.parent / "dist" / "assets"
    perceiver_code = (dist_dir / "dom-perceiver.js").read_text()
    executor_code = (dist_dir / "action-executor.js").read_text()
    verifier_code = (dist_dir / "action-verifier.js").read_text()

    match_d = re.search(r"export\s*\{([^}]+)\};?", perceiver_code)
    if match_d:
        items = [item.strip() for item in match_d.group(1).split(",")]
        exports = []
        for item in items:
            parts = [p.strip() for p in item.split(" as ")]
            orig = parts[0]
            exported = parts[1] if len(parts) > 1 else orig
            if exported in ("D", "DOMPerceiver"):
                exports.append(f"window.DOMPerceiver = {orig};")
            elif exported in ("T", "TokenVault"):
                exports.append(f"window.TokenVault = {orig};")
        code_p = re.sub(
            r"export\s*\{[^}]+\};?",
            " ".join(exports) + " null;",
            perceiver_code,
        )
    else:
        code_p = perceiver_code
    page.evaluate(code_p)

    match_import_e = re.search(r'import\s*\{([^}]+)\}\s*from\s*["\'][^"\']+["\'];?', executor_code)
    if match_import_e:
        items = [item.strip() for item in match_import_e.group(1).split(",")]
        replacements = []
        for item in items:
            parts = [p.strip() for p in item.split(" as ")]
            orig = parts[0]
            local = parts[1] if len(parts) > 1 else orig
            if orig in ("T", "TokenVault"):
                replacements.append(f"const {local} = window.TokenVault;")
            elif orig in ("D", "DOMPerceiver"):
                replacements.append(f"const {local} = window.DOMPerceiver;")
        code_e = re.sub(
            r'import\s*\{[^}]*\}\s*from\s*["\'][^"\']+["\'];?',
            " ".join(replacements),
            executor_code,
        )
    else:
        code_e = executor_code

    match_export_e = re.search(r"export\s*\{([^}]+)\};?", code_e)
    if match_export_e:
        exports_e = []
        for item in [item.strip() for item in match_export_e.group(1).split(",")]:
            parts = [p.strip() for p in item.split(" as ")]
            orig = parts[0]
            exported = parts[1] if len(parts) > 1 else orig
            if exported in ("ActionExecutor", "b"):
                exports_e.append(f"window.ActionExecutor = {orig};")
        code_e = re.sub(
            r"export\s*\{[^}]+\};?",
            " ".join(exports_e) + " null;",
            code_e,
        )
    page.evaluate(code_e)

    # Clean and inject verifier bundle
    code_v = re.sub(r'import\s*\{[^}]*\}\s*from\s*["\'][^"\']+["\'];?', "", verifier_code)
    code_v = re.sub(r"export\s*\{[^}]+\};?", "null;", code_v)
    page.evaluate(code_v)

    # 1. Test real observable click verification
    pre_snap = page.evaluate("window.DOMPerceiver.captureSnapshot(300, document)")
    elements = pre_snap["elements"]
    submit_btn = next(e for e in elements if e["attributes"].get("domId") == "btn-submit")

    # Attach mutation listener
    page.evaluate(
        """
        document.getElementById('btn-submit').addEventListener('click', (e) => {
            e.preventDefault();
            e.target.textContent = 'Order Placed';
            const confirmation = document.createElement('div');
            confirmation.id = 'order-confirmed-banner';
            confirmation.textContent = 'Thank you for your order';
            document.body.appendChild(confirmation);
        });
        """
    )

    # Execute click with user confirmation
    exec_res = page.evaluate(
        f"""window.ActionExecutor.executeAction({{
            action_id: 'act-submit-1',
            action: 'click',
            element_id: {submit_btn["id"]},
            confidence: 1.0,
            reason: 'Click submit button'
        }}, window.DOMPerceiver.captureSnapshot(300, document), {{ userConfirmed: true }})"""
    )
    assert exec_res["success"] is True

    # Capture post-perception and verify
    post_snap = page.evaluate("window.DOMPerceiver.captureSnapshot(300, document)")
    click_verification = page.evaluate(
        f"""window.ActionVerifier.verifyAction({{
            action_id: 'act-submit-1',
            action: 'click',
            element_id: {submit_btn["id"]},
            confidence: 1.0,
            reason: 'Click submit button'
        }}, {json.dumps(pre_snap)}, {json.dumps(post_snap)})"""
    )

    assert click_verification["isVerified"] is True
    assert click_verification["status"] == "VERIFIED"
    assert click_verification["evidence"]["elementStateChanged"] is True

    # 2. Test no-op click detection on non-responsive button
    edit_btn = next(e for e in elements if e.get("label") == "Edit")
    pre_noop = page.evaluate("window.DOMPerceiver.captureSnapshot(300, document)")
    page.evaluate(
        f"""window.ActionExecutor.executeAction({{
            action_id: 'act-noop-1',
            action: 'click',
            element_id: {edit_btn["id"]},
            confidence: 1.0,
            reason: 'Click edit button without listener'
        }}, window.DOMPerceiver.captureSnapshot(300, document))"""
    )
    post_noop = page.evaluate("window.DOMPerceiver.captureSnapshot(300, document)")
    noop_verification = page.evaluate(
        f"""window.ActionVerifier.verifyAction({{
            action_id: 'act-noop-1',
            action: 'click',
            element_id: {edit_btn["id"]},
            confidence: 1.0,
            reason: 'Click edit button without listener'
        }}, {json.dumps(pre_noop)}, {json.dumps(post_noop)})"""
    )

    assert noop_verification["isVerified"] is False
    assert noop_verification["status"] == "VERIFICATION_FAILED"
    assert noop_verification["reasonCode"] == "CLICK_NO_OBSERVABLE_EFFECT"
    assert noop_verification["retryEligible"] is True

    # 3. Test real input typing verification
    email_elem = next(e for e in elements if e["attributes"].get("domId") == "inp-email")
    pre_type = page.evaluate("window.DOMPerceiver.captureSnapshot(300, document)")
    type_exec = page.evaluate(
        f"""window.ActionExecutor.executeAction({{
            action_id: 'act-type-real',
            action: 'type',
            element_id: {email_elem["id"]},
            value_ref: 'verified.user@company.com',
            confidence: 1.0,
            reason: 'Update email address'
        }}, window.DOMPerceiver.captureSnapshot(300, document), {{ profileData: {{ 'verified.user@company.com': 'verified.user@company.com' }} }})"""
    )
    assert type_exec["success"] is True

    post_type = page.evaluate("window.DOMPerceiver.captureSnapshot(300, document)")
    type_verification = page.evaluate(
        f"""window.ActionVerifier.verifyAction({{
            action_id: 'act-type-real',
            action: 'type',
            element_id: {email_elem["id"]},
            value_ref: 'verified.user@company.com',
            confidence: 1.0,
            reason: 'Update email address'
        }}, {json.dumps(pre_type)}, {json.dumps(post_type)})"""
    )

    assert type_verification["isVerified"] is True
    assert type_verification["reasonCode"] == "INPUT_VALUE_UPDATED"

    # 4. Test explicit task completion verification against live Chromium DOM
    criteria = [
        {
            "id": "crit-btn-placed",
            "description": "Button displays Order Placed",
            "type": "element_text_matches",
            "expected": "Order Placed",
        }
    ]
    task_completion = page.evaluate(
        f"""window.ActionVerifier.verifyTaskCompletion('task-real-chromium', {json.dumps(criteria)}, {json.dumps(post_snap)})"""
    )
    assert task_completion["isComplete"] is True
    assert task_completion["status"] == "TASK_COMPLETED"
    assert "crit-btn-placed" in task_completion["satisfiedCriteria"]

    # 5. Test consequential action safety gate
    is_consequential = page.evaluate(
        """window.ActionVerifier.isConsequential({
            action_id: 'act-del',
            action: 'click',
            reason: 'Delete account permanently'
        })"""
    )
    assert is_consequential is True

    page.close()
    context.close()


def test_real_chromium_multimodal_perception_and_grounding(browser_instance):
    """Test Milestone 4 multimodal perception, visual-to-DOM grounding, and screenshot privacy in Chromium."""
    context = browser_instance.new_context(viewport={"width": 1280, "height": 800})
    page = context.new_page()

    page.set_content(CONTROLLED_HTML_FIXTURE)
    page.wait_for_load_state("domcontentloaded")

    # Inject built DOMPerceiver
    dist_dir = Path(__file__).resolve().parent.parent / "dist" / "assets"
    perceiver_code = (dist_dir / "dom-perceiver.js").read_text()
    match_d = re.search(r"export\s*\{([^}]+)\};?", perceiver_code)
    if match_d:
        orig_name = match_d.group(1).split(",")[0].split(" as ")[0].strip()
        code_p = re.sub(
            r"export\s*\{[^}]+\};?",
            f"window.DOMPerceiver = {orig_name}; null;",
            perceiver_code,
        )
    else:
        code_p = perceiver_code
    page.evaluate(code_p)

    # 1. Capture DOM snapshot
    snapshot = page.evaluate("window.DOMPerceiver.captureSnapshot(400, document)")
    elements = snapshot["elements"]

    search_btn_elem = next(e for e in elements if e["attributes"].get("domId") == "btn-search")
    filter_btn_elem = next(e for e in elements if e["attributes"].get("domId") == "btn-icon-filter")
    pwd_elem = next(e for e in elements if e["attributes"].get("domId") == "inp-password")

    assert search_btn_elem is not None
    assert filter_btn_elem is not None
    assert pwd_elem is not None

    # 2. Capture real browser screenshot
    screenshot_bytes = page.screenshot()
    assert len(screenshot_bytes) > 1000

    # 3. Decode screenshot to numpy array and verify dimensions
    pil_img = Image.open(io.BytesIO(screenshot_bytes)).convert("RGB")
    img_np = np.array(pil_img)
    assert img_np.shape[0] == 800
    assert img_np.shape[1] == 1280

    # 4. Test screenshot privacy masking: mask password bounding box
    pwd_bbox = [
        pwd_elem["bbox"]["x"],
        pwd_elem["bbox"]["y"],
        pwd_elem["bbox"]["width"],
        pwd_elem["bbox"]["height"],
    ]
    masked_img = ScreenshotProcessor.mask_regions(img_np, [pwd_bbox])

    # Pixels inside the password box must be blacked out (0)
    x, y, w, h = pwd_bbox
    center_y = int(y + h / 2)
    center_x = int(x + w / 2)
    assert np.all(masked_img[center_y, center_x] == 0)

    # 5. Test visual grounding of OCR regions to DOM elements
    perceiver = VisualPerceiver(ocr_engine=False)
    ocr_regions = [
        OCRRegion(
            text="Search",
            box=[
                search_btn_elem["bbox"]["x"],
                search_btn_elem["bbox"]["y"],
                search_btn_elem["bbox"]["width"],
                search_btn_elem["bbox"]["height"],
            ],
            confidence=0.98,
            region_type="button",
        ),
        OCRRegion(
            text="Filter",
            box=[
                filter_btn_elem["bbox"]["x"],
                filter_btn_elem["bbox"]["y"],
                filter_btn_elem["bbox"]["width"],
                filter_btn_elem["bbox"]["height"],
            ],
            confidence=0.95,
            region_type="button",
        ),
        OCRRegion(
            text="Canvas Metric 99%",
            box=[10, 100, 180, 40],
            confidence=0.9,
            region_type="text",
        ),
    ]

    dom_elements = [
        SanitizedElement(
            id=el["id"],
            type=el["type"],
            label=el["label"],
            bounds=[el["bbox"]["x"], el["bbox"]["y"], el["bbox"]["width"], el["bbox"]["height"]],
        )
        for el in elements
    ]

    grounded = perceiver.ground_regions_to_dom(ocr_regions, dom_elements)
    assert grounded[0].mapped_element_id == search_btn_elem["id"]
    assert grounded[1].mapped_element_id == filter_btn_elem["id"]

    # 6. Test full multimodal ReasoningRequest flow through ReasoningService
    b64_masked = ScreenshotProcessor.encode_to_base64(masked_img, mime_type="image/jpeg")
    req = ReasoningRequest(
        conversation_id=str(uuid.uuid4()),
        task_id=str(uuid.uuid4()),
        target_tab_id="400",
        task="Find and click the search button",
        context=SanitizedContext(
            page_title=snapshot["title"],
            url_sanitized=snapshot["urlSanitized"],
            elements=dom_elements,
            image_included=True,
        ),
        screenshot=ImagePayload(
            mime_type="image/jpeg",
            data_base64=b64_masked,
            width=1280,
            height=800,
            tab_id="400",
            generation=snapshot["generationId"],
        ),
        ocr_regions=grounded,
    )

    # Mock Gemini response proposing click on search button
    mock_resp = httpx.Response(
        200,
        json={
            "candidates": [
                {
                    "content": {
                        "parts": [
                            {
                                "text": json.dumps(
                                    {
                                        "action": "click",
                                        "element_id": search_btn_elem["id"],
                                        "confidence": 0.96,
                                        "reason": "Click the search button identified via visual grounding",
                                    }
                                )
                            }
                        ]
                    }
                }
            ]
        },
    )

    from visionagent_api.privacy.local_privacy_engine import LocalPrivacyEngine
    from visionagent_api.services.dual_model_orchestrator import DualModelOrchestrator

    settings = Settings(
        provider="gemini",
        gemini_api_key="mock-key",
        allow_cloud_text_context=True,
        allow_remote_screenshots=True,
    )
    http_client = httpx.AsyncClient(transport=httpx.MockTransport(lambda r: mock_resp))
    provider = GeminiProvider(settings, http_client=http_client)

    def ollama_handler(r: httpx.Request) -> httpx.Response:
        if r.url.path == "/api/tags":
            return httpx.Response(200, json={"models": [{"name": "llama3.2-vision:latest"}]})
        return httpx.Response(
            200,
            json={
                "message": {
                    "role": "assistant",
                    "content": json.dumps(
                        {
                            "safe_for_cloud": True,
                            "prompt_injection_detected": False,
                            "sensitive_categories": [],
                            "sensitive_element_ids": [],
                            "explanation": "Clean masked multimodal request.",
                        }
                    ),
                }
            },
        )

    ollama_client = httpx.AsyncClient(transport=httpx.MockTransport(ollama_handler))
    orch = DualModelOrchestrator(
        settings=settings,
        local_privacy_engine=LocalPrivacyEngine(settings, http_client=ollama_client),
        cloud_provider=provider,
    )
    service = ReasoningService(settings=settings, provider=provider, dual_orchestrator=orch)

    import concurrent.futures

    with concurrent.futures.ThreadPoolExecutor() as executor:
        response = executor.submit(asyncio.run, service.execute_reasoning(req)).result()

    assert response.action.value == "click"
    assert response.element_id == search_btn_elem["id"]
    assert response.provider == "gemini"
    assert response.confidence == 0.96

    page.close()
    context.close()


def test_real_chromium_multi_step_orchestration_e2e(browser_instance):
    """End-to-end Milestone 7 autonomous multi-step orchestration inside real headless Chromium.

    Drives Python AgentOrchestrator + TaskPlanner + ActionValidator + mocked ReasoningProvider
    together with production DOMPerceiver, ActionExecutor, and ActionVerifier bundles in Chromium.
    """
    from visionagent_api.schemas.actions import ActionKind, ActionProposal
    from visionagent_api.schemas.reasoning import ReasoningResponse

    from visionagent.orchestrator.agent import AgentOrchestrator, OrchestrationStatus
    from visionagent.orchestrator.planner import SubgoalStatus, TaskPlanner
    from visionagent.orchestrator.tab_manager import TabManager

    TabManager.reset_instance()
    AgentOrchestrator.reset_instance()

    context = browser_instance.new_context(viewport={"width": 1280, "height": 800})
    page = context.new_page()

    # Load realistic multi-step fixture with reactive search results
    multi_step_html = CONTROLLED_HTML_FIXTURE.replace(
        "</form>",
        """
        <div id="search-results" role="region" aria-label="Search Results"></div>
        <script>
          document.getElementById('btn-search').addEventListener('click', () => {
            const q = document.getElementById('inp-search').value;
            const res = document.getElementById('search-results');
            res.innerHTML = '<button type="button" id="btn-result-item">Result: ' + q + '</button>';
          });
        </script>
        </form>
        """,
    )
    page.set_content(multi_step_html)
    page.wait_for_load_state("domcontentloaded")

    # Inject production browser bundles
    dist_dir = Path(__file__).resolve().parent.parent / "dist" / "assets"
    perceiver_code = (dist_dir / "dom-perceiver.js").read_text()
    executor_code = (dist_dir / "action-executor.js").read_text()
    verifier_code = (dist_dir / "action-verifier.js").read_text()

    match_d = re.search(r"export\s*\{([^}]+)\};?", perceiver_code)
    if match_d:
        exports = []
        for item in [i.strip() for i in match_d.group(1).split(",")]:
            parts = [p.strip() for p in item.split(" as ")]
            orig, exported = parts[0], (parts[1] if len(parts) > 1 else parts[0])
            if exported in ("D", "DOMPerceiver"):
                exports.append(f"window.DOMPerceiver = {orig};")
            elif exported in ("T", "TokenVault"):
                exports.append(f"window.TokenVault = {orig};")
        page.evaluate(re.sub(r"export\s*\{[^}]+\};?", " ".join(exports) + " null;", perceiver_code))

    match_import_e = re.search(r'import\s*\{([^}]+)\}\s*from\s*["\'][^"\']+["\'];?', executor_code)
    replacements = []
    if match_import_e:
        for item in [i.strip() for i in match_import_e.group(1).split(",")]:
            parts = [p.strip() for p in item.split(" as ")]
            orig, local = parts[0], (parts[1] if len(parts) > 1 else parts[0])
            if orig in ("T", "TokenVault"):
                replacements.append(f"const {local} = window.TokenVault;")
            elif orig in ("D", "DOMPerceiver"):
                replacements.append(f"const {local} = window.DOMPerceiver;")
    code_e = re.sub(
        r'import\s*\{[^}]*\}\s*from\s*["\'][^"\']+["\'];?', " ".join(replacements), executor_code
    )
    match_export_e = re.search(r"export\s*\{([^}]+)\};?", code_e)
    if match_export_e:
        exports_e = []
        for item in [i.strip() for i in match_export_e.group(1).split(",")]:
            parts = [p.strip() for p in item.split(" as ")]
            orig, exported = parts[0], (parts[1] if len(parts) > 1 else parts[0])
            if exported in ("ActionExecutor", "b"):
                exports_e.append(f"window.ActionExecutor = {orig};")
        code_e = re.sub(r"export\s*\{[^}]+\};?", " ".join(exports_e) + " null;", code_e)
    page.evaluate(code_e)

    code_v = re.sub(r'import\s*\{[^}]*\}\s*from\s*["\'][^"\']+["\'];?', "", verifier_code)
    code_v = re.sub(r"export\s*\{[^}]+\};?", "null;", code_v)
    page.evaluate(code_v)

    def to_sanitized_ctx(snap: dict) -> SanitizedContext:
        return SanitizedContext(
            page_title=snap["title"],
            url_sanitized=snap["urlSanitized"],
            elements=[
                SanitizedElement(
                    id=el["id"],
                    type=el["type"],
                    label=el.get("label"),
                    value=el.get("value"),
                    bounds=[
                        el["bbox"]["x"],
                        el["bbox"]["y"],
                        el["bbox"]["width"],
                        el["bbox"]["height"],
                    ]
                    if el.get("bbox")
                    else None,
                )
                for el in snap["elements"]
            ],
            image_included=False,
        )

    class ScriptedSearchProvider:
        def reason(self, req: ReasoningRequest) -> ReasoningResponse:
            elems = req.context.elements
            search_inp = next(
                (e for e in elems if e.type == "input" and "search" in (e.label or "").lower()),
                None,
            )
            search_btn = next(
                (e for e in elems if e.type == "button" and (e.label or "").lower() == "search"),
                None,
            )
            result_btn = next(
                (e for e in elems if e.type == "button" and "result:" in (e.label or "").lower()),
                None,
            )

            if result_btn is not None:
                return ReasoningResponse.from_proposal(
                    ActionProposal(
                        action=ActionKind.DONE,
                        confidence=0.98,
                        reason="Search result rendered and verified",
                    ),
                    provider="mock-orchestrator",
                )
            if search_inp and (not search_inp.value or "laptop" not in search_inp.value.lower()):
                return ReasoningResponse.from_proposal(
                    ActionProposal(
                        action=ActionKind.TYPE,
                        element_id=search_inp.id,
                        value_ref="profile.search_query",
                        confidence=0.95,
                        reason="Type search query into catalog search box",
                    ),
                    provider="mock-orchestrator",
                )
            assert search_btn is not None
            return ReasoningResponse.from_proposal(
                ActionProposal(
                    action=ActionKind.CLICK,
                    element_id=search_btn.id,
                    confidence=0.96,
                    reason="Click Search button",
                ),
                provider="mock-orchestrator",
            )

    orchestrator = AgentOrchestrator.get_instance()
    session = orchestrator.start_task(
        task_id=str(uuid.uuid4()),
        goal="search for laptop",
        target_tab_id=700,
    )
    provider = ScriptedSearchProvider()

    # Iteration 1: PERCEIVE -> REASON -> VALIDATE -> EXECUTE(type) -> VERIFY
    pre1 = page.evaluate("window.DOMPerceiver.captureSnapshot(700, document)")
    prop1 = orchestrator.step(session.task_id, to_sanitized_ctx(pre1), provider)
    assert prop1.action == ActionKind.TYPE

    exec1 = page.evaluate(
        f"""window.ActionExecutor.executeAction({{
            action_id: '{prop1.action_id}',
            action: 'type',
            element_id: {prop1.element_id},
            value_ref: '{prop1.value_ref}',
            confidence: {prop1.confidence},
            reason: '{prop1.reason}'
        }}, window.DOMPerceiver.captureSnapshot(700, document), {{
            profileData: {{ 'profile.search_query': 'laptop' }}
        }})"""
    )
    assert exec1["success"] is True
    post1 = page.evaluate("window.DOMPerceiver.captureSnapshot(700, document)")
    ver1 = page.evaluate(
        f"""window.ActionVerifier.verifyAction({{
            action_id: '{prop1.action_id}',
            action: 'type',
            element_id: {prop1.element_id},
            confidence: {prop1.confidence}
        }}, {json.dumps(pre1)}, {json.dumps(post1)})"""
    )
    assert ver1["isVerified"] is True
    TaskPlanner.update_subgoal_status(session.plan, "step-1", SubgoalStatus.COMPLETED)

    # Iteration 2: PERCEIVE -> REASON -> VALIDATE -> EXECUTE(click) -> VERIFY
    pre2 = page.evaluate("window.DOMPerceiver.captureSnapshot(700, document)")
    prop2 = orchestrator.step(session.task_id, to_sanitized_ctx(pre2), provider)
    assert prop2.action == ActionKind.CLICK

    exec2 = page.evaluate(
        f"""window.ActionExecutor.executeAction({{
            action_id: '{prop2.action_id}',
            action: 'click',
            element_id: {prop2.element_id},
            confidence: {prop2.confidence},
            reason: '{prop2.reason}'
        }}, window.DOMPerceiver.captureSnapshot(700, document))"""
    )
    assert exec2["success"] is True
    post2 = page.evaluate("window.DOMPerceiver.captureSnapshot(700, document)")
    ver2 = page.evaluate(
        f"""window.ActionVerifier.verifyAction({{
            action_id: '{prop2.action_id}',
            action: 'click',
            element_id: {prop2.element_id},
            confidence: {prop2.confidence}
        }}, {json.dumps(pre2)}, {json.dumps(post2)})"""
    )
    assert ver2["isVerified"] is True
    TaskPlanner.update_subgoal_status(session.plan, "step-2", SubgoalStatus.COMPLETED)

    # Iteration 3: Terminal DONE + Chromium criteria verification
    pre3 = page.evaluate("window.DOMPerceiver.captureSnapshot(700, document)")
    prop3 = orchestrator.step(session.task_id, to_sanitized_ctx(pre3), provider)
    assert prop3.action == ActionKind.DONE
    assert session.status == OrchestrationStatus.COMPLETED
    assert TabManager.get_instance().validate_tab_ownership(session.task_id, 700) is False

    task_comp = page.evaluate(
        f"""window.ActionVerifier.verifyTaskCompletion(
            '{session.task_id}',
            [{{ id: 'crit-res', description: 'Result rendered', type: 'element_text_matches', expected: 'Result: laptop' }}],
            {json.dumps(pre3)}
        )"""
    )
    assert task_comp["isComplete"] is True
    assert task_comp["status"] == "TASK_COMPLETED"

    page.close()
    context.close()


def test_real_chromium_sensitive_screenshot_masking_pipeline(browser_instance):
    """Real Playwright Chromium regression test for DOMPerceiver + screenshot-masking pipeline.

    Verifies:
    - Real compiled DOMPerceiver populates isSensitive, piiType, attributes.inputType
      on password, OTP, credit card, and CVV fields (without leaking raw values).
    - Real compiled maskSensitiveScreenshotRegions masks all sensitive fields at DPR=1 and DPR=2.
    - Ordinary page content remains visible (unmasked).
    - Stripping sensitivity metadata from an opaque field fails to trigger masking, proving the test
      genuinely relies on DOMPerceiver sensitivity detection.
    """
    import base64

    dist_dir = Path(__file__).resolve().parent.parent / "dist" / "assets"
    perceiver_code = (dist_dir / "dom-perceiver.js").read_text(encoding="utf-8")
    masking_code = (dist_dir / "screenshot-masking.js").read_text(encoding="utf-8")

    match_d = re.search(r"export\s*\{([^}]+)\};?", perceiver_code)
    assert match_d is not None
    exports_d = []
    for item in [i.strip() for i in match_d.group(1).split(",")]:
        parts = [p.strip() for p in item.split(" as ")]
        orig, exported = parts[0], (parts[1] if len(parts) > 1 else parts[0])
        if exported in ("D", "DOMPerceiver"):
            exports_d.append(f"window.DOMPerceiver = {orig};")
    eval_perceiver = re.sub(r"export\s*\{[^}]+\};?", " ".join(exports_d) + " null;", perceiver_code)

    match_m = re.search(r"export\s*\{([^}]+)\};?", masking_code)
    assert match_m is not None
    exports_m = []
    for item in [i.strip() for i in match_m.group(1).split(",")]:
        parts = [p.strip() for p in item.split(" as ")]
        orig, exported = parts[0], (parts[1] if len(parts) > 1 else parts[0])
        if "mask" in exported.lower() or exported in ("m", "maskSensitiveScreenshotRegions"):
            exports_m.append(f"window.maskSensitiveScreenshotRegions = {orig};")
    # Identify exact export alias via source inspection fallback
    if len(exports_m) != 1:
        # In screenshot-masking.js, assign all exported functions and pick by name or length
        exports_m = []
        for item in [i.strip() for i in match_m.group(1).split(",")]:
            parts = [p.strip() for p in item.split(" as ")]
            orig, exported = parts[0], (parts[1] if len(parts) > 1 else parts[0])
            exports_m.append(f"window[{json.dumps(exported)}] = {orig};")
        eval_masking = re.sub(
            r"export\s*\{[^}]+\};?",
            " ".join(exports_m)
            + " window.maskSensitiveScreenshotRegions = window.maskSensitiveScreenshotRegions || window.m || Object.values(window).find(v => typeof v === 'function' && v.name && v.toString().includes('OffscreenCanvas')); null;",
            masking_code,
        )
    else:
        eval_masking = re.sub(
            r"export\s*\{[^}]+\};?", " ".join(exports_m) + " null;", masking_code
        )

    sensitive_html = """
    <!DOCTYPE html>
    <html>
    <head>
      <title>Payment & MFA Portal</title>
      <style>
        body { background: #ffffff; color: #111111; font-family: sans-serif; margin: 24px; }
        .row { margin-bottom: 18px; }
        input { width: 260px; height: 36px; font-size: 16px; background: #f8fafc; color: #0f172a; border: 2px solid #334155; padding: 4px 8px; }
        button { width: 220px; height: 42px; background: #2563eb; color: #ffffff; font-size: 16px; border: none; }
      </style>
    </head>
    <body>
      <div class="row"><button type="button" id="btn-public-help">Help Center</button></div>
      <div class="row"><label for="inp-pwd">Password</label><br><input id="inp-pwd" type="password" value="SecretPass123!" /></div>
      <div class="row"><label for="inp-otp">Verification Code</label><br><input id="inp-otp" type="text" autocomplete="one-time-code" value="948201" /></div>
      <div class="row"><label for="inp-card">Card Number</label><br><input id="inp-card" type="text" autocomplete="cc-number" value="4111 1111 1111 1111" /></div>
      <div class="row"><label for="inp-cvv">CVV</label><br><input id="inp-cvv" type="text" autocomplete="cc-csc" value="842" /></div>
    </body>
    </html>
    """

    for dpr in (1, 2):
        context = browser_instance.new_context(
            viewport={"width": 1280, "height": 800},
            device_scale_factor=dpr,
        )
        page = context.new_page()
        page.set_content(sensitive_html)
        page.wait_for_load_state("domcontentloaded")
        page.evaluate(eval_perceiver)
        page.evaluate(eval_masking)

        snapshot = page.evaluate("window.DOMPerceiver.captureSnapshot(501, document)")
        elements = snapshot["elements"]

        pwd_el = next(e for e in elements if e["attributes"].get("domId") == "inp-pwd")
        otp_el = next(e for e in elements if e["attributes"].get("domId") == "inp-otp")
        card_el = next(e for e in elements if e["attributes"].get("domId") == "inp-card")
        cvv_el = next(e for e in elements if e["attributes"].get("domId") == "inp-cvv")
        help_el = next(e for e in elements if e["attributes"].get("domId") == "btn-public-help")

        # 1. Verify DOMPerceiver sensitivity metadata & zero raw leak
        for el, expected_pii in (
            (pwd_el, "password"),
            (otp_el, "otp"),
            (card_el, "card"),
            (cvv_el, "cvv"),
        ):
            assert el["isSensitive"] is True
            assert el["piiType"] == expected_pii
            assert el["attributes"]["inputType"] in ("password", "text")
        assert help_el["isSensitive"] is False

        snap_json = json.dumps(snapshot)
        for raw in ("SecretPass123!", "948201", "4111 1111 1111 1111", "842"):
            assert raw not in snap_json

        # 2. Capture real Chromium screenshot & run real compiled maskSensitiveScreenshotRegions
        raw_bytes = page.screenshot(type="png")
        raw_b64 = base64.b64encode(raw_bytes).decode("ascii")
        data_url = f"data:image/png;base64,{raw_b64}"

        mask_res = page.evaluate(
            """async ([url, snap]) => {
                return await window.maskSensitiveScreenshotRegions(url, snap, { outputMimeType: 'image/png' });
            }""",
            [data_url, snapshot],
        )
        assert mask_res["ok"] is True
        assert mask_res["maskedApplied"] is True
        assert mask_res["maskedRegionsCount"] == 4

        masked_b64 = mask_res["dataUrl"].split(",", 1)[1]
        masked_img = np.array(Image.open(io.BytesIO(base64.b64decode(masked_b64))).convert("RGB"))
        assert masked_img.shape[0] == 800 * dpr
        assert masked_img.shape[1] == 1280 * dpr

        # 3. Verify all 4 sensitive fields are solid black in the masked image (scaled by DPR)
        for el in (pwd_el, otp_el, card_el, cvv_el):
            b = el["bbox"]
            cy = int((b["y"] + b["height"] / 2) * dpr)
            cx = int((b["x"] + b["width"] / 2) * dpr)
            assert np.all(masked_img[cy, cx] == 0), (
                f"Expected pixel ({cx}, {cy}) for {el['attributes']['domId']} to be masked black at DPR={dpr}"
            )

        # 4. Verify ordinary page content (Help Center blue button) remains visible (not masked)
        hb = help_el["bbox"]
        hcy = int((hb["y"] + hb["height"] / 2) * dpr)
        hcx = int((hb["x"] + hb["width"] / 2) * dpr)
        assert np.any(masked_img[hcy, hcx] > 50), "Ordinary Help Center button must remain visible"

        # 5. Prove test depends on sensitivity metadata: opaque snapshot with sensitivity stripped
        # would NOT trigger masking on opaque inputs
        opaque_snap = {
            **snapshot,
            "elements": [
                {
                    "id": e["id"],
                    "type": "input",
                    "label": "Field",
                    "value": None,
                    "bbox": e["bbox"],
                    "isInteractive": True,
                    "isVisible": True,
                    "isEnabled": True,
                }
                for e in (pwd_el, otp_el, card_el, cvv_el)
            ],
        }
        unmasked_res = page.evaluate(
            """async ([url, snap]) => {
                return await window.maskSensitiveScreenshotRegions(url, snap, { outputMimeType: 'image/png' });
            }""",
            [data_url, opaque_snap],
        )
        assert unmasked_res["maskedApplied"] is False

        page.close()
        context.close()
