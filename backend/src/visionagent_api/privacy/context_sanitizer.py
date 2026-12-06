"""Context sanitization and mandatory final OutboundPrivacyGuard for cloud requests."""

from __future__ import annotations

import urllib.parse

from visionagent_api.errors import PrivacyViolationError
from visionagent_api.privacy.deterministic_detector import (
    AADHAAR_REGEX,
    API_KEY_PATTERNS,
    CREDENTIAL_FIELD_KEYWORDS,
    EMAIL_REGEX,
    HIDDEN_FIELD_INDICATORS,
    IBAN_REGEX,
    IFSC_REGEX,
    INDIAN_PHONE_REGEX,
    OTP_CODE_IN_TEXT_REGEX,
    OTP_FIELD_KEYWORDS,
    PAN_REGEX,
    PLACEHOLDER_REGEX,
    PROMPT_INJECTION_PATTERNS,
    RECOVERY_CODE_REGEX,
    SSN_REGEX,
    URL_CREDENTIAL_REGEX,
    US_INTL_PHONE_REGEX,
    UUID_REGEX,
    DeterministicDetector,
    find_luhn_cards,
    has_sensitive_text,
    normalize_nfkc_strip_zw,
    normalize_text_variants,
)
from visionagent_api.privacy.privacy_schemas import (
    PrivacyInspectionResult,
    SanitizedReasoningRequest,
)
from visionagent_api.schemas.actions import ActionProposal
from visionagent_api.schemas.context import SanitizedContext, SanitizedElement
from visionagent_api.schemas.reasoning import OCRRegion, ReasoningRequest


def _redact_direct(text: str) -> tuple[str, int]:
    """Apply direct deterministic redactions to a single string."""
    if not text:
        return text, 0

    count = 0
    out = text

    for pat in API_KEY_PATTERNS:
        out, n = pat.subn("[SECRET_REDACTED]", out)
        count += n

    if not UUID_REGEX.match(out.strip()):

        def _rec_sub(match: object) -> str:
            nonlocal count
            m_str = match.group(0)  # type: ignore[attr-defined]
            if UUID_REGEX.match(m_str.strip()):
                return m_str
            count += 1
            return "[SECRET_REDACTED]"

        out = RECOVERY_CODE_REGEX.sub(_rec_sub, out)

    for card in find_luhn_cards(out):
        out = out.replace(card, "[CARD_REDACTED]", 1)
        count += 1

    out, n = PAN_REGEX.subn("[ID_REDACTED]", out)
    count += n
    out, n = AADHAAR_REGEX.subn("[ID_REDACTED]", out)
    count += n
    out, n = SSN_REGEX.subn("[ID_REDACTED]", out)
    count += n
    out, n = IBAN_REGEX.subn("[BANK_REDACTED]", out)
    count += n
    out, n = IFSC_REGEX.subn("[BANK_REDACTED]", out)
    count += n
    out, n = EMAIL_REGEX.subn("[EMAIL_REDACTED]", out)
    count += n
    out, n = INDIAN_PHONE_REGEX.subn("[PHONE_REDACTED]", out)
    count += n
    out, n = US_INTL_PHONE_REGEX.subn("[PHONE_REDACTED]", out)
    count += n
    out, n = OTP_CODE_IN_TEXT_REGEX.subn("[OTP_REDACTED]", out)
    count += n

    return out, count


def _redact_string(text: str) -> tuple[str, int]:
    """Deterministically replace sensitive patterns (including normalized/encoded variants) with safe placeholders.

    Preserves safe original text verbatim without unnecessary modification.
    """
    if not text:
        return text, 0

    out, count = _redact_direct(text)

    # Check NFKC + zero-width stripped form for obfuscated secrets
    nfkc = normalize_nfkc_strip_zw(out)
    if nfkc != out and has_sensitive_text(nfkc):
        nfkc_redacted, n_nfkc = _redact_direct(nfkc)
        if n_nfkc > 0:
            out = nfkc_redacted
            count += n_nfkc

    # Check URL-encoded and plus-encoded tokens without altering safe tokens
    if "%" in out or "+" in out:
        tokens = out.split(" ")
        changed = False
        new_tokens: list[str] = []
        for tok in tokens:
            if not tok or PLACEHOLDER_REGEX.match(tok):
                new_tokens.append(tok)
                continue
            replaced = tok
            for fn in (urllib.parse.unquote, urllib.parse.unquote_plus):
                try:
                    dec = normalize_nfkc_strip_zw(fn(tok))
                except Exception:
                    continue
                if dec != tok and has_sensitive_text(dec):
                    dec_red, n_dec = _redact_direct(dec)
                    if n_dec > 0:
                        replaced = dec_red
                        count += n_dec
                        changed = True
                        break
                    # URL credential param inside token (e.g. token%3Dsecret123)
                    url_red, n_url = URL_CREDENTIAL_REGEX.subn(
                        lambda m: m.group(0).split("=")[0] + "=[REDACTED]", dec
                    )
                    if n_url > 0:
                        replaced = url_red
                        count += n_url
                        changed = True
                        break
            new_tokens.append(replaced)
        if changed:
            out = " ".join(new_tokens)

    return out, count


