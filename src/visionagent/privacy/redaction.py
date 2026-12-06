"""On-device redaction and local token vault."""

import re
from typing import ClassVar

from visionagent.privacy.pii_detector import PIIDetector


class TokenVault:
    """Local-only in-memory storage mapping symbolic tokens to raw values."""

    _instance: ClassVar["TokenVault | None"] = None

    def __init__(self) -> None:
        self.vault: dict[str, str] = {}
        self.reverse_vault: dict[str, str] = {}
        self.counters: dict[str, int] = {
            "EMAIL": 0,
            "PHONE": 0,
            "CARD": 0,
            "ID": 0,
            "SECRET": 0,
            "VALUE": 0,
        }

    @classmethod
    def get_instance(cls) -> "TokenVault":
        if cls._instance is None:
            cls._instance = cls()
        return cls._instance

    def tokenize(self, category: str, raw_value: str) -> str:
        trimmed = raw_value.strip()
        if trimmed in self.reverse_vault:
            return self.reverse_vault[trimmed]

        self.counters[category] = self.counters.get(category, 0) + 1
        token = f"[{category}_{self.counters[category]}]"
        self.vault[token] = trimmed
        self.reverse_vault[trimmed] = token
        return token

    def resolve(self, token: str) -> str | None:
        return self.vault.get(token)

    def clear(self) -> None:
        self.vault.clear()
        self.reverse_vault.clear()
        self.counters = {k: 0 for k in self.counters}


class LocalRedactor:
    """Performs deterministic local redaction of PII before transmission."""

    @classmethod
    def redact(cls, text: str) -> tuple[str, int]:
        """Redact sensitive PII and return (redacted_text, tokens_count)."""
        if not text:
            return text, 0

        vault = TokenVault.get_instance()
        matches = PIIDetector.find_all(text)
        if not matches:
            return text, 0

        # Replace from end to start to preserve indices
        result = list(text)
        tokens_count = len(matches)
        for m in reversed(matches):
            token = vault.tokenize(m.pii_type, m.value)
            result[m.start : m.end] = list(token)

        return "".join(result), tokens_count

    @classmethod
    def sanitize_url(cls, raw_url: str) -> str:
        """Strip sensitive credentials from URL query parameters."""
        if not raw_url:
            return "https://example.com"
        sensitive_pattern = re.compile(
            r"([?&])(?:token|access_token|auth|api_key|password|passwd|secret|session|key)=[^&#]*",
            re.IGNORECASE,
        )
        cleaned = sensitive_pattern.sub(r"\1", raw_url)
        cleaned = re.sub(r"[?&]+$", "", cleaned)
        cleaned = cleaned.replace("?&", "?").replace("&&", "&")
        return cleaned
