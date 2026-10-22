"""Unit tests for Pydantic request, response, and action models."""

import pytest
from pydantic import ValidationError

from visionagent_api.schemas.actions import ActionKind, ActionProposal, ScrollDirection
from visionagent_api.schemas.context import SanitizedContext, SanitizedElement
from visionagent_api.schemas.reasoning import ReasoningRequest


class TestSanitizedContextSchemas:
    """Test element and context validation."""

    def test_valid_element(self):
        elem = SanitizedElement(id=1, type="button", label="Submit", value=None)
        assert elem.id == 1
        assert elem.type == "button"
        assert elem.label == "Submit"

    def test_element_unsupported_type(self):
        with pytest.raises(ValidationError) as exc:
            SanitizedElement(id=1, type="malicious_custom_tag", label="Click")
        assert "Unsupported element type" in str(exc.value)

    def test_element_extra_fields_forbidden(self):
        with pytest.raises(ValidationError):
            SanitizedElement(id=1, type="button", label="OK", malicious_payload="123")  # type: ignore

    def test_valid_context(self):
        ctx = SanitizedContext(
            page_title="Test Page",
            url_sanitized="https://example.com/test",
            elements=[SanitizedElement(id=0, type="input", label="Query", value="[TEXT_1]")],
            image_included=False,
        )
        assert ctx.page_title == "Test Page"
        assert len(ctx.elements) == 1
        assert not ctx.image_included

    def test_context_invalid_url(self):
        with pytest.raises(ValidationError) as exc:
            SanitizedContext(
                page_title="Test",
                url_sanitized="ftp://invalid.scheme/file",
                elements=[],
            )
        assert "Invalid URL format" in str(exc.value)

    def test_context_extra_fields_forbidden(self):
        with pytest.raises(ValidationError):
            SanitizedContext(
                page_title="Test",
                url_sanitized="https://example.com",
                elements=[],
                raw_dom="<html>...</html>",  # type: ignore
            )


class TestActionProposalSchemas:
    """Test action proposal validation rules."""

    def test_valid_click_action(self):
        proposal = ActionProposal(
            action=ActionKind.CLICK,
            element_id=10,
            reason="Click login",
            confidence=0.95,
        )
        assert proposal.action == ActionKind.CLICK
        assert proposal.element_id == 10

    def test_click_missing_element_id(self):
        with pytest.raises(ValidationError) as exc:
            ActionProposal(action=ActionKind.CLICK, confidence=0.9)
        assert "Action 'click' requires 'element_id'" in str(exc.value)

    def test_valid_type_action(self):
        proposal = ActionProposal(
            action=ActionKind.TYPE,
            element_id=5,
            value_ref="profile.email",
            reason="Enter email",
            confidence=0.89,
        )
        assert proposal.value_ref == "profile.email"

    def test_type_missing_value_ref(self):
        with pytest.raises(ValidationError) as exc:
            ActionProposal(action=ActionKind.TYPE, element_id=5, confidence=0.8)
        assert "requires a non-empty 'value_ref'" in str(exc.value)

    def test_type_rejects_raw_email_in_value_ref(self):
        with pytest.raises(ValidationError) as exc:
            ActionProposal(
                action=ActionKind.TYPE,
                element_id=5,
                value_ref="user@example.com",
                confidence=0.8,
            )
        assert "must be a symbolic reference" in str(exc.value)

    def test_valid_scroll_action(self):
        proposal = ActionProposal(
            action=ActionKind.SCROLL,
            direction=ScrollDirection.DOWN,
            amount=400,
            confidence=0.9,
        )
        assert proposal.direction == ScrollDirection.DOWN
        assert proposal.amount == 400

    def test_scroll_out_of_bounds(self):
        with pytest.raises(ValidationError):
            ActionProposal(
                action=ActionKind.SCROLL,
                direction=ScrollDirection.DOWN,
                amount=20,  # Below minimum 50
                confidence=0.9,
            )
        with pytest.raises(ValidationError):
            ActionProposal(
                action=ActionKind.SCROLL,
                direction=ScrollDirection.DOWN,
                amount=5000,  # Above maximum 2000
                confidence=0.9,
            )

    def test_valid_wait_action(self):
        proposal = ActionProposal(
            action=ActionKind.WAIT,
            duration_ms=1500,
            confidence=0.95,
        )
        assert proposal.duration_ms == 1500

    def test_wait_out_of_bounds(self):
        with pytest.raises(ValidationError):
            ActionProposal(action=ActionKind.WAIT, duration_ms=50, confidence=0.9)  # < 100
        with pytest.raises(ValidationError):
            ActionProposal(action=ActionKind.WAIT, duration_ms=45000, confidence=0.9)  # > 30000

    def test_done_fail_ask_user_require_reason(self):
        with pytest.raises(ValidationError) as exc:
            ActionProposal(action=ActionKind.DONE, confidence=0.95)
        assert "requires an explanatory 'reason'" in str(exc.value)

        with pytest.raises(ValidationError) as exc:
            ActionProposal(action=ActionKind.ASK_USER, confidence=0.7)
        assert "requires an explanatory 'reason'" in str(exc.value)

    def test_confidence_bounds(self):
        with pytest.raises(ValidationError):
            ActionProposal(action=ActionKind.DONE, reason="Done", confidence=1.5)
        with pytest.raises(ValidationError):
            ActionProposal(action=ActionKind.DONE, reason="Done", confidence=-0.1)

    def test_action_id_must_be_uuid(self):
        with pytest.raises(ValidationError) as exc:
            ActionProposal(
                action_id="not-a-uuid",
                action=ActionKind.DONE,
                reason="Done",
                confidence=0.9,
            )
        assert "must be a valid UUID" in str(exc.value)


class TestReasoningRequestSchemas:
    """Test reasoning request validation."""

    def test_valid_request(self, sample_context):
        req = ReasoningRequest(
            conversation_id="e2a4a350-13b3-4f8e-8a21-93c6f8b501d2",
            task_id="9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
            target_tab_id="tab-1",
            task="Find jobs",
            context=sample_context,
        )
        assert req.target_tab_id == "tab-1"

    def test_invalid_uuid(self, sample_context):
        with pytest.raises(ValidationError) as exc:
            ReasoningRequest(
                conversation_id="invalid-uuid",
                task_id="9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
                target_tab_id="tab-1",
                task="Find jobs",
                context=sample_context,
            )
        assert "must be a valid UUID" in str(exc.value)

    def test_empty_task_rejected(self, sample_context):
        with pytest.raises(ValidationError):
            ReasoningRequest(
                conversation_id="e2a4a350-13b3-4f8e-8a21-93c6f8b501d2",
                task_id="9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
                target_tab_id="tab-1",
                task="   ",
                context=sample_context,
            )

    def test_unknown_fields_rejected(self, sample_context):
        with pytest.raises(ValidationError):
            ReasoningRequest(
                conversation_id="e2a4a350-13b3-4f8e-8a21-93c6f8b501d2",
                task_id="9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
                target_tab_id="tab-1",
                task="Find jobs",
                context=sample_context,
                unknown_extra_param="exploit",  # type: ignore
            )
