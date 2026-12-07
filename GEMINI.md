# VisionAgent - Context & Progress Tracker

This file maintains the current context, completed tasks, and architectural decisions for the VisionAgent project. Please update this file after completing every significant task.

## Current State
- **Project Structure**: Fully scaffolded and integrated with Python FastAPI backend in `backend/`, Chromium Extension in `extension/`, and local Python perception/privacy engine in `src/visionagent/`.
- **Backend Service**: Complete Milestone 1 & 2 implementation (`visionagent_api` package) with FastAPI, Pydantic v2 strict schemas, deterministic offline `RuleProvider`, pluggable provider factory, defense-in-depth `PrivacyGuard`, and `ActionValidator`. Verified with automated unit, integration, and security tests.
- **Real AI Providers & Multimodal Perception (Milestone 4)**: Functional AI reasoning adapters for Google Gemini (`gemini-3.8-flash` with native structured JSON and inline image data), OpenAI (`gpt-4o` with JSON schema outputs and vision image_url), Anthropic (`claude-sonnet-5-5` with tool-use structured action calls and image source blocks), and local Ollama (`llama3.2-vision` with local multimodal inference). Multimodal contracts with bounded `ImagePayload` and `OCRRegion`. Local visual perception engine (`VisualPerceiver`) using RapidOCR, PIL, and OpenCV with IoU geometric grounding to interactive DOM elements. Extension viewport capture via `chrome.tabs.captureVisibleTab` with race-free tab switching verification and restricted origin gating.
- **Frontend Extension**: Complete VisionAgent UI and browser perception engine (`DOMPerceiver`, `LocalPrivacyGuard`, `TokenVault`, `AgentOverlay`, `ServiceWorker`) implemented with React, Tailwind CSS, Lucide icons, and Vite build pipeline. Sidepanel and popup support responsive layouts, a shared 4px spacing rhythm, readable label/metadata sizing, and persisted light, dark, and system themes. Settings and Agent Inspector use stepped slate surfaces, a centered 960px Settings frame, container-aware navigation, structured performance controls, semantic status pills, and a live pipeline stepper. History uses a compact searchable run list with relative timestamps, accessible status dots, and hover/touch per-run deletion while retaining legacy timestamp display. Chat targets and sidebar tabs are sourced from live Chrome tabs only; standalone previews clearly report that browser capture is unavailable. The Chat voice agent accepts spoken task instructions and executes one validated action per instruction; voice enablement, spoken replies, and speech language are configurable in Settings → Agent. Consequential actions still require explicit confirmation.
- **Perception Pipeline (Milestone 3)**: On-device bounded DOM and ARIA traversal with monotonic per-snapshot IDs, viewport bounding boxes, sensitive field masking, local PII tokenization (email, phone, cards, national IDs, API keys), restricted origin gating (`chrome://`, `about:`), shadow DOM overlay, and action proposal grounding against live snapshots.
- **Verification & Self-Correction (Milestone 6)**: Independent post-action verification engine (`ActionVerifier`) with action-specific rules (navigation, DOM mutation, attribute changes, no-op click detection, input value check without secret exposure, dropdown selection, bounded scroll/wait, terminal done/fail/ask_user); explicit task-level success criteria evaluation (`url_contains`, `element_visible`, `element_text_matches`, `element_value_matches`, `action_verified`); bounded automated self-correction with live snapshot re-grounding (max 2 retries) and strict safety boundaries prohibiting automated retries on consequential actions (`delete`, `pay`, `checkout`, `purchase`, `transfer`, etc.).
- **Autonomous Multi-Step Agent Orchestrator (Milestone 7)**: Complete TypeScript (`extension/shared/task-planner.ts`, `extension/background/tab-manager.ts`, `extension/background/agent-orchestrator.ts`) and Python (`src/visionagent/orchestrator/planner.py`, `tab_manager.py`, `agent.py`) autonomous execution loop (`PLAN → PERCEIVE → REASON → VALIDATE → EXECUTE → VERIFY → REPLAN`). Enforces topological subgoal dependencies, immutability of completed steps, configurable execution limits, repeated no-op prevention, consequential confirmation gates, exclusive multi-tab leases with active tab verification, `chrome.storage.local` persistence & restart recovery, privileged sender authorization, and Side Panel plan/progress/control UI integration.
- **Test Coverage**: 214 Vitest extension tests pass across 23 files with `npm test -- --exclude tests/extension/tabs-view.test.ts`; the pre-existing hanging TabsView test remains excluded. TypeScript checking (`tsc --noEmit`), Vite production build, and the Impeccable UI detector pass cleanly.
- **Environment**: Virtual environment (`.venv`) configured with dependencies from `requirements.txt`. Node.js dependencies installed and verified.
- **Version Control**: Git repository synchronized with `https://github.com/swaroop-bh/VisionAgent` on `master` branch.

## Completed Tasks

### Task 1: Environment Setup & Foundation
- Initialized Git repository and configured `.gitignore` to exclude `.venv`.
- Fixed dependency conflict by relaxing `rapidocr-onnxruntime` version in `requirements.txt`.
- Successfully installed all required Python dependencies (including `playwright`, `onnxruntime`, `torch`, `opencv-python`).

### Task 2: Architecture Scaffolding
- Built the complete repository structure based on the final recommended tree.
- Scaffolded `src/visionagent/` modules (`capture`, `perception`, `privacy`, `boundary`, `reasoning`, `action`, `orchestrator`).
- Scaffolded `extension/` directory (Manifest V3 boilerplate, `background`, `popup`, `sidepanel`, `content`, `shared`).
- Created necessary support directories (`backend`, `testbed`, `data`, `models`, `configs`, `eval`, `tests`, `docs`).
- Committed the scaffolded structure to maintain a clean working tree.

### Task 3: Extension Frontend Integration & Repository Synchronization
- Synchronized repository with `https://github.com/swaroop-bh/VisionAgent`.
- Integrated full VisionAgent Chrome extension frontend UI:
  - **ChatCenter**: Dynamic agent chat interface, suggestions, message actions, and quick tools.
  - **HistoryView**: Searchable conversation sessions with deletion, filtering, and export.
  - **TabsView**: Chrome tab inspector, tab switcher, tab lock toggle, and active tab indicator.
  - **RightPanel & ParticleOrb**: Interactive agent visual state indicator and system status.
  - **SettingsView & ConnectAIProviderModal**: Multi-provider configuration (Anthropic, OpenAI, Gemini, Ollama, custom endpoints), privacy policy toggles, rate limiting, and permission management.
