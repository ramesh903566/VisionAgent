"""Pytest fixtures and test configurations."""

import pytest
from fastapi.testclient import TestClient

from visionagent_api.core.config import Settings
from visionagent_api.main import create_app
from visionagent_api.schemas.context import SanitizedContext, SanitizedElement
from visionagent_api.schemas.reasoning import ReasoningRequest
from visionagent_api.services.model_preferences import reset_runtime_registry


@pytest.fixture(autouse=True)
def clean_runtime_registry():
    """Ensure clean runtime model registry per test."""
    reset_runtime_registry()
    yield
    reset_runtime_registry()


@pytest.fixture
def test_settings() -> Settings:
    """Settings fixture configured for offline testing."""
    return Settings(
        env="testing",
        provider="rule",
        timeout_seconds=5.0,
        max_elements=100,
        max_task_length=1000,
        cors_origins=["http://localhost:5173", "chrome-extension://test-id"],
    )


@pytest.fixture
def client(test_settings) -> TestClient:
    """Test client configured with test application."""
    app = create_app()
    return TestClient(app)


@pytest.fixture
def sample_sanitized_elements() -> list[SanitizedElement]:
    """Sample list of sanitized interactive UI elements."""
    return [
        SanitizedElement(id=1, type="input", label="Email", value="[EMAIL_1]"),
        SanitizedElement(id=2, type="input", label="Username", value="[USERNAME_1]"),
        SanitizedElement(id=3, type="button", label="Submit Application", value=None),
        SanitizedElement(id=4, type="link", label="Privacy Policy", value=None),
        SanitizedElement(id=5, type="select", label="Country", value=None),
    ]


@pytest.fixture
def sample_context(sample_sanitized_elements) -> SanitizedContext:
    """Sample sanitized context fixture."""
    return SanitizedContext(
        page_title="Job Application Portal",
        url_sanitized="https://careers.example.com/apply",
        elements=sample_sanitized_elements,
        image_included=False,
    )


@pytest.fixture
def sample_reasoning_request(sample_context) -> ReasoningRequest:
    """Valid reasoning request fixture."""
    return ReasoningRequest(
        conversation_id="e2a4a350-13b3-4f8e-8a21-93c6f8b501d2",
        task_id="9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
        target_tab_id="tab-2",
        task="Click the submit button to finish the application",
        context=sample_context,
    )
