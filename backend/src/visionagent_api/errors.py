"""Application error classes and domain exceptions."""

from typing import Any


class VisionAgentBaseException(Exception):
    """Base exception for all VisionAgent API errors."""

    def __init__(
        self,
        message: str,
        code: str = "INTERNAL_ERROR",
        status_code: int = 500,
        details: dict[str, Any] | None = None,
    ):
        super().__init__(message)
        self.message = message
        self.code = code
        self.status_code = status_code
        self.details = details or {}


class PrivacyViolationError(VisionAgentBaseException):
    """Raised when an inbound request violates privacy boundaries (contains unredacted PII or credentials)."""

    def __init__(
        self,
        message: str = "Privacy violation: Sensitive data detected in request context",
        details: dict[str, Any] | None = None,
    ):
        super().__init__(
            message=message,
            code="PRIVACY_VIOLATION",
            status_code=422,
            details=details,
        )


class ActionValidationError(VisionAgentBaseException):
    """Raised when a proposed browser action fails schema or perception context validation."""

    def __init__(self, message: str, details: dict[str, Any] | None = None):
        super().__init__(
            message=message,
            code="ACTION_VALIDATION_ERROR",
            status_code=422,
            details=details,
        )


class UnsupportedActionError(VisionAgentBaseException):
    """Raised when an unknown or unsupported action is requested or proposed."""

    def __init__(
        self,
        message: str = "Unsupported action kind requested",
        details: dict[str, Any] | None = None,
    ):
        super().__init__(
            message=message,
            code="UNSUPPORTED_ACTION",
            status_code=400,
            details=details,
        )


class ProviderUnavailableError(VisionAgentBaseException):
    """Raised when the configured AI/reasoning provider is unreachable or disconnected."""

    def __init__(
        self,
        message: str = "Configured reasoning provider is unavailable",
        details: dict[str, Any] | None = None,
    ):
        super().__init__(
            message=message,
            code="PROVIDER_UNAVAILABLE",
            status_code=503,
            details=details,
        )


class ProviderRateLimitError(ProviderUnavailableError):
    """Raised when the AI provider rate limit is exceeded (HTTP 429)."""

    def __init__(
        self,
        message: str = "AI provider rate limit exceeded",
        details: dict[str, Any] | None = None,
    ):
        super().__init__(
            message=message,
            details=details,
        )
        self.code = "RATE_LIMIT_EXCEEDED"
        self.status_code = 429


class ProviderTimeoutError(VisionAgentBaseException):
    """Raised when the reasoning provider exceeds the configured execution timeout."""

    def __init__(
        self,
        message: str = "Reasoning provider timed out while generating action",
        details: dict[str, Any] | None = None,
    ):
        super().__init__(
            message=message,
            code="PROVIDER_TIMEOUT",
            status_code=504,
            details=details,
        )


class InvalidModelOutputError(VisionAgentBaseException):
    """Raised when the AI model returns malformed, unparseable, or invalid output."""

    def __init__(
        self,
        message: str = "AI model returned invalid or unparseable action data",
        details: dict[str, Any] | None = None,
    ):
        super().__init__(
            message=message,
            code="INVALID_MODEL_OUTPUT",
            status_code=502,
            details=details,
        )


class InvalidRequestError(VisionAgentBaseException):
    """Raised when request parameters fail domain constraints or exceed payload limits."""

    def __init__(self, message: str, details: dict[str, Any] | None = None):
        super().__init__(
            message=message,
            code="INVALID_REQUEST",
            status_code=400,
            details=details,
        )
