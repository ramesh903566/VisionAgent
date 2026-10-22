"""Action proposal validator ensuring structural safety and context consistency."""

from visionagent_api.errors import ActionValidationError
from visionagent_api.schemas.actions import ActionKind, ActionProposal
from visionagent_api.schemas.context import SanitizedContext


class ActionValidator:
    """Validates proposed browser actions against the provided perception context."""

    def validate_proposal(self, proposal: ActionProposal, context: SanitizedContext) -> None:
        """Validate proposed action against context elements and domain rules.

        Raises ActionValidationError if the action is invalid or hallucinates elements.
        """
        existing_element_ids: set[int] = {elem.id for elem in context.elements}
        element_map = {elem.id: elem for elem in context.elements}

        # 1. Element reference validation
        if proposal.element_id is not None and proposal.element_id not in existing_element_ids:
            raise ActionValidationError(
                f"Element ID {proposal.element_id} referenced in action '{proposal.action.value}' does not exist in current perception context",
                details={"element_id": proposal.element_id, "action": proposal.action.value},
            )

        # 2. Per-action semantic checks
        if proposal.action == ActionKind.CLICK:
            if proposal.element_id is None:
                raise ActionValidationError("Action 'click' requires 'element_id'")

        elif proposal.action == ActionKind.TYPE:
            if proposal.element_id is None:
                raise ActionValidationError("Action 'type' requires 'element_id'")
            target_elem = element_map[proposal.element_id]
            if target_elem.type not in {"input", "textarea", "combobox", "generic"}:
                raise ActionValidationError(
                    f"Cannot execute 'type' action on element #{proposal.element_id} of type '{target_elem.type}'",
                    details={"element_id": proposal.element_id, "type": target_elem.type},
                )
            if not proposal.value_ref:
                raise ActionValidationError("Action 'type' requires 'value_ref'")
            if "@" in proposal.value_ref:
                raise ActionValidationError(
                    "Action 'type' 'value_ref' must be a symbolic reference (e.g. 'profile.email'), never a raw email or literal",
                    details={"value_ref": proposal.value_ref},
                )

        elif proposal.action == ActionKind.SELECT:
            if proposal.element_id is None:
                raise ActionValidationError("Action 'select' requires 'element_id'")
            target_elem = element_map[proposal.element_id]
            if target_elem.type not in {"select", "combobox", "generic"}:
                raise ActionValidationError(
                    f"Cannot execute 'select' action on element #{proposal.element_id} of type '{target_elem.type}'",
                    details={"element_id": proposal.element_id, "type": target_elem.type},
                )
            if not proposal.option:
                raise ActionValidationError("Action 'select' requires 'option'")

        elif proposal.action == ActionKind.SCROLL:
            if proposal.direction is None:
                raise ActionValidationError("Action 'scroll' requires 'direction'")
            if proposal.amount is None or not (50 <= proposal.amount <= 2000):
                raise ActionValidationError(
                    f"Scroll amount '{proposal.amount}' must be bounded between 50 and 2000 CSS pixels"
                )

        elif proposal.action == ActionKind.WAIT:
            if proposal.duration_ms is None or not (100 <= proposal.duration_ms <= 30000):
                raise ActionValidationError(
                    f"Wait duration '{proposal.duration_ms}' ms must be bounded between 100 and 30000 ms"
                )

        elif proposal.action in (ActionKind.DONE, ActionKind.FAIL, ActionKind.ASK_USER) and (
            not proposal.reason or not proposal.reason.strip()
        ):
            raise ActionValidationError(
                f"Action '{proposal.action.value}' requires an explanatory 'reason'"
            )

        # 3. Confidence range validation
        if not (0.0 <= proposal.confidence <= 1.0):
            raise ActionValidationError(
                f"Confidence '{proposal.confidence}' must be between 0.0 and 1.0"
            )