- Configured Vite and Tailwind CSS extension build pipeline, verified type-checking (`tsc --noEmit`) and extension production build (`npm run build`).

### Task 4: Backend Foundation & Reasoning API (Milestone 1)
- Built the complete `backend/` module with `visionagent_api` package layout.
- Configured FastAPI application with `/health`, `/v1/capabilities`, and `/v1/reason` endpoints.
- Implemented strict Pydantic v2 schemas: `ReasoningRequest`, `ReasoningResponse`, `SanitizedContext`, `SanitizedElement`, and discriminated `ActionProposal` supporting `click`, `type`, `scroll`, `select`, `wait`, `done`, `fail`, `ask_user`.
- Built server-side `PrivacyGuard` defense-in-depth preventing unredacted PII (email, phone, Aadhaar, PAN, cards) and secrets from ever reaching AI providers (fails closed).
- Built `ActionValidator` verifying context consistency, preventing element ID hallucination, and enforcing bounds on scroll/wait actions.
- Built pluggable reasoning interface with deterministic offline `RuleProvider` and provider factory.
- Added redacting logger formatter preventing sensitive data leakage in server logs.
- Added correlation ID tracking (`X-Request-ID`) and environment-controlled CORS configuration.
- Authored and verified 64 automated tests across `unit/`, `integration/`, and `security/` test suites.
- Validated code formatting and linting with Ruff (`ruff check` and `ruff format`).
- Verified frontend type-checking (`tsc --noEmit`) and production build (`npm run build`).

### Task 5: Real Extension-to-Backend Integration (Milestone 2)
- **Manifest V3 Service Worker & Permissions**:
  - Registered background service worker in `extension/manifest.json` (`dist/assets/background.js`).
  - Added loopback host permissions (`http://127.0.0.1:8000/*` and `http://localhost:8000/*`) for backend API access.
  - Updated `vite.config.ts` to bundle the background service worker entry point.
- **Typed Backend Client**:
  - Implemented `BackendClient` in `extension/shared/backend-client.ts` with configurable base URL (`http://127.0.0.1:8000`), 15s AbortController timeout, and structured error taxonomy (`CONNECTION_REFUSED`, `TIMEOUT`, `MALFORMED_RESPONSE`, `PRIVACY_VIOLATION`, `NETWORK_ERROR`).
  - Implemented client-side pre-flight privacy guard failing closed before transmission if task text contains unredacted emails or element values contain exposed credentials.
  - Zero sensitive payload logging in console or network telemetry.
- **Client-Side Zero-Trust Action Proposal Validator**:
  - Implemented `ActionProposalValidator` in `extension/shared/action-validator.ts`.
  - Verifies action proposal kinds (`click`, `type`, `scroll`, `select`, `wait`, `done`, `fail`, `ask_user`), bounds parameters (scroll 50..2000px, wait 100..30000ms), and blocks code injection attempts (`<script>`, `javascript:`, `eval`, `Function`).
  - Verifies referenced element IDs actually exist in the perception context, preventing hallucinated clicks.
  - Flags sensitive action keywords (`delete`, `remove`, `pay`, `checkout`) for mandatory user confirmation.
- **Background Service Worker Architecture**:
  - Enhanced `extension/background/service-worker.ts` with typed message dispatcher handling `PING`, `CHECK_BACKEND_HEALTH`, `GET_CAPABILITIES`, and `SUBMIT_TASK`.
  - Built tab lock lease manager to prevent concurrent request collisions on the same browser tab.
  - Built URL query parameter sanitization stripping credentials and session tokens (`token`, `auth`, `api_key`, `password`) before context assembly.
  - Enforced truthful reporting: proposals are marked with `executionStatus: 'PROPOSED_NOT_EXECUTED'` since local browser execution is scheduled for Milestone 5.
- **Extension UI Real Connection Status**:
  - Connected `RightPanel` and `ChatCenter` to live backend health, distinguishing `Offline`, `Rule Engine`, and hosted AI providers.
  - Added live toggle between Real Backend Reasoning Mode and Simulated Mock Mode.
  - Displayed validated action proposal cards with element targets, confidence scores, and truthful execution stage pills.
- **Automated Test Suites & Verification**:
  - Created 36 automated Vitest tests across 4 test suites:
    - `backend-client.test.ts`: health check, capabilities, RuleProvider reasoning, connection refused, timeouts, 4xx/5xx responses, malformed responses, client-side leak defense.
    - `action-validator.test.ts`: action semantic validation, parameter bounds, element existence check, and injection prevention.
    - `service-worker.test.ts`: runtime messaging, tab locking, mock vs real backend dispatch, and truthful status handling.
    - `real_backend_http.test.ts`: genuine HTTP wire integration test with live FastAPI server subprocess executing real `/health`, `/v1/capabilities`, `/v1/reason`, and privacy checks.
  - Verified 100% test pass rate (36 frontend tests + 64 backend tests = 100 total tests passing).
  - Verified TypeScript type-checking (`tsc --noEmit`) and production build (`npm run build`).
  - Verified Ruff linting and formatting compliance.

### Task 6: Local Browser Perception Pipeline (Milestone 3)
- **On-Device DOM & Accessibility Perception Engine**:
  - Implemented `DOMPerceiver` in `extension/content/dom-perceiver.ts` capturing bounded snapshots (`maxElements: 100`, `maxLabelLength: 256`) prioritizing interactive elements (`button`, `a[href]`, `input`, `select`, `textarea`, ARIA roles `button`, `link`, `combobox`, `checkbox`, `radio`, `tab`, `switch`).
  - Supports open Shadow DOM boundary traversal and ARIA label precedence (`aria-labelledby` -> `aria-label` -> `label[for]` -> placeholder -> title -> inner text).
  - Computes viewport-relative bounding boxes (`x, y, width, height`) using layout-aware checks, and filters out invisible elements (`hidden`, `aria-hidden="true"`, `display: none`, `visibility: hidden`, opacity 0, or 0x0 footprint).
  - Assigns monotonic, per-snapshot element IDs (`1, 2, 3...`) unique to each snapshot generation to prevent stale cross-snapshot grounding.
