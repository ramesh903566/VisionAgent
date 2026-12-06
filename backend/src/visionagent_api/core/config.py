"""Application configuration loaded from environment variables."""

from functools import lru_cache
from typing import Literal

from pydantic import AliasChoices, Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """VisionAgent server configuration settings."""

    model_config = SettingsConfigDict(
        env_prefix="VISIONAGENT_",
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    env: str = Field(
        default="development", description="Runtime environment (development, testing, production)"
    )
    host: str = Field(default="127.0.0.1", description="Server host interface")
    port: int = Field(default=8000, description="Server port")

    # CORS configuration
    cors_origins: str | list[str] = Field(
        default=["http://localhost:5173", "http://localhost:3000", "http://127.0.0.1:5173"],
        description="Allowed CORS origins (comma-separated or list of strings)",
    )
    cors_allow_credentials: bool = Field(
        default=False,
        description="Whether to allow credentials in CORS. Must be False for wildcard/broad origins.",
    )

    # Provider configuration
    provider: str = Field(
        default="rule",
        validation_alias=AliasChoices("VISIONAGENT_PROVIDER", "PROVIDER"),
        description="Reasoning provider to use ('rule', 'gemini', 'openai', 'anthropic', 'ollama')",
    )
    timeout_seconds: float = Field(
        default=15.0,
        validation_alias=AliasChoices("VISIONAGENT_TIMEOUT_SECONDS", "TIMEOUT_SECONDS"),
        description="Maximum provider execution timeout in seconds",
        ge=1.0,
        le=120.0,
    )

    # Payload constraints
    max_elements: int = Field(
        default=500, description="Maximum number of UI elements allowed in context", ge=1, le=2000
    )
    max_task_length: int = Field(
        default=2000, description="Maximum allowed length of task prompt", ge=1, le=10000
    )

    # Logging
    log_level: str = Field(
        default="INFO", description="Logging level (DEBUG, INFO, WARNING, ERROR)"
    )

    # Hosted provider secrets and model configuration
    gemini_api_key: str | None = Field(
        default=None,
        validation_alias=AliasChoices("VISIONAGENT_GEMINI_API_KEY", "GEMINI_API_KEY"),
        description="Google Gemini API key",
    )
    gemini_model: str = Field(
        default="gemini-3.8-flash",
        validation_alias=AliasChoices("VISIONAGENT_GEMINI_MODEL", "GEMINI_MODEL"),
        description="Gemini model name",
    )

    openai_api_key: str | None = Field(
        default=None,
        validation_alias=AliasChoices("VISIONAGENT_OPENAI_API_KEY", "OPENAI_API_KEY"),
        description="OpenAI API key",
    )
    openai_model: str = Field(
        default="gpt-4o",
        validation_alias=AliasChoices("VISIONAGENT_OPENAI_MODEL", "OPENAI_MODEL"),
        description="OpenAI model name",
    )

    anthropic_api_key: str | None = Field(
        default=None,
        validation_alias=AliasChoices("VISIONAGENT_ANTHROPIC_API_KEY", "ANTHROPIC_API_KEY"),
        description="Anthropic API key",
    )
    anthropic_model: str = Field(
        default="claude-sonnet-5-5",
        validation_alias=AliasChoices("VISIONAGENT_ANTHROPIC_MODEL", "ANTHROPIC_MODEL"),
        description="Anthropic model name",
    )

    ollama_base_url: str = Field(
        default="http://localhost:11434",
        validation_alias=AliasChoices("VISIONAGENT_OLLAMA_BASE_URL", "OLLAMA_BASE_URL"),
        description="Ollama API base URL",
    )
    ollama_model: str = Field(
        default="llama3.2-vision",
        validation_alias=AliasChoices("VISIONAGENT_OLLAMA_MODEL", "OLLAMA_MODEL"),
        description="Ollama model name",
    )

    fallback_to_rule: bool = Field(
        default=False,
        validation_alias=AliasChoices("VISIONAGENT_FALLBACK_TO_RULE", "FALLBACK_TO_RULE"),
        description="Whether to fall back to RuleProvider if the configured provider fails",
    )

    # Dual-LLM Architecture Configuration (Model A = mandatory local Ollama privacy, Model B = optional cloud)
    dual_model_enabled: bool = Field(
        default=True,
        validation_alias=AliasChoices("VISIONAGENT_DUAL_MODEL_ENABLED", "DUAL_MODEL_ENABLED"),
        description="Enable strict dual-model pipeline (mandatory local Ollama privacy before cloud reasoning)",
    )
    operating_mode: Literal["auto", "local_only", "cloud_assisted"] = Field(
        default="auto",
        validation_alias=AliasChoices("VISIONAGENT_OPERATING_MODE", "OPERATING_MODE"),
        description="Dual-model operating mode: 'local_only', 'cloud_assisted', or 'auto'",
    )
    local_privacy_model: str = Field(
        default="llama3.2-vision",
        validation_alias=AliasChoices("VISIONAGENT_LOCAL_PRIVACY_MODEL", "LOCAL_PRIVACY_MODEL"),
        description="Mandatory local Ollama model identifier for Model A privacy inspection",
    )
    cloud_provider: str | None = Field(
        default=None,
        validation_alias=AliasChoices("VISIONAGENT_CLOUD_PROVIDER", "CLOUD_PROVIDER"),
        description="Optional user-selected cloud provider ('gemini', 'openai', 'anthropic')",
    )
    local_fallback_enabled: bool = Field(
        default=True,
        validation_alias=AliasChoices(
            "VISIONAGENT_LOCAL_FALLBACK_ENABLED", "LOCAL_FALLBACK_ENABLED"
        ),
        description="Whether to fall back cleanly to local Ollama reasoning if selected cloud provider is unavailable",
    )
    allow_cloud_text_context: bool = Field(
        default=False,
        validation_alias=AliasChoices(
            "VISIONAGENT_ALLOW_CLOUD_TEXT_CONTEXT", "ALLOW_CLOUD_TEXT_CONTEXT"
        ),
        description="Explicit consent allowing sanitized text context to be processed by selected cloud provider (default False)",
    )
    allow_remote_screenshots: bool = Field(
        default=False,
        validation_alias=AliasChoices(
            "VISIONAGENT_ALLOW_REMOTE_SCREENSHOTS", "ALLOW_REMOTE_SCREENSHOTS"
        ),
        description="Explicit consent allowing masked screenshots to be processed remotely (default False)",
    )

    @field_validator("cors_origins", mode="before")
    @classmethod
    def parse_cors_origins(cls, value: str | list[str]) -> list[str]:
        if isinstance(value, str):
            if not value.strip():
                return []
            return [origin.strip() for origin in value.split(",") if origin.strip()]
        return value


@lru_cache
def get_settings() -> Settings:
    """Return cached application settings singleton."""
    return Settings()
