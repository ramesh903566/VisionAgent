"""Local Playwright reference action executor for VisionAgent."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any

from visionagent_api.errors import ActionValidationError
from visionagent_api.schemas.actions import ActionKind, ActionProposal
from visionagent_api.schemas.context import SanitizedContext

from visionagent.action.validator import LocalActionValidator
from visionagent.orchestrator.agent import is_consequential_action


@dataclass
class ExecutionOutcome:
    """Truthful local execution outcome returned by PlaywrightActionExecutor."""

    success: bool
    status: str  # EXECUTED_UNVERIFIED | AWAITING_CONFIRMATION | REJECTED | FAILED
    message: str


class PlaywrightActionExecutor:
    """Executes validated ActionProposal instances on a Playwright Page without raw eval."""

    def __init__(self, validator: LocalActionValidator | None = None) -> None:
        self.validator = validator or LocalActionValidator()

    def execute(
        self,
        page: Any,
        proposal: ActionProposal,
        context: SanitizedContext,
        profile_store: dict[str, str] | None = None,
        user_confirmed: bool = False,
    ) -> ExecutionOutcome:
        """Execute a validated ActionProposal against bounded Playwright primitives."""
        try:
            self.validator.validate(proposal, context, profile_store)
        except ActionValidationError as exc:
            return ExecutionOutcome(success=False, status="REJECTED", message=exc.message)

        if is_consequential_action(proposal, context) and not user_confirmed:
            return ExecutionOutcome(
                success=False,
                status="AWAITING_CONFIRMATION",
                message="Consequential action requires explicit user confirmation.",
            )

        if proposal.action in (ActionKind.DONE, ActionKind.FAIL, ActionKind.ASK_USER):
            return ExecutionOutcome(
                success=True,
                status="EXECUTED_UNVERIFIED",
                message=proposal.reason
                or f"Recorded terminal/informative '{proposal.action.value}'.",
            )

        if proposal.action == ActionKind.WAIT:
            page.wait_for_timeout(proposal.duration_ms or 500)
            return ExecutionOutcome(
                success=True,
                status="EXECUTED_UNVERIFIED",
                message=f"Waited {proposal.duration_ms}ms.",
            )

        if proposal.action == ActionKind.SCROLL:
            dx, dy = 0, 0
            amt = proposal.amount or 300
            if proposal.direction and proposal.direction.value == "down":
                dy = amt
            elif proposal.direction and proposal.direction.value == "up":
                dy = -amt
            elif proposal.direction and proposal.direction.value == "right":
                dx = amt
            elif proposal.direction and proposal.direction.value == "left":
                dx = -amt
            page.mouse.wheel(dx, dy)
            return ExecutionOutcome(
                success=True,
                status="EXECUTED_UNVERIFIED",
                message=f"Scrolled {proposal.direction.value if proposal.direction else 'down'} by {amt}px.",
            )

        elem = next((e for e in context.elements if e.id == proposal.element_id), None)
        if not elem or not elem.bounds or len(elem.bounds) != 4:
            return ExecutionOutcome(
                success=False,
                status="FAILED",
                message=f"Target element #{proposal.element_id} lacks viewport bounds for grounded execution.",
            )

        x, y, w, h = elem.bounds
        cx, cy = x + (w / 2.0), y + (h / 2.0)

        if proposal.action == ActionKind.CLICK:
            page.mouse.click(cx, cy)
            return ExecutionOutcome(
                success=True,
                status="EXECUTED_UNVERIFIED",
                message=f"Clicked element #{elem.id} at ({int(cx)}, {int(cy)}).",
            )

        if proposal.action == ActionKind.TYPE:
            ref = proposal.value_ref or ""
            resolved = (profile_store or {}).get(ref, ref)
            page.mouse.click(cx, cy)
            page.keyboard.type(resolved)
            return ExecutionOutcome(
                success=True,
                status="EXECUTED_UNVERIFIED",
                message=f"Typed symbolic reference '{ref}' into element #{elem.id}.",
            )

        if proposal.action == ActionKind.SELECT:
            page.mouse.click(cx, cy)
            if proposal.option:
                page.keyboard.type(proposal.option)
                page.keyboard.press("Enter")
            return ExecutionOutcome(
                success=True,
                status="EXECUTED_UNVERIFIED",
                message=f"Selected option on element #{elem.id}.",
            )

        return ExecutionOutcome(success=False, status="FAILED", message="Unsupported action kind.")
