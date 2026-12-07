"""Defense-in-depth privacy guard enforcing privacy boundaries on server ingress."""

import re

from visionagent_api.core.logging import get_logger
from visionagent_api.errors import PrivacyViolationError
from visionagent_api.privacy.deterministic_detector import (
    PROMPT_INJECTION_PATTERNS,
    normalize_text_variants,
)
from visionagent_api.schemas.reasoning import ReasoningRequest

logger = get_logger("visionagent.privacy_guard")

# Regex pattern for approved client-side placeholders
PLACEHOLDER_REGEX = re.compile(r"^\[[A-Z0-9_]+\]$")

# Sensitive data detection regex patterns
EMAIL_REGEX = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
INDIAN_PHONE_REGEX = re.compile(r"\b(?:\+?91[\s-]?)?[6-9]\d{9}\b")
US_INTL_PHONE_REGEX = re.compile(r"\b(?:\+?1[\s-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b")
PAN_CARD_REGEX = re.compile(r"\b[A-Z]{5}[0-9]{4}[A-Z]{1}\b")
# Aadhaar is strictly 12 digits, first digit 2-9 per UIDAI, isolated from 16-digit card sequences
AADHAAR_REGEX = re.compile(r"(?<!\d[\s-])\b[2-9]\d{3}\s\d{4}\s\d{4}\b(?![\s-]\d)")
SSN_REGEX = re.compile(r"\b\d{3}-\d{2}-\d{4}\b")
OPENAI_KEY_REGEX = re.compile(r"\bsk-[A-Za-z0-9_-]{20,}\b")
GOOGLE_KEY_REGEX = re.compile(r"\bAIza[0-9A-Za-z-_]{35}\b")
GENERIC_SECRET_URL_REGEX = re.compile(
    r"[?&](?:password|passwd|token|access_token|api_key|secret|auth)=([^&]+)", re.IGNORECASE
)


def luhn_checksum_valid(card_number: str) -> bool:
    """Validate payment card number using the Luhn algorithm."""
    digits = [int(c) for c in card_number if c.isdigit()]
    if len(digits) < 13 or len(digits) > 19:
        return False
    # Major card brands start with 3 (Amex), 4 (Visa), 5 (Mastercard), 6 (Discover/RuPay)
    if digits[0] not in (3, 4, 5, 6):
        return False
    checksum = 0
    reverse_digits = digits[::-1]
    for i, digit in enumerate(reverse_digits):
        if i % 2 == 1:
            doubled = digit * 2
            checksum += doubled - 9 if doubled > 9 else doubled
        else:
            checksum += digit
    return checksum % 10 == 0


def find_card_numbers(text: str) -> list[str]:
    """Find potential credit card numbers that satisfy the Luhn check."""
    # Look for 13-19 digit sequences with optional spaces or dashes
    candidates = re.findall(r"\b(?:\d[ -]*?){13,19}\b", text)
    valid_cards = []
    for cand in candidates:
        cleaned = re.sub(r"[ -]", "", cand)
        if 13 <= len(cleaned) <= 19 and luhn_checksum_valid(cleaned):
            valid_cards.append(cand)
    return valid_cards


