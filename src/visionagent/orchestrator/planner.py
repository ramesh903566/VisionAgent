"""Autonomous Task Planner for VisionAgent (Milestone 7).

Decomposes high-level natural language goals into ordered, dependency-aware
subgoals, manages state transitions, ensures immutability of completed subgoals,
and supports dynamic replanning upon unexpected browser state changes.
"""

from __future__ import annotations

import re
import uuid
from datetime import UTC, datetime
from enum import Enum
from typing import Any

from pydantic import BaseModel, ConfigDict, Field


class SubgoalStatus(str, Enum):
    """Execution status of an individual subgoal."""

    PENDING = "pending"
    IN_PROGRESS = "in_progress"
    COMPLETED = "completed"
    FAILED = "failed"
    BLOCKED = "blocked"
    SKIPPED = "skipped"


class TaskPlanStatus(str, Enum):
    """Overall status of a task plan."""

    DRAFT = "draft"
    IN_PROGRESS = "in_progress"
    COMPLETED = "completed"
    FAILED = "failed"
    PAUSED = "paused"
    CANCELLED = "cancelled"


class Subgoal(BaseModel):
    """A discrete, measurable step within an overall task plan."""

    model_config = ConfigDict(extra="forbid")

    id: str = Field(
        default_factory=lambda: f"step-{uuid.uuid4().hex[:8]}",
        description="Unique identifier for the subgoal",
    )
    title: str = Field(..., description="Short title describing the subgoal")
    description: str = Field(..., description="Detailed description and acceptance criteria")
    status: SubgoalStatus = Field(
        default=SubgoalStatus.PENDING, description="Current execution state"
    )
    depends_on: list[str] = Field(
        default_factory=list,
        description="IDs of prerequisite subgoals that must be completed first",
    )
    action_hints: list[str] = Field(
        default_factory=list,
        description="Suggested action kinds (e.g. ['type', 'click'])",
    )
    target_description: str | None = Field(
        default=None, description="Semantic description of the target element"
    )
    failure_reason: str | None = Field(
        default=None, description="Reason for failure if status is FAILED"
    )
    completed_at: float | None = Field(default=None, description="UTC timestamp of completion")


class TaskPlan(BaseModel):
    """Complete structured plan consisting of ordered, dependency-aware subgoals."""

    model_config = ConfigDict(extra="forbid")

    plan_id: str = Field(
        default_factory=lambda: f"plan-{uuid.uuid4().hex[:8]}",
        description="Unique plan identifier",
    )
    goal: str = Field(..., description="High-level user goal")
    subgoals: list[Subgoal] = Field(default_factory=list, description="Subgoals in the plan")
    status: TaskPlanStatus = Field(default=TaskPlanStatus.DRAFT, description="Plan lifecycle state")
    created_at: float = Field(
        default_factory=lambda: datetime.now(UTC).timestamp(),
        description="Creation epoch timestamp",
    )
    updated_at: float = Field(
        default_factory=lambda: datetime.now(UTC).timestamp(),
        description="Last update epoch timestamp",
    )