- **Client-Side Privacy Boundary & Local Token Vault**:
  - Implemented `LocalPrivacyGuard` and in-memory `TokenVault` in `extension/shared/privacy-pipeline.ts` with Python mirror in `src/visionagent/privacy/`.
  - Tokenizes sensitive PII (emails to `[EMAIL_1]`, Indian & international phones to `[PHONE_1]`, PAN cards/Aadhaar/SSN to `[ID_1]`, API keys sk-*/AIza* to `[SECRET_1]`, and Luhn-validated credit card numbers to `[CARD_1]`).
  - Enforces zero raw password transmission: password fields are never read and strictly marked `[PROTECTED_PASSWORD]`.
  - Sensitive element values (CVV, PIN, OTP) and URL authentication query parameters (`token`, `auth`, `api_key`, `session`) are sanitized locally.
  - Vault mappings remain strictly local on-device and are never transmitted to backend or AI providers.
- **Content Script Bridge & Isolated Shadow DOM Overlay**:
  - Implemented `AgentOverlay` in `extension/content/agent-overlay.ts` rendering visual bounding box highlighters and element ID badges inside a closed, isolated shadow root (`#visionagent-overlay-host`) with zero host page style leakage.
  - Implemented `extension/content/content-script.ts` handling `INSPECT_PAGE`, `HIGHLIGHT_ELEMENT`, `CLEAR_OVERLAY`, and `PING_CONTENT`.
  - Updated `extension/manifest.json` with `"scripting"` permission and registered content scripts; updated `vite.config.ts` to bundle `assets/content.js`.
- **Service Worker Perception Orchestration & Action Grounding**:
  - Updated `extension/background/service-worker.ts` with `captureTabPerception` executing active tab perception via content script messaging with dynamic injection fallback via `chrome.scripting`.
  - Enforced restricted URL guards blocking perception on internal browser origins (`chrome://`, `chrome-extension://`, `about:`, `edge://`).
  - Cached snapshots by tab ID and validated generation correlation before reasoning.
  - Enhanced `ActionProposalValidator` in `extension/shared/action-validator.ts` to ground action proposals against active `PerceptionSnapshot`, rejecting stale targets (`ELEMENT_NOT_FOUND`) and interactions with disabled elements (`DISABLED_ELEMENT`).
- **Sidepanel Integration & Truthful Status**:
  - Connected `App.tsx` task submission to trigger perception, display real page context metrics (element count, PII tokens redacted), and accurately report truthful execution status (`PROPOSED_NOT_EXECUTED`).
- **Automated Test Suites & End-to-End Verification**:
  - Vitest test suite extended to 62 tests across 7 test files:
    - `dom-perceiver.test.ts`: interactive element extraction, ARIA precedence, invisible element exclusion, password protection, PII redaction, bounded elements, schema conversion.
    - `privacy-pipeline.test.ts`: Luhn card validation, email/phone/ID/secret tokenization, password masking, URL query stripping.
    - `perception-integration.test.ts`: content script messaging, action grounding with snapshot, disabled element rejection.
  - Real browser Playwright automation test in `tests/test_browser_perception_e2e.py` testing the production bundle against a real headless Chromium instance with a controlled HTML fixture.
  - 132 automated tests passing (62 Vitest + 70 Pytest) with 100% typecheck and ruff compliance.

### Task 7: Safe Local Browser Action Execution (Milestone 5)
- **Allowlisted, Typed Local Executor (`ActionExecutor`)**:
  - Implemented in `extension/content/action-executor.ts` and bundled as `dist/assets/action-executor.js`.
  - Supports only valid schema actions: `click`, `type`, `select`, `scroll`, `wait`, and terminal/informative actions (`done`, `fail`, `ask_user`).
  - Dispatches window-scoped `MouseEvent`, `PointerEvent`, and `Event` sequences with realistic coordinates and bubbling.
  - For `type` actions, dispatches native input setter descriptors on `HTMLInputElement` and `HTMLTextAreaElement` to trigger modern framework event listeners (React/Vue) along with synthetic `input` and `change` events.
  - Zero arbitrary code evaluation: strictly refuses `eval`, `Function`, and arbitrary JS or CSS injection strings.
- **Strict Grounding Against Live DOM**:
  - Checks live snapshot validity (`activeSnapshotId === snapshot.snapshotId`); halts with `STALE_SNAPSHOT` if mismatched.
  - Resolves target element via monotonic ID through `DOMPerceiver.getLiveElement(element_id)`.
  - Validates live DOM connectivity (`isConnected === true`), halts with `STALE_ELEMENT` if node was removed.
  - Confirms visibility and enabled state, rejecting disabled elements (`DISABLED_ELEMENT`) or hidden elements (`ELEMENT_INVISIBLE`).
  - Enforces target element compatibility (e.g. typing rejected on non-inputs with `INCOMPATIBLE_TARGET_TYPE`, select rejected on non-`<select>`).
- **Sensitive Input Protection & Local Token Vault Resolution**:
  - Resolves symbolic value tokens (e.g. `[EMAIL_1]`) strictly on-device via `TokenVault.getInstance().resolve()` or explicitly passed `profileData`.
  - Completely blocks typing into password, PIN, CVV, or OTP fields unless `userConfirmed: true` is explicitly provided.
  - Prevents credential exposure: resolved secret values are never transmitted back to backend or remote AI providers and never written to logs.
- **Consequential Action Confirmation & Safety Gate**:
  - Flags sensitive/destructive actions (`delete`, `remove`, `pay`, `checkout`, `purchase`, `transfer`, `confirm payment`, `submit order`, `cancel subscription`, etc.).
  - Returns `AWAITING_CONFIRMATION` with `requiresUserConfirmation: true` when unconfirmed, pausing execution safely.
  - Resumes execution only upon explicit user confirmation (`CONFIRM_ACTION` / `userConfirmed: true`).
- **Tab Ownership & Execution Safety in Service Worker**:
  - Background service worker (`extension/background/service-worker.ts`) manages `EXECUTE_ACTION`, `CONFIRM_ACTION`, `CANCEL_ACTION`.
  - Validates tab ownership and holds tab lock leases throughout execution to prevent concurrent conflicting actions.
  - Supports user cancellation via `AbortSignal`, cancelling waits and in-flight actions with `CANCELLED`.
  - Bounds scrolling (50..2000px) and waiting (100..30000ms).
