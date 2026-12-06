# VisionAgent — Privacy Specification

## 1. Privacy Boundary
The privacy boundary is:

```text
Local desktop/browser → Server reasoning service
```

## 2. Never Allowed to Leave the Device
- raw screenshots
- passwords
- raw email/phone
- Aadhaar/PAN
- card numbers/CVV
- unredacted faces
- credential/profile values
- API keys
- sensitive DOM values
- raw DOM

## 3. Allowed After Sanitization
- element IDs
- element types
- non-sensitive labels
- placeholders
- sanitized page title
- sanitized URL
- reviewed task text
- redacted screenshot only when explicitly enabled

## 4. Privacy Pipeline

```text
Detect
  ↓
Policy
  ↓
Redact
  ↓
Build sanitized context
  ↓
Independent leak scanner
  ↓
PASS → Network
FAIL → BLOCK + LOG
```

## 5. Policy Engine
Example policies:
- email → placeholder
- password → redact
- PAN → redact
- card → redact
- face → blur when permitted

Unknown sensitive types default to a restrictive handling decision.

## 6. Local Credential/Profile Store
Real values remain local. The reasoner receives a value_ref such as `profile.email`; the executor resolves the actual value locally.

Prototype storage may use protected local storage. Production should use a browser/OS credential store.

## 7. History Privacy
History should store safe conversation text and metadata. Raw PII, credentials and raw screenshots should not be persisted by default.

## 8. Independent Leak Scanner
The leak scanner must be separate from the PII detector implementation and must inspect:
- known real values
- independent regex/validator matches
- outgoing images through OCR
- outgoing JSON
- logs/files where applicable

## 9. Multi-tab Privacy
Tasks have isolated contexts. Sensitive information must not be copied between tabs unless a future explicit policy and confirmation mechanism is implemented.

## 10. Dual-LLM Mandatory Local Privacy & Independent Consents
VisionAgent enforces a split two-model privacy boundary:
1. **Model A (Mandatory Local LLM via Ollama + Deterministic Checks)**: Every reasoning iteration (M4/M7) passes through `LocalPrivacyEngine` and `DeterministicDetector` BEFORE any external model call. If Ollama is unreachable, its model is not pulled, or output is invalid, external calls fail closed (`LOCAL_PRIVACY_UNAVAILABLE`).
2. **Independent Consents (Both Default `false`)**:
   - `allow_cloud_text_context`: Required to send even sanitized DOM/task text to Model B.
   - `allow_remote_screenshots`: Required separately to send viewport screenshots (only allowed when sensitive bounds/OCR checks pass).
   - If `allow_cloud_text_context` is `true` and `allow_remote_screenshots` is `false`, screenshots are stripped locally and only sanitized DOM text leaves the device.
3. **Prompt-Injection Isolation & Outbound Guard**: Untrusted webpage DOM/OCR text is wrapped in `<UNTRUSTED_WEBPAGE_DATA>...</UNTRUSTED_WEBPAGE_DATA>`. Prompt injections detected by either Ollama or deterministic rules block external transmission (`PROMPT_INJECTION_BLOCKED`). Every cloud adapter invokes `OutboundPrivacyGuard` immediately prior to HTTP dispatch.
4. **No Frontend Secret Persistence**: Provider API keys reside solely in backend environment variables (`.env`) and are never accepted, persisted, or logged by the Chrome extension UI or `chrome.storage`.
