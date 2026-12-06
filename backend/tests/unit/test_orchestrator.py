"""Unit tests for VisionAgent Python Orchestrator (Milestone 7).

Covers TaskPlanner, TabManager, and AgentOrchestrator including:
- Goal decomposition and topological dependency ordering
- Cycle detection and immutability of completed subgoals
- Tab lease management, isolation, and generation tracking
- Consequential action safety gates
- Execution limits (iterations, actions, timeout)
- Repeated no-op action prevention
- Pause, resume, and cancellation lifecycle
"""

import time

import pytest
from visionagent.orchestrator.agent import (
    AgentOrchestrator,
    OrchestrationLimits,
    OrchestrationStatus,
)
from visionagent.orchestrator.planner import (
    Subgoal,
    SubgoalStatus,
    TaskPlanner,
    TaskPlanStatus,
)
from visionagent.orchestrator.tab_manager import TabManager

from visionagent_api.schemas.actions import ActionKind, ActionProposal
from visionagent_api.schemas.context import SanitizedContext, SanitizedElement


# ---------------------------------------------------------------------------
# Mock Provider for Testing
# ---------------------------------------------------------------------------
class DummyReasoningProvider:
    """Mock provider returning scripted or dynamic responses."""

    def __init__(self, proposals: list[ActionProposal] | None = None) -> None:
        self.proposals = list(proposals or [])
        self.call_count = 0

    def reason(self, request) -> ActionProposal:
        self.call_count += 1
        if self.proposals:
            return self.proposals.pop(0)
        return ActionProposal(
            action=ActionKind.DONE,
            reason="Default dummy completion",
            confidence=1.0,
        )


@pytest.fixture(autouse=True)
def reset_singletons():
    """Reset orchestrator and tab manager singletons between tests."""
    TabManager.reset_instance()
    AgentOrchestrator.reset_instance()
    yield
    TabManager.reset_instance()
    AgentOrchestrator.reset_instance()


def make_context(elements: list[SanitizedElement] | None = None) -> SanitizedContext:
    return SanitizedContext(
        url_sanitized="https://example.com",
        page_title="Example Page",
        elements=elements
        or [
            SanitizedElement(id=1, type="button", label="Search"),
            SanitizedElement(id=2, type="input", label="Query Input"),
            SanitizedElement(id=3, type="button", label="Delete Account"),
        ],
    )


# ===========================================================================
# TaskPlanner Tests
# ===========================================================================
class TestTaskPlanner:
    def test_creates_default_plan_from_goal(self):
        plan = TaskPlanner.create_plan("search for laptop")
        assert plan.status == TaskPlanStatus.IN_PROGRESS
        assert len(plan.subgoals) == 3
        assert plan.subgoals[0].id == "step-1"
        assert plan.subgoals[1].depends_on == ["step-1"]
        assert plan.subgoals[2].depends_on == ["step-2"]

    def test_detects_cyclic_dependency(self):
        subgoals = [
            Subgoal(id="a", title="A", description="A", depends_on=["b"]),
            Subgoal(id="b", title="B", description="B", depends_on=["a"]),
        ]
        with pytest.raises(ValueError, match="Cyclic dependency"):
            TaskPlanner.create_plan("Cycle goal", custom_subgoals=subgoals)

    def test_detects_self_dependency(self):
        subgoals = [
            Subgoal(id="self", title="Self", description="Self", depends_on=["self"]),
        ]
        with pytest.raises(ValueError, match="cannot depend on itself"):
            TaskPlanner.create_plan("Self goal", custom_subgoals=subgoals)

    def test_detects_non_existent_dependency(self):
        subgoals = [
            Subgoal(id="a", title="A", description="A", depends_on=["ghost"]),
        ]
        with pytest.raises(ValueError, match="non-existent"):
            TaskPlanner.create_plan("Ghost goal", custom_subgoals=subgoals)

    def test_enforces_immutability_of_completed_subgoals(self):
        plan = TaskPlanner.create_plan("search for laptop")
        first_id = plan.subgoals[0].id

        TaskPlanner.update_subgoal_status(plan, first_id, SubgoalStatus.COMPLETED)
        assert plan.subgoals[0].status == SubgoalStatus.COMPLETED
        assert plan.subgoals[0].completed_at is not None

        # Re-marking as in_progress or failed must fail
        with pytest.raises(ValueError, match="Cannot modify status of completed subgoal"):
            TaskPlanner.update_subgoal_status(plan, first_id, SubgoalStatus.IN_PROGRESS)

    def test_get_next_eligible_subgoal_respects_dependencies(self):
        plan = TaskPlanner.create_plan("search for laptop")
        step1, step2, _step3 = plan.subgoals

        # Initially step1 is eligible
        eligible = TaskPlanner.get_next_eligible_subgoal(plan)
        assert eligible is not None
        assert eligible.id == step1.id

        # Mark step1 complete
        TaskPlanner.update_subgoal_status(plan, step1.id, SubgoalStatus.COMPLETED)

        # Now step2 is eligible
        eligible2 = TaskPlanner.get_next_eligible_subgoal(plan)
        assert eligible2 is not None
        assert eligible2.id == step2.id

    def test_replan_preserves_completed_subgoals(self):
        plan = TaskPlanner.create_plan("search for laptop")
        step1 = plan.subgoals[0]
        TaskPlanner.update_subgoal_status(plan, step1.id, SubgoalStatus.COMPLETED)

        recovery = [
            Subgoal(
                id="rec-1",
                title="Handle Captcha",
                description="Solve visual prompt",
                action_hints=["ask_user"],
            )
        ]
        replanned = TaskPlanner.replan(plan, "Encountered CAPTCHA", recovery)

        # Completed step1 is still intact
        assert replanned.subgoals[0].id == step1.id
        assert replanned.subgoals[0].status == SubgoalStatus.COMPLETED
        # Recovery step is present
        assert any(s.id == "rec-1" for s in replanned.subgoals)


