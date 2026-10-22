"""Security and privacy boundary enforcement tests."""

import logging

from fastapi.testclient import TestClient

from visionagent_api.api.routes.reasoning import get_reasoning_service
from visionagent_api.core.logging import RedactingFormatter
from visionagent_api.main import create_app
from visionagent_api.providers.base import BaseReasoningProvider
from visionagent_api.schemas.actions import ActionKind, ActionProposal
from visionagent_api.schemas.reasoning import ReasoningRequest
from visionagent_api.services.reasoning_service import ReasoningService


class SpyingProvider(BaseReasoningProvider):
    name = "spy"

    def __init__(self):
        self.reason_called = False

    async def check_health(self) -> bool:
        return True

    async def reason(self, request: ReasoningRequest) -> ActionProposal:
        self.reason_called = True
        return ActionProposal(action=ActionKind.DONE, reason="Executed", confidence=1.0)


class TestPrivacyLeakEnforcement:
    """Security tests verifying that sensitive data never breaches privacy boundaries."""

    def test_no_provider_call_after_privacy_violation(self, test_settings):
        """Provider must NEVER be invoked if ingress privacy checks fail."""
        app = create_app()
        spy_provider = SpyingProvider()
        service = ReasoningService(settings=test_settings, provider=spy_provider)
        app.dependency_overrides[get_reasoning_service] = lambda: service

        client = TestClient(app)
        # Inbound request with unredacted email
        payload = {
            "conversation_id": "e2a4a350-13b3-4f8e-8a21-93c6f8b501d2",
            "task_id": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
            "target_tab_id": "tab-1",
            "task": "Email user@secret-corp.internal with confidential updates",
            "context": {
                "page_title": "Example",
                "url_sanitized": "https://example.com",
                "elements": [],
            },
        }
        response = client.post("/v1/reason", json=payload)
        assert response.status_code == 422
        data = response.json()
        assert data["error"]["code"] == "PRIVACY_VIOLATION"
        # Confirm that the provider was never called!
        assert spy_provider.reason_called is False
        # Confirm raw sensitive data is not echoed
        assert "user@secret-corp.internal" not in response.text

    def test_redacting_logger_formatter(self):
        """Log records containing sensitive patterns must be masked by the formatter."""
        formatter = RedactingFormatter()

        record = logging.LogRecord(
            name="test",
            level=logging.INFO,
            pathname=__file__,
            lineno=10,
            msg="Sending request with key sk-abcdef1234567890abcdef1234567890 and email test@company.com",
            args=(),
            exc_info=None,
        )
        formatted = formatter.format(record)
        assert "sk-abcdef1234567890abcdef1234567890" not in formatted
        assert "[REDACTED_API_KEY]" in formatted
        assert "test@company.com" not in formatted
        assert "[REDACTED_EMAIL]" in formatted

    def test_cors_origin_control(self, test_settings):
        """CORS headers must reflect configured allowed origins."""
        app = create_app()
        client = TestClient(app)

        # Preflight request from allowed origin
        response = client.options(
            "/v1/reason",
            headers={
                "Origin": "http://localhost:5173",
                "Access-Control-Request-Method": "POST",
            },
        )
        assert response.headers.get("access-control-allow-origin") == "http://localhost:5173"
        # Check that unrestricted credentials are not allowed
        assert response.headers.get("access-control-allow-credentials") != "true"
