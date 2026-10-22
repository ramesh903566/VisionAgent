"""Privacy-preserving structured logging with sensitive data redaction."""

import logging
import re

# Patterns to sanitize if inadvertently passed into logger strings
REDACTION_PATTERNS = [
    # API keys & Bearer tokens
    (re.compile(r"(Bearer\s+)[A-Za-z0-9_\-\.]{10,}", re.IGNORECASE), r"\1[REDACTED_TOKEN]"),
    (re.compile(r"(sk-[a-zA-Z0-9_\-]{20,})", re.IGNORECASE), r"[REDACTED_API_KEY]"),
    (re.compile(r"(AIza[0-9A-Za-z-_]{35})"), r"[REDACTED_API_KEY]"),
    # Passwords or secrets in query strings or JSON-like text
    (
        re.compile(
            r'(["\']?(?:password|passwd|secret|api[_-]?key|access_token|auth)["\']?\s*[:=]\s*["\'])([^"\']+)["\']',
            re.IGNORECASE,
        ),
        r"\1[REDACTED]",
    ),
    # Email addresses
    (re.compile(r"[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}"), r"[REDACTED_EMAIL]"),
    # Credit Card numbers (13-19 digits)
    (re.compile(r"\b(?:\d[ -]*?){13,19}\b"), r"[REDACTED_CARD]"),
    # Phone numbers (Indian/International)
    (re.compile(r"(?:\+?91[\-\s]?)?[6-9]\d{9}"), r"[REDACTED_PHONE]"),
]


class RedactingFormatter(logging.Formatter):
    """Log formatter that automatically masks sensitive patterns from log records."""

    def format(self, record: logging.LogRecord) -> str:
        formatted = super().format(record)
        for pattern, replacement in REDACTION_PATTERNS:
            formatted = pattern.sub(replacement, formatted)
        return formatted


def setup_logging(log_level: str = "INFO") -> logging.Logger:
    """Configure root and application logger with privacy redaction."""
    logger = logging.getLogger("visionagent")
    numeric_level = getattr(logging, log_level.upper(), logging.INFO)
    logger.setLevel(numeric_level)

    # Avoid duplicate handlers if setup is called multiple times
    if not logger.handlers:
        handler = logging.StreamHandler()
        formatter = RedactingFormatter(
            fmt="%(asctime)s [%(levelname)s] [%(name)s] %(message)s",
            datefmt="%Y-%m-%d %H:%M:%S",
        )
        handler.setFormatter(formatter)
        logger.addHandler(handler)

    logger.propagate = False
    return logger


def get_logger(name: str = "visionagent") -> logging.Logger:
    """Retrieve logger instance for a given module name."""
    return logging.getLogger(name)
