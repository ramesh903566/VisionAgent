# VisionAgent — API Specification

## 1. API Principle
The backend receives sanitized context only. The client performs all privacy detection, policy enforcement, redaction, and leak scanning before transmission.

## 2. POST /v1/reason

### Request
```json
{
  "conversation_id": "uuid",
  "task_id": "uuid",
  "target_tab_id": "tab-2",
  "task": "Submit the application",
  "context": {
    "page_title": "Job Application",
    "url_sanitized": "https://site/apply",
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
  },
  "screenshot": null,
  "ocr_regions": null,
  "generation": 1,
  "previous_action": null,
  "verification_feedback": null
}
```

### Response
```json
{
  "action_id": "uuid",
  "action": "click",
  "element_id": 9,
  "value_ref": null,
  "reason": "Submit application",
  "confidence": 0.94
}
```

## 3. Action Schema

| Action | Required |
|---|---|
| click | element_id |
| type | element_id + value_ref |
| scroll | direction + amount |
| select | element_id + option |
| wait | duration_ms |
| done | reason recommended |
| fail | reason recommended |
| ask_user | reason recommended |

## 4. Security Validation
Every response must be checked for:
- valid action schema
- valid target tab ownership
- element_id existing in current perception context
- value_ref existing in local profile store
- no raw literal sensitive values
- action safety policy

## 5. Extension Runtime Orchestration Messages (Milestone 7)
All privileged orchestration messages require an internal extension sender (`sender.tab === undefined` and verified `chrome-extension://<id>/` origin):
- `START_ORCHESTRATION`: Starts an `AgentOrchestrator` session (`conversationId`, `taskId`, `targetTabId`, `goal`, optional `limits`).
- `PAUSE_ORCHESTRATION` / `RESUME_ORCHESTRATION` / `CANCEL_ORCHESTRATION`: Controls session lifecycle (`RESUME_ORCHESTRATION` enforces `userConfirmed: true` for `AWAITING_CONFIRMATION`).
- `GET_ORCHESTRATION_STATE`: Queries active session or restores persisted sessions from `chrome.storage.local` after service worker restart.
- `SWITCH_TASK_TAB`: Deliberately switches target tab and transfers exclusive lease.
- `ORCHESTRATION_PROGRESS`: Broadcast event streaming plan progress, subgoals, verification feedback, and confirmation prompts to the Side Panel UI.

## 6. Dual-LLM Configuration, Health & Reasoning Endpoints
- `GET /v1/models/config`: Returns active dual-model preferences, configured model IDs, boolean `cloud_credentials_configured` status (never secret values), and latest `privacy_status`.
- `POST /v1/models/preferences`: Updates non-secret model selection (`operating_mode`, `cloud_provider`, `cloud_model`, `local_privacy_model`, `local_fallback_enabled`) and independent consent flags (`allow_cloud_text_context`, `allow_remote_screenshots`). Strictly rejects arbitrary/credential fields (`extra="forbid"`).
- `GET /v1/models/health`: Verifies mandatory local Ollama daemon availability + pulled privacy model readiness (`ready` / `unavailable`) alongside cloud provider connectivity.
- `POST /v1/models/test`: Tests connectivity for `ollama`, `gemini`, `openai`, `anthropic`, or `rule` using server-side credentials.
- `GET /v1/privacy/status`: Reports latest Model A inspection outcome (`unverified` / `passed` / `blocked`, prompt-injection detection, violation counts).
- `POST /v1/dual/reason`: Explicitly executes Dual-LLM reasoning (`Mode A`, `Mode B`, or `Mode C`) returning `ReasoningResponse` annotated with `privacy_verified`, `local_privacy_model`, `reasoning_mode`, `fallback_used`, `fallback_reason`, `inspection_id`, and `redacted_tokens_count`.

### Extension Privileged Runtime Messages (Dual-Model & Consents)
- `GET_REMOTE_TEXT_CONSENT` / `SET_REMOTE_TEXT_CONSENT`
- `GET_REMOTE_VISION_CONSENT` / `SET_REMOTE_VISION_CONSENT`
- `GET_DUAL_MODEL_STATUS` / `UPDATE_DUAL_MODEL_PREFS` / `TEST_PROVIDER_CONNECTION`

## 7. Future API Areas
If cloud-synchronized history/accounts are later introduced, define separate authenticated conversation/history APIs only after the privacy model is approved.
