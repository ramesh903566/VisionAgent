"""Integration tests for FastAPI endpoints."""

from fastapi.testclient import TestClient

from visionagent_api.privacy.local_privacy_engine import LocalPrivacyEngine


class TestApiEndpoints:
    """Test API route behaviors and HTTP response codes."""

    def test_health_endpoint(self, client: TestClient):
        response = client.get("/health")
        assert response.status_code == 200
        data = response.json()
        assert data["status"] == "ok"
        assert data["service"] == "visionagent-backend"
        assert data["version"] == "0.1.0"
        assert data["provider"] == "rule"
        assert data["provider_connected"] is True
        assert data["uptime_seconds"] >= 0

    def test_capabilities_endpoint(self, client: TestClient):
        response = client.get("/v1/capabilities")
        assert response.status_code == 200
        data = response.json()
        assert "click" in data["supported_actions"]
        assert "type" in data["supported_actions"]
        assert "input" in data["supported_element_types"]
        assert data["active_provider"] == "rule"
        assert data["max_elements"] > 0
        assert data["configured_models"]["gemini"] == "gemini-3.8-flash"
        assert data["configured_models"]["openai"] == "gpt-4o"
        assert data["configured_models"]["anthropic"] == "claude-sonnet-5-5"
        assert data["configured_models"]["ollama"] == "llama3.2-vision"
        assert data["configured_providers"]["rule"] is True

    def test_ollama_test_uses_provided_loopback_endpoint(self, client: TestClient, monkeypatch):
        async def fake_check_health(self):
            return {
                "available": True,
                "model_available": True,
                "model": "llama3.2-vision",
                "available_models": ["llama3.2-vision:latest"],
                "error": None,
            }

        monkeypatch.setattr(LocalPrivacyEngine, "check_health", fake_check_health)
        response = client.post(
            "/v1/models/test",
            json={
                "provider": "ollama",
                "model": "llama3.2-vision",
                "base_url": "http://localhost:11435",
            },
        )

        assert response.status_code == 200
        data = response.json()
        assert data["connected"] is True
        assert data["details"]["available_models"] == ["llama3.2-vision:latest"]

    def test_ollama_test_rejects_non_loopback_endpoint(self, client: TestClient):
        response = client.post(
            "/v1/models/test",
            json={
                "provider": "ollama",
                "model": "llama3.2-vision",
                "base_url": "https://example.com",
            },
        )

        assert response.status_code == 422

    def test_reasoning_endpoint_valid_request(self, client: TestClient):
        payload = {
            "conversation_id": "e2a4a350-13b3-4f8e-8a21-93c6f8b501d2",
            "task_id": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
            "target_tab_id": "tab-2",
            "task": "Click on Submit Application",
            "context": {
                "page_title": "Job Application",
                "url_sanitized": "https://example.com/apply",
                "elements": [
                    {"id": 7, "type": "input", "label": "Email", "value": "[EMAIL_1]"},
                    {"id": 9, "type": "button", "label": "Submit Application"},
                ],
                "image_included": False,
            },
        }
        response = client.post("/v1/reason", json=payload)
        assert response.status_code == 200
        data = response.json()
        assert data["action"] == "click"
        assert data["element_id"] == 9
        assert data["confidence"] > 0.8
        assert data["provider"] == "rule"
        assert "action_id" in data
        assert "created_at" in data
        assert "X-Request-ID" in response.headers

    def test_reasoning_missing_required_fields(self, client: TestClient):
        # Missing 'context' and 'task'
        payload = {
            "conversation_id": "e2a4a350-13b3-4f8e-8a21-93c6f8b501d2",
            "target_tab_id": "tab-2",
        }
        response = client.post("/v1/reason", json=payload)
        assert response.status_code == 422
        data = response.json()
        assert data["error"]["code"] == "VALIDATION_ERROR"

    def test_reasoning_invalid_uuid(self, client: TestClient):
        payload = {
            "conversation_id": "not-a-uuid",
            "task_id": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
            "target_tab_id": "tab-2",
            "task": "Click button",
            "context": {
                "page_title": "Example",
                "url_sanitized": "https://example.com",
                "elements": [],
            },
        }
        response = client.post("/v1/reason", json=payload)
        assert response.status_code == 422
        data = response.json()
        assert data["error"]["code"] == "VALIDATION_ERROR"

    def test_reasoning_unknown_fields_rejected(self, client: TestClient):
        payload = {
            "conversation_id": "e2a4a350-13b3-4f8e-8a21-93c6f8b501d2",
            "task_id": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
            "target_tab_id": "tab-2",
            "task": "Click button",
            "malicious_extra_field": "injected",
            "context": {
                "page_title": "Example",
                "url_sanitized": "https://example.com",
                "elements": [],
            },
        }
        response = client.post("/v1/reason", json=payload)
        assert response.status_code == 422

    def test_reasoning_malformed_url(self, client: TestClient):
        payload = {
            "conversation_id": "e2a4a350-13b3-4f8e-8a21-93c6f8b501d2",
            "task_id": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
            "target_tab_id": "tab-2",
            "task": "Click button",
            "context": {
                "page_title": "Example",
                "url_sanitized": "javascript:alert(1)",
                "elements": [],
            },
        }
        response = client.post("/v1/reason", json=payload)
        assert response.status_code == 422

    def test_reasoning_oversized_elements_payload(self, client: TestClient):
        # Generate 1000 elements exceeding 500 limit
        large_elements = [{"id": i, "type": "button", "label": f"Btn {i}"} for i in range(505)]
        payload = {
            "conversation_id": "e2a4a350-13b3-4f8e-8a21-93c6f8b501d2",
            "task_id": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
            "target_tab_id": "tab-2",
            "task": "Click button",
            "context": {
                "page_title": "Example",
                "url_sanitized": "https://example.com",
                "elements": large_elements,
            },
        }
        response = client.post("/v1/reason", json=payload)
        assert response.status_code == 422  # Caught by max_length in Pydantic schema