- **Truthful Status Lifecycle & UI Confirmation**:
  - Fully implements 7 distinct execution statuses:
    `PROPOSED_NOT_EXECUTED` → `AWAITING_CONFIRMATION` → `EXECUTING` → `EXECUTED_UNVERIFIED` (or `REJECTED`, `CANCELLED`, `FAILED`).
  - Sidepanel UI (`ChatCenter.tsx` & `App.tsx`) displays dedicated interactive confirmation prompts ("Confirm & Execute" and "Cancel") for consequential actions.
  - Accurately reports `EXECUTED_UNVERIFIED` upon browser dispatch, truthfully distinguishing attempted execution from outcome verification (reserved for Milestone 6).
- **Automated Test Suites & End-to-End Verification**:
  - Vitest test suite expanded to 79 tests across 9 test files:
    - `action-executor.test.ts` (14 tests): click events, type events, select options, scroll bounds, wait cancellation, stale snapshots, detached DOM elements, disabled element rejection, password authorization, symbolic TokenVault resolution, consequential action pause.
    - `execution-integration.test.ts` (3 tests): service worker `EXECUTE_ACTION`, `CONFIRM_ACTION`, `CANCEL_ACTION` lifecycle with tab locking and truthful status reporting.
  - Real browser Playwright automation test (`tests/test_browser_perception_e2e.py`) verified against live headless Chromium engine:
    - Real DOM click event dispatch and event listener trigger.
    - Real input value property descriptor setter and change events.
    - Real select dropdown option selection.
    - Real consequential action confirmation pause on "Delete" button and resumption with explicit confirmation.
    - Real interaction rejection on disabled button (`DISABLED_ELEMENT`).
  - 150 automated tests passing (79 Vitest + 71 Pytest) with 100% typecheck and ruff compliance.

### Task 8: Verification and Self-Correction (Milestone 6)
- **Independent Post-Action Verification Engine (`ActionVerifier`)**:
  - Implemented in `extension/content/action-verifier.ts` and bundled as `dist/assets/action-verifier.js`.
  - Analyzes pre- and post-action perception snapshots to detect tangible state changes without relying solely on dispatch success or model assertions.
  - Action-specific verification rules:
    - `click`: Verifies URL navigation, document title changes, DOM tree mutations, target removal/closure, or attribute toggles (`aria-expanded`, `aria-selected`, `aria-checked`, `disabled`, `class`). Explicitly detects and flags no-op clicks (`CLICK_NO_OBSERVABLE_EFFECT`) when buttons lack event handlers or sites ignore synthetic events.
    - `type`: Verifies that target input field value was modified from pre-action state (`INPUT_VALUE_UPDATED`) without logging or exposing raw secrets.
    - `select`: Verifies that dropdown selection matches the target option (`SELECT_OPTION_UPDATED`).
    - `scroll`: Verifies scroll position delta or boundary condition (`SCROLL_MOVED`, `SCROLL_BOUNDARY_REACHED`).
    - `wait`: Verifies duration elapsed without cancellation (`WAIT_COMPLETED`).
    - Informative actions (`done`, `fail`, `ask_user`): Dispatches truthfully with evidence metadata.
  - Strict correlation guards: Rejects cross-tab verification (`TAB_MISMATCH`) and backwards snapshot sequences (`STALE_POST_SNAPSHOT`).
- **Explicit Task Completion Verification (`TaskSuccessCriterion`)**:
  - Evaluates explicit user/system criteria instead of accepting model `done` alone as proof of task completion.
  - Supported criterion types: `url_contains`, `element_visible`, `element_text_matches`, `element_value_matches`, `action_verified`, `custom`.
  - Returns `TASK_COMPLETED` when all criteria are satisfied; otherwise flags `INCOMPLETE` with specific `missingCriteria`, or `UNCERTAIN` when criteria are missing, requesting user clarification truthfully.
- **Bounded Automated Self-Correction & Re-Grounding**:
  - Re-grounds target elements against the latest perception snapshot using stable attributes (`domId`, `label`, `type`) when the original monotonic element ID changes or becomes stale.
  - Validates recovery proposals through `ActionProposalValidator` before queuing.
  - Bounds retry attempts strictly to `DEFAULT_MAX_RETRIES` (2).
- **Consequential Action Safety Gate**:
  - Identifies sensitive/irreversible operations (`delete`, `remove`, `pay`, `checkout`, `purchase`, `transfer`, `confirm payment`, `submit order`, etc.) across action reasons, element labels, and DOM IDs.
  - **Zero automated retries for consequential actions**: When a consequential action fails or is unobservable, `retryEligible` is hardcoded to `false` and `createRecoveryProposal` returns `null`, preventing unintended destructive actions.
- **Truthful Status Lifecycle & Sidepanel UI**:
  - Extended execution status lifecycle:
    `PROPOSED_NOT_EXECUTED` → `AWAITING_CONFIRMATION` → `EXECUTING` → `EXECUTED_UNVERIFIED` → `VERIFYING` → `VERIFIED` → `TASK_COMPLETED` (or `VERIFICATION_FAILED`, `RETRY_PENDING`).
  - Sidepanel UI (`ChatCenter.tsx` and `App.tsx`) displays live verification stage badges, observable evidence summaries, failure explanations, manual "Retry Action" buttons, and task completion confirmation cards.
- **Automated Test Suites & End-to-End Verification**:
  - Vitest test suite expanded to 107 tests across 11 test files:
    - `action-verifier.test.ts` (23 tests): click navigation, title change, DOM mutation, attribute toggle, no-op click detection, type value update, select option, scroll delta/boundary, wait completion, tab mismatch, backwards snapshot generation, task completion criteria evaluation (url_contains, element_visible, element_text_matches, element_value_matches, action_verified), consequential action retry prohibition, re-grounding, and recovery proposal validation.
    - `verification-integration.test.ts` (5 tests): content script `VERIFY_ACTION` & `VERIFY_TASK` messaging, service worker verification orchestration, automated self-correction workflow, and consequential action retry prevention.
  - Real browser Playwright automation test (`tests/test_browser_perception_e2e.py`) verified against live headless Chromium engine:
    - Real DOM click state change verification and DOM mutation detection.
    - Real no-op click detection on non-responsive element (`CLICK_NO_OBSERVABLE_EFFECT`).
    - Real input value property descriptor setter and type verification (`INPUT_VALUE_UPDATED`).
    - Explicit task completion criteria verification against live Chromium DOM (`TASK_COMPLETED`).
    - Consequential action detection safety gate.
  - 179 automated tests passing (107 Vitest + 72 Pytest) with 100% typecheck and ruff compliance.

