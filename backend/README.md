# VisionAgent — Backend Reasoning API

Privacy-preserving, server-side browser action reasoning service for the VisionAgent Chromium extension (SIH26171).

## 1. Architectural Role & Privacy Boundary

VisionAgent maintains a strict separation of concerns across the **Privacy Boundary**:

```text
[ LOCAL CHROMIUM EXTENSION / DEVICE ]              [ VISIONAGENT BACKEND SERVICE ]
 ├── Visual capture & OCR perception                ├── Ingress PrivacyGuard (defense-in-depth)
 ├── On-device PII detection & redaction            ├── Pluggable Reasoning Provider (Rule / AI)
 ├── Tab lock & ownership lifecycle                 ├── Structured ActionProposal generation
 ├── Local profile & credential resolution          └── Schema & Context consistency validation
 └── Action execution & post-action verification                 │
                                                                 ▼
                                                  [ Action Proposal (Untrusted) ]
                                                                 │
                                                                 ▼
                                                    (Validated & Authorized locally
                                                     before browser execution)
```

### Invariants
1. **Never Received by Server**: Raw browser screenshots, raw DOM trees, passwords, unredacted PII (email, phone, Aadhaar, PAN, cards), credentials, or profile stores.
2. **Untrusted Proposals**: AI action proposals are purely proposals; the local browser runtime retains exclusive execution authority and tab validation.
3. **Fail-Closed Privacy Guard**: Any request with unredacted sensitive data is blocked immediately with HTTP 422 before ever reaching an AI reasoning provider.
4. **No Raw Logging**: Sensitive values, request bodies, and API tokens are automatically masked by a redacting logger formatter.

---

## 2. API Endpoints

### `GET /health`
Returns service uptime and distinguishes process health from AI provider readiness.

**Response (200 OK):**
```json
{
  "status": "ok",
  "service": "visionagent-backend",
  "version": "0.1.0",
  "provider": "rule",
  "provider_connected": true,
  "uptime_seconds": 12.45
}
```

### `GET /v1/capabilities`
Returns supported action kinds, accepted UI element types, active provider, and size constraints.

**Response (200 OK):**
```json
{
  "supported_actions": [
    "click",
    "type",
    "scroll",
    "select",
    "wait",
    "done",
    "fail",
    "ask_user"
  ],
  "supported_element_types": [
    "button",
    "checkbox",
    "combobox",
    "generic",
    "image",
    "input",
    "link",
    "radio",
    "select",
    "tab",
    "text",
    "textarea"
  ],
  "active_provider": "rule",
  "available_providers": [
    "rule",
    "gemini",
    "openai",
    "anthropic",
    "ollama"
  ],
  "privacy_boundary": "sanitized_context_only",
  "max_elements": 500,
  "max_task_length": 2000
}
```

### `POST /v1/reason`
Interprets sanitized perception context and returns an action proposal.

**Request:**
```json
{
  "conversation_id": "e2a4a350-13b3-4f8e-8a21-93c6f8b501d2",
  "task_id": "9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d",
  "target_tab_id": "tab-2",
  "task": "Submit the job application form",
  "context": {
    "page_title": "Job Application",
    "url_sanitized": "https://careers.example.com/apply",
    "elements": [
      {
        "id": 7,
        "type": "input",
        "label": "Email",
        "value": "[EMAIL_1]"
      },
      {
        "id": 9,
        "type": "button",
        "label": "Submit Application"
      }
    ],
    "image_included": false
  }
}
```

**Response (200 OK):**
```json
{
  "action_id": "550e8400-e29b-41d4-a716-446655440000",
  "action": "click",
  "element_id": 9,
  "value_ref": null,
  "direction": null,
  "amount": null,
  "option": null,
  "duration_ms": null,
  "reason": "Click interactive element 'Submit Application'.",
  "confidence": 0.92,
  "provider": "rule",
  "created_at": "2026-10-22T05:00:00.000000Z"
}
```

---

## 3. Local Setup & Running

### Requirements
- Python 3.11+
- Virtual environment (`.venv`)

### Installation
From the repository root:
```bash
# Link or install requirements
pip install -r requirements.txt
pip install pytest-asyncio pydantic-settings
```

### Configuration
Copy the sample environment file:
```bash
cp .env.example .env
```

