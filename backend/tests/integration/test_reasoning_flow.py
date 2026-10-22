"""Integration tests for provider error states and lifecycle."""

import asyncio

from fastapi.testclient import TestClient

from visionagent_api.api.routes.reasoning import get_reasoning_service
from visionagent_api.errors import ProviderUnavailableError
from visionagent_api.main import create_app
from visionagent_api.providers.base import BaseReasoningProvider
from visionagent_api.schemas.actions import ActionKind, ActionProposal
from visionagent_api.schemas.reasoning import ReasoningRequest
from visionagent_api.services.reasoning_service import ReasoningService


class SlowTimeoutProvider(BaseReasoningProvider):
    name = "slow_provider"

    async def check_health(self) -> bool:
        return True

    async def reason(self, request: ReasoningRequest) -> ActionProposal:
        await asyncio.sleep(2.0)
        return ActionProposal(action=ActionKind.DONE, reason="Too late", confidence=0.9)


class BrokenProvider(BaseReasoningProvider):
    name = "broken_provider"

    async def check_health(self) -> bool:
        return False

    async def reason(self, request: ReasoningRequest) -> ActionProposal:
        raise ProviderUnavailableError("AI provider endpoint is offline")


class HallucinatingProvider(BaseReasoningProvider):
    name = "hallucinating_provider"

    async def check_health(self) -> bool:
        return True

    async def reason(self, request: ReasoningRequest) -> ActionProposal:
        # Hallucinates element ID 99999
        return ActionProposal(
            action=ActionKind.CLICK,
            element_id=99999,
            reason="Click imaginary button",
            confidence=0.9,
        )


class TestReasoningFlowLifecycle:
    """Test resilience against provider timeouts, failure, and hallucinations."""

    def test_provider_timeout_handled(self, test_settings):
        # Override timeout to 0.1s
        test_settings.timeout_seconds = 0.1
        app = create_app()

        slow_service = ReasoningService(
            settings=test_settings,
            provider=SlowTimeoutProvider(),
        )
        app.dependency_overrides[get_reasoning_service] = lambda: slow_service

        client = TestClient(app)
        payload = {
            "conversation_id": "e2a4a350-13b3-4f8e-8a21-93c6f8b501d2",
            "task_id": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
            "target_tab_id": "tab-1",
            "task": "Do task",
            "context": {
                "page_title": "Example",
                "url_sanitized": "https://example.com",
                "elements": [],
            },
        }
        response = client.post("/v1/reason", json=payload)
        assert response.status_code == 504
        data = response.json()
        assert data["error"]["code"] == "PROVIDER_TIMEOUT"

    def test_provider_unavailable_handled(self, test_settings):
        app = create_app()
        broken_service = ReasoningService(
            settings=test_settings,
            provider=BrokenProvider(),
        )
        app.dependency_overrides[get_reasoning_service] = lambda: broken_service

        client = TestClient(app)
        payload = {
            "conversation_id": "e2a4a350-13b3-4f8e-8a21-93c6f8b501d2",
            "task_id": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
            "target_tab_id": "tab-1",
            "task": "Do task",
            "context": {
                "page_title": "Example",
                "url_sanitized": "https://example.com",
                "elements": [],
            },
        }
        response = client.post("/v1/reason", json=payload)
        assert response.status_code == 503
        data = response.json()
        assert data["error"]["code"] == "PROVIDER_UNAVAILABLE"

    def test_hallucinated_element_caught_by_validator(self, test_settings):
        app = create_app()
        hallucinating_service = ReasoningService(
            settings=test_settings,
            provider=HallucinatingProvider(),
        )
        app.dependency_overrides[get_reasoning_service] = lambda: hallucinating_service

        client = TestClient(app)
        payload = {
            "conversation_id": "e2a4a350-13b3-4f8e-8a21-93c6f8b501d2",
            "task_id": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
            "target_tab_id": "tab-1",
            "task": "Click button",
            "context": {
                "page_title": "Example",
                "url_sanitized": "https://example.com",
                "elements": [{"id": 1, "type": "button", "label": "Real Button"}],
            },
        }
        response = client.post("/v1/reason", json=payload)
        assert response.status_code == 422
        data = response.json()
        assert data["error"]["code"] == "ACTION_VALIDATION_ERROR"
        assert "does not exist in current perception context" in data["error"]["message"]
