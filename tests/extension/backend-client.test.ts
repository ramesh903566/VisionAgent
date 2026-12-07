import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { BackendClient } from '../../extension/shared/backend-client';
import { ReasoningRequest } from '../../extension/shared/types';

describe('BackendClient', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  const validRequest: ReasoningRequest = {
    conversation_id: '123e4567-e89b-12d3-a456-426614174000',
    task_id: '123e4567-e89b-12d3-a456-426614174001',
    target_tab_id: 'tab-1',
    task: 'Click the submit button',
    context: {
      page_title: 'Application Form',
      url_sanitized: 'https://example.com/apply',
      elements: [
        { id: 1, type: 'button', label: 'Submit', value: null },
      ],
      image_included: false,
    },
  };

  it('successfully retrieves health status', async () => {
    const mockHealth = {
      status: 'ok',
      service: 'visionagent-backend',
      version: '0.1.0',
      provider: 'rule',
      provider_connected: true,
      uptime_seconds: 42.5,
    };

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => mockHealth,
    } as Response);

    const client = new BackendClient({ baseUrl: 'http://127.0.0.1:8000' });
    const result = await client.getHealth();

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.status).toBe('ok');
      expect(result.data.provider).toBe('rule');
      expect(result.data.provider_connected).toBe(true);
    }
  });

  it('successfully discovers capabilities', async () => {
    const mockCapabilities = {
      supported_actions: ['click', 'type', 'scroll', 'select', 'wait', 'done', 'fail', 'ask_user'],
      supported_element_types: ['button', 'input', 'link', 'select'],
      active_provider: 'rule',
      available_providers: ['rule'],
      privacy_boundary: 'enforced',
      max_elements: 500,
      max_task_length: 2000,
    };

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => mockCapabilities,
    } as Response);

    const client = new BackendClient({ baseUrl: 'http://127.0.0.1:8000' });
    const result = await client.getCapabilities();

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.supported_actions).toContain('click');
      expect(result.data.active_provider).toBe('rule');
    }
  });

  it('passes a custom loopback endpoint to the Ollama connection test', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        provider: 'ollama',
        model: 'llama3.2-vision',
        connected: true,
        details: { available: true, model_available: true, available_models: ['llama3.2-vision'] },
      }),
    } as Response);

    const client = new BackendClient({ baseUrl: 'http://127.0.0.1:8000' });
    const result = await client.testProviderConnection(
      'ollama',
      'llama3.2-vision',
      'http://localhost:11435'
    );

    expect(result.ok).toBe(true);
    expect(global.fetch).toHaveBeenCalledWith(
      'http://127.0.0.1:8000/v1/models/test',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          provider: 'ollama',
          model: 'llama3.2-vision',
          base_url: 'http://localhost:11435',
        }),
      })
    );
  });

  it('successfully executes a reasoning request using the RuleProvider', async () => {
    const mockResponse = {
      action_id: 'action-123',
      action: 'click',
      element_id: 1,
      confidence: 1.0,
      provider: 'rule',
      created_at: new Date().toISOString(),
    };

    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => mockResponse,
    } as Response);

    const client = new BackendClient({ baseUrl: 'http://127.0.0.1:8000' });
    const result = await client.reason(validRequest);

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.action).toBe('click');
      expect(result.data.element_id).toBe(1);
      expect(result.data.provider).toBe('rule');
    }
  });

  it('handles connection refused error gracefully', async () => {
    global.fetch = vi.fn().mockRejectedValue(new Error('Failed to fetch (ECONNREFUSED)'));

    const client = new BackendClient({ baseUrl: 'http://127.0.0.1:8000' });
    const result = await client.getHealth();

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('CONNECTION_REFUSED');
      expect(result.error.message).toContain('Unable to connect');
    }
  });

  it('handles request timeout gracefully', async () => {
    const abortError = new Error('The operation was aborted');
    abortError.name = 'AbortError';
    global.fetch = vi.fn().mockRejectedValue(abortError);

    const client = new BackendClient({ baseUrl: 'http://127.0.0.1:8000', timeoutMs: 100 });
    const result = await client.reason(validRequest);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('TIMEOUT');
      expect(result.error.message).toContain('timed out');
    }
  });

  it('handles HTTP 4xx structured errors', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({
        error: {
          code: 'INVALID_REQUEST',
          message: 'Malformed request context',
        },
      }),
    } as Response);

    const client = new BackendClient({ baseUrl: 'http://127.0.0.1:8000' });
    const result = await client.reason(validRequest);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('INVALID_REQUEST');
      expect(result.error.status).toBe(400);
      expect(result.error.message).toBe('Malformed request context');
    }
  });

  it('handles HTTP 5xx backend errors', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
      json: async () => ({
        error: {
          code: 'PROVIDER_UNAVAILABLE',
          message: 'Upstream AI provider timeout',
        },
      }),
    } as Response);

    const client = new BackendClient({ baseUrl: 'http://127.0.0.1:8000' });
    const result = await client.reason(validRequest);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('PROVIDER_UNAVAILABLE');
      expect(result.error.status).toBe(503);
    }
  });

  it('handles malformed non-JSON backend responses', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 502,
      json: async () => {
        throw new Error('Unexpected token < in JSON at position 0');
      },
    } as Response);

    const client = new BackendClient({ baseUrl: 'http://127.0.0.1:8000' });
    const result = await client.getHealth();

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('MALFORMED_RESPONSE');
      expect(result.error.status).toBe(502);
    }
  });

  it('fails closed when client-side privacy check detects raw email in task prompt', async () => {
    const fetchSpy = vi.fn();
    global.fetch = fetchSpy;

    const leakyRequest: ReasoningRequest = {
      ...validRequest,
      task: 'Please send an email to confidential.ceo@enterprise.com with details',
    };

    const client = new BackendClient({ baseUrl: 'http://127.0.0.1:8000' });
    const result = await client.reason(leakyRequest);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('PRIVACY_VIOLATION');
      expect(result.error.message).toContain('Privacy boundary violation');
    }
    // Verify that zero network transmission occurred
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('fails closed when client-side privacy check detects raw password in context element', async () => {
    const fetchSpy = vi.fn();
    global.fetch = fetchSpy;

    const leakyElementRequest: ReasoningRequest = {
      ...validRequest,
      context: {
        ...validRequest.context,
        elements: [
          { id: 1, type: 'input', label: 'Account Password', value: 'MySecretPassword123!' },
        ],
      },
    };

    const client = new BackendClient({ baseUrl: 'http://127.0.0.1:8000' });
    const result = await client.reason(leakyElementRequest);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe('PRIVACY_VIOLATION');
      expect(result.error.message).toContain('Sensitive field');
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('normalizes getStatus for UI components', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        status: 'ok',
        service: 'visionagent-backend',
        version: '0.1.0',
        provider: 'rule',
        provider_connected: true,
        uptime_seconds: 100,
      }),
    } as Response);

    const client = new BackendClient({ baseUrl: 'http://127.0.0.1:8000' });
    const status = await client.getStatus();

    expect(status.available).toBe(true);
    expect(status.provider).toBe('rule');
    expect(status.providerConnected).toBe(true);
  });
});
