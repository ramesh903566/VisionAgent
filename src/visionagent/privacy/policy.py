"""Privacy Policy Engine governing how detected sensitive signals are handled.

Per PRIVACY_SPEC.md section 5:
- EMAIL -> placeholder tokenization (e.g. [EMAIL_1])
- PASSWORD / SECRET -> strict redaction ([PROTECTED_PASSWORD] / [SECRET_1])
- CARD / ID -> strict redaction
- Unknown sensitive types default fail-closed to redact.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

PolicyAction = Literal["placeholder", "redact", "blur", "allow"]

DEFAULT_POLICY_RULES: dict[str, PolicyAction] = {
    "EMAIL": "placeholder",
    "PHONE": "placeholder",
    "ID": "redact",
    "CARD": "redact",
    "SECRET": "redact",
    "PASSWORD": "redact",
    "CVV": "redact",
    "OTP": "redact",
    "PIN": "redact",
    "FACE": "blur",
}


@dataclass(frozen=True)
class PolicyDecision:
    """Decision returned by PrivacyPolicyEngine for a detected sensitive item."""

    pii_type: str
    action: PolicyAction
    must_mask_screenshot: bool
    placeholder_prefix: str


class PrivacyPolicyEngine:
    """Evaluates sensitivity categories against local privacy policy rules."""

    def __init__(self, rules: dict[str, PolicyAction] | None = None) -> None:
        self.rules: dict[str, PolicyAction] = dict(DEFAULT_POLICY_RULES)
        if rules:
            for k, v in rules.items():
                self.rules[k.upper().strip()] = v

    def evaluate(self, category: str) -> PolicyDecision:
        """Determine how a detected sensitive type must be protected before crossing boundary.

        Unknown sensitive types always default fail-closed to 'redact' and mask screenshot regions.
        """
        norm = (category or "UNKNOWN").upper().strip()
        action = self.rules.get(norm, "redact")
        must_mask = norm in {"PASSWORD", "CVV", "OTP", "PIN", "CARD", "ID", "SECRET"} or (
            action in {"redact", "blur"}
        )
        prefix = "PROTECTED_PASSWORD" if norm == "PASSWORD" else norm
        return PolicyDecision(
            pii_type=norm,
            action=action,
            must_mask_screenshot=must_mask,
            placeholder_prefix=prefix,
        )
