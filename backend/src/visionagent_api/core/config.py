"""Application configuration loaded from environment variables."""

from functools import lru_cache

from pydantic import Field, field_validator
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
        description="Reasoning provider to use ('rule', 'gemini', 'openai', 'anthropic', 'ollama')",
    )
    timeout_seconds: float = Field(
        default=15.0,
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

    # Hosted provider secrets (optional, loaded from environment only)
    gemini_api_key: str | None = Field(default=None, description="Google Gemini API key")
    openai_api_key: str | None = Field(default=None, description="OpenAI API key")
    anthropic_api_key: str | None = Field(default=None, description="Anthropic API key")
    ollama_base_url: str = Field(
        default="http://localhost:11434", description="Ollama API base URL"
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
