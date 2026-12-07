"""Deterministic rule-based reasoning provider for offline testing and development."""

import re

from visionagent_api.providers.base import BaseReasoningProvider
from visionagent_api.schemas.actions import ActionKind, ActionProposal, ScrollDirection
from visionagent_api.schemas.context import SanitizedElement
from visionagent_api.schemas.reasoning import ReasoningRequest


class RuleProvider(BaseReasoningProvider):
    """Deterministic, rule-based reasoning provider.

    Inspects user task keywords against perception context elements.
    If ambiguous or no match is found, safely emits an `ask_user` action.
    Never invents nonexistent element IDs.
    """

    name: str = "rule"

    async def check_health(self) -> bool:
        """Rule provider is an in-process deterministic engine and always available."""
        return True

    async def reason(self, request: ReasoningRequest) -> ActionProposal:
        """Infer best browser action proposal using deterministic heuristic rules."""
        task_lower = request.task.lower().strip()
        elements = request.context.elements

        # 1. Done/Completion patterns
        if re.search(r"\b(done|finish|finished|completed?|all done)\b", task_lower):
            return ActionProposal(
                action=ActionKind.DONE,
                reason=f"Goal '{request.task}' recognized as completed.",
                confidence=0.95,
            )

        # 2. Scroll patterns
        if re.search(r"\b(scroll down|scroll bottom|page down)\b", task_lower):
            return ActionProposal(
                action=ActionKind.SCROLL,
                direction=ScrollDirection.DOWN,
                amount=500,
                reason="Scrolling down to reveal more page content.",
                confidence=0.90,
            )
        if re.search(r"\b(scroll up|scroll top|page up)\b", task_lower):
            return ActionProposal(
                action=ActionKind.SCROLL,
                direction=ScrollDirection.UP,
                amount=500,
                reason="Scrolling up towards top of page.",
                confidence=0.90,
            )

        # 3. Wait patterns
        if re.search(r"\b(wait|pause|sleep)\b", task_lower):
            # Parse duration if provided (e.g. wait 5 seconds)
            sec_match = re.search(r"(\d+)\s*(?:s|sec|seconds?)", task_lower)
            duration_ms = min(int(sec_match.group(1)) * 1000, 30000) if sec_match else 2000
            duration_ms = max(duration_ms, 500)
            return ActionProposal(
                action=ActionKind.WAIT,
                duration_ms=duration_ms,
                reason=f"Waiting {duration_ms} ms as requested.",
                confidence=0.90,
            )

        # 4. Type / Input patterns
        if re.search(r"\b(type|enter|fill|input|write)\b", task_lower):
            # Look for input element matching keywords (email, username, search, name, etc.)
            matched_input, value_ref = self._find_matching_input(task_lower, elements)
            if matched_input:
                return ActionProposal(
                    action=ActionKind.TYPE,
                    element_id=matched_input.id,
                    value_ref=value_ref,
                    reason=f"Enter {value_ref} into input field '{matched_input.label or matched_input.type}'.",
                    confidence=0.88,
                )

        # 5. Click / Submit / Select patterns
        if re.search(r"\b(click|tap|press|open|select|submit|hit)\b", task_lower):
            matched_click = self._find_matching_clickable(task_lower, elements)
            if matched_click:
                return ActionProposal(
                    action=ActionKind.CLICK,
                    element_id=matched_click.id,
                    reason=f"Click interactive element '{matched_click.label or matched_click.type}'.",
                    confidence=0.92,
                )

        # 6. Fallback matching: If user mentions a specific label directly (e.g. "Submit Application")
        matched_elem = self._find_element_by_label_similarity(task_lower, elements)
        if matched_elem:
            if matched_elem.type in {"input", "textarea"}:
                return ActionProposal(
                    action=ActionKind.TYPE,
                    element_id=matched_elem.id,
                    value_ref="profile.query",
                    reason=f"Type into '{matched_elem.label}'.",
                    confidence=0.80,
                )
            else:
                return ActionProposal(
                    action=ActionKind.CLICK,
                    element_id=matched_elem.id,
                    reason=f"Click '{matched_elem.label}'.",
                    confidence=0.85,
                )

        # 7. Safe fallback when intent or target cannot be confidently determined
        return ActionProposal(
            action=ActionKind.ASK_USER,
            reason=f"Could not determine a safe browser action for '{request.task}'. Please clarify or select a target element.",
            confidence=0.60,
        )

    def _find_matching_input(
        self, task_lower: str, elements: list[SanitizedElement]
    ) -> tuple[SanitizedElement | None, str]:
        """Find an input element matching task hints, returning element and symbolic value_ref."""
        input_elements = [e for e in elements if e.type in {"input", "textarea", "combobox"}]

        # Check specific fields using word boundaries first to avoid substring collisions (e.g. 'to' in 'into')
        for field in [
            "email",
            "username",
            "password",
            "subject",
            "recipient",
            "to",
            "body",
            "message",
            "name",
            "phone",
            "address",
            "search",
            "query",
        ]:
            if re.search(rf"\b{re.escape(field)}\b", task_lower):
                for elem in input_elements:
                    lbl = (elem.label or "").lower()
                    if re.search(rf"\b{re.escape(field)}\b", lbl):
                        return elem, f"profile.{field}"
                for elem in input_elements:
                    lbl = (elem.label or "").lower()
                    if field in lbl:
                        return elem, f"profile.{field}"

        # Word-boundary label match before substring fallback
        for elem in input_elements:
            lbl = (elem.label or "").lower().strip()
            if lbl and re.search(rf"\b{re.escape(lbl)}\b", task_lower):
                return elem, "profile.default"

        for elem in input_elements:
            lbl = (elem.label or "").lower().strip()
            if lbl and len(lbl) > 2 and lbl in task_lower:
                return elem, "profile.default"

        # If only one input element exists, assume it is the intended field
        if len(input_elements) == 1:
            return input_elements[0], "profile.default"

        return None, ""

    def _find_matching_clickable(
        self, task_lower: str, elements: list[SanitizedElement]
    ) -> SanitizedElement | None:
        """Find a clickable element matching task keywords."""
        clickables = [
            e
            for e in elements
            if e.type in {"button", "link", "checkbox", "radio", "tab", "generic"}
        ]

        # Priority: Exact or high-confidence label match (also tolerate OCR missing spaces like 'ConfirmAction')
        task_compact = re.sub(r"\s+", "", task_lower)
        for elem in clickables:
            lbl = (elem.label or "").lower().strip()
            lbl_compact = re.sub(r"\s+", "", lbl)
            if lbl and (
                lbl in task_lower
                or task_lower in lbl
                or (len(lbl_compact) > 3 and lbl_compact in task_compact)
            ):
                return elem

        # Look for submit button if 'submit' in task
        if "submit" in task_lower:
            for elem in clickables:
                lbl = (elem.label or "").lower()
                if "submit" in lbl or "apply" in lbl or "send" in lbl:
                    return elem

        return None

    def _find_element_by_label_similarity(
        self, task_lower: str, elements: list[SanitizedElement]
    ) -> SanitizedElement | None:
        """Check if any element label is mentioned in the task prompt."""
        for elem in elements:
            lbl = (elem.label or "").lower().strip()
            if lbl and len(lbl) > 2 and lbl in task_lower:
                return elem
        return None