def _neutralize_prompt_injection(text: str) -> tuple[str, bool]:
    """Neutralize prompt-injection directives detected inside untrusted strings (including normalized variants)."""
    if not text:
        return text, False
    for variant in normalize_text_variants(text):
        if any(pat.search(variant) for pat in PROMPT_INJECTION_PATTERNS):
            return "[UNTRUSTED_INJECTION_STRIPPED]", True
    return text, False


def _sanitize_url(url: str) -> tuple[str, int]:
    if not url:
        return url, 0
    cleaned, n = URL_CREDENTIAL_REGEX.subn(
        lambda m: m.group(0).split("=")[0] + "=[REDACTED]", url
    )
    if "%" in cleaned:
        try:
            unquoted = urllib.parse.unquote(cleaned)
            if URL_CREDENTIAL_REGEX.search(unquoted):
                cleaned, n_uq = URL_CREDENTIAL_REGEX.subn(
                    lambda m: m.group(0).split("=")[0] + "=[REDACTED]", unquoted
                )
                n += n_uq
        except Exception:
            pass
    cleaned_text, n2 = _redact_string(cleaned)
    return cleaned_text, n + n2


def sanitize_previous_action(previous_action: ActionProposal | None) -> tuple[ActionProposal | None, int]:
    """Scan and sanitize all untrusted fields in previous_action while preserving legitimate history."""
    if previous_action is None:
        return None, 0

    redactions = 0
    safe_reason = previous_action.reason
    if safe_reason:
        safe_reason, n_r = _redact_string(safe_reason)
        safe_reason, inj_r = _neutralize_prompt_injection(safe_reason)
        redactions += n_r + (1 if inj_r else 0)

    safe_value_ref = previous_action.value_ref
    if safe_value_ref and not PLACEHOLDER_REGEX.match(safe_value_ref.strip()):
        safe_value_ref, n_vr = _redact_string(safe_value_ref)
        safe_value_ref, n_vr_url = _sanitize_url(safe_value_ref)
        safe_value_ref, inj_vr = _neutralize_prompt_injection(safe_value_ref)
        redactions += n_vr + n_vr_url + (1 if inj_vr else 0)

    safe_option = previous_action.option
    if safe_option:
        safe_option, n_o = _redact_string(safe_option)
        safe_option, inj_o = _neutralize_prompt_injection(safe_option)
        redactions += n_o + (1 if inj_o else 0)

    sanitized_pa = previous_action.model_copy(
        update={
            "reason": safe_reason,
            "value_ref": safe_value_ref,
            "option": safe_option,
        }
    )
    return sanitized_pa, redactions


