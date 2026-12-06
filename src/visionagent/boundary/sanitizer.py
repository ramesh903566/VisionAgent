"""Independent boundary sanitizer and leak scanner.

IMPORTANT ARCHITECTURAL INVARIANT (PRIVACY_SPEC.md §8):
This module MUST remain completely independent of `visionagent.privacy.pii_detector`
and `visionagent.privacy.redaction`. It verifies that NO raw PII, known local profile
values, secrets, raw credentials, or unredacted sensitive OCR text cross the privacy
boundary to any server model.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from typing import Any

from visionagent_api.schemas.context import SanitizedContext
from visionagent_api.schemas.reasoning import OCRRegion, ReasoningRequest

# Independent validator patterns (duplicated intentionally to preserve isolation)
_SCAN_EMAIL = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
_SCAN_PHONE_IN = re.compile(r"\b(?:\+?91[\s-]?)?[6-9]\d{9}\b")
_SCAN_PHONE_INTL = re.compile(r"\b(?:\+?1[\s-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b")
_SCAN_PAN = re.compile(r"\b[A-Z]{5}[0-9]{4}[A-Z]\b")
_SCAN_AADHAAR = re.compile(r"(?<!\d[\s-])\b[2-9]\d{3}\s\d{4}\s\d{4}\b(?![\s-]\d)")
_SCAN_SSN = re.compile(r"\b\d{3}-\d{2}-\d{4}\b")
_SCAN_KEY_OPENAI = re.compile(r"\bsk-[A-Za-z0-9_-]{20,}\b")
_SCAN_KEY_GOOGLE = re.compile(r"\bAIza[0-9A-Za-z-_]{35}\b")
_SCAN_CARD_CANDIDATE = re.compile(r"\b(?:\d[ -]*?){13,19}\b")
_SCAN_URL_SECRET = re.compile(
    r"[?&](?:password|passwd|token|access_token|api_key|secret|auth)=([^&#]+)",
    re.IGNORECASE,
)


def _independent_luhn_check(digits_str: str) -> bool:
    digits = [int(ch) for ch in digits_str if ch.isdigit()]
    if len(digits) < 13 or len(digits) > 19 or digits[0] not in (3, 4, 5, 6):
        return False
    total = 0
    for idx, d in enumerate(reversed(digits)):
        if idx % 2 == 1:
            doubled = d * 2
            total += doubled - 9 if doubled > 9 else doubled
        else:
            total += d
    return total % 10 == 0


@dataclass
class LeakFinding:
    """Single safe diagnostic finding without echoing raw secret material."""

    location: str
    category: str
    reason: str


@dataclass
class LeakScanResult:
    """Result returned by IndependentLeakScanner."""

    passed: bool
    findings: list[LeakFinding] = field(default_factory=list)


class IndependentLeakScanner:
    """Independent gate blocking outgoing requests or payloads containing raw secrets/PII."""

    def __init__(self, known_sensitive_values: list[str] | None = None) -> None:
        self.known_sensitive_values: list[str] = [
            v.strip() for v in (known_sensitive_values or []) if v and len(v.strip()) >= 3
        ]

    def scan_text(self, text: str, location: str = "text") -> list[LeakFinding]:
        """Scan an arbitrary text string without echoing sensitive matched spans."""
        findings: list[LeakFinding] = []
        if not text:
            return findings

        for secret_val in self.known_sensitive_values:
            if secret_val in text:
                findings.append(
                    LeakFinding(
                        location=location,
                        category="KNOWN_PROFILE_SECRET",
                        reason="Known local profile/credential literal found in outgoing text",
                    )
                )

        if _SCAN_KEY_OPENAI.search(text) or _SCAN_KEY_GOOGLE.search(text):
            findings.append(
                LeakFinding(
                    location=location,
                    category="API_KEY",
                    reason="Unredacted API key pattern detected",
                )
            )
        if _SCAN_EMAIL.search(text):
            findings.append(
                LeakFinding(
                    location=location,
                    category="EMAIL",
                    reason="Unredacted email address detected",
                )
            )
        if _SCAN_PHONE_IN.search(text) or _SCAN_PHONE_INTL.search(text):
            findings.append(
                LeakFinding(
                    location=location,
                    category="PHONE",
                    reason="Unredacted phone number detected",
                )
            )
        if _SCAN_PAN.search(text) or _SCAN_AADHAAR.search(text) or _SCAN_SSN.search(text):
            findings.append(
                LeakFinding(
                    location=location,
                    category="NATIONAL_ID",
                    reason="Unredacted national/tax ID pattern detected",
                )
            )
        for cand in _SCAN_CARD_CANDIDATE.findall(text):
            cleaned = re.sub(r"[ -]", "", cand)
            if 13 <= len(cleaned) <= 19 and _independent_luhn_check(cleaned):
                findings.append(
                    LeakFinding(
                        location=location,
                        category="PAYMENT_CARD",
                        reason="Unredacted Luhn-valid payment card detected",
                    )
                )
                break
        if _SCAN_URL_SECRET.search(text):
            findings.append(
                LeakFinding(
                    location=location,
                    category="URL_CREDENTIAL",
                    reason="Sensitive query credential detected in URL",
                )
            )

        return findings

    def scan_json(self, payload: dict[str, Any]) -> LeakScanResult:
        """Inspect serialized outgoing JSON dict recursively."""
        serialized = json.dumps(payload, default=str)
        findings = self.scan_text(serialized, location="json_payload")
        return LeakScanResult(passed=len(findings) == 0, findings=findings)

    def scan_request(
        self,
        request: ReasoningRequest,
        ocr_regions: list[OCRRegion] | None = None,
    ) -> LeakScanResult:
        """Scan an outgoing ReasoningRequest (task, context, URL, OCR regions) before sending."""
        findings: list[LeakFinding] = []
        findings.extend(self.scan_text(request.task, location="task"))
        findings.extend(self.scan_text(request.context.page_title, location="context.page_title"))
        findings.extend(
            self.scan_text(request.context.url_sanitized, location="context.url_sanitized")
        )

        for el in request.context.elements:
            loc = f"element_{el.id}"
            if el.label:
                findings.extend(self.scan_text(el.label, location=f"{loc}.label"))
            if el.value:
                # Reject unredacted sensitive input values
                lbl_lower = (el.label or "").lower()
                if not el.value.startswith("[") and any(
                    kw in lbl_lower for kw in ("password", "passwd", "cvv", "pin", "otp", "secret")
                ):
                    findings.append(
                        LeakFinding(
                            location=f"{loc}.value",
                            category="SENSITIVE_FIELD_VALUE",
                            reason="Unmasked value in sensitive input field",
                        )
                    )
                else:
                    findings.extend(self.scan_text(el.value, location=f"{loc}.value"))

        for idx, reg in enumerate(ocr_regions or request.ocr_regions or []):
            findings.extend(self.scan_text(reg.text, location=f"ocr_region_{idx}"))

        return LeakScanResult(passed=len(findings) == 0, findings=findings)


class ContextSanitizer:
    """Builds and verifies outgoing SanitizedContext objects across the privacy boundary."""

    def __init__(self, scanner: IndependentLeakScanner | None = None) -> None:
        self.scanner = scanner or IndependentLeakScanner()

    def verify_and_build(
        self,
        context: SanitizedContext,
        task: str,
        ocr_regions: list[OCRRegion] | None = None,
    ) -> LeakScanResult:
        """Verify sanitized context and task text contain zero raw sensitive leaks."""
        findings = self.scanner.scan_text(task, location="task")
        findings.extend(self.scanner.scan_text(context.page_title, location="page_title"))
        findings.extend(self.scanner.scan_text(context.url_sanitized, location="url_sanitized"))
        for el in context.elements:
            if el.label:
                findings.extend(self.scanner.scan_text(el.label, location=f"element_{el.id}.label"))
            if el.value:
                findings.extend(self.scanner.scan_text(el.value, location=f"element_{el.id}.value"))
        for idx, reg in enumerate(ocr_regions or []):
            findings.extend(self.scanner.scan_text(reg.text, location=f"ocr_region_{idx}"))
        return LeakScanResult(passed=len(findings) == 0, findings=findings)
