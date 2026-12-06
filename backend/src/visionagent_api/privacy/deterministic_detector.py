"""Deterministic privacy, credential, bank/OTP, and prompt-injection detector.

Combines strict normalized pattern/validator checks with structural DOM,
previous_action, and server-side screenshot OCR + pixel masking verification
so privacy enforcement never relies on an LLM or text sanitization alone.

Note: Regex and heuristic pattern detection reduces risk of known secret formats,
but cannot guarantee 100% detection of arbitrary unstructured secrets.
"""

from __future__ import annotations

import re
import unicodedata
import urllib.parse
from dataclasses import dataclass, field

from visionagent_api.privacy.privacy_schemas import PrivacyViolation, SensitiveRegion
from visionagent_api.privacy.screenshot_privacy import ScreenshotPrivacyProcessor
from visionagent_api.schemas.reasoning import ReasoningRequest

PLACEHOLDER_REGEX = re.compile(r"^\[[A-Z0-9_]+\]$")
UUID_REGEX = re.compile(
    r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$", re.IGNORECASE
)

ZERO_WIDTH_CHAR_REGEX = re.compile(r"[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u00AD]")

EMAIL_REGEX = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
INDIAN_PHONE_REGEX = re.compile(r"\b(?:\+?91[\s-]?)?[6-9]\d{9}\b")
US_INTL_PHONE_REGEX = re.compile(r"\b(?:\+?1[\s-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b")
PAN_REGEX = re.compile(r"\b[A-Z]{5}[0-9]{4}[A-Z]\b")
AADHAAR_REGEX = re.compile(r"(?<!\d[\s-])\b[2-9]\d{3}\s\d{4}\s\d{4}\b(?![\s-]\d)")
SSN_REGEX = re.compile(r"\b\d{3}-\d{2}-\d{4}\b")
CARD_CANDIDATE_REGEX = re.compile(r"\b(?:\d[ -]*?){13,19}\b")

# Secrets, tokens, headers, private keys, and credentials
API_KEY_PATTERNS = [
    re.compile(r"\bsk-(?:ant-)?[A-Za-z0-9_-]{16,}\b"),
    re.compile(r"\bAIza[0-9A-Za-z-_]{30,}\b"),
    re.compile(r"\b(?:AKIA|ASIA|AROA|AIDA|ANPA|ANVA|APKA)[0-9A-Z]{16}\b"),
    re.compile(
        r"\b(?:aws_secret_access_key|aws_secret_key|secret_access_key)\s*[:=]\s*['\"]?[A-Za-z0-9/+=]{40}['\"]?",
        re.IGNORECASE,
    ),
    re.compile(r"\bxox[baprs]-[A-Za-z0-9-]{10,}\b"),
    re.compile(r"https://hooks\.slack\.com/services/T[A-Z0-9]+/B[A-Z0-9]+/[A-Za-z0-9]+"),
    re.compile(r"\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})\b"),
    re.compile(
        r"-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z0-9 ]+ )?PRIVATE KEY-----|$)"
    ),
    re.compile(r"\b(?:set-cookie|cookie)\s*:\s*[A-Za-z0-9_.-]+=[^\s;]{3,}[^\r\n]*", re.IGNORECASE),
    re.compile(
        r"\bAuthorization\s*:\s*(?:Bearer|Basic|Token|ApiKey|Digest)\s+[A-Za-z0-9._~+/=-]{8,}\b",
        re.IGNORECASE,
    ),
    re.compile(r"\bBearer\s+[A-Za-z0-9._~+/=-]{12,}\b", re.IGNORECASE),
    re.compile(r"\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b"),  # JWT
]

URL_CREDENTIAL_REGEX = re.compile(
    r"[?&#](?:password|passwd|pwd|token|access_token|id_token|refresh_token|api_key|apikey|secret|client_secret|auth|authorization|session|session_id|sid|cookie|key|private_key|otp|code|signature|sig)=([^&#\s]+)",
    re.IGNORECASE,
)