class ContextSanitizer:
    """Sanitizes incoming ReasoningRequest data before external processing."""

    def sanitize(
        self,
        request: ReasoningRequest,
        inspection: PrivacyInspectionResult,
        *,
        allow_screenshot: bool = False,
    ) -> SanitizedReasoningRequest:
        """Return a strictly sanitized copy of ReasoningRequest and count redactions."""
        total_redactions = 0
        hidden_removed = 0
        ocr_removed = 0

        safe_task, n_task = _redact_string(request.task)
        total_redactions += n_task

        safe_title, n_title = _redact_string(request.context.page_title)
        safe_title, title_inj = _neutralize_prompt_injection(safe_title)
        total_redactions += n_title + (1 if title_inj else 0)

        safe_url, n_url = _sanitize_url(request.context.url_sanitized)
        total_redactions += n_url

        safe_elements: list[SanitizedElement] = []
        for el in request.context.elements:
            lbl = el.label
            lbl_lower = normalize_nfkc_strip_zw(lbl or "").lower()

            # Drop hidden form / token fields completely
            if any(h in lbl_lower for h in HIDDEN_FIELD_INDICATORS):
                hidden_removed += 1
                continue

            if lbl:
                lbl, n_l = _redact_string(lbl)
                lbl, inj_l = _neutralize_prompt_injection(lbl)
                total_redactions += n_l + (1 if inj_l else 0)

            val = el.value
            if val:
                is_cred = any(kw in lbl_lower for kw in CREDENTIAL_FIELD_KEYWORDS)
                is_otp = any(kw in lbl_lower for kw in OTP_FIELD_KEYWORDS)
                if is_cred and not PLACEHOLDER_REGEX.match(val.strip()):
                    val = "[PROTECTED_PASSWORD]"
                    total_redactions += 1
                elif is_otp and not PLACEHOLDER_REGEX.match(val.strip()):
                    val = "[PROTECTED_OTP]"
                    total_redactions += 1
                else:
                    val, n_v = _redact_string(val)
                    val, inj_v = _neutralize_prompt_injection(val)
                    total_redactions += n_v + (1 if inj_v else 0)

            safe_elements.append(
                SanitizedElement(
                    id=el.id,
                    type=el.type,
                    label=lbl,
                    value=val,
                    bounds=el.bounds,
                )
            )

        safe_ocr: list[OCRRegion] | None = None
        if request.ocr_regions:
            safe_ocr = []
            for ocr in request.ocr_regions:
                red_txt, n_o = _redact_string(ocr.text)
                red_txt, inj_o = _neutralize_prompt_injection(red_txt)
                if inj_o:
                    ocr_removed += 1
                    continue
                total_redactions += n_o
                safe_ocr.append(
                    OCRRegion(
                        text=red_txt,
                        box=ocr.box,
                        confidence=ocr.confidence,
                        region_type=ocr.region_type,
                        mapped_element_id=ocr.mapped_element_id,
                    )
                )

        safe_feedback = request.verification_feedback
        if safe_feedback:
            safe_feedback, n_f = _redact_string(safe_feedback)
            safe_feedback, inj_f = _neutralize_prompt_injection(safe_feedback)
            total_redactions += n_f + (1 if inj_f else 0)

        safe_prev_action, n_pa = sanitize_previous_action(request.previous_action)
        total_redactions += n_pa

        # Text sanitization NEVER approves an unmasked or unresolved screenshot!
        include_shot = (
            allow_screenshot
            and request.screenshot is not None
            and not inspection.unresolved_sensitive_screenshot
        )

        sanitized_context = SanitizedContext(
            page_title=safe_title,
            url_sanitized=safe_url,
            elements=safe_elements,
            image_included=include_shot,
        )

        sanitized_req = ReasoningRequest(
            conversation_id=request.conversation_id,
            task_id=request.task_id,
            target_tab_id=request.target_tab_id,
            task=safe_task,
            context=sanitized_context,
            screenshot=request.screenshot if include_shot else None,
            ocr_regions=safe_ocr,
            generation=request.generation,
            previous_action=safe_prev_action,
            verification_feedback=safe_feedback,
        )

        return SanitizedReasoningRequest(
            inspection_id=inspection.inspection_id,
            request=sanitized_req,
            redacted_tokens_count=total_redactions,
            hidden_fields_removed=hidden_removed,
            ocr_regions_removed=ocr_removed,
            screenshot_included=include_shot,
            text_sanitized=True,
            local_privacy_verified=inspection.local_llm_verified
            and inspection.deterministic_verified,
        )


class OutboundPrivacyGuard:
    """Final fail-closed guard executed immediately before ANY cloud provider HTTP request.

    No cloud adapter may transmit a request that fails OutboundPrivacyGuard checks.
    """

    def __init__(self, detector: DeterministicDetector | None = None) -> None:
        self._detector = detector or DeterministicDetector()

    def enforce(self, request: ReasoningRequest) -> None:
        """Fail closed with PrivacyViolationError if any sensitive data, unmasked visual risk,
        cross-tab/stale screenshot, or unstripped prompt injection remains in outbound payload.
        """
        try:
            report = self._detector.scan(
                request, require_masked_screenshot=(request.screenshot is not None)
            )
        except PrivacyViolationError:
            raise
        except Exception as exc:
            raise PrivacyViolationError(
                message="Outbound privacy guard failed closed due to an unexpected inspection error.",
                details={"code": "PRIVACY_INSPECTION_FAILED", "error_type": type(exc).__name__},
            ) from exc

        if report.violations or (request.screenshot is not None and report.unresolved_sensitive_screenshot):
            if report.violations:
                first = report.violations[0]
                raise PrivacyViolationError(
                    message=f"Outbound privacy guard blocked external transmission ({first.code}): {first.message}",
                    details={
                        "code": first.code,
                        "category": first.category,
                        "location": first.location,
                        "violations_count": len(report.violations),
                    },
                )
            raise PrivacyViolationError(
                message="Outbound privacy guard blocked external transmission: unresolved sensitive screenshot region.",
                details={
                    "code": "UNRESOLVED_SENSITIVE_SCREENSHOT_REGION",
                    "category": "SCREENSHOT",
                    "location": "screenshot",
                    "violations_count": 1,
                },
            )
