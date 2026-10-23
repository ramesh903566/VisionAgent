import { describe, it, expect, vi, beforeEach } from 'vitest';
import { handleMessage, sanitizeUrl } from '../../extension/background/service-worker';
import { BackendClient } from '../../extension/shared/backend-client';
import {
  ExtensionMessage,
  ReasoningResponse,
  TaskExecutionResult,
} from '../../extension/shared/types';

describe('Service Worker Orchestration', () => {
  let mockBackend: BackendClient;

  beforeEach(() => {
    mockBackend = new BackendClient({ baseUrl: 'http://127.0.0.1:8000' });
    vi.restoreAllMocks();
  });

  describe('sanitizeUrl', () => {
    it('removes sensitive query parameters from URLs', () => {
      const url =
        'https://example.com/checkout?token=secret123&session=abc&auth=jwt456&item=laptop';
      const sanitized = sanitizeUrl(url);
      expect(sanitized).not.toContain('secret123');
      expect(sanitized).not.toContain('jwt456');
      expect(sanitized).toContain('item=laptop');
    });

    it('falls back safely for malformed URLs', () => {
      const raw = 'invalid-url-string?token=123';
      const sanitized = sanitizeUrl(raw);
      expect(sanitized).toBe('invalid-url-string');
    });
  });

  describe('handleMessage - System & Diagnostics', () => {
    it('responds to PING with status ok', async () => {
      const res = (await handleMessage({ type: 'PING' }, mockBackend)) as {
        status: string;
      };
      expect(res.status).toBe('ok');
    });

    it('handles CHECK_BACKEND_HEALTH successfully', async () => {
      vi.spyOn(mockBackend, 'getHealth').mockResolvedValue({
        ok: true,
        data: {
          status: 'ok',
          service: 'visionagent-backend',
          version: '0.1.0',
          provider: 'rule',
          provider_connected: true,
          uptime_seconds: 120,
        },
      });

      const res = (await handleMessage(
        { type: 'CHECK_BACKEND_HEALTH' },
        mockBackend
      )) as { success: boolean; data: { status: string; provider: string } };

      expect(res.success).toBe(true);
      expect(res.data.status).toBe('ok');
      expect(res.data.provider).toBe('rule');
    });

    it('handles GET_CAPABILITIES successfully', async () => {
      vi.spyOn(mockBackend, 'getCapabilities').mockResolvedValue({
        ok: true,
        data: {
          supported_actions: ['click', 'type'],
          supported_element_types: ['button', 'input'],
          active_provider: 'rule',
          available_providers: ['rule'],
          privacy_boundary: 'enforced',
          max_elements: 500,
          max_task_length: 2000,
        },
      });

      const res = (await handleMessage(
        { type: 'GET_CAPABILITIES' },
        mockBackend
      )) as { success: boolean; data: { active_provider: string } };

      expect(res.success).toBe(true);
      expect(res.data.active_provider).toBe('rule');
    });
  });

  describe('handleMessage - SUBMIT_TASK Workflow', () => {
    it('executes task in mock mode without network calls', async () => {
      const message: ExtensionMessage = {
        type: 'SUBMIT_TASK',
        payload: {
          conversationId: 'conv-mock-1',
          taskId: 'task-mock-1',
          targetTabId: 'tab-10',
          task: 'Click submit button',
          isMock: true,
        },
      };

      const result = (await handleMessage(message, mockBackend)) as TaskExecutionResult;
      expect(result.success).toBe(true);
      expect(result.executionStatus).toBe('PROPOSED_NOT_EXECUTED');
      expect(result.actionProposal?.action).toBe('ask_user');
    });

    it('dispatches task to real backend, validates proposal, and truthfully reports PROPOSED_NOT_EXECUTED', async () => {
      const mockReasonResponse: ReasoningResponse = {
        action_id: 'act-uuid-1',
        action: 'click',
        element_id: 1,
        confidence: 0.98,
        reason: 'Identified submit button in perception context',
        provider: 'rule',
        created_at: new Date().toISOString(),
      };

      vi.spyOn(mockBackend, 'reason').mockResolvedValue({
        ok: true,
        data: mockReasonResponse,
      });

      const message: ExtensionMessage = {
        type: 'SUBMIT_TASK',
        payload: {
          conversationId: '123e4567-e89b-12d3-a456-426614174000',
          taskId: '123e4567-e89b-12d3-a456-426614174001',
          targetTabId: 'tab-real-1',
          task: 'Click the submit button',
          context: {
            page_title: 'Checkout',
            url_sanitized: 'https://example.com/checkout',
            elements: [
              { id: 1, type: 'button', label: 'Submit', value: null },
            ],
            image_included: false,
          },
        },
      };

      const result = (await handleMessage(message, mockBackend)) as TaskExecutionResult;

      expect(result.success).toBe(true);
      expect(result.stage).toBe('ACT');
      expect(result.actionProposal).toBeDefined();
      expect(result.actionProposal?.action).toBe('click');
      expect(result.actionProposal?.element_id).toBe(1);
      expect(result.provider).toBe('rule');
      // Zero fabricated execution!
      expect(result.executionStatus).toBe('PROPOSED_NOT_EXECUTED');
      expect(result.message).toContain('Execution pending local browser executor');
    });

    it('rejects proposal when backend proposes element not in perception context', async () => {
      const hallucinatedProposal: ReasoningResponse = {
        action_id: 'act-uuid-bad',
        action: 'click',
        element_id: 888, // Not in perception context
        confidence: 0.8,
        provider: 'rule',
        created_at: new Date().toISOString(),
      };

      vi.spyOn(mockBackend, 'reason').mockResolvedValue({
        ok: true,
        data: hallucinatedProposal,
      });

      const message: ExtensionMessage = {
        type: 'SUBMIT_TASK',
        payload: {
          conversationId: '123e4567-e89b-12d3-a456-426614174000',
          taskId: '123e4567-e89b-12d3-a456-426614174002',
          targetTabId: 'tab-real-2',
          task: 'Click the button',
          context: {
            page_title: 'Test',
            url_sanitized: 'https://example.com',
            elements: [{ id: 1, type: 'button', label: 'Other', value: null }],
            image_included: false,
          },
        },
      };

      const result = (await handleMessage(message, mockBackend)) as TaskExecutionResult;

      expect(result.success).toBe(false);
      expect(result.executionStatus).toBe('FAILED');
      expect(result.error).toBe('ELEMENT_NOT_FOUND');
      expect(result.message).toContain('Action validation rejected');
    });

    it('correctly handles client-side or backend privacy boundary rejections', async () => {
      vi.spyOn(mockBackend, 'reason').mockResolvedValue({
        ok: false,
        error: {
          code: 'PRIVACY_VIOLATION',
          message: 'Privacy boundary violation: Task text contains unredacted PII.',
        },
      });

      const message: ExtensionMessage = {
        type: 'SUBMIT_TASK',
        payload: {
          conversationId: '123e4567-e89b-12d3-a456-426614174000',
          taskId: '123e4567-e89b-12d3-a456-426614174003',
          targetTabId: 'tab-real-3',
          task: 'Enter secret user data',
        },
      };

      const result = (await handleMessage(message, mockBackend)) as TaskExecutionResult;

      expect(result.success).toBe(false);
      expect(result.stage).toBe('PROTECT');
      expect(result.executionStatus).toBe('PRIVACY_REJECTED');
      expect(result.error).toBe('PRIVACY_VIOLATION');
    });
  });
});
