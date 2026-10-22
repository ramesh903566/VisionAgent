"""Unit tests for the PrivacyGuard defense-in-depth service."""

import pytest

from visionagent_api.errors import PrivacyViolationError
from visionagent_api.schemas.context import SanitizedContext, SanitizedElement
from visionagent_api.schemas.reasoning import ReasoningRequest
from visionagent_api.services.privacy_guard import PrivacyGuard


class TestPrivacyGuard:
    """Privacy guard test suite."""

    @pytest.fixture
    def guard(self) -> PrivacyGuard:
        return PrivacyGuard()

    def test_clean_request_passes(self, guard, sample_reasoning_request):
        """Request containing only sanitized placeholders must pass cleanly."""
        guard.inspect_request(sample_reasoning_request)

    def test_raw_email_in_task_rejected(self, guard, sample_context):
        req = ReasoningRequest(
            conversation_id="e2a4a350-13b3-4f8e-8a21-93c6f8b501d2",
            task_id="9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
            target_tab_id="tab-1",
            task="Send confirmation to alice.smith@confidential.com please",
            context=sample_context,
        )
        with pytest.raises(PrivacyViolationError) as exc:
            guard.inspect_request(req)
        assert "Raw email address detected" in str(exc.value)
        # Ensure actual sensitive text is NOT leaked in the error message
        assert "alice.smith@confidential.com" not in str(exc.value)

    def test_raw_phone_number_in_task_rejected(self, guard, sample_context):
        req = ReasoningRequest(
            conversation_id="e2a4a350-13b3-4f8e-8a21-93c6f8b501d2",
            task_id="9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
            target_tab_id="tab-1",
            task="Call me back at 9876543210 immediately",
            context=sample_context,
        )
        with pytest.raises(PrivacyViolationError) as exc:
            guard.inspect_request(req)
        assert "Raw phone number detected" in str(exc.value)
        assert "9876543210" not in str(exc.value)

    def test_pan_card_rejected(self, guard, sample_context):
        req = ReasoningRequest(
            conversation_id="e2a4a350-13b3-4f8e-8a21-93c6f8b501d2",
            task_id="9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
            target_tab_id="tab-1",
            task="Verify identity with PAN ABCDE1234F",
            context=sample_context,
        )
        with pytest.raises(PrivacyViolationError) as exc:
            guard.inspect_request(req)
        assert "PAN card number detected" in str(exc.value)

    def test_aadhaar_number_rejected(self, guard, sample_context):
        req = ReasoningRequest(
            conversation_id="e2a4a350-13b3-4f8e-8a21-93c6f8b501d2",
            task_id="9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
            target_tab_id="tab-1",
            task="Enter Aadhaar 2345 6789 0123 into the portal",
            context=sample_context,
        )
        with pytest.raises(PrivacyViolationError) as exc:
            guard.inspect_request(req)
        assert "Aadhaar number detected" in str(exc.value)

    def test_payment_card_with_luhn_rejected(self, guard, sample_context):
        # Valid test card number (Visa prefix 4, Luhn valid)
        req = ReasoningRequest(
            conversation_id="e2a4a350-13b3-4f8e-8a21-93c6f8b501d2",
            task_id="9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
            target_tab_id="tab-1",
            task="Pay using credit card 4000 0012 3456 7899",
            context=sample_context,
        )
        with pytest.raises(PrivacyViolationError) as exc:
            guard.inspect_request(req)
        assert "Payment card number detected" in str(exc.value)

    def test_non_card_numbers_do_not_false_positive(self, guard, sample_context):
        # A 16-digit tracking or reference ID that fails Luhn should NOT be flagged as card
        req = ReasoningRequest(
            conversation_id="e2a4a350-13b3-4f8e-8a21-93c6f8b501d2",
            task_id="9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
            target_tab_id="tab-1",
            task="Search order reference 1111222233334445",
            context=sample_context,
        )
        # Should pass without raising PrivacyViolationError
        guard.inspect_request(req)

    def test_exposed_api_key_rejected(self, guard, sample_context):
        req = ReasoningRequest(
            conversation_id="e2a4a350-13b3-4f8e-8a21-93c6f8b501d2",
            task_id="9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
            target_tab_id="tab-1",
            task="Use key sk-1234567890abcdefghijklmnopqrstuvwxyz",
            context=sample_context,
        )
        with pytest.raises(PrivacyViolationError) as exc:
            guard.inspect_request(req)
        assert "Exposed API key detected" in str(exc.value)

    def test_unredacted_password_element_rejected(self, guard):
        ctx = SanitizedContext(
            page_title="Login",
            url_sanitized="https://example.com/login",
            elements=[
                SanitizedElement(id=1, type="input", label="Password", value="super_secret_p@ss"),
            ],
        )
        req = ReasoningRequest(
            conversation_id="e2a4a350-13b3-4f8e-8a21-93c6f8b501d2",
            task_id="9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
            target_tab_id="tab-1",
            task="Submit login",
            context=ctx,
        )
        with pytest.raises(PrivacyViolationError) as exc:
            guard.inspect_request(req)
        assert "Sensitive field 'Password' has unredacted value" in str(exc.value)

    def test_redacted_password_element_passes(self, guard):
        ctx = SanitizedContext(
            page_title="Login",
            url_sanitized="https://example.com/login",
            elements=[
                SanitizedElement(id=1, type="input", label="Password", value="[PASSWORD_1]"),
            ],
        )
        req = ReasoningRequest(
            conversation_id="e2a4a350-13b3-4f8e-8a21-93c6f8b501d2",
            task_id="9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
            target_tab_id="tab-1",
            task="Submit login",
            context=ctx,
        )
        guard.inspect_request(req)

    def test_sensitive_query_param_in_url_rejected(self, guard, sample_sanitized_elements):
        ctx = SanitizedContext(
            page_title="Portal",
            url_sanitized="https://example.com/auth?password=mypassword123",
            elements=sample_sanitized_elements,
        )
        req = ReasoningRequest(
            conversation_id="e2a4a350-13b3-4f8e-8a21-93c6f8b501d2",
            task_id="9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
            target_tab_id="tab-1",
            task="Check balance",
            context=ctx,
        )
        with pytest.raises(PrivacyViolationError) as exc:
            guard.inspect_request(req)
        assert "Sensitive credential or token present in URL parameter" in str(exc.value)