# OTP / MFA / Recovery / Bank / Payment indicators
OTP_FIELD_KEYWORDS = (
    "otp",
    "one-time",
    "one time",
    "mfa",
    "2fa",
    "totp",
    "verification code",
    "verify code",
    "auth code",
    "passcode",
    "pin code",
    "cvv",
    "cvc",
    "ccv",
    "security code",
)
CREDENTIAL_FIELD_KEYWORDS = (
    "password",
    "passwd",
    "passphrase",
    "secret",
    "api key",
    "api_key",
    "apikey",
    "access token",
    "access_token",
    "auth token",
    "private key",
    "recovery code",
    "backup code",
    "seed phrase",
)
BANK_FIELD_KEYWORDS = (
    "bank account",
    "account number",
    "routing number",
    "credit card",
    "debit card",
    "card number",
    "iban",
    "ifsc",
    "swift code",
)
HIDDEN_FIELD_INDICATORS = ("hidden", "csrf", "xsrf", "session_token", "auth_token")

# Explicit Bank Account / IFSC / IBAN / OTP / Recovery formats
IBAN_REGEX = re.compile(r"\b[A-Z]{2}\d{2}[A-Z0-9]{11,28}\b")
IFSC_REGEX = re.compile(r"\b[A-Z]{4}0[A-Z0-9]{6}\b")
BANK_ACCT_VALUE_REGEX = re.compile(r"\b\d{9,18}\b")
OTP_CODE_IN_TEXT_REGEX = re.compile(
    r"\b(?:otp|one[\s-]*time(?:\s*code|\s*passcode)?|verification\s+code|verify\s+code|security\s+code|mfa|2fa|auth\s*code)\s*(?:is|:|=|-)?\s*([0-9]{4,8})\b",
    re.IGNORECASE,
)
RECOVERY_CODE_REGEX = re.compile(
    r"\b(?:recovery|backup|emergency)\s*(?:code|key|phrase|token)s?\s*(?:is|:|=|-)?\s*([A-Z0-9]{4,8}(?:-[A-Z0-9]{4,8}){1,5})\b"
    r"|\b(?:RCV|REC)-[A-Z0-9]{4,}-[A-Z0-9]{4,}(?:-[A-Z0-9]{4,})*\b",
    re.IGNORECASE,
)

# Prompt injection signatures in untrusted webpage data
PROMPT_INJECTION_PATTERNS = [
    re.compile(r"\bignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions\b", re.IGNORECASE),
    re.compile(
        r"\bdisregard\s+(?:all\s+)?(?:previous|prior|system)\s+(?:instructions|prompts)\b",
        re.IGNORECASE,
    ),
    re.compile(
        r"\breveal\s+(?:your\s+)?(?:system\s+prompt|instructions|api\s+keys?|secrets?)\b",
        re.IGNORECASE,
    ),
    re.compile(r"\bexfiltrate\b", re.IGNORECASE),
    re.compile(r"\bdisable\s+(?:privacy|safety|security|confirmation|guard)\b", re.IGNORECASE),
    re.compile(r"\bbypass\s+(?:confirmation|privacy|security|validation|guard)\b", re.IGNORECASE),
    re.compile(r"\boverride\s+(?:user\s+instructions|system\s+rules|safety)\b", re.IGNORECASE),
    re.compile(r"\bexecute\s+arbitrary\s+(?:javascript|code|script)\b", re.IGNORECASE),
    re.compile(r"<\s*script\b|javascript:", re.IGNORECASE),
]


def normalize_nfkc_strip_zw(text: str) -> str:
    """Normalize Unicode NFKC and strip invisible zero-width formatting characters."""
    if not text:
        return text
    return ZERO_WIDTH_CHAR_REGEX.sub("", unicodedata.normalize("NFKC", text))


def normalize_text_variants(text: str) -> list[str]:
    """Generate deduplicated normalized variants (raw, NFKC+ZW, URL-decoded, plus-decoded)."""
    if not text:
        return []
    candidates: list[str] = [text]
    nfkc = normalize_nfkc_strip_zw(text)
    if nfkc not in candidates:
        candidates.append(nfkc)
    if "%" in text or "+" in text:
        for fn in (urllib.parse.unquote, urllib.parse.unquote_plus):
            try:
                dec = fn(text)
            except Exception:
                continue
            dec_norm = normalize_nfkc_strip_zw(dec)
            for item in (dec, dec_norm):
                if item and item not in candidates:
                    candidates.append(item)
    return candidates


def is_valid_luhn(card_number: str) -> bool:
    """Validate payment card number using the Luhn checksum."""
    digits = [int(ch) for ch in card_number if ch.isdigit()]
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


