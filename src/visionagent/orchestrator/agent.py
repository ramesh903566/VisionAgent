"""VisionAgent Autonomous Multi-Step Agent Orchestrator (Milestone 7).

Coordinates the closed-loop autonomous execution cycle:
PLAN -> PERCEIVE -> REASON -> VALIDATE -> EXECUTE -> VERIFY -> REPLAN.
Enforces execution bounds, consequential action safety gates, and repeated no-op
prevention.
"""

from __future__ import annotations

import logging
import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime
from enum import Enum
from typing import Any

from pydantic import BaseModel, ConfigDict, Field
from visionagent_api.schemas.actions import ActionKind, ActionProposal
from visionagent_api.schemas.context import SanitizedContext
from visionagent_api.schemas.reasoning import ImagePayload, ReasoningRequest
from visionagent_api.services.action_validator import ActionValidator

from visionagent.orchestrator.planner import (
    Subgoal,
    SubgoalStatus,
    TaskPlan,
    TaskPlanner,
    TaskPlanStatus,
)
from visionagent.orchestrator.tab_manager import TabManager

logger = logging.getLogger("visionagent.orchestrator.agent")


class OrchestrationStatus(str, Enum):
    """Lifecycle state of an orchestrated agent session."""

    IDLE = "idle"
    PLANNING = "planning"
    PERCEIVING = "perceiving"
    REASONING = "reasoning"
    VALIDATING = "validating"
    EXECUTING = "executing"
    AWAITING_CONFIRMATION = "awaiting_confirmation"
    VERIFYING = "verifying"
    REPLANNING = "replanning"
    PAUSED = "paused"
    COMPLETED = "completed"
    FAILED = "failed"
    CANCELLED = "cancelled"


class OrchestrationLimits(BaseModel):
    """Configurable safety limits for multi-step agent execution."""

    model_config = ConfigDict(extra="forbid")

    max_iterations: int = Field(default=15, ge=1, le=100)
    max_actions: int = Field(default=25, ge=1, le=200)
    max_recovery_attempts: int = Field(default=2, ge=0, le=10)
    max_duration_sec: float = Field(default=300.0, ge=10.0, le=3600.0)
    max_consecutive_failures: int = Field(default=3, ge=1, le=10)


CONSEQUENTIAL_KEYWORDS = {
    "delete",
    "remove",
    "pay",
    "payment",
    "checkout",
    "purchase",
    "buy",
    "transfer",
    "submit order",
    "place order",
    "confirm payment",
    "cancel subscription",
    "terminate",
    "drop",
}


def is_consequential_action(
    proposal: ActionProposal,
    context: SanitizedContext | None = None,
) -> bool:
    """Identify whether an action has irreversible real-world side effects."""
    # Check proposal reason
    if proposal.reason:
        reason_lower = proposal.reason.lower()
        if any(kw in reason_lower for kw in CONSEQUENTIAL_KEYWORDS):
            return True

    # Check target element in context
    if context and proposal.element_id is not None:
        target = next((el for el in context.elements if el.id == proposal.element_id), None)
        if target:
            combined = f"{target.label or ''} {target.type or ''}".lower()
            if any(kw in combined for kw in CONSEQUENTIAL_KEYWORDS):
                return True

    return False


@dataclass
class OrchestratorSession:
    """In-memory state of an active orchestrated task."""

    task_id: str
    goal: str
    target_tab_id: int | str
    plan: TaskPlan
    status: OrchestrationStatus
    iteration: int = 0
    action_count: int = 0
    consecutive_failures: int = 0
    start_time: float = field(default_factory=lambda: datetime.now(UTC).timestamp())
    updated_at: float = field(default_factory=lambda: datetime.now(UTC).timestamp())
    current_action: ActionProposal | None = None
    limits: OrchestrationLimits = field(default_factory=OrchestrationLimits)
    action_history: list[dict[str, Any]] = field(default_factory=list)
    pending_consequential_action: dict[str, Any] | None = None
    error: str | None = None


