"""Unit tests for on-device local privacy pipeline and token vault."""

import pytest

from visionagent.privacy import LocalRedactor, PIIDetector, TokenVault
from visionagent.privacy.pii_detector import is_valid_luhn


@pytest.fixture(autouse=True)
def clear_token_vault():
    """Ensure clean token vault for each test."""
    TokenVault.get_instance().clear()


def test_luhn_algorithm_validation():
    """Test credit card number Luhn checksum validation."""
    assert is_valid_luhn("4111 1111 1111 1111") is True
    assert is_valid_luhn("5424-1801-2345-6789") is True
    assert is_valid_luhn("4111 1111 1111 1112") is False
    assert is_valid_luhn("12345") is False


def test_pii_detector_finds_emails_and_phones():
    """Test detection of emails and phone numbers."""
    text = "Send email to user@example.com or call +91 9876543210"
    matches = PIIDetector.find_all(text)
    types = [m.pii_type for m in matches]
    assert "EMAIL" in types
    assert "PHONE" in types


def test_pii_detector_finds_national_ids_and_cards():
    """Test detection of PAN cards, Aadhaar, and payment cards."""
    text = "PAN: ABCDE1234F, Aadhaar: 2345 6789 0123, Card: 4111 1111 1111 1111"
    matches = PIIDetector.find_all(text)
    types = [m.pii_type for m in matches]
    assert "ID" in types
    assert "CARD" in types


def test_local_redactor_replaces_pii_with_tokens():
    """Test redaction of sensitive data to symbolic tokens."""
    text = "Contact alice@company.com with card 4111 1111 1111 1111"
    redacted, count = LocalRedactor.redact(text)

    assert count == 2
    assert "[EMAIL_1]" in redacted
    assert "[CARD_1]" in redacted
    assert "alice@company.com" not in redacted
    assert "4111" not in redacted

    vault = TokenVault.get_instance()
    assert vault.resolve("[EMAIL_1]") == "alice@company.com"


def test_sanitize_url_removes_credentials():
    """Test URL sanitization removes sensitive query parameters."""
    url = "https://app.example.com/login?token=secret123&session=abc456&next=/home"
    sanitized = LocalRedactor.sanitize_url(url)

    assert "secret123" not in sanitized
    assert "token=" not in sanitized
    assert "session=" not in sanitized
    assert "next=/home" in sanitized
