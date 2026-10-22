"""Action proposal schemas and discriminated action models."""

import uuid
from enum import Enum

from pydantic import BaseModel, ConfigDict, Field, model_validator


class ActionKind(str, Enum):
    """Canonical browser action kinds supported by VisionAgent."""

    CLICK = "click"
    TYPE = "type"
    SCROLL = "scroll"
    SELECT = "select"
    WAIT = "wait"
    DONE = "done"
    FAIL = "fail"
    ASK_USER = "ask_user"


class ScrollDirection(str, Enum):
    """Permitted scroll directions."""

    UP = "up"
    DOWN = "down"
    LEFT = "left"
    RIGHT = "right"


class ActionProposal(BaseModel):
    """Unified action proposal emitted by a reasoning provider.

    This is an untrusted proposal. The client must independently validate and authorize
    ownership and element existence before browser execution.
    """

    model_config = ConfigDict(extra="forbid")

    action_id: str = Field(
        default_factory=lambda: str(uuid.uuid4()),
        description="Unique identifier for the action proposal",
    )
    action: ActionKind = Field(..., description="Action kind to execute")
    element_id: int | None = Field(
        default=None, description="Target UI element ID (for click, type, select)", ge=0
    )
    value_ref: str | None = Field(
        default=None,
        description="Local profile key reference (e.g. 'profile.email') for type action. Never raw sensitive literal.",
        max_length=128,
    )
    direction: ScrollDirection | None = Field(
        default=None, description="Scroll direction (up, down, left, right)"
    )
    amount: int | None = Field(
        default=None,
        description="Scroll amount in CSS pixels (bounded between 50 and 2000)",
        ge=50,
        le=2000,
    )
    option: str | None = Field(
        default=None, description="Option value/label for select action", max_length=256
    )
    duration_ms: int | None = Field(
        default=None,
        description="Duration in milliseconds for wait action (bounded between 100 and 30000)",
        ge=100,
        le=30000,
    )
    reason: str | None = Field(
        default=None, description="Explanation or prompt for user/agent", max_length=1000
    )
    confidence: float = Field(
        ...,
        description="Confidence score for the action proposal (0.0 to 1.0)",
        ge=0.0,
        le=1.0,
    )

    @model_validator(mode="after")
    def validate_action_fields(self) -> "ActionProposal":
        """Enforce strict per-action requirements to prevent invalid combinations."""
        # Validate action_id is a valid UUID
        try:
            uuid.UUID(self.action_id)
        except ValueError:
            raise ValueError(f"action_id '{self.action_id}' must be a valid UUID")

        if self.action == ActionKind.CLICK:
            if self.element_id is None:
                raise ValueError("Action 'click' requires 'element_id'")

        elif self.action == ActionKind.TYPE:
            if self.element_id is None:
                raise ValueError("Action 'type' requires 'element_id'")
            if not self.value_ref or not self.value_ref.strip():
                raise ValueError(
                    "Action 'type' requires a non-empty 'value_ref' (e.g. 'profile.email')"
                )
            # Value_ref must be a profile reference, not a raw email or raw value
            if "@" in self.value_ref:
                raise ValueError(
                    "Action 'type' value_ref must be a symbolic reference (e.g. 'profile.email'), not a raw literal value"
                )

        elif self.action == ActionKind.SCROLL:
            if self.direction is None:
                raise ValueError(
                    "Action 'scroll' requires 'direction' ('up', 'down', 'left', 'right')"
                )
            if self.amount is None:
                raise ValueError("Action 'scroll' requires bounded 'amount'")

        elif self.action == ActionKind.SELECT:
            if self.element_id is None:
                raise ValueError("Action 'select' requires 'element_id'")
            if not self.option or not self.option.strip():
                raise ValueError("Action 'select' requires 'option'")

        elif self.action == ActionKind.WAIT:
            if self.duration_ms is None:
                raise ValueError("Action 'wait' requires 'duration_ms'")

        elif self.action in (ActionKind.DONE, ActionKind.FAIL, ActionKind.ASK_USER) and (
            not self.reason or not self.reason.strip()
        ):
            # Reason is strongly recommended / required for explanatory actions
            raise ValueError(f"Action '{self.action.value}' requires an explanatory 'reason'")

        return self