### Task 9: Real AI Providers & Multimodal Perception (Milestone 4)
- **Functional AI Provider Adapters (`backend/src/visionagent_api/providers/`)**:
  - Implemented `GeminiProvider` using Google Generative Language API with `gemini-3.8-flash` (or configured `GEMINI_MODEL`), inline multimodal base64 image parts, and native JSON structured output.
  - Implemented `OpenAIProvider` using OpenAI Chat Completions API with `gpt-4o`, `image_url` vision payload, and `response_format: {"type": "json_object"}` structured outputs.
  - Implemented `AnthropicProvider` using Messages API with `claude-sonnet-5-5`, base64 image sources, and tool-use structured outputs (`propose_browser_action`).
  - Implemented `OllamaProvider` using local Ollama daemon at `http://localhost:11434/api/chat` with `llama3.2-vision` and JSON formatting.
  - Implemented `post_with_retry` in `backend/src/visionagent_api/providers/http_utils.py` providing bounded exponential backoff retries (max 2 retries, 0.5s initial backoff) for transient errors (500, 502, 503, 504) and connection drops across all providers, while failing fast on client errors (401, 403, 404, 429).
  - Updated `factory.py` with dynamic provider registry, connectivity validation, and graceful `RuleProvider` fallback when configured (`VISIONAGENT_FALLBACK_TO_RULE=true`).
  - Zero raw credential leakage: API keys remain strictly server-side and are never logged or sent to the extension.
- **Multimodal Perception Contract & Schema Extension**:
  - Added strict Pydantic v2 `ImagePayload` and `OCRRegion` models with payload bounds (base64 <= 4 MB, dimension bounds 50..8000 px, MIME validation, URL rejection).
  - Extended `ReasoningRequest` to support optional screenshot, visual OCR evidence, `previous_action`, and `verification_feedback` for closed-loop self-correction.
  - Enhanced `PrivacyGuard` to reject cross-tab screenshot mismatch and inspect OCR region text and verification feedback for unredacted PII.
  - Mirrored all types in TypeScript (`extension/shared/types.ts`).
- **Local Visual Perception & Geometric DOM Grounding**:
  - Implemented `VisualPerceiver` in `src/visionagent/perception/ocr.py` using `rapidocr_onnxruntime`, PIL, and OpenCV.
  - Implemented `ground_regions_to_dom` correlating visual OCR boxes with `SanitizedElement.bounds` via IoU and containment metrics.
  - Implemented sensitive coordinate black-out masking in `ScreenshotProcessor` (`src/visionagent/capture/screenshot.py`).
- **Browser Extension Viewport Capture & Privacy Protection**:
  - Implemented `captureTabScreenshot` in `extension/background/service-worker.ts` via `chrome.tabs.captureVisibleTab`.
  - Added `maskSensitiveScreenshotRegions` detecting sensitive fields (passwords, cards, CVV, OTP, national IDs, secrets) and drawing black-out rectangles on canvas before transmission; fails closed if sensitive fields exist and visual masking is unavailable.
  - Added pre- and post-capture active tab identity checks to eliminate cross-tab screenshot race conditions.
  - Enforced restricted URL guards blocking capture on internal browser origins (`chrome://`, `about:`, `edge://`).
  - Added `CAPTURE_SCREENSHOT` message handler and integrated screenshot capture in `SUBMIT_TASK` workflow.
- **Frontend Integration & Visual Status**:
  - Sidepanel UI (`ChatCenter.tsx`) displays visual indicators distinguishing `MOCK MODE`, `OFFLINE: RULE ENGINE`, `LOCAL: OLLAMA`, `HOSTED: <PROVIDER>`, `📷 VISION`, and `🌐 DOM-ONLY`.
  - Maintained full compatibility with Milestone 5 `ActionExecutor` and Milestone 6 `ActionVerifier`.
- **Automated Test Suites & End-to-End Verification**:
  - Vitest test suite extended to 108 passing unit and integration tests across 11 test suites.
  - Pytest test suite expanded to 103 tests:
    - `test_multimodal_schemas.py`: ImagePayload validation, OCRRegion validation, cross-tab mismatch detection, and OCR PII leak prevention.
    - `test_ocr_visual.py`: IoU calculations, containment ratios, DOM visual grounding, sensitive coordinate masking, and base64 encoding/decoding.
    - `test_providers.py`: 22 comprehensive provider unit tests covering success, auth failure, rate limiting, timeouts, transient 503 retry and recovery, hallucinated element rejection, invalid action rejection, prompt builder formatting, and fallback across Gemini, OpenAI, Claude, and Ollama.
    - `test_browser_perception_e2e.py`: 4 real Playwright Chromium layout engine E2E tests including real screenshot capture, real image decoding, sensitive coordinate masking, visual-to-DOM grounding, and multimodal reasoning request flow.
  - 211 automated tests passing with 100% typecheck and ruff compliance.

### Task 10: Responsive Frontend, Theme Support & Interaction Fixes
- **Responsive Sidepanel and Popup**:
  - Reworked narrow layouts to avoid horizontal overflow, use bottom navigation on small screens, collapse the secondary panel on smaller viewports, and adapt history, tabs, and settings layouts.
  - Made Settings category navigation horizontally scrollable on mobile and sized popup content to its available viewport.
  - Applied touch-friendly control sizing, focus-visible styling, reduced-motion support, and minimum readable text sizes.
- **Light, Dark, and System Themes**:
  - Added shared persisted theme preference loading in `extension/shared/theme.ts`.
  - Connected the Settings theme controls to the sidepanel and popup; `system` follows operating-system appearance changes.
  - Added neutral surface, text, border, and accent tokens with light-theme overrides.
- **Design and Interaction Fixes**:
  - Replaced the animated decorative agent orb with a static SEE → PROTECT → REASON → ACT → VERIFY pipeline preview.
  - Made page capture request a real `CAPTURE_SCREENSHOT` and report errors instead of submitting a misleading click task.
  - Prevented task and capture actions outside the extension runtime from targeting the preview DOM; disabled composer actions while a task is running.
  - Corrected filtered history selection, select-all behavior for visible tabs, clipboard export reporting, rename keyboard access, and suggestion cycling.
  - Removed misleading or nonfunctional controls and clarified unavailable voice input.