# ===========================================================================
# TabManager Tests
# ===========================================================================
class TestTabManager:
    def test_exclusive_lease_acquisition_and_conflict(self):
        tm = TabManager.get_instance()
        assert tm.acquire_lease("task-1", tab_id=101) is True
        # Same task can acquire/renew
        assert tm.acquire_lease("task-1", tab_id=101) is True
        # Conflicting task is rejected
        assert tm.acquire_lease("task-2", tab_id=101) is False

    def test_lease_expiration_and_release(self):
        tm = TabManager.get_instance()
        assert tm.acquire_lease("task-1", tab_id=202, expires_in_sec=0.01) is True
        time.sleep(0.02)
        # Expired lease can be acquired by another task
        assert tm.acquire_lease("task-2", tab_id=202) is True

    def test_generation_tracking_and_perception_cache(self):
        tm = TabManager.get_instance()
        ctx1 = make_context()
        gen1 = tm.record_perception(tab_id=303, context=ctx1)
        assert gen1 == 1

        ctx2 = make_context()
        gen2 = tm.record_perception(tab_id=303, context=ctx2)
        assert gen2 == 2

        assert tm.validate_generation(303, expected_generation=2) is True
        assert tm.validate_generation(303, expected_generation=1) is False

        cached_ctx, _, cached_gen = tm.get_cached_perception(303)
        assert cached_gen == 2
        assert cached_ctx is not None

    def test_switch_task_tab(self):
        tm = TabManager.get_instance()
        tm.acquire_lease("task-1", tab_id=401)
        assert tm.validate_tab_ownership("task-1", 401) is True

        # Switch to tab 402
        switched = tm.switch_task_tab("task-1", new_tab_id=402, current_tab_id=401)
        assert switched is True
        assert tm.validate_tab_ownership("task-1", 402) is True
        assert tm.validate_tab_ownership("task-1", 401) is False