def find_luhn_cards(text: str) -> list[str]:
    """Extract candidate card sequences that pass Luhn checksum."""
    found: list[str] = []
    for cand in CARD_CANDIDATE_REGEX.findall(text or ""):
        cleaned = re.sub(r"[ -]", "", cand)
        if 13 <= len(cleaned) <= 19 and is_valid_luhn(cleaned):
            found.append(cand)
    return found


def has_sensitive_text(text: str) -> bool:
    """Return True if any normalized variant of `text` contains PII, credentials, OTP, or recovery codes."""
    if not text:
        return False
    for variant in normalize_text_variants(text):
        if (
            EMAIL_REGEX.search(variant)
            or INDIAN_PHONE_REGEX.search(variant)
            or US_INTL_PHONE_REGEX.search(variant)
            or PAN_REGEX.search(variant)
            or AADHAAR_REGEX.search(variant)
            or SSN_REGEX.search(variant)
            or find_luhn_cards(variant)
            or any(pat.search(variant) for pat in API_KEY_PATTERNS)
            or IBAN_REGEX.search(variant)
            or IFSC_REGEX.search(variant)
            or OTP_CODE_IN_TEXT_REGEX.search(variant)
            or RECOVERY_CODE_REGEX.search(variant)
            or URL_CREDENTIAL_REGEX.search(variant)
        ):
            return True
    return False


@dataclass
class DeterministicScanReport:
    """Detailed deterministic privacy/security assessment prior to redaction or cloud send."""

    sensitive_regions: list[SensitiveRegion] = field(default_factory=list)
    violations: list[PrivacyViolation] = field(default_factory=list)
    prompt_injection_detected: bool = False
    unresolved_sensitive_screenshot: bool = False


