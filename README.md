# VisionAgent

VisionAgent is a conversational, privacy-preserving, multi-tab desktop browser AI agent.

## Core loop
PLAN → PERCEIVE → REASON → VALIDATE → EXECUTE → VERIFY → REPLAN

## Product
VisionAgent is delivered as a Chromium browser extension.

Clicking the pinned extension icon opens the Home popup:
- + New Chat
- Recent conversations
- Chat
- History
- Settings

The full agent interface runs in the Side Panel and supports:
- Chat
- Voice
- Target-tab selection
- Agent status
- Pause / Resume / Stop
- Multi-tab task management

## Architecture
Local visual perception and privacy protection happen on-device. Only sanitized context crosses the privacy boundary to the server reasoning service. Browser actions are validated and executed locally, then verified.

### Perception Pipeline (Milestone 3)
- **`DOMPerceiver`**: Traverses the active document and open shadow roots to extract bounded interactive elements (`button`, `a[href]`, `input`, `select`, `textarea`, ARIA roles). Calculates layout bounding boxes and filters invisible/hidden elements.
- **`LocalPrivacyGuard` & `TokenVault`**: Client-side privacy boundary redacting PII (emails, phone numbers, national IDs, payment cards, API keys) into symbolic tokens (`[EMAIL_1]`, `[CARD_1]`, etc.). Password inputs are masked as `[PROTECTED_PASSWORD]` and never read. The token mapping stays strictly in-memory on-device.
- **`AgentOverlay`**: Renders element bounding boxes and ID badges in a closed Shadow DOM host without conflicting with host page styles.
- **Truthful Status Reporting**: Proposed actions are validated and reported with status `PROPOSED_NOT_EXECUTED` until local browser execution is scheduled for Milestone 5.

### Autonomous Multi-Step Orchestrator (Milestone 7)
- **`TaskPlanner`**: Decomposes natural-language goals into dependency-tracked subgoals with cycle validation, completed-step immutability, and bounded dynamic replanning.
- **`AgentOrchestrator`**: Executes the closed loop (`PLAN → PERCEIVE → REASON → VALIDATE → EXECUTE → VERIFY → REPLAN`) with strict execution limits, no-op detection, verification feedback injection, consequential-action confirmation gates, and `chrome.storage.local` persistence for restart recovery.
- **`TabManager`**: Isolates perception snapshots per tab, enforces exclusive leases, validates active tab identity and snapshot generations before dispatch, supports deliberate tab switching, and cancels safely on tab closure.

### Dual-LLM Privacy & Reasoning Architecture
- **Model A (Mandatory Local LLM via Ollama)**: Every reasoning request undergoes mandatory local inspection (`LocalPrivacyEngine`) combining Ollama structured analysis with deterministic PII/secret/bank/OTP scanning and untrusted webpage prompt-injection detection (`<UNTRUSTED_WEBPAGE_DATA>`). Fails closed if Ollama is unavailable.
- **Model B (Optional User-Selected Cloud LLM)**: Google Gemini, OpenAI, or Anthropic receives ONLY sanitized context after explicit independent user consents (`allow_cloud_text_context` and `allow_remote_screenshots`, both defaulting to `false`) and a final adapter-level `OutboundPrivacyGuard`.
- **Operating Modes**:
  - **Mode A (`local_only`)**: Offline Ollama privacy + Ollama reasoning (no cloud API keys required).
  - **Mode B (`cloud_assisted`)**: Ollama privacy inspection + cloud reasoning on explicitly consented sanitized context.
  - **Mode C (`local_fallback`)**: Cloud failure transparently falls back ONLY to local Ollama without bypassing privacy checks or silently switching cloud providers.

## Browser Permissions
- `activeTab`: Grants access to the active browser tab on user interaction.
- `scripting`: Dynamically injects content scripts and perception helpers into target tabs.
- `storage`: Preserves local settings, provider configurations, and conversation history.
- `sidePanel`: Houses the persistent agent chat, tab inspector, and visual state indicators.
- Loopback host permissions (`http://127.0.0.1:8000/*` and `http://localhost:8000/*`): Allows secure communication with the local VisionAgent reasoning backend.

## Development & Testing Instructions

### Extension (TypeScript & React)
```bash
# Run unit & integration tests (Vitest)
npm test

# Type-check TypeScript files
npm run typecheck

# Build extension bundle to dist/
npm run build
```

### Backend & Playwright Browser Automation (Python)
```bash
# Run backend tests and real browser perception tests
.venv/bin/pytest tests/ backend/tests

# Code formatting & linting
.venv/bin/ruff check src backend tests
.venv/bin/ruff format --check src backend tests
```

### Loading Extension into Chrome
1. Run `npm run build` to generate the production extension bundle in `dist/`.
2. Open Google Chrome and navigate to `chrome://extensions/`.
3. Enable **Developer mode** toggle in the top-right corner.
4. Click **Load unpacked** and select the `/dist` folder within this repository.
5. Click the VisionAgent puzzle piece icon to open the Side Panel or popup.

## Documentation
- PRD.md
- TDD.md
- ARCHITECTURE.md
- API_SPEC.md
- PRIVACY_SPEC.md
- PRIVACY_BOUNDARY.md
- MODEL_SPEC.md
- EVALUATION_PLAN.md
- CONTRACTS.md
