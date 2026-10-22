"""Unit tests for the ActionValidator service."""

import pytest

from visionagent_api.errors import ActionValidationError
from visionagent_api.schemas.actions import ActionKind, ActionProposal, ScrollDirection
from visionagent_api.services.action_validator import ActionValidator


class TestActionValidator:
    """Action validator test suite."""

    @pytest.fixture
    def validator(self) -> ActionValidator:
        return ActionValidator()

    def test_valid_click_passes(self, validator, sample_context):
        proposal = ActionProposal(
            action=ActionKind.CLICK,
            element_id=3,  # Button in sample_context
            reason="Click submit",
            confidence=0.9,
        )
        validator.validate_proposal(proposal, sample_context)

    def test_invented_element_id_rejected(self, validator, sample_context):
        proposal = ActionProposal(
            action=ActionKind.CLICK,
            element_id=999,  # Does not exist in context
            reason="Click nonexistent button",
            confidence=0.9,
        )
        with pytest.raises(ActionValidationError) as exc:
            validator.validate_proposal(proposal, sample_context)
        assert "does not exist in current perception context" in str(exc.value)

    def test_type_on_non_input_element_rejected(self, validator, sample_context):
        proposal = ActionProposal(
            action=ActionKind.TYPE,
            element_id=4,  # Link in sample_context
            value_ref="profile.query",
            reason="Type into link",
            confidence=0.8,
        )
        with pytest.raises(ActionValidationError) as exc:
            validator.validate_proposal(proposal, sample_context)
        assert "Cannot execute 'type' action on element #4 of type 'link'" in str(exc.value)

    def test_valid_type_passes(self, validator, sample_context):
        proposal = ActionProposal(
            action=ActionKind.TYPE,
            element_id=1,  # Input in sample_context
            value_ref="profile.email",
            reason="Enter email",
            confidence=0.9,
        )
        validator.validate_proposal(proposal, sample_context)

    def test_select_on_non_select_element_rejected(self, validator, sample_context):
        proposal = ActionProposal(
            action=ActionKind.SELECT,
            element_id=3,  # Button in sample_context
            option="US",
            reason="Select option",
            confidence=0.8,
        )
        with pytest.raises(ActionValidationError) as exc:
            validator.validate_proposal(proposal, sample_context)
        assert "Cannot execute 'select' action on element #3" in str(exc.value)

    def test_valid_select_passes(self, validator, sample_context):
        proposal = ActionProposal(
            action=ActionKind.SELECT,
            element_id=5,  # Select in sample_context
            option="India",
            reason="Select country",
            confidence=0.9,
        )
        validator.validate_proposal(proposal, sample_context)

    def test_valid_scroll_passes(self, validator, sample_context):
        proposal = ActionProposal(
            action=ActionKind.SCROLL,
            direction=ScrollDirection.DOWN,
            amount=500,
            confidence=0.85,
        )
        validator.validate_proposal(proposal, sample_context)

    def test_valid_wait_passes(self, validator, sample_context):
        proposal = ActionProposal(
            action=ActionKind.WAIT,
            duration_ms=1000,
            confidence=0.95,
        )
        validator.validate_proposal(proposal, sample_context)

    def test_valid_ask_user_passes(self, validator, sample_context):
        proposal = ActionProposal(
            action=ActionKind.ASK_USER,
            reason="Please confirm submit",
            confidence=0.8,
        )
        validator.validate_proposal(proposal, sample_context)