class TaskPlanner:
    """Manages goal decomposition, dependency graphs, and plan progression."""

    @staticmethod
    def create_plan(
        goal: str,
        custom_subgoals: list[Subgoal | dict[str, Any]] | None = None,
    ) -> TaskPlan:
        """Create a new TaskPlan for the given goal.

        If custom_subgoals are provided, validates their dependency graph.
        Otherwise, derives a default initial plan from the goal text.
        """
        trimmed_goal = goal.strip()
        if not trimmed_goal:
            raise ValueError("Task goal cannot be empty")

        subgoals: list[Subgoal] = []
        if custom_subgoals and len(custom_subgoals) > 0:
            for item in custom_subgoals:
                if isinstance(item, Subgoal):
                    subgoals.append(item)
                elif isinstance(item, dict):
                    subgoals.append(Subgoal(**item))
                else:
                    raise TypeError(f"Invalid subgoal format: {type(item)}")
        else:
            subgoals = TaskPlanner._decompose_goal(trimmed_goal)

        TaskPlanner.validate_dependencies(subgoals)

        now = datetime.now(UTC).timestamp()
        return TaskPlan(
            goal=trimmed_goal,
            subgoals=subgoals,
            status=TaskPlanStatus.IN_PROGRESS,
            created_at=now,
            updated_at=now,
        )

    @staticmethod
    def _decompose_goal(goal: str) -> list[Subgoal]:
        """Heuristic goal decomposition into initial sequential subgoals."""
        lower = goal.lower()

        # Check for search pattern: "search for X", "look for X"
        search_match = re.search(r"(?:search for|find|look up)\s+[\"']?([^\"',.]+)[\"']?", lower)
        if search_match:
            query = search_match.group(1).strip()
            s1 = Subgoal(
                id="step-1",
                title=f"Enter search query '{query}'",
                description=f"Locate search input field and enter '{query}'",
                action_hints=["type"],
                target_description=f"search input for '{query}'",
            )
            s2 = Subgoal(
                id="step-2",
                title="Submit search",
                description="Click search button or press enter to execute search",
                depends_on=["step-1"],
                action_hints=["click"],
                target_description="search submit button",
            )
            s3 = Subgoal(
                id="step-3",
                title="Review results",
                description=f"Verify search results for '{query}' are displayed",
                depends_on=["step-2"],
                action_hints=["wait", "done"],
                target_description="search results container",
            )
            return [s1, s2, s3]

        # Check for navigation pattern: "go to X", "navigate to X"
        nav_match = re.search(r"(?:go to|navigate to|open)\s+([^\s,]+)", lower)
        if nav_match:
            dest = nav_match.group(1).strip()
            s1 = Subgoal(
                id="step-1",
                title=f"Navigate to {dest}",
                description=f"Navigate browser to destination {dest}",
                action_hints=["wait"],
            )
            s2 = Subgoal(
                id="step-2",
                title="Verify destination page",
                description=f"Confirm that {dest} page has successfully loaded",
                depends_on=["step-1"],
                action_hints=["done"],
            )
            return [s1, s2]

        # Default fallback: 2-step plan (execute + verify)
        s1 = Subgoal(
            id="step-1",
            title=f"Execute: {goal[:50]}",
            description=f"Perform necessary actions to achieve: {goal}",
            action_hints=["click", "type", "select", "scroll"],
        )
        s2 = Subgoal(
            id="step-2",
            title="Verify completion",
            description=f"Confirm that goal has been accomplished: {goal}",
            depends_on=["step-1"],
            action_hints=["done"],
        )
        return [s1, s2]

    @staticmethod
    def validate_dependencies(subgoals: list[Subgoal]) -> None:
        """Verify that all dependency IDs exist and the dependency graph has no cycles."""
        subgoal_ids = {s.id for s in subgoals}
        for s in subgoals:
            for dep in s.depends_on:
                if dep not in subgoal_ids:
                    raise ValueError(f"Subgoal '{s.id}' depends on non-existent subgoal '{dep}'")
                if dep == s.id:
                    raise ValueError(f"Subgoal '{s.id}' cannot depend on itself")

        # Cycle detection via topological sort (Kahn's algorithm)
        in_degree = {s.id: 0 for s in subgoals}
        adj: dict[str, list[str]] = {s.id: [] for s in subgoals}

        for s in subgoals:
            for dep in s.depends_on:
                adj[dep].append(s.id)
                in_degree[s.id] += 1

        queue = [sid for sid, deg in in_degree.items() if deg == 0]
        visited_count = 0

        while queue:
            curr = queue.pop(0)
            visited_count += 1
            for neighbor in adj[curr]:
                in_degree[neighbor] -= 1
                if in_degree[neighbor] == 0:
                    queue.append(neighbor)

        if visited_count < len(subgoals):
            raise ValueError("Cyclic dependency detected in task plan subgoals")

    @staticmethod
    def get_next_eligible_subgoal(plan: TaskPlan) -> Subgoal | None:
        """Find the next eligible pending subgoal whose dependencies are satisfied.

        Returns None if no eligible subgoals exist (all completed, blocked, or in-flight).
        """
        completed_ids = {s.id for s in plan.subgoals if s.status == SubgoalStatus.COMPLETED}

        # Check for currently in-progress subgoal first
        for s in plan.subgoals:
            if s.status == SubgoalStatus.IN_PROGRESS:
                return s

        # Find first pending subgoal whose dependencies are all completed
        for s in plan.subgoals:
            if s.status == SubgoalStatus.PENDING:
                all_deps_met = all(dep in completed_ids for dep in s.depends_on)
                if all_deps_met:
                    return s

        return None

    @staticmethod
    def update_subgoal_status(
        plan: TaskPlan,
        subgoal_id: str,
        new_status: SubgoalStatus,
        failure_reason: str | None = None,
    ) -> TaskPlan:
        """Update the status of a subgoal, enforcing immutability of completed subgoals."""
        target = next((s for s in plan.subgoals if s.id == subgoal_id), None)
        if not target:
            raise KeyError(f"Subgoal '{subgoal_id}' not found in plan '{plan.plan_id}'")

        # Completed subgoals are immutable
        if target.status == SubgoalStatus.COMPLETED and new_status != SubgoalStatus.COMPLETED:
            raise ValueError(f"Cannot modify status of completed subgoal '{subgoal_id}'")

        target.status = new_status
        now = datetime.now(UTC).timestamp()
        if new_status == SubgoalStatus.COMPLETED:
            target.completed_at = now
            target.failure_reason = None
        elif new_status == SubgoalStatus.FAILED:
            target.failure_reason = failure_reason or "Subgoal execution failed"

        # Update dependent subgoals if blocked
        if new_status == SubgoalStatus.FAILED:
            for s in plan.subgoals:
                if subgoal_id in s.depends_on and s.status == SubgoalStatus.PENDING:
                    s.status = SubgoalStatus.BLOCKED

        # Recalculate plan-level status
        all_completed = all(s.status == SubgoalStatus.COMPLETED for s in plan.subgoals)
        any_failed = any(
            s.status == SubgoalStatus.FAILED
            and all(s.id not in sub.depends_on for sub in plan.subgoals)
            for s in plan.subgoals
        )

        if all_completed:
            plan.status = TaskPlanStatus.COMPLETED
        elif any_failed and not TaskPlanner.get_next_eligible_subgoal(plan):
            plan.status = TaskPlanStatus.FAILED
        elif plan.status != TaskPlanStatus.PAUSED and plan.status != TaskPlanStatus.CANCELLED:
            plan.status = TaskPlanStatus.IN_PROGRESS

        plan.updated_at = now
        return plan

    @staticmethod
    def replan(
        plan: TaskPlan,
        reason: str,
        recovery_subgoals: list[Subgoal] | None = None,
    ) -> TaskPlan:
        """Dynamically update plan when execution fails or DOM changes.

        Preserves all completed subgoals and inserts recovery subgoals before
        subsequent pending ones.
        """
        now = datetime.now(UTC).timestamp()
        preserved_subgoals: list[Subgoal] = []

        # Keep all completed subgoals unchanged
        for s in plan.subgoals:
            if s.status == SubgoalStatus.COMPLETED:
                preserved_subgoals.append(s)

        completed_ids = {s.id for s in preserved_subgoals}

        # Add recovery subgoals if provided
        if recovery_subgoals:
            for rec in recovery_subgoals:
                # Wire dependencies to latest completed if none specified
                if not rec.depends_on and completed_ids:
                    rec.depends_on = list(completed_ids)
                preserved_subgoals.append(rec)

        # Re-attach remaining pending subgoals, updating their dependencies
        for s in plan.subgoals:
            if s.status != SubgoalStatus.COMPLETED:
                # Reset failed/blocked back to pending if they have recovery support
                if s.status in (SubgoalStatus.FAILED, SubgoalStatus.BLOCKED):
                    s.status = SubgoalStatus.PENDING
                    s.failure_reason = None
                preserved_subgoals.append(s)

        TaskPlanner.validate_dependencies(preserved_subgoals)
        plan.subgoals = preserved_subgoals
        plan.status = TaskPlanStatus.IN_PROGRESS
        plan.updated_at = now
        return plan

    @staticmethod
    def is_plan_complete(plan: TaskPlan) -> bool:
        """Check if all subgoals in the plan have been successfully completed."""
        return len(plan.subgoals) > 0 and all(
            s.status == SubgoalStatus.COMPLETED for s in plan.subgoals
        )
