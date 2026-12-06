"""Independent Python post-action verifier mirroring Milestone 6 guarantees."""

from __future__ import annotations

from dataclasses import dataclass

from visionagent_api.schemas.actions import ActionKind, ActionProposal
from visionagent_api.schemas.context import SanitizedContext

from visionagent.orchestrator.agent import is_consequential_action


@dataclass
class VerificationReport:
    """Post-action state change verification output."""

    is_verified: bool
    status: str  # VERIFIED | VERIFICATION_FAILED
    explanation: str
    retry_eligible: bool


class PythonActionVerifier:
    """Verifies observable browser state changes between pre- and post-action contexts."""

    def verify(
        self,
        proposal: ActionProposal,
        pre_context: SanitizedContext,
        post_context: SanitizedContext,
    ) -> VerificationReport:
        """Compare pre and post contexts to detect genuine state transitions."""
        consequential = is_consequential_action(proposal, pre_context)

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
            )

        if post_context.url_sanitized != pre_context.url_sanitized:
            return VerificationReport(
                is_verified=True,
                status="VERIFIED",
                explanation="Observed page URL navigation change.",
                retry_eligible=False,
            )

        if post_context.page_title != pre_context.page_title:
            return VerificationReport(
                is_verified=True,
                status="VERIFIED",
                explanation="Observed document title change.",
                retry_eligible=False,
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
                )

        # Detect DOM structure mutation
        pre_sig = [(e.id, e.type, e.label, e.value) for e in pre_context.elements]
        post_sig = [(e.id, e.type, e.label, e.value) for e in post_context.elements]
        if pre_sig != post_sig:
            return VerificationReport(
                is_verified=True,
                status="VERIFIED",
                explanation="Observed interactive DOM state transition.",
                retry_eligible=False,
            )

        return VerificationReport(
            is_verified=False,
            status="VERIFICATION_FAILED",
            explanation=f"No observable state change detected after '{proposal.action.value}'.",
            retry_eligible=not consequential,
        )
