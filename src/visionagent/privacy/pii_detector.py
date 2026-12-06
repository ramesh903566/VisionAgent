"""On-device PII detector for local privacy protection."""

import re
from dataclasses import dataclass
from typing import Literal

PIIType = Literal["EMAIL", "PHONE", "CARD", "ID", "SECRET"]


@dataclass
class PIIMatch:
    """Detected sensitive PII span."""

    pii_type: PIIType
    value: str
    start: int
    end: int


EMAIL_REGEX = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
INDIAN_PHONE_REGEX = re.compile(r"\b(?:\+?91[\s-]?)?[6-9]\d{9}\b")
US_INTL_PHONE_REGEX = re.compile(r"\b(?:\+?1[\s-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b")
PAN_CARD_REGEX = re.compile(r"\b[A-Z]{5}[0-9]{4}[A-Z]{1}\b")
AADHAAR_REGEX = re.compile(r"(?<!\d[\s-])\b[2-9]\d{3}\s\d{4}\s\d{4}\b(?![\s-]\d)")
SSN_REGEX = re.compile(r"\b\d{3}-\d{2}-\d{4}\b")
OPENAI_KEY_REGEX = re.compile(r"\bsk-[A-Za-z0-9_-]{20,}\b")
GOOGLE_KEY_REGEX = re.compile(r"\bAIza[0-9A-Za-z-_]{35}\b")
CARD_CANDIDATE_REGEX = re.compile(r"\b(?:\d[ -]*?){13,19}\b")


def is_valid_luhn(card_number: str) -> bool:
    """Validate payment card number using the Luhn algorithm."""
    digits = [int(c) for c in card_number if c.isdigit()]
    if len(digits) < 13 or len(digits) > 19:
        return False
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


class PIIDetector:
    """Detects PII tokens in text on-device before transmission."""

    @classmethod
    def find_all(cls, text: str) -> list[PIIMatch]:
        """Find all sensitive PII matches in the input text."""
        if not text:
            return []

        matches: list[PIIMatch] = []

        # Secrets & Keys
        for m in OPENAI_KEY_REGEX.finditer(text):
            matches.append(PIIMatch("SECRET", m.group(0), m.start(), m.end()))
        for m in GOOGLE_KEY_REGEX.finditer(text):
            matches.append(PIIMatch("SECRET", m.group(0), m.start(), m.end()))

        # Credit Cards
        for m in CARD_CANDIDATE_REGEX.finditer(text):
            cand = m.group(0)
            cleaned = re.sub(r"[\s-]", "", cand)
            if 13 <= len(cleaned) <= 19 and is_valid_luhn(cleaned):
                matches.append(PIIMatch("CARD", cand, m.start(), m.end()))

        # National IDs
        for m in PAN_CARD_REGEX.finditer(text):
            matches.append(PIIMatch("ID", m.group(0), m.start(), m.end()))
        for m in AADHAAR_REGEX.finditer(text):
            matches.append(PIIMatch("ID", m.group(0), m.start(), m.end()))
        for m in SSN_REGEX.finditer(text):
            matches.append(PIIMatch("ID", m.group(0), m.start(), m.end()))

        # Emails
        for m in EMAIL_REGEX.finditer(text):
            matches.append(PIIMatch("EMAIL", m.group(0), m.start(), m.end()))

        # Phones
        for m in INDIAN_PHONE_REGEX.finditer(text):
            matches.append(PIIMatch("PHONE", m.group(0), m.start(), m.end()))
        for m in US_INTL_PHONE_REGEX.finditer(text):
            matches.append(PIIMatch("PHONE", m.group(0), m.start(), m.end()))

        # Sort matches by start position
        matches.sort(key=lambda x: x.start)
        return matches
