import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { AgentOrchestrator } from '../../extension/background/agent-orchestrator';
import { TabManager } from '../../extension/background/tab-manager';
import {
  STORAGE_KEY_REMOTE_TEXT_CONSENT,
  STORAGE_KEY_REMOTE_VISION_CONSENT,
  enforceCloudTextGate,
  getStoredRemoteTextConsent,
  getStoredRemoteVisionConsent,
  handleMessage,
  setStoredRemoteTextConsent,
  setStoredRemoteVisionConsent,
} from '../../extension/background/service-worker';
import { BackendClient } from '../../extension/shared/backend-client';
import { STORAGE_KEYS } from '../../extension/shared/constants';
import { DualModelConfigResponse, TaskExecutionResult } from '../../extension/shared/types';

function makeDualModelConfig(
  operatingMode: 'auto' | 'local_only' | 'cloud_assisted',
  textConsent = false,
  shotConsent = false
): DualModelConfigResponse {
  return {
    preferences: {
      dual_model_enabled: true,
      operating_mode: operatingMode,
      local_privacy_provider: 'ollama',
      local_privacy_model: 'llama3.2-vision',
      cloud_provider: operatingMode === 'cloud_assisted' ? 'gemini' : 'none',
      cloud_model: null,
      local_fallback_enabled: true,
      allow_cloud_text_context: textConsent,
      allow_remote_screenshots: shotConsent,
    },
    configured_models: {
      ollama: 'llama3.2-vision',
      local_privacy: 'llama3.2-vision',
      gemini: 'gemini-3.8-flash',
      openai: 'gpt-4o',
      anthropic: 'claude-sonnet-5-5',
      rule: 'deterministic-rule-v1',
    },
    cloud_credentials_configured: {
      gemini: true,
      openai: false,
      anthropic: false,
    },
    privacy_status: {
      status: 'unverified',
      last_inspection_id: null,
      local_llm_verified: false,
      prompt_injection_detected: false,
      violations_count: 0,
      explanation: 'No request inspected yet.',
    },
  };
}

