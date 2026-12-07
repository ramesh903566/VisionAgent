"""End-to-end Playwright closed-loop VisionAgent runner (SEE -> PROTECT -> REASON -> ACT -> VERIFY)."""

from __future__ import annotations

import asyncio
import time
import uuid
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import numpy as np
import psutil
from PIL import Image
from visionagent_api.core.config import Settings
from visionagent_api.schemas.actions import ActionKind, ActionProposal
from visionagent_api.schemas.context import SanitizedContext, SanitizedElement
from visionagent_api.schemas.reasoning import ImagePayload, OCRRegion, ReasoningRequest
from visionagent_api.services.reasoning_service import ReasoningService

from visionagent.action.executor import ExecutionOutcome, PlaywrightActionExecutor
from visionagent.action.validator import LocalActionValidator
from visionagent.action.verifier import PythonActionVerifier, VerificationReport
from visionagent.boundary.sanitizer import ContextSanitizer
from visionagent.capture.screenshot import ScreenshotProcessor
from visionagent.orchestrator.agent import is_consequential_action
from visionagent.perception.detector import UIDetector
from visionagent.perception.fusion import PerceptionFusion
from visionagent.perception.ocr import VisualPerceiver
from visionagent.privacy.redaction import LocalRedactor, ScreenshotRedactor, redact_elements


@dataclass
class StepMetrics:
    """Per-step execution, latency, and privacy telemetry."""

    step: int
    action: str
    element_id: int | None
    reason: str | None
    verified: bool
    pii_redacted: int
    leakage_gate_passed: bool
    capture_ms: float
    detect_ms: float
    ocr_ms: float
    privacy_ms: float
    reason_ms: float
    execute_ms: float
    verify_ms: float
    total_ms: float
    peak_rss_mb: float
    elements_detected: int
    ocr_regions_count: int
    status: str


@dataclass
class AgentRunResult:
    """Complete outcome and telemetry for a closed-loop VisionAgent run."""

    success: bool
    status: str  # COMPLETED | AWAITING_CONFIRMATION | FAILED | BLOCKED_LEAKAGE | STEP_LIMIT_REACHED
    task: str
    steps_taken: int
    final_url: str
    final_title: str
    steps: list[StepMetrics] = field(default_factory=list)
    last_proposal: ActionProposal | None = None
    error: str | None = None
    artifacts_dir: str | None = None


_AUXILIARY_DOM_JS = """
() => {
  const selectors = 'button, a[href], input, select, textarea, [role="button"], [role="link"], [role="textbox"], [role="combobox"], [role="checkbox"], [role="radio"], [role="tab"]';
  const nodes = Array.from(document.querySelectorAll(selectors));
  const out = [];
  let idx = 1;
  for (const el of nodes) {
    const rect = el.getBoundingClientRect();
    const style = window.getComputedStyle(el);
    if (rect.width <= 1 || rect.height <= 1) continue;
    if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') continue;
    if (el.hidden || el.getAttribute('aria-hidden') === 'true') continue;
    if (el.disabled) continue;

    const tag = el.tagName.toLowerCase();
    const inputType = (el.getAttribute('type') || '').toLowerCase();
    if (tag === 'input' && inputType === 'hidden') continue;

    let elType = tag;
    if (tag === 'a') elType = 'link';
    else if (tag === 'input' && inputType === 'password') elType = 'password';
    else if (tag === 'input' && (inputType === 'checkbox' || inputType === 'radio')) elType = inputType;
    else if (tag === 'input' && (inputType === 'submit' || inputType === 'button')) elType = 'button';
    else if (el.getAttribute('role')) elType = el.getAttribute('role').toLowerCase();

    let label = el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('title') || '';
    if (!label && el.id) {
      const lbl = document.querySelector(`label[for="${el.id}"]`);
      if (lbl) label = lbl.textContent || '';
    }
    if (!label) label = el.innerText || el.textContent || el.value || '';
    label = label.trim().slice(0, 120) || null;

    let val = null;
    if (elType === 'password') {
      val = '[PROTECTED_PASSWORD]';
    } else if (tag === 'input' || tag === 'textarea' || tag === 'select') {
      val = (el.value || '').trim() || null;
    }

    out.push({
      id: idx++,
      type: elType,
      label,
      value: val,
      bounds: [Math.round(rect.x), Math.round(rect.y), Math.round(rect.width), Math.round(rect.height)]
    });
    if (out.length >= 100) break;
  }
  return { title: document.title || '', url: window.location.href || '', elements: out };
}
"""


