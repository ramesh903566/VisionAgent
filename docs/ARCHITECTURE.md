# VisionAgent — System Architecture

## 1. High-Level Architecture

```text
                         USER
                          │
                 ┌────────┴────────┐
                 │                 │
                CHAT             VOICE
                 │                 │
                 └────────┬────────┘
                          ↓
                  CONVERSATION LAYER
                          ↓
                    TASK MANAGER
                          ↓
                   TARGET TAB MANAGER
                          ↓
             ┌──────────────────────────┐
             │ SEE                      │
             │ PROTECT                  │
             │ REASON                   │
             │ ACT                      │
             │ VERIFY                   │
             └──────────────────────────┘
                          ↓
                   USER RESPONSE
```

## 2. Trust Zones

### Local trusted zone
- Browser screenshot
- Local DOM structural metadata
- Vision model
- OCR
- PII detector
- Privacy Policy Engine
- Redactor
- Credential/Profile Store
- Leak Scanner
- Action Validator
- Browser Executor
- Verifier

### Privacy boundary
```text
LOCAL DEVICE  ═══════════ PRIVACY BOUNDARY ═══════════  SERVER
```

Only sanitized context may cross this boundary.

### Server zone
- LLM/VLM reasoning
- Structured action generation

## 3. Perception Architecture
Screenshot-based vision is the primary runtime perception mechanism. Local DOM metadata is auxiliary and may improve semantic/sensitivity detection. Raw DOM and sensitive values do not leave the device.

- **Python Closed-Loop Runner (`src/visionagent/runner.py`)**: Captures Playwright viewport screenshots, runs `UIDetector` (YOLOv8n + OpenCV contour NMS) and `VisualPerceiver` (RapidOCR ONNXRuntime), fuses visual boxes with optional auxiliary DOM hints (`PerceptionFusion`), masks OCR-visible PII + sensitive bounds with `ScreenshotRedactor` and re-runs OCR + `IndependentLeakScanner` leakage gate, executes via `PlaywrightActionExecutor`, and verifies post-action state via `PythonActionVerifier` (comparing post-action screenshots, OCR text diffs, and page state).
- **Extension + Loopback Local Perception (`POST /v1/perceive/local`)**: When the Chrome extension captures a real viewport screenshot (`chrome.tabs.captureVisibleTab`), it invokes the local loopback `/v1/perceive/local` endpoint to run visual UI detection, OCR, visual-to-DOM grounding, and local OCR PII redaction + leakage verification. The redacted screenshot is forwarded to remote reasoning ONLY when explicit `remoteVisionConsent` (`allow_remote_screenshots`) is enabled and the leakage gate passes; otherwise the screenshot is withheld locally and only sanitized context proceeds.

## 4. Privacy Architecture

```text
Screenshot / local signals
          ↓
      PII Detection
          ↓
   Privacy Policy Engine
          ↓
        Redactor
          ↓
   Sanitized Context
          ↓
   Independent Leak Scan
       ↙          ↘
    BLOCK          PASS
                    ↓
                  Server
```

## 5. Action Architecture

```text
Server LLM/VLM
      ↓
Action JSON
      ↓
Pydantic/schema validation
      ↓
Tab ownership validation
      ↓
Element/value_ref validation
      ↓
Local Executor
      ↓
Verify
```

## 6. Extension Navigation

```text
Pinned Icon
    ↓
Home Popup
    ├── New Chat
    ├── Recent
    ├── Chat
    ├── History
    └── Settings
             ↓
        Full Side Panel
```

## 7. Multi-tab Architecture
Each task maintains an isolated task context, monotonic perception generation counter, and target tab ID (`TabManager`).
- Exclusive leases prevent two tasks from controlling the same tab concurrently.
- Before local action execution, `TabManager.validateActiveTabIdentity` and `TabManager.validateEvidenceCorrelation` verify that the target tab is open, non-restricted, active, and matches the snapshot generation.
- Deliberate tab switching (`SWITCH_TASK_TAB` / `switchTargetTab`) safely transfers leases and invalidates stale snapshots.
- Closing or navigating a tab safely cancels or pauses active orchestration and clears stale consequential confirmations.

## 8. Autonomous Multi-Step Orchestration (Milestone 7)
The agent executes a bounded closed loop via `AgentOrchestrator` and `TaskPlanner`:
```text
PLAN → PERCEIVE → REASON → VALIDATE → EXECUTE → VERIFY → REPLAN
```
- **Task Planner (`TaskPlanner`)**: Decomposes goals into dependency-tracked subgoals (`pending`, `in_progress`, `completed`, `failed`, `blocked`, `skipped`), enforces topological DAG ordering (cycle rejection), keeps completed subgoals immutable, and creates bounded recovery subgoals upon failure.
- **Zero-Trust Action Validation**: Every AI proposal passes through `ActionProposalValidator` (and Python `ActionValidator`) before execution; coordinate clicks never bypass DOM grounding.
- **Execution Limits & Loop Guards**: Enforces `maxIterations` (15), `maxActions` (25), `maxRecoveryAttempts` (2), `maxConsecutiveFailures` (3), `maxDurationMs` (300000), and repeated no-op detection (`maxNoopThreshold`: 3).
- **Consequential Action Gate & Recovery Semantics**: Pauses with `AWAITING_CONFIRMATION` on consequential actions (`delete`, `pay`, `purchase`, `transfer`, etc.) and prohibits automated retries on failed consequential actions.
- **State Persistence & Sender Authorization**: Persists orchestration state in `chrome.storage.local` (`visionagent_orchestration_<taskId>`) for recovery across service worker restarts (restoring in-flight tasks cleanly as `PAUSED` and discarding stale confirmation snapshots). Internal extension senders are verified via `isPrivilegedExtensionSender`, blocking content scripts from invoking privileged actions.

## 9. Dual-LLM Privacy & Reasoning Architecture
VisionAgent cleanly separates local security inspection from optional remote reasoning:
- **Model A (Mandatory Local Privacy Layer — Ollama)**: `LocalPrivacyEngine` (`backend/src/visionagent_api/privacy/local_privacy_engine.py`) combines Ollama structured JSON inspection with deterministic detection (`DeterministicDetector`) and context sanitization (`ContextSanitizer`) to redact PII, secrets, hidden form tokens, bank/OTP fields, and detect untrusted prompt injections before any remote processing.
- **Model B (Optional User-Selected Cloud Reasoning — Gemini, OpenAI, Anthropic)**: Only invoked in Mode B when Model A passes AND independent user consents (`allow_cloud_text_context`, `allow_remote_screenshots`) explicitly permit transmission. Final `OutboundPrivacyGuard` verification runs directly inside every cloud adapter prior to HTTP egress.
- **Three Supported Operating Modes (`DualModelOrchestrator`)**:
  - **Mode A (`local_only`)**: Ollama performs both mandatory local privacy inspection and task reasoning completely offline.
  - **Mode B (`cloud_assisted`)**: Ollama inspects and sanitizes locally, then verified sanitized context goes to the user-selected cloud model.
  - **Mode C (`local_fallback`)**: If the selected cloud provider is unreachable, rate-limited, or times out (and `local_fallback_enabled=True`), execution transparently falls back ONLY to local Ollama (`fallback_used=True`, `reasoning_mode="local_fallback"`)—never silently switching between cloud providers and never bypassing Model A privacy checks.