# ===========================================================================
# AgentOrchestrator Tests
# ===========================================================================
class TestAgentOrchestrator:
    def test_multi_step_task_completion(self):
        orch = AgentOrchestrator.get_instance()
        ctx = make_context()

        provider = DummyReasoningProvider(
            [
                ActionProposal(
                    action=ActionKind.TYPE,
                    element_id=2,
                    value_ref="profile.query",
                    confidence=0.9,
                ),
                ActionProposal(
                    action=ActionKind.CLICK,
                    element_id=1,
                    confidence=0.95,
                ),
                ActionProposal(
                    action=ActionKind.DONE,
                    reason="Goal satisfied",
                    confidence=1.0,
                ),
            ]
        )

        session = orch.start_task("test-task-1", "search for laptop", target_tab_id=10)
        assert session.status == OrchestrationStatus.PLANNING

        # Step 1: Type
        p1 = orch.step("test-task-1", ctx, provider)
        assert p1.action == ActionKind.TYPE
        assert session.iteration == 1

        # Step 2: Click
        p2 = orch.step("test-task-1", ctx, provider)
        assert p2.action == ActionKind.CLICK
        assert session.iteration == 2

        # Step 3: Done
        p3 = orch.step("test-task-1", ctx, provider)
        assert p3.action == ActionKind.DONE
        assert session.status == OrchestrationStatus.COMPLETED

    def test_consequential_action_pauses_for_confirmation(self):
        orch = AgentOrchestrator.get_instance()
        ctx = make_context()

        provider = DummyReasoningProvider(
            [
                ActionProposal(
                    action=ActionKind.CLICK,
                    element_id=3,
                    reason="Delete Account permanently",
                    confidence=0.9,
                ),
            ]
        )

        session = orch.start_task("task-del", "Delete user account", target_tab_id=20)
        prop = orch.step("task-del", ctx, provider)

        # Must be paused awaiting confirmation
        assert session.status == OrchestrationStatus.AWAITING_CONFIRMATION
        assert session.pending_consequential_action is not None
        assert prop.action == ActionKind.CLICK

        # Attempting resume without user_confirmed must fail
        with pytest.raises(PermissionError, match="without explicit user confirmation"):
            orch.resume_task("task-del", user_confirmed=False)

        # Resuming with explicit confirmation succeeds
        orch.resume_task("task-del", user_confirmed=True)
        assert session.status == OrchestrationStatus.PLANNING
        assert session.pending_consequential_action is None

    def test_halts_when_max_iterations_exceeded(self):
        orch = AgentOrchestrator.get_instance()
        ctx = make_context()

        # Infinite wait provider
        class InfiniteWaitProvider:
            def reason(self, req):
                return ActionProposal(action=ActionKind.WAIT, duration_ms=500, confidence=0.9)

        limits = OrchestrationLimits(max_iterations=2)
        orch.start_task("task-loop", "Infinite loop", target_tab_id=30, limits=limits)

        orch.step("task-loop", ctx, InfiniteWaitProvider())
        orch.step("task-loop", ctx, InfiniteWaitProvider())

        with pytest.raises(RuntimeError, match="Max iteration limit"):
            orch.step("task-loop", ctx, InfiniteWaitProvider())

    def test_detects_repeated_no_op_and_halts(self):
        orch = AgentOrchestrator.get_instance()
        ctx = make_context()

        class SameClickProvider:
            def reason(self, req):
                return ActionProposal(action=ActionKind.CLICK, element_id=1, confidence=0.9)

        orch.start_task("task-noop", "Click loop", target_tab_id=40)

        # Perform 2 identical clicks
        orch.step("task-noop", ctx, SameClickProvider())
        orch.step("task-noop", ctx, SameClickProvider())

        # 3rd identical click triggers repeated no-op detection
        with pytest.raises(RuntimeError, match="repeated no-op"):
            orch.step("task-noop", ctx, SameClickProvider())

    def test_pause_and_cancel_lifecycle(self):
        orch = AgentOrchestrator.get_instance()
        ctx = make_context()

        session = orch.start_task("task-life", "Lifecycle test", target_tab_id=50)
        orch.pause_task("task-life")
        assert session.status == OrchestrationStatus.PAUSED

        # Cannot step while paused
        with pytest.raises(RuntimeError, match="Cannot step task"):
            orch.step("task-life", ctx, DummyReasoningProvider())

        # Resume
        orch.resume_task("task-life")
        assert session.status == OrchestrationStatus.PLANNING

        # Cancel
        orch.cancel_task("task-life", reason="User aborted")
        assert session.status == OrchestrationStatus.CANCELLED
        assert session.error == "User aborted"