describe('Dual-Model Consents, Privilege Boundaries, & UI Wiring', () => {
  let simulatedStorage: Record<string, unknown>;
  let backend: BackendClient;

  beforeEach(() => {
    vi.restoreAllMocks();
    simulatedStorage = {};
    backend = new BackendClient({ baseUrl: 'http://127.0.0.1:8000' });

    const mockChrome = {
      runtime: {
        id: 'test-ext-id',
        lastError: null,
        getURL: (p: string) => `chrome-extension://test-ext-id/${p}`,
        sendMessage: vi.fn(),
      },
      storage: {
        local: {
          get: vi.fn((keys: string | string[] | null, cb?: (res: Record<string, unknown>) => void) => {
            const out: Record<string, unknown> = {};
            const keyList = Array.isArray(keys) ? keys : keys ? [keys] : Object.keys(simulatedStorage);
            for (const k of keyList) {
              if (k in simulatedStorage) out[k] = simulatedStorage[k];
            }
            if (cb) cb(out);
            return Promise.resolve(out);
          }),
          set: vi.fn((items: Record<string, unknown>, cb?: () => void) => {
            Object.assign(simulatedStorage, items);
            if (cb) cb();
            return Promise.resolve();
          }),
        },
      },
    };
    vi.stubGlobal('chrome', mockChrome);
  });

  it('defaults both independent consents strictly to false', async () => {
    expect(STORAGE_KEY_REMOTE_TEXT_CONSENT).toBe(STORAGE_KEYS.REMOTE_TEXT_CONSENT);
    expect(await getStoredRemoteTextConsent()).toBe(false);
    expect(await getStoredRemoteVisionConsent()).toBe(false);

    // Invalid non-boolean values fail closed to false
    simulatedStorage[STORAGE_KEY_REMOTE_TEXT_CONSENT] = 'true';
    simulatedStorage[STORAGE_KEY_REMOTE_VISION_CONSENT] = 1;
    expect(await getStoredRemoteTextConsent()).toBe(false);
    expect(await getStoredRemoteVisionConsent()).toBe(false);
  });

  it('rejects untrusted content-script attempts to mutate consents or dual-model prefs', async () => {
    const contentSender = {
      id: 'test-ext-id',
      tab: { id: 1 },
      url: 'https://untrusted.example.com',
    } as chrome.runtime.MessageSender;

    const r1 = (await handleMessage(
      { type: 'SET_REMOTE_TEXT_CONSENT', payload: { consent: true } },
      backend,
      contentSender
    )) as { success: boolean; code: string };
    expect(r1.success).toBe(false);
    expect(r1.code).toBe('FORBIDDEN');

    const r2 = (await handleMessage(
      { type: 'UPDATE_DUAL_MODEL_PREFS', payload: { operating_mode: 'cloud_assisted' } },
      backend,
      contentSender
    )) as { success: boolean; code: string };
    expect(r2.success).toBe(false);
    expect(r2.code).toBe('FORBIDDEN');

    expect(await getStoredRemoteTextConsent()).toBe(false);
  });

  it('enforces independent text consent gate before calling backend in cloud_assisted mode', async () => {
    // User granted screenshot consent ONLY, while leaving sanitized text consent false
    await setStoredRemoteVisionConsent(true);
    await setStoredRemoteTextConsent(false);

    vi.spyOn(backend, 'getModelConfig').mockResolvedValue({
      ok: true,
      data: makeDualModelConfig('cloud_assisted', false, true),
    });
    const reasonSpy = vi.spyOn(backend, 'reason');

    const gate = await enforceCloudTextGate(backend);
    expect(gate.allowed).toBe(false);

    const res = (await handleMessage(
      {
        type: 'SUBMIT_TASK',
        payload: {
          conversationId: '123e4567-e89b-12d3-a456-426614174000',
          taskId: '123e4567-e89b-12d3-a456-426614174001',
          targetTabId: 1,
          task: 'Click Checkout',
          useRealBackend: true,
        },
      },
      backend
    )) as TaskExecutionResult;

    expect(res.success).toBe(false);
    expect(res.executionStatus).toBe('PRIVACY_REJECTED');
    expect(res.error).toBe('TEXT_CONSENT_REQUIRED');
    expect(reasonSpy).not.toHaveBeenCalled();
  });

  it('strips screenshot when text consent is true but screenshot consent is false', async () => {
    await setStoredRemoteTextConsent(true);
    await setStoredRemoteVisionConsent(false);

    vi.spyOn(backend, 'getModelConfig').mockResolvedValue({
      ok: true,
      data: makeDualModelConfig('cloud_assisted', true, false),
    });

    let capturedReq: any = null;
    vi.spyOn(backend, 'reason').mockImplementation(async (req) => {
      capturedReq = req;
      return {
        ok: true,
        data: {
          action_id: '123e4567-e89b-12d3-a456-426614174999',
          action: 'click',
          element_id: 1,
          reason: 'Click button',
          confidence: 0.95,
          provider: 'gemini',
          created_at: new Date().toISOString(),
          privacy_verified: true,
          local_privacy_model: 'llama3.2-vision',
          reasoning_mode: 'cloud_assisted',
          fallback_used: false,
        },
      };
    });

    const res = (await handleMessage(
      {
        type: 'SUBMIT_TASK',
        payload: {
          conversationId: '123e4567-e89b-12d3-a456-426614174000',
          taskId: '123e4567-e89b-12d3-a456-426614174002',
          targetTabId: 1,
          task: 'Click Checkout',
          includeScreenshot: true,
          useRealBackend: true,
        },
      },
      backend
    )) as TaskExecutionResult;

    expect(res.success).toBe(true);
    expect(capturedReq).not.toBeNull();
    expect(capturedReq.screenshot).toBeNull();
    expect(capturedReq.context.image_included).toBe(false);
  });

  it('strips API key fields when privileged Settings UI sends UPDATE_DUAL_MODEL_PREFS', async () => {
    const updateSpy = vi.spyOn(backend, 'updateModelPreferences').mockResolvedValue({
      ok: true,
      data: { ok: true, preferences: makeDualModelConfig('local_only').preferences },
    });

    await handleMessage(
      {
        type: 'UPDATE_DUAL_MODEL_PREFS',
        payload: {
          operating_mode: 'local_only',
          local_privacy_model: 'llama3.2-vision',
          apiKey: 'sk-should-never-forward',
          api_key: 'AIza-should-never-forward',
          secret: 'top-secret',
        } as any,
      },
      backend
    );

    expect(updateSpy).toHaveBeenCalledTimes(1);
    const forwarded = updateSpy.mock.calls[0][0] as Record<string, unknown>;
    expect(forwarded.operating_mode).toBe('local_only');
    expect(forwarded).not.toHaveProperty('apiKey');
    expect(forwarded).not.toHaveProperty('api_key');
    expect(forwarded).not.toHaveProperty('secret');
  });

  it('includes AI Model Configuration & independent consent controls in SettingsView.tsx', () => {
    const settingsSrc = readFileSync(
      resolve(__dirname, '../../extension/sidepanel/src/components/SettingsView.tsx'),
      'utf-8'
    );
    expect(settingsSrc).toContain('AI Model Configuration');
    expect(settingsSrc).toContain('Local Privacy Model');
    expect(settingsSrc).toContain('Mandatory • Ollama');
    expect(settingsSrc).toContain('Task Reasoning Model');
    expect(settingsSrc).toContain('Fallback to Local Ollama');
    expect(settingsSrc).toContain('Allow sanitized text context to cloud provider');
    expect(settingsSrc).toContain('Allow sanitized screenshots to be processed remotely');
    expect(settingsSrc).toContain('STORAGE_KEYS.REMOTE_TEXT_CONSENT');
    expect(settingsSrc).toContain('SET_REMOTE_TEXT_CONSENT');
  });

  it('M7 AgentOrchestrator enforces per-iteration text consent gate and fails closed without calling backend', async () => {
    const orchestrator = AgentOrchestrator.getInstance();
    orchestrator.reset();
    TabManager.getInstance().reset();

    await setStoredRemoteTextConsent(false);
    vi.spyOn(backend, 'getModelConfig').mockResolvedValue({
      ok: true,
      data: makeDualModelConfig('cloud_assisted', false, false),
    });
    const reasonSpy = vi.spyOn(backend, 'reason');

    const session = await orchestrator.startTask(
      {
        goal: 'Click Checkout button',
        targetTabId: 1,
        conversationId: '123e4567-e89b-12d3-a456-426614174000',
        taskId: '123e4567-e89b-12d3-a456-426614174777',
      },
      backend
    );

    expect(session.status).toBe('FAILED');
    expect(session.error).toContain('consent');
    expect(reasonSpy).not.toHaveBeenCalled();
  });
});