class AgentOrchestrator:
    """Multi-step autonomous agent orchestrator."""

    _instance: AgentOrchestrator | None = None

    def __init__(self) -> None:
        self.tab_manager = TabManager.get_instance()
        self.action_validator = ActionValidator()
        self.sessions: dict[str, OrchestratorSession] = {}

    @classmethod
    def get_instance(cls) -> AgentOrchestrator:
        if cls._instance is None:
            cls._instance = cls()
        return cls._instance

    @classmethod
    def reset_instance(cls) -> None:
        cls._instance = None

    def start_task(
        self,
        task_id: str,
        goal: str,
        target_tab_id: int | str,
        limits: OrchestrationLimits | None = None,
        custom_subgoals: list[Subgoal | dict[str, Any]] | None = None,
    ) -> OrchestratorSession:
        """Initialize and start a multi-step orchestration task."""
        if not task_id or not goal:
            raise ValueError("task_id and goal are required")

        # Acquire exclusive tab lease
        if not self.tab_manager.acquire_lease(task_id, target_tab_id):
            raise RuntimeError(
                f"Cannot acquire exclusive lease for tab '{target_tab_id}'. Already locked."
            )

        effective_limits = limits or OrchestrationLimits()
        plan = TaskPlanner.create_plan(goal, custom_subgoals)

        session = OrchestratorSession(
            task_id=task_id,
            goal=goal,
            target_tab_id=target_tab_id,
            plan=plan,
            status=OrchestrationStatus.PLANNING,
            limits=effective_limits,
        )
        self.sessions[task_id] = session
        logger.info("Started orchestration task %s with goal '%s'", task_id, goal)
        return session

    def get_session(self, task_id: str) -> OrchestratorSession | None:
        return self.sessions.get(task_id)

    def step(
        self,
        task_id: str,
        context: SanitizedContext,
        provider: Any,
        screenshot: ImagePayload | None = None,
    ) -> ActionProposal:
        """Execute one cycle of the autonomous orchestration loop:

        PERCEIVE -> REASON -> VALIDATE -> (CONSEQUENTIAL GATE) -> PROPOSAL.
        """
        session = self.sessions.get(task_id)
        if not session:
            raise KeyError(f"Task session '{task_id}' not found")

        # Check terminal / paused states
        if session.status in (
            OrchestrationStatus.COMPLETED,
            OrchestrationStatus.FAILED,
            OrchestrationStatus.CANCELLED,
            OrchestrationStatus.PAUSED,
        ):
            raise RuntimeError(f"Cannot step task '{task_id}' in state '{session.status.value}'")

        # 1. Bounds & Safety Checks
        now = datetime.now(UTC).timestamp()
        if (now - session.start_time) > session.limits.max_duration_sec:
            session.status = OrchestrationStatus.FAILED
            session.error = "Max task execution duration exceeded"
            self.tab_manager.release_lease(task_id, session.target_tab_id)
            raise TimeoutError(session.error)

        if session.iteration >= session.limits.max_iterations:
            session.status = OrchestrationStatus.FAILED
            session.error = f"Max iteration limit ({session.limits.max_iterations}) exceeded"
            self.tab_manager.release_lease(task_id, session.target_tab_id)
            raise RuntimeError(session.error)

        if session.action_count >= session.limits.max_actions:
            session.status = OrchestrationStatus.FAILED
            session.error = f"Max actions limit ({session.limits.max_actions}) exceeded"
            self.tab_manager.release_lease(task_id, session.target_tab_id)
            raise RuntimeError(session.error)

        session.iteration += 1
        session.status = OrchestrationStatus.PERCEIVING

        # 2. Cache tab perception
        self.tab_manager.record_perception(session.target_tab_id, context, screenshot)

        # 3. Identify current subgoal
        current_subgoal = TaskPlanner.get_next_eligible_subgoal(session.plan)
        if not current_subgoal:
            if TaskPlanner.is_plan_complete(session.plan):
                session.status = OrchestrationStatus.COMPLETED
                self.tab_manager.release_lease(task_id, session.target_tab_id)
                return ActionProposal(
                    action=ActionKind.DONE,
                    reason="All subgoals in plan completed successfully.",
                    confidence=1.0,
                )
            else:
                session.status = OrchestrationStatus.FAILED
                session.error = "No eligible subgoals remaining in plan."
                self.tab_manager.release_lease(task_id, session.target_tab_id)
                return ActionProposal(
                    action=ActionKind.FAIL,
                    reason=session.error,
                    confidence=1.0,
                )

        if current_subgoal.status == SubgoalStatus.PENDING:
            TaskPlanner.update_subgoal_status(
                session.plan, current_subgoal.id, SubgoalStatus.IN_PROGRESS
            )

        # 4. Reason: Query Provider
        session.status = OrchestrationStatus.REASONING
        reasoning_task = (
            f"Goal: {session.goal}\n"
            f"Current Subgoal: {current_subgoal.title} - {current_subgoal.description}\n"
            f"Iteration: {session.iteration}"
        )
        # Ensure task_id is a valid UUID string for ReasoningRequest
        req_task_id = session.task_id
        try:
            uuid.UUID(req_task_id)
        except ValueError:
            req_task_id = str(uuid.uuid5(uuid.NAMESPACE_DNS, session.task_id))

        request = ReasoningRequest(
            conversation_id=str(uuid.uuid4()),
            task_id=req_task_id,
            target_tab_id=str(session.target_tab_id),
            task=reasoning_task,
            context=context,
            screenshot=screenshot,
        )

        # Call provider (supports sync or async, returns ActionProposal or ReasoningResponse)
        import inspect

        if inspect.iscoroutinefunction(provider.reason):
            import asyncio

            response = asyncio.run(provider.reason(request))
        else:
            response = provider.reason(request)

        if isinstance(response, ActionProposal):
            proposal = response
        elif hasattr(response, "proposal"):
            proposal = response.proposal
        elif hasattr(response, "action"):
            proposal = ActionProposal(
                action_id=response.action_id,
                action=response.action,
                element_id=response.element_id,
                value_ref=response.value_ref,
                direction=response.direction,
                amount=response.amount,
                option=response.option,
                duration_ms=response.duration_ms,
                reason=response.reason,
                confidence=response.confidence,
            )
        else:
            proposal = response

        # 5. Zero-Trust Validation: ActionValidator
        session.status = OrchestrationStatus.VALIDATING
        self.action_validator.validate_proposal(proposal, context)

        # Repeated No-Op Detection
        if self._detect_repeated_no_op(session, proposal):
            session.status = OrchestrationStatus.FAILED
            session.error = "Detected repeated no-op actions. Halting to prevent infinite loop."
            self.tab_manager.release_lease(task_id, session.target_tab_id)
            raise RuntimeError(session.error)

        # 6. Consequential Action Safety Gate
        if is_consequential_action(proposal, context):
            session.status = OrchestrationStatus.AWAITING_CONFIRMATION
            session.pending_consequential_action = {
                "proposal": proposal,
                "context": context,
            }
            logger.warning(
                "Consequential action '%s' paused for user confirmation",
                proposal.action.value,
            )
            return proposal

        # 7. Record proposal in action history
        session.status = OrchestrationStatus.EXECUTING
        session.current_action = proposal
        session.action_count += 1
        session.action_history.append(
            {
                "proposal": proposal.model_dump(),
                "timestamp": now,
                "subgoal_id": current_subgoal.id,
            }
        )

        # Handle terminal proposals
        if proposal.action == ActionKind.DONE:
            TaskPlanner.update_subgoal_status(
                session.plan, current_subgoal.id, SubgoalStatus.COMPLETED
            )
            # Mark all subgoals completed as the model declared terminal task completion
            for s in session.plan.subgoals:
                if s.status != SubgoalStatus.COMPLETED:
                    s.status = SubgoalStatus.COMPLETED
            session.plan.status = TaskPlanStatus.COMPLETED
            session.status = OrchestrationStatus.COMPLETED
            self.tab_manager.release_lease(task_id, session.target_tab_id)
        elif proposal.action == ActionKind.FAIL:
            TaskPlanner.update_subgoal_status(
                session.plan,
                current_subgoal.id,
                SubgoalStatus.FAILED,
                proposal.reason,
            )
            session.status = OrchestrationStatus.FAILED
            session.error = proposal.reason
            self.tab_manager.release_lease(task_id, session.target_tab_id)

        session.updated_at = datetime.now(UTC).timestamp()
        return proposal

    def _detect_repeated_no_op(
        self,
        session: OrchestratorSession,
        proposal: ActionProposal,
    ) -> bool:
        """Check if last 3 actions are identical failing/no-op proposals."""
        if len(session.action_history) < 2:
            return False

        last_two = session.action_history[-2:]
        for entry in last_two:
            prev_prop = entry.get("proposal", {})
            if (
                prev_prop.get("action") != proposal.action.value
                or prev_prop.get("element_id") != proposal.element_id
                or prev_prop.get("value_ref") != proposal.value_ref
            ):
                return False

        return True

    def pause_task(self, task_id: str) -> None:
        """Pause execution of an active task."""
        session = self.sessions.get(task_id)
        if not session:
            raise KeyError(f"Task session '{task_id}' not found")
        session.status = OrchestrationStatus.PAUSED
        session.plan.status = TaskPlanStatus.PAUSED
        logger.info("Task %s paused", task_id)

    def resume_task(self, task_id: str, user_confirmed: bool = False) -> None:
        """Resume execution of a paused or awaiting-confirmation task."""
        session = self.sessions.get(task_id)
        if not session:
            raise KeyError(f"Task session '{task_id}' not found")

        if session.status == OrchestrationStatus.AWAITING_CONFIRMATION:
            if not user_confirmed:
                raise PermissionError(
                    "Cannot resume consequential action without explicit user confirmation"
                )
            # Confirmed: clear pending and return to executing/in_progress
            if session.pending_consequential_action:
                proposal: ActionProposal = session.pending_consequential_action["proposal"]
                session.current_action = proposal
                session.action_count += 1
                session.action_history.append(
                    {
                        "proposal": proposal.model_dump(),
                        "timestamp": datetime.now(UTC).timestamp(),
                    }
                )
                session.pending_consequential_action = None

        session.status = OrchestrationStatus.PLANNING
        session.plan.status = TaskPlanStatus.IN_PROGRESS
        logger.info("Task %s resumed", task_id)

    def cancel_task(self, task_id: str, reason: str = "User cancelled") -> None:
        """Cancel an in-flight orchestration task."""
        session = self.sessions.get(task_id)
        if not session:
            raise KeyError(f"Task session '{task_id}' not found")
        session.status = OrchestrationStatus.CANCELLED
        session.plan.status = TaskPlanStatus.CANCELLED
        session.error = reason
        self.tab_manager.release_lease(task_id, session.target_tab_id)
        logger.info("Task %s cancelled: %s", task_id, reason)
