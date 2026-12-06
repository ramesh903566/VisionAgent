"""Runtime model selection and non-secret preference store for Dual-LLM configuration."""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from visionagent_api.core.config import Settings


class ModelPreferencesState(BaseModel):
    """Non-secret runtime preferences for Model A (local Ollama) and Model B (optional cloud)."""

    model_config = ConfigDict(extra="forbid")

    dual_model_enabled: bool = Field(default=True)
    operating_mode: Literal["auto", "local_only", "cloud_assisted"] = Field(default="auto")
    local_privacy_provider: Literal["ollama"] = Field(default="ollama")
    local_privacy_model: str = Field(default="llama3.2-vision")
    cloud_provider: Literal["none", "gemini", "openai", "anthropic"] = Field(default="none")
    cloud_model: str | None = Field(default=None)
    local_fallback_enabled: bool = Field(default=True)
    allow_cloud_text_context: bool = Field(default=False)
    allow_remote_screenshots: bool = Field(default=False)


class PreferencesUpdateRequest(BaseModel):
    """Privileged settings update payload (secrets forbidden)."""

    model_config = ConfigDict(extra="forbid")

    dual_model_enabled: bool | None = None
    operating_mode: Literal["auto", "local_only", "cloud_assisted"] | None = None
    local_privacy_model: str | None = None
    cloud_provider: Literal["none", "gemini", "openai", "anthropic"] | None = None
    cloud_model: str | None = None
    local_fallback_enabled: bool | None = None
    allow_cloud_text_context: bool | None = None
    allow_remote_screenshots: bool | None = None


class PrivacyStatusSnapshot(BaseModel):
    """Safe status summary of the most recent local privacy inspection."""

    status: Literal["unverified", "passed", "blocked"] = "unverified"
    last_inspection_id: str | None = None
    local_llm_verified: bool = False
    prompt_injection_detected: bool = False
    violations_count: int = 0
    explanation: str = "No privacy inspection executed yet in this session."


class RuntimeModelRegistry:
    """In-memory runtime store holding non-secret model configuration and privacy status."""

    def __init__(self, settings: Settings) -> None:
        initial_cloud = (
            settings.cloud_provider
            if settings.cloud_provider in ("gemini", "openai", "anthropic")
            else (
                settings.provider
                if settings.provider in ("gemini", "openai", "anthropic")
                else "none"
            )
        )
        self.state = ModelPreferencesState(
            dual_model_enabled=settings.dual_model_enabled
            or settings.operating_mode in ("local_only", "cloud_assisted")
            or initial_cloud != "none",
            operating_mode=settings.operating_mode,
            local_privacy_model=settings.local_privacy_model or settings.ollama_model,
            cloud_provider=initial_cloud,  # type: ignore[arg-type]
            cloud_model=self._default_model_for_provider(settings, initial_cloud),
            local_fallback_enabled=settings.local_fallback_enabled,
            allow_cloud_text_context=settings.allow_cloud_text_context,
            allow_remote_screenshots=settings.allow_remote_screenshots,
        )
        self.last_privacy_status = PrivacyStatusSnapshot()

    @staticmethod
    def _default_model_for_provider(settings: Settings, provider: str) -> str | None:
        if provider == "gemini":
            return settings.gemini_model
        if provider == "openai":
            return settings.openai_model
        if provider == "anthropic":
            return settings.anthropic_model
        if provider == "ollama":
            return settings.ollama_model
        return None

    def apply_update(
        self, update: PreferencesUpdateRequest, settings: Settings
    ) -> ModelPreferencesState:
        """Apply validated non-secret preference updates."""
        data = update.model_dump(exclude_none=True)
        for key, value in data.items():
            setattr(self.state, key, value)

        if (
            self.state.operating_mode in ("local_only", "cloud_assisted")
            or self.state.cloud_provider != "none"
        ):
            self.state.dual_model_enabled = True

        if self.state.cloud_provider == "none":
            self.state.cloud_model = None
        elif not self.state.cloud_model or update.cloud_provider is not None:
            self.state.cloud_model = update.cloud_model or self._default_model_for_provider(
                settings, self.state.cloud_provider
            )
        return self.state

    def to_effective_settings(self, base_settings: Settings) -> Settings:
        """Construct an effective Settings copy reflecting runtime user preferences."""
        updates: dict = {
            "dual_model_enabled": self.state.dual_model_enabled,
            "operating_mode": self.state.operating_mode,
            "local_privacy_model": self.state.local_privacy_model,
            "ollama_model": self.state.local_privacy_model,
            "cloud_provider": (
                None if self.state.cloud_provider == "none" else self.state.cloud_provider
            ),
            "local_fallback_enabled": self.state.local_fallback_enabled,
            "allow_cloud_text_context": self.state.allow_cloud_text_context,
            "allow_remote_screenshots": self.state.allow_remote_screenshots,
        }
        if self.state.cloud_provider == "gemini" and self.state.cloud_model:
            updates["gemini_model"] = self.state.cloud_model
        elif self.state.cloud_provider == "openai" and self.state.cloud_model:
            updates["openai_model"] = self.state.cloud_model
        elif self.state.cloud_provider == "anthropic" and self.state.cloud_model:
            updates["anthropic_model"] = self.state.cloud_model
        return base_settings.model_copy(update=updates)

    def record_privacy_result(
        self,
        *,
        passed: bool,
        inspection_id: str | None,
        local_llm_verified: bool,
        prompt_injection_detected: bool,
        violations_count: int,
        explanation: str,
    ) -> None:
        self.last_privacy_status = PrivacyStatusSnapshot(
            status="passed" if passed else "blocked",
            last_inspection_id=inspection_id,
            local_llm_verified=local_llm_verified,
            prompt_injection_detected=prompt_injection_detected,
            violations_count=violations_count,
            explanation=explanation,
        )


_global_registry: RuntimeModelRegistry | None = None


def get_runtime_registry(settings: Settings) -> RuntimeModelRegistry:
    """Return process-wide RuntimeModelRegistry singleton."""
    global _global_registry
    if _global_registry is None:
        _global_registry = RuntimeModelRegistry(settings)
    return _global_registry


def reset_runtime_registry() -> None:
    """Reset runtime registry singleton (for tests)."""
    global _global_registry
    _global_registry = None
