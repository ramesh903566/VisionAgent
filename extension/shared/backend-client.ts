/**
 * VisionAgent — Typed Backend API Client
 *
 * Provides a resilient, privacy-preserving HTTP client to interact with the
 * VisionAgent FastAPI reasoning service (http://127.0.0.1:8000).
 *
 * Invariants:
 * - Never logs full tasks, page context, element values, or credentials.
 * - Enforces client-side timeout via AbortController.
 * - Defends against connection refused, timeouts, 4xx/5xx errors, and malformed JSON.
 * - Never transmits raw DOM, raw screenshots, or unredacted sensitive values.
 */

import {
  BackendClientError,
  CapabilitiesResponse,
  DualModelConfigResponse,
  DualModelHealthResponse,
  DualModelPreferences,
  DualModelPrivacyStatus,
  HealthResponse,
  ImagePayload,
  OCRRegion,
  ReasoningRequest,
  ReasoningResponse,
  SanitizedElement,
} from './types';

export type Result<T> =
  | { ok: true; data: T }
  | { ok: false; error: BackendClientError };

export interface BackendClientOptions {
  baseUrl?: string;
  timeoutMs?: number;
}

export class BackendClient {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(options: BackendClientOptions = {}) {
    // Default to loopback 127.0.0.1:8000 per security guidelines
    this.baseUrl = (options.baseUrl || 'http://127.0.0.1:8000').replace(/\/+$/, '');
    this.timeoutMs = options.timeoutMs ?? 15000;
  }

  /**
   * Check backend health and distinguish process health from AI provider readiness.
   */
  async getHealth(): Promise<Result<HealthResponse>> {
    return this.request<HealthResponse>('/health', {
      method: 'GET',
    });
  }

  /**
   * Discover supported browser actions, element types, and active provider limits.
   */
  async getCapabilities(): Promise<Result<CapabilitiesResponse>> {
    return this.request<CapabilitiesResponse>('/v1/capabilities', {
      method: 'GET',
    });
  }

  /**
   * Retrieve Dual-LLM configuration, consent settings, and local privacy engine status.
   */
  async getModelConfig(): Promise<Result<DualModelConfigResponse>> {
    return this.request<DualModelConfigResponse>('/v1/models/config', {
      method: 'GET',
    });
  }

  /**
   * Check local Ollama privacy model health and cloud provider health.
   */
  async getModelsHealth(): Promise<Result<DualModelHealthResponse>> {
    return this.request<DualModelHealthResponse>('/v1/models/health', {
      method: 'GET',
    });
  }