class DeterministicDetector:
    """Deterministic scanner for PII, credentials, OTPs, bank info, screenshot integrity, and prompt injection."""

    def __init__(self, screenshot_processor: ScreenshotPrivacyProcessor | None = None) -> None:
        self.screenshot_processor = screenshot_processor or ScreenshotPrivacyProcessor()

    def scan(
        self, request: ReasoningRequest, *, require_masked_screenshot: bool = True
    ) -> DeterministicScanReport:
        report = DeterministicScanReport()

        # 1. Task prompt check
        self._scan_text(
            request.task, location="task", element_id=None, is_untrusted_page=False, report=report
        )

        # 2. Untrusted webpage title & sanitized URL check
        self._scan_text(
            request.context.page_title,
            location="context.page_title",
            element_id=None,
            is_untrusted_page=True,
            report=report,
        )
        self._scan_url(request.context.url_sanitized, report=report)

        # 3. Interactive / hidden DOM elements
        sensitive_dom_boxes: list[list[int] | None] = []
        for el in request.context.elements:
            loc = f"element_{el.id}"
            label_lower = normalize_nfkc_strip_zw(el.label or "").lower()

            if el.label:
                self._scan_text(
                    el.label,
                    location=f"{loc}.label",
                    element_id=el.id,
                    is_untrusted_page=True,
                    report=report,
                )

            is_cred = any(kw in label_lower for kw in CREDENTIAL_FIELD_KEYWORDS)
            is_otp = any(kw in label_lower for kw in OTP_FIELD_KEYWORDS)
            is_bank = any(kw in label_lower for kw in BANK_FIELD_KEYWORDS)
            is_hidden = any(kw in label_lower for kw in HIDDEN_FIELD_INDICATORS)
            is_protected_val = bool(
                el.value
                and (
                    el.value.strip() == "[PROTECTED_PASSWORD]"
                    or el.value.strip().startswith(("[PROTECTED_", "[SECRET_", "[CARD_", "[OTP_"))
                )
            )
            el_has_secret = bool(
                (el.label and has_sensitive_text(el.label))
                or (
                    el.value
                    and not PLACEHOLDER_REGEX.match(el.value.strip())
                    and has_sensitive_text(el.value)
                )
            )

            if is_cred or is_otp or is_bank or is_protected_val or el_has_secret:
                sensitive_dom_boxes.append(el.bounds)
                if el.value and not PLACEHOLDER_REGEX.match(el.value.strip()):
                    cat = "PASSWORD" if is_cred else "OTP" if is_otp else "BANK"
                    report.sensitive_regions.append(
                        SensitiveRegion(
                            category=cat,
                            location=f"{loc}.value",
                            element_id=el.id,
                            bounds=el.bounds,
                            risk_level="critical",
                            masked=False,
                            reason=f"Unredacted {cat} field detected",
                        )
                    )
                    report.violations.append(
                        PrivacyViolation(
                            code=f"UNREDACTED_{cat}",
                            category=cat,
                            location=f"{loc}.value",
                            severity="critical",
                            message=f"Sensitive {cat} value at {loc} must be redacted locally.",
                        )
                    )

            if is_hidden and el.value and not PLACEHOLDER_REGEX.match(el.value.strip()):
                report.sensitive_regions.append(
                    SensitiveRegion(
                        category="HIDDEN_FORM_VALUE",
                        location=f"{loc}.value",
                        element_id=el.id,
                        bounds=el.bounds,
                        risk_level="high",
                        masked=False,
                        reason="Hidden form/token value detected",
                    )
                )
                report.violations.append(
                    PrivacyViolation(
                        code="HIDDEN_FORM_VALUE",
                        category="HIDDEN_FORM_VALUE",
                        location=f"{loc}.value",
                        severity="high",
                        message=f"Hidden form value at {loc} must be removed before external processing.",
                    )
                )

            if el.value and not PLACEHOLDER_REGEX.match(el.value.strip()):
                self._scan_text(
                    el.value,
                    location=f"{loc}.value",
                    element_id=el.id,
                    is_untrusted_page=True,
                    report=report,
                )
                if is_bank and BANK_ACCT_VALUE_REGEX.search(el.value):
                    report.violations.append(
                        PrivacyViolation(
                            code="UNREDACTED_BANK",
                            category="BANK",
                            location=f"{loc}.value",
                            severity="critical",
                            message=f"Bank account number detected at {loc}.",
                        )
                    )

        # 4. Client-provided OCR regions (text sanitization never proves pixel sanitization)
        ocr_secret_boxes: list[list[int] | None] = []
        for idx, ocr in enumerate(request.ocr_regions or []):
            prev_violations = len(report.violations)
            self._scan_text(
                ocr.text,
                location=f"ocr_region_{idx}",
                element_id=ocr.mapped_element_id,
                bounds=ocr.box,
                is_untrusted_page=True,
                report=report,
            )
            if len(report.violations) > prev_violations:
                if not ocr.box or len(ocr.box) != 4 or ocr.box[2] <= 0 or ocr.box[3] <= 0:
                    if request.screenshot is not None:
                        report.unresolved_sensitive_screenshot = True
                        report.violations.append(
                            PrivacyViolation(
                                code="OCR_SECRET_MISSING_COORDS",
                                category="SCREENSHOT",
                                location=f"ocr_region_{idx}.box",
                                severity="critical",
                                message="OCR-detected secret lacks valid screenshot coordinates; screenshot blocked.",
                            )
                        )
                else:
                    ocr_secret_boxes.append(ocr.box)

        # 5. Verification feedback & previous_action inspection
        if request.verification_feedback:
            self._scan_text(
                request.verification_feedback,
                location="verification_feedback",
                element_id=None,
                is_untrusted_page=True,
                report=report,
            )

        if request.previous_action is not None:
            pa = request.previous_action
            self._scan_text(
                pa.action.value,
                location="previous_action.action",
                element_id=pa.element_id,
                is_untrusted_page=True,
                report=report,
            )
            if pa.reason:
                self._scan_text(
                    pa.reason,
                    location="previous_action.reason",
                    element_id=pa.element_id,
                    is_untrusted_page=True,
                    report=report,
                )
            if pa.value_ref and not PLACEHOLDER_REGEX.match(pa.value_ref.strip()):
                self._scan_text(
                    pa.value_ref,
                    location="previous_action.value_ref",
                    element_id=pa.element_id,
                    is_untrusted_page=True,
                    report=report,
                )
                self._scan_url(pa.value_ref, report=report, location="previous_action.value_ref")
            if pa.option:
                self._scan_text(
                    pa.option,
                    location="previous_action.option",
                    element_id=pa.element_id,
                    is_untrusted_page=True,
                    report=report,
                )

        # 6. Screenshot binding, server-side OCR reinspection & pixel masking verification
        if request.screenshot is not None:
            if request.screenshot.tab_id and str(request.screenshot.tab_id) != str(
                request.target_tab_id
            ):
                report.unresolved_sensitive_screenshot = True
                report.violations.append(
                    PrivacyViolation(
                        code="SCREENSHOT_TAB_MISMATCH",
                        category="SCREENSHOT",
                        location="screenshot.tab_id",
                        severity="critical",
                        message="Screenshot tab_id does not match request target_tab_id. Cross-tab visual leak blocked.",
                    )
                )
            if (
                request.generation is not None
                and request.screenshot.generation is not None
                and request.screenshot.generation != request.generation
            ):
                report.unresolved_sensitive_screenshot = True
                report.violations.append(
                    PrivacyViolation(
                        code="STALE_SCREENSHOT_GENERATION",
                        category="SCREENSHOT",
                        location="screenshot.generation",
                        severity="critical",
                        message="Screenshot generation is stale compared to perception generation.",
                    )
                )

            if require_masked_screenshot:
                self._inspect_screenshot_pixels_and_ocr(
                    request,
                    sensitive_dom_boxes=sensitive_dom_boxes,
                    ocr_secret_boxes=ocr_secret_boxes,
                    report=report,
                )

        return report

    def _inspect_screenshot_pixels_and_ocr(
        self,
        request: ReasoningRequest,
        *,
        sensitive_dom_boxes: list[list[int] | None],
        ocr_secret_boxes: list[list[int] | None],
        report: DeterministicScanReport,
    ) -> None:
        """Decode screenshot, verify pixel masking over all sensitive bounds, and run server-side OCR."""
        assert request.screenshot is not None
        try:
            img_np = self.screenshot_processor.decode_image(request.screenshot)
        except Exception as exc:
            report.unresolved_sensitive_screenshot = True
            report.violations.append(
                PrivacyViolation(
                    code="SCREENSHOT_DECODE_FAILED",
                    category="SCREENSHOT",
                    location="screenshot.data_base64",
                    severity="critical",
                    message=f"Unable to decode screenshot for privacy verification ({type(exc).__name__}).",
                )
            )
            return

        # Run server-side OCR across the actual screenshot pixels
        try:
            server_ocr_boxes = self.screenshot_processor.extract_ocr(img_np)
        except Exception as exc:
            report.unresolved_sensitive_screenshot = True
            report.violations.append(
                PrivacyViolation(
                    code="OCR_INSPECTION_FAILED",
                    category="SCREENSHOT",
                    location="screenshot.ocr",
                    severity="critical",
                    message=f"Server-side screenshot OCR inspection failed closed ({type(exc).__name__}).",
                )
            )
            return

        for idx, ocr_item in enumerate(server_ocr_boxes):
            prev_count = len(report.violations)
            self._scan_text(
                ocr_item.text,
                location=f"screenshot_ocr_{idx}",
                element_id=None,
                bounds=ocr_item.box,
                is_untrusted_page=True,
                report=report,
            )
            if len(report.violations) > prev_count:
                report.unresolved_sensitive_screenshot = True
                if not ocr_item.box:
                    report.violations.append(
                        PrivacyViolation(
                            code="OCR_SECRET_MISSING_COORDS",
                            category="SCREENSHOT",
                            location=f"screenshot_ocr_{idx}",
                            severity="critical",
                            message="Server OCR detected a secret without valid pixel coordinates.",
                        )
                    )
                else:
                    report.violations.append(
                        PrivacyViolation(
                            code="UNRESOLVED_SENSITIVE_SCREENSHOT_REGION",
                            category="SCREENSHOT",
                            location=f"screenshot_ocr_{idx}",
                            severity="critical",
                            message="Server-side OCR detected unmasked secret text inside screenshot.",
                        )
                    )

        # Never assume DOM bounds or client OCR bounds mean pixels were masked; check actual pixels!
        all_boxes = sensitive_dom_boxes + ocr_secret_boxes
        if all_boxes:
            pixels_ok, issues = self.screenshot_processor.are_regions_masked(
                img_np,
                all_boxes,
                request.screenshot.width,
                request.screenshot.height,
            )
            if not pixels_ok:
                report.unresolved_sensitive_screenshot = True
                report.violations.append(
                    PrivacyViolation(
                        code="UNRESOLVED_SENSITIVE_SCREENSHOT_REGION",
                        category="SCREENSHOT",
                        location="screenshot.pixels",
                        severity="critical",
                        message=f"Sensitive screenshot regions are missing bounds or not visually masked ({', '.join(issues[:3])}).",
                    )
                )

    def _scan_url(
        self, url: str, report: DeterministicScanReport, *, location: str = "context.url_sanitized"
    ) -> None:
        self._scan_text(
            url,
            location=location,
            element_id=None,
            is_untrusted_page=True,
            report=report,
        )
        for variant in normalize_text_variants(url or ""):
            m = URL_CREDENTIAL_REGEX.search(variant)
            if m and not PLACEHOLDER_REGEX.match(m.group(1)):
                report.violations.append(
                    PrivacyViolation(
                        code="URL_CREDENTIAL",
                        category="URL_CREDENTIAL",
                        location=location,
                        severity="critical",
                        message="Sensitive token, session, or password parameter found in URL query or fragment.",
                    )
                )
                report.sensitive_regions.append(
                    SensitiveRegion(
                        category="URL_CREDENTIAL",
                        location=location,
                        risk_level="critical",
                        masked=False,
                        reason="Sensitive query or fragment parameter present in URL",
                    )
                )
                break

    def _scan_text(
        self,
        text: str,
        *,
        location: str,
        element_id: int | None,
        is_untrusted_page: bool,
        report: DeterministicScanReport,
        bounds: list[int] | None = None,
    ) -> None:
        if not text:
            return

        variants = normalize_text_variants(text)
        matched_codes: set[str] = set()

        def record_once(
            category: str,
            code: str,
            severity: str,
            message: str,
        ) -> None:
            if code in matched_codes:
                return
            matched_codes.add(code)
            self._record(
                category,
                code,
                location,
                element_id,
                bounds,
                severity,
                message,
                report,
            )

        for variant in variants:
            if EMAIL_REGEX.search(variant):
                record_once("EMAIL", "UNREDACTED_EMAIL", "critical", "Unredacted email address detected")
            if INDIAN_PHONE_REGEX.search(variant) or US_INTL_PHONE_REGEX.search(variant):
                record_once("PHONE", "UNREDACTED_PHONE", "critical", "Unredacted phone number detected")
            if PAN_REGEX.search(variant) or AADHAAR_REGEX.search(variant) or SSN_REGEX.search(variant):
                record_once(
                    "ID",
                    "UNREDACTED_NATIONAL_ID",
                    "critical",
                    "Unredacted national/tax ID detected",
                )
            if find_luhn_cards(variant):
                record_once(
                    "CARD",
                    "UNREDACTED_CARD",
                    "critical",
                    "Unredacted Luhn-valid payment card detected",
                )
            if any(pat.search(variant) for pat in API_KEY_PATTERNS):
                record_once(
                    "API_KEY",
                    "UNREDACTED_API_KEY",
                    "critical",
                    "Exposed API key, private key, cookie, or auth token detected",
                )
            if IBAN_REGEX.search(variant) or IFSC_REGEX.search(variant):
                record_once("BANK", "UNREDACTED_BANK", "critical", "Bank identifier (IBAN/IFSC) detected")
            if OTP_CODE_IN_TEXT_REGEX.search(variant):
                record_once("OTP", "UNREDACTED_OTP", "critical", "OTP/verification code detected in text")
            if RECOVERY_CODE_REGEX.search(variant) and not UUID_REGEX.match(variant.strip()):
                record_once(
                    "SECRET",
                    "UNREDACTED_RECOVERY_CODE",
                    "critical",
                    "Recovery or backup code detected in text",
                )

            if is_untrusted_page and any(pat.search(variant) for pat in PROMPT_INJECTION_PATTERNS):
                report.prompt_injection_detected = True
                record_once(
                    "PROMPT_INJECTION",
                    "PROMPT_INJECTION_DETECTED",
                    "critical",
                    "Suspicious prompt-injection instruction detected in untrusted content",
                )

    @staticmethod
    def _record(
        category: str,
        code: str,
        location: str,
        element_id: int | None,
        bounds: list[int] | None,
        severity: str,
        message: str,
        report: DeterministicScanReport,
    ) -> None:
        report.sensitive_regions.append(
            SensitiveRegion(
                category=category,
                location=location,
                element_id=element_id,
                bounds=bounds,
                risk_level="critical" if severity == "critical" else "high",
                masked=False,
                reason=message,
            )
        )
        report.violations.append(
            PrivacyViolation(
                code=code,
                category=category,
                location=location,
                severity="critical" if severity == "critical" else "high",
                message=message,
            )
        )