class PrivacyGuard:
    """Inspects incoming reasoning requests for sensitive data leaks.

    Acts as a server-side fail-closed defense-in-depth layer.
    Rejects any request containing unredacted PII, credentials, or secrets before
    it can ever be processed or forwarded to an AI provider.
    """

    def inspect_request(self, request: ReasoningRequest) -> None:
        """Inspect all fields of a reasoning request.

        Raises PrivacyViolationError if any unredacted sensitive data is found.
        Never logs or echoes the raw sensitive input value.
        """
        # 1. Inspect Task Text
        self._check_text(request.task, location="task")

        # 2. Inspect Page Title
        self._check_text(request.context.page_title, location="context.page_title")
        self._check_prompt_injection(request.context.page_title, location="context.page_title")

        # 3. Inspect Sanitized URL
        self._check_url(request.context.url_sanitized, location="context.url_sanitized")

        # 4. Inspect Elements
        for elem in request.context.elements:
            elem_loc = f"element_{elem.id}"
            if elem.label:
                self._check_text(elem.label, location=f"{elem_loc}.label")
                self._check_prompt_injection(elem.label, location=f"{elem_loc}.label")
            if elem.value:
                self._check_element_value(elem.label, elem.value, location=f"{elem_loc}.value")
                self._check_prompt_injection(elem.value, location=f"{elem_loc}.value")

        # 5. Inspect OCR Regions
        if request.ocr_regions:
            for idx, ocr in enumerate(request.ocr_regions):
                self._check_text(ocr.text, location=f"ocr_region_{idx}")
                self._check_prompt_injection(ocr.text, location=f"ocr_region_{idx}")

        # 6. Inspect Verification Feedback (if present)
        if request.verification_feedback:
            self._check_text(request.verification_feedback, location="verification_feedback")

        # 7. Validate Screenshot Context Association
        if request.screenshot:
            if request.screenshot.tab_id and str(request.screenshot.tab_id) != str(
                request.target_tab_id
            ):
                raise PrivacyViolationError(
                    message="Screenshot tab_id does not match request target_tab_id. Potential cross-tab visual leak.",
                    details={
                        "screenshot_tab": request.screenshot.tab_id,
                        "target_tab": request.target_tab_id,
                    },
                )
            if (
                request.generation is not None
                and request.screenshot.generation is not None
                and request.screenshot.generation != request.generation
            ):
                raise PrivacyViolationError(
                    message=f"Screenshot generation ({request.screenshot.generation}) does not match request perception generation ({request.generation}). Stale visual evidence rejected.",
                    details={
                        "screenshot_generation": request.screenshot.generation,
                        "request_generation": request.generation,
                    },
                )
            request.context.image_included = True

    def _check_text(self, text: str, location: str) -> None:
        """Check generic text string for disallowed sensitive patterns."""
        if not text:
            return

        # Check for Email
        if EMAIL_REGEX.search(text):
            logger.warning(
                "privacy_boundary_violation", extra={"location": location, "violation": "email"}
            )
            raise PrivacyViolationError(
                message=f"Privacy violation at {location}: Raw email address detected. Must be redacted to a placeholder on-device.",
                details={"location": location, "type": "email"},
            )

        # Check for Phone Numbers
        if INDIAN_PHONE_REGEX.search(text) or US_INTL_PHONE_REGEX.search(text):
            logger.warning(
                "privacy_boundary_violation", extra={"location": location, "violation": "phone"}
            )
            raise PrivacyViolationError(
                message=f"Privacy violation at {location}: Raw phone number detected. Must be redacted on-device.",
                details={"location": location, "type": "phone"},
            )

        # Check for PAN Card
        if PAN_CARD_REGEX.search(text):
            logger.warning(
                "privacy_boundary_violation", extra={"location": location, "violation": "pan_card"}
            )
            raise PrivacyViolationError(
                message=f"Privacy violation at {location}: Indian PAN card number detected. Must be redacted on-device.",
                details={"location": location, "type": "pan_card"},
            )

        # Check for Aadhaar Number
        if AADHAAR_REGEX.search(text):
            logger.warning(
                "privacy_boundary_violation", extra={"location": location, "violation": "aadhaar"}
            )
            raise PrivacyViolationError(
                message=f"Privacy violation at {location}: Aadhaar number detected. Must be redacted on-device.",
                details={"location": location, "type": "aadhaar"},
            )

        # Check for SSN
        if SSN_REGEX.search(text):
            logger.warning(
                "privacy_boundary_violation", extra={"location": location, "violation": "ssn"}
            )
            raise PrivacyViolationError(
                message=f"Privacy violation at {location}: Social Security Number detected. Must be redacted on-device.",
                details={"location": location, "type": "ssn"},
            )

        # Check for Payment Cards
        if find_card_numbers(text):
            logger.warning(
                "privacy_boundary_violation",
                extra={"location": location, "violation": "payment_card"},
            )
            raise PrivacyViolationError(
                message=f"Privacy violation at {location}: Payment card number detected. Must be redacted on-device.",
                details={"location": location, "type": "payment_card"},
            )

        # Check for API Keys
        if OPENAI_KEY_REGEX.search(text) or GOOGLE_KEY_REGEX.search(text):
            logger.warning(
                "privacy_boundary_violation", extra={"location": location, "violation": "api_key"}
            )
            raise PrivacyViolationError(
                message=f"Privacy violation at {location}: Exposed API key detected. Never transmit credentials to the server.",
                details={"location": location, "type": "api_key"},
            )

    def _check_prompt_injection(self, text: str, location: str) -> None:
        """Block prompt-injection directives embedded in untrusted webpage data."""
        if not text:
            return
        for variant in normalize_text_variants(text):
            if any(pat.search(variant) for pat in PROMPT_INJECTION_PATTERNS):
                logger.warning(
                    "privacy_boundary_violation",
                    extra={"location": location, "violation": "prompt_injection"},
                )
                raise PrivacyViolationError(
                    message=f"Privacy violation at {location}: Prompt injection attempt detected in untrusted webpage content.",
                    details={"location": location, "type": "prompt_injection"},
                )

    def _check_url(self, url: str, location: str) -> None:
        """Check URL for credentials or tokens in query parameters."""
        self._check_text(url, location=location)

        # Check for embedded password/token in query parameters
        match = GENERIC_SECRET_URL_REGEX.search(url)
        if match:
            param_val = match.group(1)
            # If the value is not already a placeholder
            if not PLACEHOLDER_REGEX.match(param_val):
                logger.warning(
                    "privacy_boundary_violation",
                    extra={"location": location, "violation": "url_credential"},
                )
                raise PrivacyViolationError(
                    message=f"Privacy violation at {location}: Sensitive credential or token present in URL parameter.",
                    details={"location": location, "type": "url_credential"},
                )

    def _check_element_value(self, label: str | None, value: str, location: str) -> None:
        """Check an element's value, considering contextual sensitivity from label/type."""
        trimmed = value.strip()
        # If it's an approved placeholder like [EMAIL_1], [PHONE_1], it's safe!
        if PLACEHOLDER_REGEX.match(trimmed):
            return

        # Contextual check: if the element is a password/card/cvv field and value is not empty or placeholder
        if label:
            label_lower = label.lower()
            if any(
                kw in label_lower
                for kw in ["password", "passwd", "pin", "cvv", "cvc", "security code"]
            ):
                logger.warning(
                    "privacy_boundary_violation",
                    extra={"location": location, "violation": "credential_field"},
                )
                raise PrivacyViolationError(
                    message=f"Privacy violation at {location}: Sensitive field '{label}' has unredacted value. Must be placeholder or redacted.",
                    details={"location": location, "type": "credential_field"},
                )

        # Check generic sensitive patterns
        self._check_text(value, location=location)