  /**
   * Update non-secret model selection, fallback, and independent consent flags.
   */
  async updateModelPreferences(
    prefs: Partial<DualModelPreferences>
  ): Promise<Result<{ ok: boolean; preferences: DualModelPreferences }>> {
    return this.request<{ ok: boolean; preferences: DualModelPreferences }>(
      '/v1/models/preferences',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(prefs),
      }
    );
  }

  /**
   * Test live connection for Ollama or configured cloud provider.
   */
  async testProviderConnection(
    provider: 'ollama' | 'gemini' | 'openai' | 'anthropic' | 'rule',
    model?: string,
    baseUrl?: string
  ): Promise<Result<{ provider: string; model?: string; connected: boolean; details?: Record<string, unknown> }>> {
    return this.request('/v1/models/test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider, model, ...(baseUrl ? { base_url: baseUrl } : {}) }),
    });
  }

  /**
   * Retrieve status of the most recent local privacy inspection.
   */
  async getPrivacyStatus(): Promise<Result<DualModelPrivacyStatus>> {
    return this.request<DualModelPrivacyStatus>('/v1/privacy/status', {
      method: 'GET',
    });
  }

  /**
   * Check backend status and return normalized BackendStatus for UI components.
   */
  async getStatus(): Promise<{
    available: boolean;
    provider?: string;
    providerConnected: boolean;
    serviceVersion?: string;
    lastChecked?: string;
    error?: string;
  }> {
    const healthResult = await this.getHealth();
    if (healthResult.ok) {
      return {
        available: true,
        provider: healthResult.data.provider,
        providerConnected: healthResult.data.provider_connected,
        serviceVersion: healthResult.data.version,
        lastChecked: new Date().toLocaleTimeString(),
      };
    }
    return {
      available: false,
      provider: 'offline',
      providerConnected: false,
      error: healthResult.error.message,
      lastChecked: new Date().toLocaleTimeString(),
    };
  }

  /**
   * Submit sanitized perception context to request a structured browser action proposal.
   */
  async reason(
    request: ReasoningRequest,
    options?: { dualModel?: boolean }
  ): Promise<Result<ReasoningResponse>> {
    // 1. Pre-flight client boundary validation (fail-closed before transmission)
    const clientSanityCheck = this.validateInboundSanitizedRequest(request);
    if (!clientSanityCheck.ok) {
      return clientSanityCheck;
    }

    // 2. Transmit to backend POST /v1/dual/reason or /v1/reason
    // Note: backend /v1/reason also enforces DualModelOrchestrator for all cloud providers.
    const endpoint = options?.dualModel ? '/v1/dual/reason' : '/v1/reason';
    return this.request<ReasoningResponse>(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(request),
    });
  }

  /**
   * Explicitly invoke Dual-LLM reasoning endpoint (/v1/dual/reason).
   */
  async dualReason(request: ReasoningRequest): Promise<Result<ReasoningResponse>> {
    return this.reason(request, { dualModel: true });
  }

  /**
   * Run local on-device visual detection, OCR, grounding, and screenshot PII redaction (/v1/perceive/local).
   */
  async perceiveLocal(payload: {
    screenshot: ImagePayload;
    elements: SanitizedElement[];
    sensitive_boxes?: number[][];
  }): Promise<
    Result<{
      ok: boolean;
      elements: SanitizedElement[];
      ocr_regions: OCRRegion[];
      ui_boxes_count: number;
      pii_redacted_count: number;
      leakage_gate_passed: boolean;
      reason_code: string;
      redacted_screenshot?: ImagePayload | null;
    }>
  > {
    return this.request('/v1/perceive/local', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  }

  /**
   * Pre-flight local leak defense verifying that sensitive payloads are not crossing the boundary.
   */
  private validateInboundSanitizedRequest(
    request: ReasoningRequest
  ): Result<void> {
    if (!request.conversation_id || !request.task_id) {
      return {
        ok: false,
        error: {
          code: 'INVALID_REQUEST',
          message: 'Missing required conversation_id or task_id UUID.',
        },
      };
    }

    if (!request.task || !request.task.trim()) {
      return {
        ok: false,
        error: {
          code: 'INVALID_REQUEST',
          message: 'Task instruction cannot be empty.',
        },
      };
    }

    if (!request.context || !request.context.url_sanitized) {
      return {
        ok: false,
        error: {
          code: 'INVALID_CONTEXT',
          message: 'Sanitized context requires url_sanitized.',
        },
      };
    }

    const rawEmailRegex = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/;
    const credentialRegexes = [
      /\bsk-[A-Za-z0-9_-]{16,}\b/,
      /\bsk-ant-[A-Za-z0-9_-]{16,}\b/,
      /\bAIza[0-9A-Za-z-_]{30,}\b/,
      /\b(?:AKIA|ASIA|AROA|AIDA|ANPA|ANVA|APKA)[0-9A-Z]{16}\b/,
      /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/,
      /\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/,
      /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/,
      /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/,
      /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}\b/i,
    ];

    const hasRawSecretOrEmail = (text: string | null | undefined): boolean => {
      if (!text) return false;
      const trimmed = text.trim();
      if (/^\[[A-Z0-9_]+\]$/.test(trimmed)) return false;
      if (rawEmailRegex.test(trimmed)) return true;
      return credentialRegexes.some((rx) => rx.test(trimmed));
    };

    if (hasRawSecretOrEmail(request.task)) {
      return {
        ok: false,
        error: {
          code: 'PRIVACY_VIOLATION',
          message:
            'Privacy boundary violation: Task text contains an unredacted email address or credential. Redact on-device first.',
        },
      };
    }

    if (
      hasRawSecretOrEmail(request.context.page_title) ||
      hasRawSecretOrEmail(request.context.url_sanitized) ||
      hasRawSecretOrEmail(request.verification_feedback)
    ) {
      return {
        ok: false,
        error: {
          code: 'PRIVACY_VIOLATION',
          message:
            'Privacy boundary violation: Page metadata or feedback contains unredacted PII or credentials.',
        },
      };
    }

    if (request.previous_action) {
      const prevFields = [
        request.previous_action.reason,
        request.previous_action.value_ref,
        request.previous_action.option,
      ];
      if (prevFields.some((f) => hasRawSecretOrEmail(f))) {
        return {
          ok: false,
          error: {
            code: 'PRIVACY_VIOLATION',
            message:
              'Privacy boundary violation: previous_action contains unredacted PII or credentials.',
          },
        };
      }
    }

    if (request.ocr_regions) {
      for (const region of request.ocr_regions) {
        if (hasRawSecretOrEmail(region.text)) {
          return {
            ok: false,
            error: {
              code: 'PRIVACY_VIOLATION',
              message:
                'Privacy boundary violation: OCR region contains unredacted PII or credentials.',
            },
          };
        }
      }
    }

    // Reject raw passwords or exposed secrets in element values
    if (request.context.elements) {
      for (const elem of request.context.elements) {
        if (hasRawSecretOrEmail(elem.label)) {
          return {
            ok: false,
            error: {
              code: 'PRIVACY_VIOLATION',
              message:
                'Privacy boundary violation: Element label contains unredacted PII or credentials.',
            },
          };
        }
        if (elem.value && !elem.value.startsWith('[')) {
          if (hasRawSecretOrEmail(elem.value)) {
            return {
              ok: false,
              error: {
                code: 'PRIVACY_VIOLATION',
                message:
                  'Privacy boundary violation: Element value contains unredacted PII or credentials.',
              },
            };
          }
          if (elem.label) {
            const lblLower = elem.label.toLowerCase();
            if (
              lblLower.includes('password') ||
              lblLower.includes('passwd') ||
              lblLower.includes('cvv') ||
              lblLower.includes('cvc') ||
              /\bpin\b/.test(lblLower) ||
              /\botp\b/.test(lblLower) ||
              lblLower.includes('recovery code') ||
              lblLower.includes('api key') ||
              lblLower.includes('secret')
            ) {
              return {
                ok: false,
                error: {
                  code: 'PRIVACY_VIOLATION',
                  message: `Privacy boundary violation: Sensitive field '${elem.label}' contains unredacted value.`,
                },
              };
            }
          }
        }
      }
    }

    return { ok: true, data: undefined };
  }

  /**
   * Core request wrapper with timeouts, safe error handling, and JSON parsing.
   */
  private async request<T>(
    endpoint: string,
    init: RequestInit
  ): Promise<Result<T>> {
    const url = `${this.baseUrl}${endpoint}`;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await fetch(url, {
        ...init,
        signal: controller.signal,
      });

      clearTimeout(timeoutId);

      // Parse JSON response body safely
      let jsonBody: unknown;
      try {
        jsonBody = await response.json();
      } catch {
        return {
          ok: false,
          error: {
            code: 'MALFORMED_RESPONSE',
            message: `Server returned non-JSON response (HTTP ${response.status}).`,
            status: response.status,
          },
        };
      }

      if (!response.ok) {
        // Extract server-provided structured error
        const serverError = jsonBody as {
          error?: { code?: string; message?: string; details?: Record<string, unknown> };
        };

        const code = serverError?.error?.code || `HTTP_${response.status}`;
        const message =
          serverError?.error?.message ||
          `Backend request failed with status ${response.status}`;

        return {
          ok: false,
          error: {
            code,
            message,
            status: response.status,
            details: serverError?.error?.details,
          },
        };
      }

      return {
        ok: true,
        data: jsonBody as T,
      };
    } catch (err: unknown) {
      clearTimeout(timeoutId);

      if (err instanceof Error) {
        if (err.name === 'AbortError') {
          return {
            ok: false,
            error: {
              code: 'TIMEOUT',
              message: `Backend request timed out after ${this.timeoutMs}ms.`,
            },
          };
        }

        // Connection refused / Network failure
        if (
          err.message.includes('Failed to fetch') ||
          err.message.includes('NetworkError') ||
          err.message.includes('ECONNREFUSED')
        ) {
          return {
            ok: false,
            error: {
              code: 'CONNECTION_REFUSED',
              message: `Unable to connect to VisionAgent backend at ${this.baseUrl}. Is the server running?`,
            },
          };
        }

        return {
          ok: false,
          error: {
            code: 'NETWORK_ERROR',
            message: err.message,
          },
        };
      }

      return {
        ok: false,
        error: {
          code: 'UNKNOWN_ERROR',
          message: 'An unknown network error occurred.',
        },
      };
    }
  }
}