Key environment variables:
| Variable | Default | Purpose |
|---|---|---|
| `VISIONAGENT_ENV` | `development` | Environment mode (`development`, `production`, `testing`) |
| `VISIONAGENT_HOST` | `127.0.0.1` | Local bind address |
| `VISIONAGENT_PORT` | `8000` | Port for HTTP server |
| `VISIONAGENT_CORS_ORIGINS` | `http://localhost:5173,...` | Allowed CORS origins (Vite dev, extension ID) |
| `VISIONAGENT_PROVIDER` | `rule` | Active reasoner (`rule`, `gemini`, `openai`, `anthropic`, `ollama`) |
| `VISIONAGENT_TIMEOUT_SECONDS` | `15.0` | Provider execution timeout limit |
| `VISIONAGENT_GEMINI_API_KEY` | None | Google Gemini API key (or `GEMINI_API_KEY`) |
| `VISIONAGENT_GEMINI_MODEL` | `gemini-3.8-flash` | Gemini model identifier |
| `VISIONAGENT_OPENAI_API_KEY` | None | OpenAI API key (or `OPENAI_API_KEY`) |
| `VISIONAGENT_OPENAI_MODEL` | `gpt-4o` | OpenAI model identifier |
| `VISIONAGENT_ANTHROPIC_API_KEY` | None | Anthropic API key (or `ANTHROPIC_API_KEY`) |
| `VISIONAGENT_ANTHROPIC_MODEL` | `claude-sonnet-5-5` | Anthropic model identifier |
| `VISIONAGENT_OLLAMA_BASE_URL` | `http://localhost:11434` | Local Ollama endpoint base URL |
| `VISIONAGENT_OLLAMA_MODEL` | `llama3.2-vision` | Local multimodal Ollama model |
| `VISIONAGENT_FALLBACK_TO_RULE` | `false` | When true, gracefully falls back to RuleProvider if AI provider is unavailable |

### Multimodal Reasoning & Visual Perception
When a viewport screenshot is provided (`screenshot` object with `data_base64`, `mime_type`, `width`, `height`), VisionAgent:
1. Validates base64 data and image dimensions.
2. Extracts visual text using `VisualPerceiver` (RapidOCR & OpenCV) and generates `OCRRegion` bounding boxes.
3. Grounds visual regions to interactive DOM elements using IoU (Intersection-over-Union) overlap.
4. Formats inline multimodal image payloads for the active AI model (Gemini inline data, OpenAI image_url, Anthropic image block, Ollama images array).
5. Strictly enforces JSON schema validation on the output into an `ActionProposal`.

### Running the API Server
```bash
PYTHONPATH=backend/src uvicorn visionagent_api.main:app --host 127.0.0.1 --port 8000 --reload
```

Interactive documentation is available at:
- Swagger UI: `http://127.0.0.1:8000/docs`
- ReDoc: `http://127.0.0.1:8000/redoc`

### Running Tests and Linting
```bash
# Run complete backend and E2E test suite (103 tests)
PYTHONPATH=backend/src:src pytest

# Run linter
ruff check backend/src backend/tests tests src

# Verify formatting
ruff format --check backend/src backend/tests tests src
```

### Tested vs Mocked Provider Connectivity
- **Automated CI Tests**: Unit tests in `backend/tests/unit/test_providers.py` and E2E Playwright tests in `tests/test_browser_perception_e2e.py` use local mocked `httpx` transports to verify full JSON schema generation, transient 503 backoff retries, error handling, and visual grounding deterministically without external API costs or credential dependencies.
- **Live Provider Testing**: When valid API keys (`GEMINI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`) or a running local Ollama daemon are provided, the backend `/health` endpoint genuinely queries upstream model endpoints and returns `provider_connected: true`, and `/v1/reason` executes genuine multimodal inference. If unconfigured, `/health` truthfully reports `status: "degraded", provider_connected: false`.

---

## 4. Frontend & Chrome Extension Integration Guide

To connect the Chromium Extension to this backend service:
1. Ensure the backend is running at `http://127.0.0.1:8000`.
2. In the Chrome extension, target requests to `http://127.0.0.1:8000/v1/reason`.
3. Add the extension's Chrome Extension ID to `VISIONAGENT_CORS_ORIGINS` in `.env` (e.g., `chrome-extension://<EXTENSION_ID>`).
4. Client requests must supply:
   - `conversation_id`: Valid UUID string.
   - `task_id`: Valid UUID string.
   - `target_tab_id`: Active tab ID (e.g. `"tab-1"`).
   - `task`: Plain-text sanitized user prompt.
   - `context`: Sanitized page title, sanitized URL, and detected elements list with redacted placeholders (e.g. `[EMAIL_1]`).
