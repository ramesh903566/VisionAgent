import { describe, it, expect, vi, beforeEach } from 'vitest';
import { handleMessage, sanitizeUrl } from '../../extension/background/service-worker';
import { BackendClient } from '../../extension/shared/backend-client';
import { TokenVault } from '../../extension/shared/privacy-pipeline';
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

    it('clears local vault tokens across extension contexts', async () => {
      const vault = TokenVault.getInstance();
      const token = vault.tokenize('EMAIL', 'person@example.test');
      vi.stubGlobal('chrome', {
        runtime: { id: 'visionagent-test', lastError: null },
        tabs: {
          query: vi.fn().mockResolvedValue([]),
          sendMessage: vi.fn(),
        },
      });

      const res = (await handleMessage(
        { type: 'CLEAR_LOCAL_VAULT' },
        mockBackend
      )) as { success: boolean; failedContexts: number };

      expect(res.success).toBe(true);
      expect(res.failedContexts).toBe(0);
      expect(vault.resolve(token)).toBeUndefined();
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

  describe('Privileged Message Sender Authorization & Boundary Enforcement', () => {
    const extId = 'visionagent-test-ext-id';
    const sidepanelSender = {
      id: extId,
      url: `chrome-extension://${extId}/extension/sidepanel/index.html`,
      origin: `chrome-extension://${extId}`,
    } as chrome.runtime.MessageSender;

    const contentScriptSender = {
      id: extId,
      tab: { id: 42, url: 'https://untrusted.example.com/checkout' } as chrome.tabs.Tab,
      url: 'https://untrusted.example.com/checkout',
      origin: 'https://untrusted.example.com',
    } as chrome.runtime.MessageSender;

    beforeEach(() => {
      vi.stubGlobal('chrome', {
        runtime: {
          id: extId,
          lastError: null,
        },
        storage: {
          local: {
            get: vi.fn((_k: any, cb?: any) => {
              if (cb) cb({});
              return Promise.resolve({});
            }),
            set: vi.fn((_i: any, cb?: any) => {
              if (cb) cb();
              return Promise.resolve();
            }),
          },
        },
      });
    });

    it('rejects all privileged messages originating from content scripts (sender.tab populated) with FORBIDDEN', async () => {
      const privilegedMessages: ExtensionMessage[] = [
        {
          type: 'SUBMIT_TASK',
          payload: {
            conversationId: '123e4567-e89b-12d3-a456-426614174000',
            taskId: '123e4567-e89b-12d3-a456-426614174010',
            targetTabId: 1,
            task: 'Click delete',
            autoExecute: true,
            userConfirmed: true,
          },
        },
        { type: 'CAPTURE_SCREENSHOT', payload: { tabId: 1 } },
        {
          type: 'RECOVER_ACTION',
          payload: { tabId: 1, taskId: 't1', actionId: 'a1', userConfirmed: true },
        },
        { type: 'INSPECT_PAGE', payload: { tabId: 1 } },
        {
          type: 'VERIFY_ACTION',
          payload: {
            tabId: 1,
            taskId: 't1',
            actionId: 'a1',
            proposal: { action_id: 'a1', action: 'click', element_id: 1, confidence: 0.9 },
            preSnapshot: {
              snapshotId: 's1',
              generationId: 1,
              tabId: 1,
              url: 'https://example.com',
              urlSanitized: 'https://example.com',
              title: 'Example',
              elements: [],
              redactedTokensCount: 0,
              capturedAt: Date.now(),
            },
          },
        },
        { type: 'VERIFY_TASK', payload: { tabId: 1, taskId: 't1', criteria: [] } },
        { type: 'GET_DUAL_MODEL_STATUS' },
      ];

      for (const msg of privilegedMessages) {
        const res = (await handleMessage(msg, mockBackend, contentScriptSender)) as {
          success: boolean;
          code: string;
          error: string;
        };
        expect(res.success).toBe(false);
        expect(res.code).toBe('FORBIDDEN');
        expect(res.error).toContain('privileged extension');
      }
    });

    it('rejects messages with non-extension origin/url or foreign sender ID', async () => {
      const foreignSender = {
        id: 'evil-extension-id',
        url: 'chrome-extension://evil-extension-id/popup.html',
      } as chrome.runtime.MessageSender;

      const rForeign = (await handleMessage(
        { type: 'GET_DUAL_MODEL_STATUS' },
        mockBackend,
        foreignSender
      )) as { success: boolean; code: string };
      expect(rForeign.success).toBe(false);
      expect(rForeign.code).toBe('UNAUTHORIZED_SENDER');

      const webpageSender = {
        id: extId,
        url: 'https://attacker.example.com/inject.html',
        origin: 'https://attacker.example.com',
      } as chrome.runtime.MessageSender;

      const rWeb = (await handleMessage(
        { type: 'SUBMIT_TASK', payload: { conversationId: 'c', taskId: 't', targetTabId: 1, task: 'x' } },
        mockBackend,
        webpageSender
      )) as { success: boolean; code: string };
      expect(rWeb.success).toBe(false);
      expect(rWeb.code).toBe('FORBIDDEN');
    });

    it('permits legitimate side-panel sender for privileged operations', async () => {
      vi.spyOn(mockBackend, 'getModelConfig').mockResolvedValue({
        ok: true,
        data: {
          preferences: {
            dual_model_enabled: true,
            operating_mode: 'local_only',
            local_privacy_provider: 'ollama',
            local_privacy_model: 'llama3.2-vision',
            cloud_provider: 'none',
            local_fallback_enabled: true,
            allow_cloud_text_context: false,
            allow_remote_screenshots: false,
          },
          configured_models: {},
          cloud_credentials_configured: {},
          privacy_status: {
            status: 'unverified',
            local_llm_verified: false,
            prompt_injection_detected: false,
            violations_count: 0,
            explanation: 'none',
          },
        },
      });
      vi.spyOn(mockBackend, 'getModelsHealth').mockResolvedValue({
        ok: true,
        data: {
          local_privacy_engine: {
            mandatory: true,
            provider: 'ollama',
            available: true,
            model_available: true,
            model: 'llama3.2-vision',
            available_models: ['llama3.2-vision'],
            privacy_engine_status: 'ready',
          },
          cloud_reasoning: { provider: 'none', connected: false },
          operating_mode: 'local_only',
        },
      });
      vi.spyOn(mockBackend, 'getPrivacyStatus').mockResolvedValue({
        ok: true,
        data: {
          status: 'unverified',
          local_llm_verified: false,
          prompt_injection_detected: false,
          violations_count: 0,
          explanation: 'none',
        },
      });

      const res = (await handleMessage(
        { type: 'GET_DUAL_MODEL_STATUS' },
        mockBackend,
        sidepanelSender
      )) as { success: boolean };
      expect(res.success).toBe(true);
    });

    it('never trusts caller-supplied userConfirmed=true on SUBMIT_TASK', async () => {
      vi.spyOn(mockBackend, 'getModelConfig').mockResolvedValue({
        ok: false,
        error: { code: 'OFFLINE', message: 'offline' },
      });
      vi.spyOn(mockBackend, 'reason').mockResolvedValue({
        ok: true,
        data: {
          action_id: 'act-conseq-1',
          action: 'click',
          element_id: 1,
          confidence: 0.99,
          reason: 'Delete user account permanently',
          provider: 'rule',
          created_at: new Date().toISOString(),
        },
      });

      const res = (await handleMessage(
        {
          type: 'SUBMIT_TASK',
          payload: {
            conversationId: '123e4567-e89b-12d3-a456-426614174000',
            taskId: '123e4567-e89b-12d3-a456-426614174099',
            targetTabId: 1,
            task: 'Delete account',
            context: {
              page_title: 'Account',
              url_sanitized: 'https://example.com/account',
              elements: [{ id: 1, type: 'button', label: 'Delete Account', value: null }],
              image_included: false,
            },
            autoExecute: true,
            userConfirmed: true, // Forged/untrusted confirmation flag MUST be ignored
          },
        },
        mockBackend,
        sidepanelSender
      )) as TaskExecutionResult;

      expect(res.executionStatus).toBe('AWAITING_CONFIRMATION');
    });
  });
});