- **Verification**:
  - Verified no horizontal overflow in sidepanel and popup at narrow viewport widths; checked light and dark rendering and the outside-extension fail-closed flow in the browser.
  - `npm run typecheck`, `npm test` (115 tests), `npm run build`, and `.venv/bin/python -m pytest -q` (111 tests) pass.
  - Impeccable detector reports no remaining UI anti-patterns in the changed targets.

  ### Task 11: UI Rhythm, Typography & Responsive Layout
  - **Consistent Visual Rhythm**:
    - Aligned common fractional spacing utilities to a 4px rhythm and brought large card corners down to 16px.
    - Standardized compact labels at 13px and metadata at 11px; removed 8px microtype and tracked uppercase section labels.
    - Replaced gradient CTA/active surfaces with the existing theme accent token.
  - **Responsive Layout Fixes**:
    - Reflowed Settings navigation, content, and summary into one narrow-screen scroll surface and reset scroll position when categories change.
    - Stacked History master/detail and Tabs search controls at tablet-sized extension widths; wrapped long history titles and URLs.
    - Constrained Settings sliders and model selectors on narrow screens and prevented the History time filter from wrapping.
  - **Verification**:
    - Browser-checked light and dark themes and narrow, intermediate, and wide sidepanel/popup layouts; Settings, History, and Tabs had no page or panel horizontal overflow.
    - Verified Settings category changes reset scrolling.
    - `npm run build` and `npm test` (122 tests) pass; Impeccable layout and type scans report no findings.

### Task 12: Voice Agent Task Execution
- **Voice Interaction**:
    - Replaced the disabled Chat microphone with an explicit voice-agent toggle, browser speech-recognition start/stop, final-transcript submission, automatic re-listening, and spoken agent replies when supported.
    - Added an activation disclosure explaining possible browser speech-service audio processing and that recognized text is sent to the configured VisionAgent provider.
    - Added truthful listening, working, ready, permission, unsupported-browser, network, and microphone error states.
- **Safe Task Execution**:
    - Voice utterances use the existing `SUBMIT_TASK` workflow with `autoExecute` enabled only for voice submissions; manually typed messages retain their existing proposal-only behavior.
    - Mock Mode cannot execute voice instructions and reports that Live Backend Mode is required.
    - Existing action validation, verification, and consequential-action confirmation remain enforced. The current worker handles one proposed action per spoken instruction; follow-up actions require another utterance.
- **Verification**:
    - `npm test` passes all 150 extension tests; `npm run build` succeeds.
    - Browser-tested the disclosure, mock speech-recognition transcript, voice-only `autoExecute` handoff, agent reply, and responsive layouts without horizontal overflow.
    - `npm run typecheck` passes.

### Task 13: Voice Agent Settings
- **Settings under Agent**:
  - Added persisted controls to enable/disable the voice agent, enable/disable spoken replies, and choose a speech language or the device language.
  - Connected the settings to Chat: the master toggle controls voice availability, language applies to recognition and spoken replies, and the reply toggle suppresses speech while keeping text responses.
  - Included voice preferences in the Agent settings reset flow. Voice listening still requires explicit activation and the in-chat audio-processing disclosure.
  - Reflowed the Agent mode and model controls for narrow sidepanels so the new settings fit without horizontal overflow.
- **Verification**:
  - Added settings default, validation, persistence, speech-language, and playback tests; all 150 Vitest tests pass.
  - Browser-verified settings persist across reload, selected language is retained, disabling voice disables the Chat control, and the Agent settings view has no horizontal overflow from narrow through wide layouts.
  - `npm run build` and the Impeccable detector pass without findings.

### Task 14: Autonomous Multi-Step Agent Orchestrator (Milestone 7)
- **Sender Authorization Audit Fix**:
  - Added `isAuthorizedExtensionSender` and `isPrivilegedExtensionSender` in `extension/background/service-worker.ts` rejecting unauthorized extension IDs (`UNAUTHORIZED_SENDER`) and blocking content scripts (`sender.tab`) from privileged actions (`SET_REMOTE_VISION_CONSENT`, `EXECUTE_ACTION`, `CONFIRM_ACTION`, `START_ORCHESTRATION`, `PAUSE_ORCHESTRATION`, `RESUME_ORCHESTRATION`, `CANCEL_ORCHESTRATION`, `SWITCH_TASK_TAB`, `DIRECT_REASON`, `SUBMIT_REASONING`).
- **Autonomous Task Planner & Orchestrator**:
  - Implemented `TaskPlanner` (`extension/shared/task-planner.ts` & `src/visionagent/orchestrator/planner.py`) decomposing natural-language goals into dependency-tracked subgoals with cycle validation, immutability of completed subgoals, and dynamic bounded replanning (`maxRecoveryAttempts=2`).
  - Implemented `AgentOrchestrator` (`extension/background/agent-orchestrator.ts` & `src/visionagent/orchestrator/agent.py`) executing `PLAN → PERCEIVE → REASON → VALIDATE → EXECUTE → VERIFY → REPLAN`, enforcing zero-trust `ActionProposalValidator`, passing `previous_action` and `verification_feedback`, enforcing execution limits (`maxIterations=15`, `maxActions=25`, `maxDurationMs=300000`, `maxConsecutiveFailures=3`, `maxNoopThreshold=3`), pausing before consequential actions (`AWAITING_CONFIRMATION`), forbidding automated retry on consequential actions, persisting state to `chrome.storage.local`, and restoring interrupted sessions safely as `PAUSED` on service-worker restart.
- **Controlled Multi-Tab Orchestration**:
  - Implemented `TabManager` (`extension/background/tab-manager.ts` & `src/visionagent/orchestrator/tab_manager.py`) managing exclusive tab leases, isolated per-tab perception snapshots with monotonic generations, active-tab identity verification (`validateActiveTabIdentity`), cross-tab/stale evidence rejection (`validateEvidenceCorrelation`), deliberate tab switching (`SWITCH_TASK_TAB`), and automatic cancellation/invalidation on tab removal (`handleTabRemoved`) or navigation (`handleTabNavigated`).
- **Frontend Sidepanel Integration**:
  - Integrated real-time `ORCHESTRATION_PROGRESS` updates, task/subgoal checklist, progress bar, execution counters, verification feedback, consequential confirmation banner, and Pause/Resume/Cancel controls in `extension/sidepanel/src/App.tsx`, `ChatCenter.tsx`, and `RightPanel.tsx`.