class VisionAgentRunner:
    """Executes the full screenshot-first SEE -> PROTECT -> REASON -> ACT -> VERIFY loop on Playwright."""

    def __init__(
        self,
        settings: Settings | None = None,
        *,
        detector: UIDetector | None = None,
        perceiver: VisualPerceiver | None = None,
        reasoning_service: ReasoningService | None = None,
        screenshot_redactor: ScreenshotRedactor | None = None,
        leak_scanner: ContextSanitizer | None = None,
        validator: LocalActionValidator | None = None,
        executor: PlaywrightActionExecutor | None = None,
        verifier: PythonActionVerifier | None = None,
    ) -> None:
        self.settings = settings or Settings(provider="rule")
        self.detector = detector or UIDetector()
        self.perceiver = perceiver or VisualPerceiver()
        self.fusion = PerceptionFusion(self.perceiver)
        self.reasoning_service = reasoning_service or ReasoningService(settings=self.settings)
        self.screenshot_redactor = screenshot_redactor or ScreenshotRedactor(
            ocr_extractor=self.perceiver.extract_ocr_regions
        )
        self.leak_scanner = leak_scanner or ContextSanitizer()
        self.validator = validator or LocalActionValidator()
        self.executor = executor or PlaywrightActionExecutor(validator=self.validator)
        self.verifier = verifier or PythonActionVerifier()

    def _perceive_frame(
        self,
        page: Any,
        *,
        use_dom_hints: bool = True,
        save_raw_path: Path | None = None,
    ) -> tuple[np.ndarray, list[SanitizedElement], list[OCRRegion], str, str, float, float, float]:
        t0 = time.perf_counter()
        png_bytes = page.screenshot(type="png")
        img_np = np.array(Image.open(__import__("io").BytesIO(png_bytes)).convert("RGB"))
        if save_raw_path is not None:
            Image.fromarray(img_np).save(save_raw_path)
        capture_ms = (time.perf_counter() - t0) * 1000.0

        t1 = time.perf_counter()
        ui_boxes = self.detector.detect(img_np)
        detect_ms = (time.perf_counter() - t1) * 1000.0

        t2 = time.perf_counter()
        ocr_regions = self.perceiver.extract_ocr_regions(img_np)
        ocr_ms = (time.perf_counter() - t2) * 1000.0

        page_title = page.title() or ""
        page_url = page.url or "https://example.com"
        aux_elements: list[SanitizedElement] = []
        if use_dom_hints:
            dom_data = page.evaluate(_AUXILIARY_DOM_JS)
            page_title = dom_data.get("title") or page_title
            page_url = dom_data.get("url") or page_url
            for raw_el in dom_data.get("elements") or []:
                aux_elements.append(
                    SanitizedElement(
                        id=int(raw_el["id"]),
                        type=str(raw_el["type"]),
                        label=raw_el.get("label"),
                        value=raw_el.get("value"),
                        bounds=raw_el.get("bounds"),
                    )
                )

        fused_elements, grounded_ocr = self.fusion.fuse(aux_elements, ocr_regions, ui_boxes)
        return (
            img_np,
            fused_elements,
            grounded_ocr,
            page_title,
            page_url,
            capture_ms,
            detect_ms,
            ocr_ms,
        )

    @staticmethod
    def _check_completion_criteria(
        criteria: list[dict[str, Any]] | None,
        ctx: SanitizedContext,
        ocr_regions: list[OCRRegion],
    ) -> bool:
        import re

        if not criteria:
            return False
        ocr_joined = " ".join(r.text for r in ocr_regions).lower()
        ocr_compact = re.sub(r"\s+", "", ocr_joined)
        for crit in criteria:
            ctype = crit.get("type")
            expected = str(crit.get("expected") or "").lower()
            expected_compact = re.sub(r"\s+", "", expected)
            if ctype == "url_contains" and expected not in ctx.url_sanitized.lower():
                return False
            if ctype == "ocr_contains" and (
                expected not in ocr_joined and expected_compact not in ocr_compact
            ):
                return False
            if ctype == "element_value_matches":
                target_lbl = str(crit.get("target_label") or "").lower()
                matched = any(
                    (el.label or "").lower().find(target_lbl) >= 0
                    and (el.value or "").lower() == expected
                    for el in ctx.elements
                )
                if not matched:
                    return False
            if ctype == "element_visible" and not any(
                expected in (el.label or "").lower() for el in ctx.elements
            ):
                return False
        return True

    def _execute_reasoning_sync(self, req: ReasoningRequest) -> Any:
        """Run async ReasoningService safely even if caller thread has an active Playwright loop."""
        import concurrent.futures

        coro = self.reasoning_service.execute_reasoning(req)
        try:
            asyncio.get_running_loop()
        except RuntimeError:
            return asyncio.run(coro)
        with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
            return pool.submit(asyncio.run, coro).result()

    def run_task(
        self,
        page: Any,
        task: str,
        *,
        max_steps: int = 8,
        max_recovery_attempts: int = 2,
        profile_store: dict[str, str] | None = None,
        confirm_sensitive: bool = False,
        include_screenshot: bool = False,
        use_dom_hints: bool = True,
        completion_criteria: list[dict[str, Any]] | None = None,
        artifacts_dir: Path | str | None = None,
        subgoal_tasks: list[str] | None = None,
    ) -> AgentRunResult:
        """Run complete SEE -> PROTECT -> REASON -> ACT -> VERIFY loop on a Playwright Page."""
        art_path = Path(artifacts_dir) if artifacts_dir else None
        if art_path is not None:
            art_path.mkdir(parents=True, exist_ok=True)

        proc = psutil.Process()
        steps_telemetry: list[StepMetrics] = []
        last_proposal: ActionProposal | None = None
        last_feedback: str | None = None
        recovery_count = 0
        conversation_id = str(uuid.uuid4())
        task_id = str(uuid.uuid4())

        for step_idx in range(1, max_steps + 1):
            step_start = time.perf_counter()
            raw_shot_file = art_path / f"step_{step_idx}_raw.png" if art_path else None
            clean_shot_file = art_path / f"step_{step_idx}_redacted.png" if art_path else None

            # 1. SEE: Screenshot capture + YOLOv8n UI detection + OCR + grounding
            (
                img_np,
                fused_elements,
                grounded_ocr,
                page_title,
                page_url,
                capture_ms,
                detect_ms,
                ocr_ms,
            ) = self._perceive_frame(
                page,
                use_dom_hints=use_dom_hints,
                save_raw_path=raw_shot_file,
            )

            # 2. PROTECT: Local PII detection, screenshot redaction, OCR re-check & leakage gate
            t_priv = time.perf_counter()
            clean_task, n_task_pii = LocalRedactor.redact(task)
            clean_title, n_title_pii = LocalRedactor.redact(page_title)
            clean_url = LocalRedactor.sanitize_url(page_url)
            clean_elements, n_elem_pii = redact_elements(fused_elements)

            redaction_res = self.screenshot_redactor.redact_and_verify(
                img_np, grounded_ocr, fused_elements
            )
            if not redaction_res.passed or redaction_res.redacted_image is None:
                privacy_ms = (time.perf_counter() - t_priv) * 1000.0
                return AgentRunResult(
                    success=False,
                    status="BLOCKED_LEAKAGE",
                    task=clean_task,
                    steps_taken=len(steps_telemetry),
                    final_url=clean_url,
                    final_title=clean_title,
                    steps=steps_telemetry,
                    last_proposal=last_proposal,
                    error=f"Screenshot leakage gate blocked transmission: {redaction_res.reason}",
                    artifacts_dir=str(art_path) if art_path else None,
                )

            if clean_shot_file is not None:
                Image.fromarray(redaction_res.redacted_image).save(clean_shot_file)

            sanitized_ctx = SanitizedContext(
                page_title=clean_title,
                url_sanitized=clean_url,
                elements=clean_elements,
                image_included=include_screenshot,
            )
            leak_scan = self.leak_scanner.verify_and_build(
                sanitized_ctx, clean_task, redaction_res.redacted_ocr_regions
            )
            if not leak_scan.passed:
                return AgentRunResult(
                    success=False,
                    status="BLOCKED_LEAKAGE",
                    task=clean_task,
                    steps_taken=len(steps_telemetry),
                    final_url=clean_url,
                    final_title=clean_title,
                    steps=steps_telemetry,
                    last_proposal=last_proposal,
                    error="Boundary leak scanner blocked outgoing sanitized context.",
                    artifacts_dir=str(art_path) if art_path else None,
                )

            shot_payload: ImagePayload | None = None
            if include_screenshot:
                b64 = ScreenshotProcessor.encode_to_base64(
                    redaction_res.redacted_image, mime_type="image/png"
                )
                shot_payload = ImagePayload(
                    mime_type="image/png",
                    data_base64=b64,
                    width=int(img_np.shape[1]),
                    height=int(img_np.shape[0]),
                    timestamp=time.time(),
                    tab_id="pw-tab-1",
                    generation=step_idx,
                )
            privacy_ms = (time.perf_counter() - t_priv) * 1000.0
            total_pii = n_task_pii + n_title_pii + n_elem_pii + redaction_res.pii_count

            # Check if explicit task criteria already satisfied before taking another action
            if self._check_completion_criteria(completion_criteria, sanitized_ctx, grounded_ocr):
                return AgentRunResult(
                    success=True,
                    status="COMPLETED",
                    task=clean_task,
                    steps_taken=len(steps_telemetry),
                    final_url=clean_url,
                    final_title=clean_title,
                    steps=steps_telemetry,
                    last_proposal=last_proposal,
                    artifacts_dir=str(art_path) if art_path else None,
                )

            step_instruction = (
                subgoal_tasks[step_idx - 1]
                if subgoal_tasks and step_idx - 1 < len(subgoal_tasks)
                else clean_task
            )

            # 3. REASON: Query reasoning service with sanitized context only
            t_reason = time.perf_counter()
            req = ReasoningRequest(
                conversation_id=conversation_id,
                task_id=task_id,
                target_tab_id="pw-tab-1",
                task=step_instruction,
                context=sanitized_ctx,
                screenshot=shot_payload,
                ocr_regions=redaction_res.redacted_ocr_regions,
                generation=step_idx,
                previous_action=last_proposal,
                verification_feedback=last_feedback,
            )
            resp = self._execute_reasoning_sync(req)
            proposal = ActionProposal(
                action_id=resp.action_id,
                action=resp.action,
                element_id=resp.element_id,
                value_ref=resp.value_ref,
                direction=resp.direction,
                amount=resp.amount,
                option=resp.option,
                duration_ms=resp.duration_ms,
                reason=resp.reason,
                confidence=resp.confidence,
            )
            reason_ms = (time.perf_counter() - t_reason) * 1000.0
            last_proposal = proposal

            # 4. ACT: Validate and execute locally with Playwright
            t_exec = time.perf_counter()
            outcome: ExecutionOutcome = self.executor.execute(
                page,
                proposal,
                sanitized_ctx,
                profile_store=profile_store,
                user_confirmed=confirm_sensitive,
            )
            execute_ms = (time.perf_counter() - t_exec) * 1000.0

            if outcome.status == "AWAITING_CONFIRMATION":
                rss_mb = proc.memory_info().rss / (1024 * 1024)
                steps_telemetry.append(
                    StepMetrics(
                        step=step_idx,
                        action=proposal.action.value,
                        element_id=proposal.element_id,
                        reason=proposal.reason,
                        verified=False,
                        pii_redacted=total_pii,
                        leakage_gate_passed=True,
                        capture_ms=round(capture_ms, 2),
                        detect_ms=round(detect_ms, 2),
                        ocr_ms=round(ocr_ms, 2),
                        privacy_ms=round(privacy_ms, 2),
                        reason_ms=round(reason_ms, 2),
                        execute_ms=round(execute_ms, 2),
                        verify_ms=0.0,
                        total_ms=round((time.perf_counter() - step_start) * 1000.0, 2),
                        peak_rss_mb=round(rss_mb, 2),
                        elements_detected=len(clean_elements),
                        ocr_regions_count=len(grounded_ocr),
                        status="AWAITING_CONFIRMATION",
                    )
                )
                return AgentRunResult(
                    success=False,
                    status="AWAITING_CONFIRMATION",
                    task=clean_task,
                    steps_taken=len(steps_telemetry),
                    final_url=clean_url,
                    final_title=clean_title,
                    steps=steps_telemetry,
                    last_proposal=proposal,
                    error=outcome.message,
                    artifacts_dir=str(art_path) if art_path else None,
                )

            if not outcome.success:
                rss_mb = proc.memory_info().rss / (1024 * 1024)
                steps_telemetry.append(
                    StepMetrics(
                        step=step_idx,
                        action=proposal.action.value,
                        element_id=proposal.element_id,
                        reason=proposal.reason,
                        verified=False,
                        pii_redacted=total_pii,
                        leakage_gate_passed=True,
                        capture_ms=round(capture_ms, 2),
                        detect_ms=round(detect_ms, 2),
                        ocr_ms=round(ocr_ms, 2),
                        privacy_ms=round(privacy_ms, 2),
                        reason_ms=round(reason_ms, 2),
                        execute_ms=round(execute_ms, 2),
                        verify_ms=0.0,
                        total_ms=round((time.perf_counter() - step_start) * 1000.0, 2),
                        peak_rss_mb=round(rss_mb, 2),
                        elements_detected=len(clean_elements),
                        ocr_regions_count=len(grounded_ocr),
                        status=outcome.status,
                    )
                )
                return AgentRunResult(
                    success=False,
                    status="FAILED",
                    task=clean_task,
                    steps_taken=len(steps_telemetry),
                    final_url=clean_url,
                    final_title=clean_title,
                    steps=steps_telemetry,
                    last_proposal=proposal,
                    error=outcome.message,
                    artifacts_dir=str(art_path) if art_path else None,
                )

            # 5. VERIFY: Capture post-action screenshot + OCR and verify state transition
            t_ver = time.perf_counter()
            (
                post_img,
                post_elements,
                post_ocr,
                post_title,
                post_url,
                _,
                _,
                _,
            ) = self._perceive_frame(page, use_dom_hints=use_dom_hints)
            post_elements_clean, _ = redact_elements(post_elements)
            post_ctx = SanitizedContext(
                page_title=LocalRedactor.redact(post_title)[0],
                url_sanitized=LocalRedactor.sanitize_url(post_url),
                elements=post_elements_clean,
                image_included=False,
            )

            ver_report: VerificationReport = self.verifier.verify(
                proposal,
                sanitized_ctx,
                post_ctx,
                pre_image=img_np,
                post_image=post_img,
                pre_ocr=grounded_ocr,
                post_ocr=post_ocr,
            )
            verify_ms = (time.perf_counter() - t_ver) * 1000.0
            rss_mb = proc.memory_info().rss / (1024 * 1024)

            steps_telemetry.append(
                StepMetrics(
                    step=step_idx,
                    action=proposal.action.value,
                    element_id=proposal.element_id,
                    reason=proposal.reason,
                    verified=ver_report.is_verified,
                    pii_redacted=total_pii,
                    leakage_gate_passed=True,
                    capture_ms=round(capture_ms, 2),
                    detect_ms=round(detect_ms, 2),
                    ocr_ms=round(ocr_ms, 2),
                    privacy_ms=round(privacy_ms, 2),
                    reason_ms=round(reason_ms, 2),
                    execute_ms=round(execute_ms, 2),
                    verify_ms=round(verify_ms, 2),
                    total_ms=round((time.perf_counter() - step_start) * 1000.0, 2),
                    peak_rss_mb=round(rss_mb, 2),
                    elements_detected=len(clean_elements),
                    ocr_regions_count=len(grounded_ocr),
                    status=ver_report.status,
                )
            )

            if proposal.action == ActionKind.FAIL:
                return AgentRunResult(
                    success=False,
                    status="FAILED",
                    task=clean_task,
                    steps_taken=len(steps_telemetry),
                    final_url=post_ctx.url_sanitized,
                    final_title=post_ctx.page_title,
                    steps=steps_telemetry,
                    last_proposal=proposal,
                    error=proposal.reason,
                    artifacts_dir=str(art_path) if art_path else None,
                )

            if proposal.action == ActionKind.DONE or self._check_completion_criteria(
                completion_criteria, post_ctx, post_ocr
            ):
                return AgentRunResult(
                    success=True,
                    status="COMPLETED",
                    task=clean_task,
                    steps_taken=len(steps_telemetry),
                    final_url=post_ctx.url_sanitized,
                    final_title=post_ctx.page_title,
                    steps=steps_telemetry,
                    last_proposal=proposal,
                    artifacts_dir=str(art_path) if art_path else None,
                )

            if not ver_report.is_verified:
                if (
                    is_consequential_action(proposal, sanitized_ctx)
                    or not ver_report.retry_eligible
                ):
                    return AgentRunResult(
                        success=False,
                        status="FAILED",
                        task=clean_task,
                        steps_taken=len(steps_telemetry),
                        final_url=post_ctx.url_sanitized,
                        final_title=post_ctx.page_title,
                        steps=steps_telemetry,
                        last_proposal=proposal,
                        error=f"No progress detected (consequential/non-retryable): {ver_report.explanation}",
                        artifacts_dir=str(art_path) if art_path else None,
                    )
                recovery_count += 1
                last_feedback = ver_report.explanation
                if recovery_count > max_recovery_attempts:
                    return AgentRunResult(
                        success=False,
                        status="FAILED",
                        task=clean_task,
                        steps_taken=len(steps_telemetry),
                        final_url=post_ctx.url_sanitized,
                        final_title=post_ctx.page_title,
                        steps=steps_telemetry,
                        last_proposal=proposal,
                        error=f"Max recovery attempts ({max_recovery_attempts}) exceeded: {ver_report.explanation}",
                        artifacts_dir=str(art_path) if art_path else None,
                    )
            else:
                last_feedback = None
                # If no explicit subgoals/criteria, a single verified non-ask_user action without multi-step criteria
                # continues until DONE or step completion.
                if subgoal_tasks and step_idx >= len(subgoal_tasks) and completion_criteria is None:
                    return AgentRunResult(
                        success=True,
                        status="COMPLETED",
                        task=clean_task,
                        steps_taken=len(steps_telemetry),
                        final_url=post_ctx.url_sanitized,
                        final_title=post_ctx.page_title,
                        steps=steps_telemetry,
                        last_proposal=proposal,
                        artifacts_dir=str(art_path) if art_path else None,
                    )

        return AgentRunResult(
            success=False,
            status="STEP_LIMIT_REACHED",
            task=LocalRedactor.redact(task)[0],
            steps_taken=len(steps_telemetry),
            final_url=LocalRedactor.sanitize_url(page.url or ""),
            final_title=LocalRedactor.redact(page.title() or "")[0],
            steps=steps_telemetry,
            last_proposal=last_proposal,
            error=f"Step limit ({max_steps}) reached before task completion.",
            artifacts_dir=str(art_path) if art_path else None,
        )


def run_sync(
    url: str,
    task: str,
    *,
    settings: Settings | None = None,
    max_steps: int = 8,
    confirm_sensitive: bool = False,
    profile_store: dict[str, str] | None = None,
    headless: bool = True,
) -> AgentRunResult:
    """Launch Playwright Chromium, navigate to URL, and run the closed-loop VisionAgentRunner."""
    from playwright.sync_api import sync_playwright

    runner = VisionAgentRunner(settings=settings)
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=headless)
        try:
            ctx = browser.new_context(viewport={"width": 1280, "height": 800})
            page = ctx.new_page()
            page.goto(url, wait_until="domcontentloaded")
            return runner.run_task(
                page,
                task,
                max_steps=max_steps,
                confirm_sensitive=confirm_sensitive,
                profile_store=profile_store,
            )
        finally:
            browser.close()
