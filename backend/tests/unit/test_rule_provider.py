"""Unit tests for the deterministic RuleProvider."""

import pytest

from visionagent_api.providers.rule_provider import RuleProvider
from visionagent_api.schemas.actions import ActionKind, ScrollDirection
from visionagent_api.schemas.reasoning import ReasoningRequest


class TestRuleProvider:
    """Rule provider test suite."""

    @pytest.fixture
    def provider(self) -> RuleProvider:
        return RuleProvider()

    @pytest.mark.asyncio
    async def test_health_check(self, provider):
        assert await provider.check_health() is True

    @pytest.mark.asyncio
    async def test_click_matching_element(self, provider, sample_context):
        req = ReasoningRequest(
            conversation_id="e2a4a350-13b3-4f8e-8a21-93c6f8b501d2",
            task_id="9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
            target_tab_id="tab-1",
            task="Click on Submit Application button",
            context=sample_context,
        )
        proposal = await provider.reason(req)
        assert proposal.action == ActionKind.CLICK
        assert proposal.element_id == 3  # Button in sample_context
        assert proposal.confidence >= 0.9

    @pytest.mark.asyncio
    async def test_type_matching_element(self, provider, sample_context):
        req = ReasoningRequest(
            conversation_id="e2a4a350-13b3-4f8e-8a21-93c6f8b501d2",
            task_id="9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
            target_tab_id="tab-1",
            task="Enter email into the form",
            context=sample_context,
        )
        proposal = await provider.reason(req)
        assert proposal.action == ActionKind.TYPE
        assert proposal.element_id == 1  # Input Email in sample_context
        assert proposal.value_ref == "profile.email"

    @pytest.mark.asyncio
    async def test_scroll_down(self, provider, sample_context):
        req = ReasoningRequest(
            conversation_id="e2a4a350-13b3-4f8e-8a21-93c6f8b501d2",
            task_id="9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
            target_tab_id="tab-1",
            task="Scroll down to view footer",
            context=sample_context,
        )
        proposal = await provider.reason(req)
        assert proposal.action == ActionKind.SCROLL
        assert proposal.direction == ScrollDirection.DOWN
        assert proposal.amount == 500

    @pytest.mark.asyncio
    async def test_wait_action(self, provider, sample_context):
        req = ReasoningRequest(
            conversation_id="e2a4a350-13b3-4f8e-8a21-93c6f8b501d2",
            task_id="9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
            target_tab_id="tab-1",
            task="Wait 4 seconds for page to load",
            context=sample_context,
        )
        proposal = await provider.reason(req)
        assert proposal.action == ActionKind.WAIT
        assert proposal.duration_ms == 4000

    @pytest.mark.asyncio
    async def test_done_action(self, provider, sample_context):
        req = ReasoningRequest(
            conversation_id="e2a4a350-13b3-4f8e-8a21-93c6f8b501d2",
            task_id="9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
            target_tab_id="tab-1",
            task="Task is complete, everything is done",
            context=sample_context,
        )
        proposal = await provider.reason(req)
        assert proposal.action == ActionKind.DONE

    @pytest.mark.asyncio
    async def test_fallback_to_ask_user(self, provider, sample_context):
        req = ReasoningRequest(
            conversation_id="e2a4a350-13b3-4f8e-8a21-93c6f8b501d2",
            task_id="9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
            target_tab_id="tab-1",
            task="Do something completely ambiguous with no match",
            context=sample_context,
        )
        proposal = await provider.reason(req)
        assert proposal.action == ActionKind.ASK_USER
        assert proposal.element_id is None  # Never invents element IDs
        assert proposal.reason is not None

    @pytest.mark.asyncio
    async def test_determinism(self, provider, sample_reasoning_request):
        """RuleProvider must produce identical outputs for the same input."""
        p1 = await provider.reason(sample_reasoning_request)
        p2 = await provider.reason(sample_reasoning_request)
        assert p1.action == p2.action
        assert p1.element_id == p2.element_id
        assert p1.value_ref == p2.value_ref
        assert p1.confidence == p2.confidence