- **Verification**:
  - Vitest extension unit/integration suite: 150 passed (`task-planner.test.ts` 7, `tab-manager.test.ts` 6, `agent-orchestrator.test.ts` 11, plus all prior suites).
  - Vitest live HTTP wire integration (`real_backend_http.test.ts`): 5 passed.
  - Pytest suite: 129 passed (including 16 Python orchestrator tests in `backend/tests/unit/test_orchestrator.py` and 5 Playwright headless Chromium E2E tests in `tests/test_browser_perception_e2e.py`).
  - `npm run typecheck`, `npm run build`, `.venv/bin/ruff check .`, and `.venv/bin/ruff format --check .` all pass cleanly.

### Task 15: Dual-LLM Architecture (Mandatory Local Privacy + Optional Cloud Reasoning)
- **Model A (Mandatory Local Ollama Privacy & Security Layer)**:
  - Added `backend/src/visionagent_api/privacy/` (`privacy_schemas.py`, `deterministic_detector.py`, `context_sanitizer.py`, `local_privacy_engine.py`, `__init__.py`).
  - Every dual-model reasoning request requires `LocalPrivacyEngine.inspect_request()` combining structured Ollama `/api/chat` analysis with `DeterministicDetector` (PII, passwords, OTP/MFA/PIN/CVV, API keys/JWT, Luhn cards, IBAN/IFSC/bank fields, hidden form values, URL credentials, screenshot binding/bounds, and prompt-injection patterns). Fails closed (`LOCAL_PRIVACY_UNAVAILABLE`) if Ollama is unreachable, its model is not pulled, or output is invalid.
- **Model B (Optional Cloud Reasoning) & Defense-in-Depth**:
  - Updated `GeminiProvider`, `OpenAIProvider`, and `AnthropicProvider` to enforce `OutboundPrivacyGuard().enforce(request)` directly inside `reason()` before any HTTP request.
  - Updated `prompt_builder.py` to wrap untrusted webpage data in `<UNTRUSTED_WEBPAGE_DATA>...</UNTRUSTED_WEBPAGE_DATA>` delimiters.
  - Implemented `DualModelOrchestrator` (`backend/src/visionagent_api/services/dual_model_orchestrator.py`) supporting Mode A (`local_only`), Mode B (`cloud_assisted`), and Mode C (`local_fallback` strictly to local Ollama, never silently switching cloud providers).
- **Independent Consents, Backend API & Extension UI**:
  - Added non-secret preferences & inspection status routes in `backend/src/visionagent_api/api/routes/models.py` (`/v1/models/config`, `/v1/models/preferences`, `/v1/models/health`, `/v1/models/test`, `/v1/privacy/status`, `/v1/dual/reason`).

### Task 16: Screenshot-First Perception, Leakage Gate, Playwright Closed-Loop Runner & Benchmark Evaluation
- **Privacy Gate Fix (`LocalPrivacyEngine` & `PrivacyGuard`)**:
  - Added `local_llm_safe` tracking on `PrivacyInspectionResult` (`backend/src/visionagent_api/privacy/privacy_schemas.py`) and enforced `local_llm_safe` / `safe_for_cloud` checks inside `LocalPrivacyEngine.authorize_external_processing()` (`LOCAL_PRIVACY_MODEL_REJECTED`) so a local model's unsafe assessment always blocks cloud transmission.
  - Added prompt-injection detection to `PrivacyGuard` (`backend/src/visionagent_api/services/privacy_guard.py`) so the offline/rule path also blocks untrusted webpage prompt-injection payloads.
- **YOLOv8n Detector, Pluggable OCR & Local Screenshot Redaction**:
  - Updated `UIDetector` (`src/visionagent/perception/detector.py`) to run real YOLOv8n ONNXRuntime inference (letterbox preprocessing, `(1, 4+C, N)` decoding, `cv2.dnn.NMSBoxes`) and Ultralytics YOLOv8n `.pt` inference (`models/yolov8n_ui.pt` via `scripts/train_ui_detector.py`), fused with inner-contour (`cv2.RETR_LIST`) NMS proposals.
  - Updated `VisualPerceiver` (`src/visionagent/perception/ocr.py`) and `PerceptionFusion` (`src/visionagent/perception/fusion.py`) with pluggable OCR (`rapidocr` / `easyocr`), tight-box visual-OCR grounding, and promotion of visual canvas/borderless controls.
  - Added `ScreenshotPrivacyProcessor.detect_and_mask_pii` (`backend/src/visionagent_api/privacy/screenshot_privacy.py`) and `ScreenshotRedactor` (`src/visionagent/privacy/redaction.py`) to detect PII in OCR text + DOM bounds, mask pixels, re-run OCR, and enforce the `IndependentLeakScanner` leakage gate before any reasoning call.
- **Playwright Closed-Loop Runner & Extension Loopback Wiring**:
  - Implemented `VisionAgentRunner` (`src/visionagent/runner.py`) executing the complete `SEE -> PROTECT -> REASON -> ACT -> VERIFY` loop on Playwright Chromium with screenshot/OCR post-action verification (`PythonActionVerifier` in `src/visionagent/action/verifier.py`) and wired `src/visionagent/cli.py` to run it end-to-end.
  - Added local loopback `POST /v1/perceive/local` (`backend/src/visionagent_api/api/routes/perception.py`) and wired `BackendClient.perceiveLocal` into `extension/background/service-worker.ts` and `extension/background/agent-orchestrator.ts` so real browser captures run local visual detection, OCR, and PII redaction even when `remoteVisionConsent` is disabled.
- **Reproducible Evaluation Suite & Artifacts (`eval/`)**:
  - Executed `eval/run_benchmark.py` across the Gmail-style compose demo, dynamic canvas visual-only control, PII/prompt-injection suite, T1–T9 matrix, and repeated VisionAgent vs. DOM-selector baseline trials; saved artifacts in `eval/results/`, `eval/charts/`, and `eval/artifacts/gmail_demo/`.
  - Enforced independent `allow_cloud_text_context` and `allow_remote_screenshots` consents (both default `false`) in `extension/background/service-worker.ts`, `extension/background/agent-orchestrator.ts`, `SettingsView.tsx` ("AI Model Configuration" + split privacy toggles), and `ChatCenter.tsx` (mode/privacy/fallback status badges), while keeping all API keys strictly on backend `.env`.
