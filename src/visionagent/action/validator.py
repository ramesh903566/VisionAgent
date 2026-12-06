"""Local action proposal validator verifying context grounding and profile keys."""

from __future__ import annotations

from visionagent_api.errors import ActionValidationError
from visionagent_api.schemas.actions import ActionKind, ActionProposal
from visionagent_api.schemas.context import SanitizedContext
from visionagent_api.services.action_validator import ActionValidator


class LocalActionValidator:
    """Zero-trust client validator wrapping backend schema rules + local profile check."""

    def __init__(self) -> None:
        self._validator = ActionValidator()

    def validate(
        self,
        proposal: ActionProposal,
        context: SanitizedContext,
        profile_store: dict[str, str] | None = None,
    ) -> None:
        """Validate proposal structure, element existence, and local value_ref availability."""
        self._validator.validate_proposal(proposal, context)

        if proposal.action == ActionKind.TYPE and profile_store is not None:
            ref = proposal.value_ref or ""
            if ref not in profile_store:
                raise ActionValidationError(
                    f"Symbolic reference '{ref}' does not exist in local profile store.",
                    details={"value_ref": ref},
                )
