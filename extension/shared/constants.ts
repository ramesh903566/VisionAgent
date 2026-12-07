/**
 * Shared constants, storage keys, and configured backend model defaults for VisionAgent.
 */

export const DEFAULT_BACKEND_URL = 'http://127.0.0.1:8000';

export const STORAGE_KEYS = {
  REMOTE_VISION_CONSENT: 'visionagent_remote_vision_consent',
  REMOTE_TEXT_CONSENT: 'visionagent_remote_text_consent',
  ORCHESTRATION_PREFIX: 'visionagent_orchestration_',
  CHAT_HISTORY: 'visionagent_chat_history',
  GENERAL_SETTINGS: 'visionagent_general_settings',
  AGENT_SETTINGS: 'visionagent_agent_settings',
  PRIVACY_SETTINGS: 'visionagent_privacy_settings',
  REDACTION_AUDIT_LOG: 'visionagent_redaction_audit_log',
  ADVANCED_SETTINGS: 'visionagent_advanced_settings',
  INTEGRATIONS_PROVIDERS: 'visionagent_integrations_providers',
  POWER_USER_SETTINGS: 'visionagent_power_user_settings',
  RUNTIME_MODE: 'visionagent_runtime_mode',
  PIPELINE_TIMING_LOGS: 'visionagent_pipeline_timing_logs',
} as const;

export const DEFAULT_PROVIDER_MODELS = {
  rule: 'deterministic-rule-v1',
  gemini: 'gemini-3.8-flash',
  openai: 'gpt-4o',
  anthropic: 'claude-sonnet-5-5',
  ollama: 'llama3.2-vision',
} as const;

export const RESTRICTED_BROWSER_PREFIXES = [
  'chrome://',
  'chrome-extension://',
  'edge://',
  'about:',
  'view-source:',
] as const;