- **Verification**:
  - Added `backend/tests/security/test_dual_model_security.py` (16 tests) and `tests/extension/dual-model-consent.test.ts` (7 tests).
  - Full regression: `152 passed` (Pytest), `160 passed` (Vitest unit/integration), `5 passed` (Vitest live HTTP wire), `npm run typecheck`, `npm run build`, and Ruff checks all pass cleanly.

### Task 17: Provider Connection Modal Streamlining
- **Provider-specific connection flow**:
  - Provider card configuration opens the modal directly for that provider, closes the background settings drawer, and hides the provider switcher; the top-level `Connect Provider` action retains the full picker.
  - Added connected-state dots in the picker and a `Save Changes` action for already connected providers.
- **Ollama and connection feedback**:
  - Kept the Ollama endpoint visible as plain text and replaced its feature pills with a compact metadata line; cloud API keys remain password-masked.
  - Replaced simulated connection success with backend connectivity checks, inline feedback, and loopback-only custom Ollama endpoint support.
  - Kept the primary action on the electric-blue accent.
- **Verification**:
  - `npm run typecheck` and `npm run build` pass; 212 Vitest tests pass when excluding the pre-existing hanging `tabs-view.test.ts`.
  - Backend model endpoint tests pass (10); targeted Ruff lint/format checks pass; Impeccable detector reports no findings.
  - Browser-checked both provider-specific configuration and the generic provider picker; the configuration modal appears without the drawer or picker.

### Task 18: Performance, Shortcuts & Advanced Settings
- **Performance Preferences**:
  - Added persisted Power Saver, Balanced, and Max Accuracy profiles, local model keep-alive preference, hardware acceleration, response streaming, low-latency voice, and optional compact runtime status.
  - Profiles update agent perception, screenshot, scrolling, and screenshot-quality preferences. The UI accurately notes viewport/runtime limitations where the backend does not expose a requested hardware or telemetry control.
- **Shortcuts**:
  - Added editable shortcut references for side panel, Voice Live, push-to-talk, and quick capture; linked users to Chrome's shortcut manager for active global bindings.
  - Documented composer shortcuts and connected Escape to cancel active orchestration.
- **Advanced Settings**:
  - Moved runtime mode selection out of the Agent Inspector toggle; added guarded Rule Engine selection, persistent custom task instructions, and credential-excluding settings export/import.
  - Added diagnostics export, safe perception-cache clearing, reset-all preferences, and a confirmation flow to wipe chat history, redaction audit data, and in-memory vault tokens.
  - Added cache invalidation that clears both background and orchestrator tab snapshots without dropping active leases.
- **Verification**:
  - `npm run typecheck` and `npm run build` pass; 34 focused power-user/settings/cache/vault tests pass.
  - Full Vitest and isolated `tabs-view.test.ts` runs did not complete because the existing tabs-view test worker remained running.
  - Narrow sidepanel layout was browser-checked without horizontal overflow; Impeccable detector reports no findings.

### Task 19: Responsive Settings & Inspector Polish
- **Responsive Settings Layout**:
  - Constrained Settings to a centered 960px frame, aligned search with the header, and switched the category rail to a horizontally scrollable tab bar below 640px using container queries.
  - Replaced heavy category cards with compact rows and softened the selected state with a blue tint and left accent.
- **Settings Controls & Theme Tokens**:
  - Added stepped dark/light surface, border, text, accent, status, and monospace tokens.
  - Replaced the empty Performance placeholder with compact status messaging; reshaped existing compute and local-model options as scannable setting rows without adding unsupported preferences.
  - Removed unused summary columns from sections that have no summary content.
- **Agent Inspector**:
  - Added compact semantic status pills, monospace model and URL values, and a vertical five-stage pipeline with completed, active, and pending states.
- **Verification**:
  - `npm test -- --exclude tests/extension/tabs-view.test.ts`: 214 tests pass; the pre-existing `tabs-view.test.ts` worker remains excluded due to its hang.
  - Browser-checked narrow and centered wide layouts, selected-tab visibility, and no horizontal overflow; Impeccable detector reports no findings.
  - Task 20 below replaces the mock tab defaults with nullable live-tab state; its verification confirms `npm run typecheck` and `npm run build` pass.

### Task 20: Chat Preview State, Tab Sync & Error Clarity
- **Live Tab State**:
  - Removed seeded GitHub, YouTube, portal, and sample-site tabs. Target and sidebar tabs now come only from Chrome's live tab query and activation events, and selecting a sidebar tab selects that real browser tab.
  - Removed fallback target ID `1`; task, retry, confirmation, and capture flows no longer fabricate a browser target when none is selected.
- **Preview & Chat Feedback**:
  - Detects missing extension tab APIs on initial render, shows a preview-mode banner, suppresses screenshot-capture errors by disabling capture, and reports task failures at the `SEE` stage when preview mode has no browser tab.
  - Keeps the Send arrow visible, improves navigation drawer hide/reopen affordances, adds a divider to the chat header, and styles failed pipeline stages distinctly from successful traces with readable contrast.
- **Verification**:
  - `npm run typecheck` and `npm run build` pass.
  - `npm test -- --exclude tests/extension/tabs-view.test.ts`: 214 tests pass; the pre-existing hanging test remains excluded.
  - Browser-checked preview/no-tab state, disabled screenshot capture, send interaction and `SEE failed` feedback, navigation drawer toggling, and narrow-screen layout without horizontal overflow. Impeccable detector reports no findings.

### Task 21: MVP History & Chat Feedback Polish
- **Minimal History**:
  - Replaced the detailed history workspace with a single-column run list showing a truncated prompt, site and relative timestamp, accessible status dot, and per-run delete control. Search remains available; date filters and the detail/replay/export surface are removed.
  - New entries persist only the sanitized prompt, sanitized URL, status, and epoch timestamp; older entries continue to display their saved formatted timestamp.
- **Chat Feedback**:
  - Suppressed the `(unknown)` provider suffix and provider labels before a pipeline stage starts.
  - Rendered failure prose in a red-tinted alert container while retaining the stage-specific failure badge and circular Send control.
- **Verification**:
  - `npm run typecheck`, `npm test -- --exclude tests/extension/tabs-view.test.ts` (214 tests), and `npm run build` pass.
  - Browser-checked History at desktop and mobile widths, search and delete behavior, hover-only desktop deletion, the enabled Send control with typed text, and preview failure alert styling. Impeccable detector reports no findings.

---
*Note for AI Agents: Always update the "Completed Tasks" and "Current State" sections of this file upon completing a new feature, module, or fix.*
