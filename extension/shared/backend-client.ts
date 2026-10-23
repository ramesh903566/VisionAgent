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
  HealthResponse,
  ReasoningRequest,
  ReasoningResponse,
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
  async reason(request: ReasoningRequest): Promise<Result<ReasoningResponse>> {
    // 1. Pre-flight client boundary validation (fail-closed before transmission)
    const clientSanityCheck = this.validateInboundSanitizedRequest(request);
    if (!clientSanityCheck.ok) {
      return clientSanityCheck;
    }

    // 2. Transmit to backend POST /v1/reason
    return this.request<ReasoningResponse>('/v1/reason', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(request),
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

    // Defense-in-depth: check for raw email in task before network transmission
    const rawEmailRegex = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/;
    if (rawEmailRegex.test(request.task)) {
      return {
        ok: false,
        error: {
          code: 'PRIVACY_VIOLATION',
          message:
            'Privacy boundary violation: Task text contains an unredacted email address. Redact on-device first.',
        },
      };
    }

    // Reject raw passwords or exposed secrets in element values
    if (request.context.elements) {
      for (const elem of request.context.elements) {
        if (elem.value && !elem.value.startsWith('[') && elem.label) {
          const lblLower = elem.label.toLowerCase();
          if (
            lblLower.includes('password') ||
            lblLower.includes('passwd') ||
            lblLower.includes('cvv') ||
            lblLower.includes('pin')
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
