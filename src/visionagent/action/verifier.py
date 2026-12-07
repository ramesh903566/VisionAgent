"""Independent Python post-action verifier mirroring Milestone 6 guarantees + screenshot/OCR checks."""

from __future__ import annotations

from dataclasses import dataclass, field

import numpy as np
from visionagent_api.schemas.actions import ActionKind, ActionProposal
from visionagent_api.schemas.context import SanitizedContext
from visionagent_api.schemas.reasoning import OCRRegion

from visionagent.orchestrator.agent import is_consequential_action


@dataclass
class VerificationReport:
    """Post-action state change verification output."""

    is_verified: bool
    status: str  # VERIFIED | VERIFICATION_FAILED
    explanation: str
    retry_eligible: bool
    pixel_change_ratio: float = 0.0
    new_ocr_texts: list[str] = field(default_factory=list)


class PythonActionVerifier:
    """Verifies observable browser state changes using screenshots, OCR, and contexts."""

    @staticmethod
    def compute_screen_change_ratio(
        pre_image: np.ndarray | None,
        post_image: np.ndarray | None,
    ) -> float:
        """Compute fraction of pixels that changed significantly between two frames."""
        if pre_image is None or post_image is None:
            return 0.0
        if pre_image.shape != post_image.shape or pre_image.size == 0:
            return 1.0 if pre_image.shape != post_image.shape else 0.0
        diff = np.abs(post_image.astype(np.int16) - pre_image.astype(np.int16))
        changed = np.any(diff > 18, axis=-1) if diff.ndim == 3 else (diff > 18)
        return float(np.mean(changed))

    def verify(
        self,
        proposal: ActionProposal,
        pre_context: SanitizedContext,
        post_context: SanitizedContext,
        *,
        pre_image: np.ndarray | None = None,
        post_image: np.ndarray | None = None,
        pre_ocr: list[OCRRegion] | None = None,
        post_ocr: list[OCRRegion] | None = None,
    ) -> VerificationReport:
        """Compare pre and post screenshots, OCR regions, and contexts for genuine state changes."""
        consequential = is_consequential_action(proposal, pre_context)
        pixel_ratio = self.compute_screen_change_ratio(pre_image, post_image)

        pre_texts = {r.text.strip().lower() for r in (pre_ocr or []) if r.text.strip()}
        post_texts_raw = [r.text.strip() for r in (post_ocr or []) if r.text.strip()]
        new_ocr = [t for t in post_texts_raw if t.lower() not in pre_texts]

        if proposal.action in (
            ActionKind.DONE,
            ActionKind.FAIL,
            ActionKind.ASK_USER,
            ActionKind.WAIT,
        ):
            return VerificationReport(
                is_verified=True,
                status="VERIFIED",
                explanation=proposal.reason or f"Action '{proposal.action.value}' completed.",
                retry_eligible=False,
                pixel_change_ratio=round(pixel_ratio, 4),
                new_ocr_texts=new_ocr,
            )

        if post_context.url_sanitized != pre_context.url_sanitized:
            return VerificationReport(
                is_verified=True,
                status="VERIFIED",
                explanation="Observed page URL navigation change.",
                retry_eligible=False,
                pixel_change_ratio=round(pixel_ratio, 4),
                new_ocr_texts=new_ocr,
            )

        if post_context.page_title != pre_context.page_title:
            return VerificationReport(
                is_verified=True,
                status="VERIFIED",
                explanation="Observed document title change.",
                retry_eligible=False,
                pixel_change_ratio=round(pixel_ratio, 4),
                new_ocr_texts=new_ocr,
            )

        if proposal.action == ActionKind.TYPE and proposal.element_id is not None:
            pre_el = next((e for e in pre_context.elements if e.id == proposal.element_id), None)
            post_el = next((e for e in post_context.elements if e.id == proposal.element_id), None)
            if post_el and (pre_el is None or post_el.value != pre_el.value):
                return VerificationReport(
                    is_verified=True,
                    status="VERIFIED",
                    explanation=f"Verified input element #{proposal.element_id} value updated.",
                    retry_eligible=False,
                    pixel_change_ratio=round(pixel_ratio, 4),
                    new_ocr_texts=new_ocr,
                )

        # Detect DOM / perceived element transition
        pre_sig = [(e.id, e.type, e.label, e.value) for e in pre_context.elements]
        post_sig = [(e.id, e.type, e.label, e.value) for e in post_context.elements]
        if pre_sig != post_sig:
            return VerificationReport(
                is_verified=True,
                status="VERIFIED",
                explanation="Observed interactive UI/element state transition.",
                retry_eligible=False,
                pixel_change_ratio=round(pixel_ratio, 4),
                new_ocr_texts=new_ocr,
            )

        # Visual screenshot + OCR verification (when screenshots/OCR are supplied)
        if new_ocr:
            return VerificationReport(
                is_verified=True,
                status="VERIFIED",
                explanation=f"Verified via post-action OCR screen change ({len(new_ocr)} new text region(s)).",
                retry_eligible=False,
                pixel_change_ratio=round(pixel_ratio, 4),
                new_ocr_texts=new_ocr,
            )

        if pixel_ratio >= 0.005:
            return VerificationReport(
                is_verified=True,
                status="VERIFIED",
                explanation=f"Verified via post-action screenshot change ({pixel_ratio * 100:.2f}% pixels updated).",
                retry_eligible=False,
                pixel_change_ratio=round(pixel_ratio, 4),
                new_ocr_texts=new_ocr,
            )

        return VerificationReport(
            is_verified=False,
            status="VERIFICATION_FAILED",
            explanation=f"No observable state change detected after '{proposal.action.value}'.",
            retry_eligible=not consequential,
            pixel_change_ratio=round(pixel_ratio, 4),
            new_ocr_texts=new_ocr,
        )
