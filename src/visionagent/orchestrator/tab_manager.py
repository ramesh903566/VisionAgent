"""Multi-Tab Manager for VisionAgent Orchestration (Milestone 7).

Provides exclusive tab leases, per-tab perception context isolation,
generation tracking to prevent stale/cross-tab grounding, and deliberate
lease transfer upon tab switching.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import UTC, datetime

from visionagent_api.schemas.context import SanitizedContext
from visionagent_api.schemas.reasoning import ImagePayload

logger = logging.getLogger("visionagent.orchestrator.tab_manager")


@dataclass
class TabLease:
    """Exclusive execution lease for a specific browser tab."""

    tab_id: int | str
    task_id: str
    acquired_at: float
    expires_at: float


@dataclass
class CachedTabPerception:
    """Per-tab cached perception snapshot and generation counter."""

    tab_id: int | str
    generation: int
    context: SanitizedContext | None
    screenshot: ImagePayload | None
    captured_at: float


class TabManager:
    """Singleton-capable manager for tab leases and isolated perception contexts."""

    _instance: TabManager | None = None

    def __init__(self) -> None:
        # tab_id -> TabLease
        self._leases: dict[str, TabLease] = {}
        # tab_id -> CachedTabPerception
        self._perception_cache: dict[str, CachedTabPerception] = {}
        # tab_id -> int generation counter
        self._generation_counters: dict[str, int] = {}

    @classmethod
    def get_instance(cls) -> TabManager:
        """Get or create the singleton instance."""
        if cls._instance is None:
            cls._instance = cls()
        return cls._instance

    @classmethod
    def reset_instance(cls) -> None:
        """Reset singleton instance (useful in test teardown)."""
        cls._instance = None

    def _normalize_tab_id(self, tab_id: int | str) -> str:
        return str(tab_id)

    def acquire_lease(
        self,
        task_id: str,
        tab_id: int | str,
        expires_in_sec: float = 30.0,
    ) -> bool:
        """Attempt to acquire an exclusive execution lease for a tab.

        Returns True if acquired, False if locked by another active task.
        """
        norm_tab = self._normalize_tab_id(tab_id)
        now = datetime.now(UTC).timestamp()

        current_lease = self._leases.get(norm_tab)
        if current_lease:
            # Check if lease expired
            if now > current_lease.expires_at:
                logger.info("Overwriting expired tab lease for tab %s", norm_tab)
            elif current_lease.task_id != task_id:
                logger.warning(
                    "Tab %s is already locked by task %s until %s",
                    norm_tab,
                    current_lease.task_id,
                    current_lease.expires_at,
                )
                return False

        self._leases[norm_tab] = TabLease(
            tab_id=tab_id,
            task_id=task_id,
            acquired_at=now,
            expires_at=now + expires_in_sec,
        )
        logger.debug("Lease acquired for tab %s by task %s", norm_tab, task_id)
        return True

    def renew_lease(
        self,
        task_id: str,
        tab_id: int | str,
        expires_in_sec: float = 30.0,
    ) -> bool:
        """Renew lease for an existing task holding the lease."""
        norm_tab = self._normalize_tab_id(tab_id)
        current = self._leases.get(norm_tab)
        if not current or current.task_id != task_id:
            return False

        now = datetime.now(UTC).timestamp()
        current.expires_at = now + expires_in_sec
        return True

    def release_lease(
        self,
        task_id: str,
        tab_id: int | str | None = None,
    ) -> None:
        """Release tab lease held by task_id."""
        if tab_id is not None:
            norm_tab = self._normalize_tab_id(tab_id)
            current = self._leases.get(norm_tab)
            if current and current.task_id == task_id:
                del self._leases[norm_tab]
                logger.debug("Released lease for tab %s by task %s", norm_tab, task_id)
        else:
            # Release all leases held by task_id
            to_remove = [k for k, v in self._leases.items() if v.task_id == task_id]
            for k in to_remove:
                del self._leases[k]
                logger.debug("Released lease for tab %s by task %s", k, task_id)

    def validate_tab_ownership(self, task_id: str, tab_id: int | str) -> bool:
        """Verify that the task holds an active, non-expired lease for the tab."""
        norm_tab = self._normalize_tab_id(tab_id)
        current = self._leases.get(norm_tab)
        if not current:
            return False
        now = datetime.now(UTC).timestamp()
        if now > current.expires_at:
            return False
        return current.task_id == task_id

    def record_perception(
        self,
        tab_id: int | str,
        context: SanitizedContext,
        screenshot: ImagePayload | None = None,
    ) -> int:
        """Store perception snapshot for a tab and increment its generation counter."""
        norm_tab = self._normalize_tab_id(tab_id)
        current_gen = self._generation_counters.get(norm_tab, 0) + 1
        self._generation_counters[norm_tab] = current_gen

        now = datetime.now(UTC).timestamp()
        self._perception_cache[norm_tab] = CachedTabPerception(
            tab_id=tab_id,
            generation=current_gen,
            context=context,
            screenshot=screenshot,
            captured_at=now,
        )
        return current_gen

    def get_cached_perception(
        self,
        tab_id: int | str,
    ) -> tuple[SanitizedContext | None, ImagePayload | None, int]:
        """Retrieve the latest cached perception context, screenshot, and generation."""
        norm_tab = self._normalize_tab_id(tab_id)
        cached = self._perception_cache.get(norm_tab)
        if not cached:
            return None, None, 0
        return cached.context, cached.screenshot, cached.generation

    def validate_generation(
        self,
        tab_id: int | str,
        expected_generation: int,
    ) -> bool:
        """Check if expected_generation matches the tab's current generation."""
        norm_tab = self._normalize_tab_id(tab_id)
        current_gen = self._generation_counters.get(norm_tab, 0)
        return current_gen == expected_generation

    def switch_task_tab(
        self,
        task_id: str,
        new_tab_id: int | str,
        current_tab_id: int | str | None = None,
    ) -> bool:
        """Transfer task execution lease from current tab to new tab."""
        # Check if new tab can be acquired
        if not self.acquire_lease(task_id, new_tab_id):
            return False

        # Release old lease if specified
        if current_tab_id is not None:
            self.release_lease(task_id, current_tab_id)

        logger.info("Task %s successfully switched target tab to %s", task_id, new_tab_id)
        return True

    def clear_all(self) -> None:
        """Clear all active leases and caches."""
        self._leases.clear()
        self._perception_cache.clear()
        self._generation_counters.clear()
