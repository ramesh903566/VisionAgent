import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DEFAULT_PROVIDER_MODELS, STORAGE_KEYS } from '../../extension/shared/constants';
import { sendRuntimeMessage } from '../../extension/shared/messages';

describe('Secondary Views & Shared Configuration Guards', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('defines accurate configured model defaults matching backend .env', () => {
    expect(DEFAULT_PROVIDER_MODELS.gemini).toBe('gemini-3.8-flash');
    expect(DEFAULT_PROVIDER_MODELS.openai).toBe('gpt-4o');
    expect(DEFAULT_PROVIDER_MODELS.anthropic).toBe('claude-sonnet-5-5');
    expect(DEFAULT_PROVIDER_MODELS.ollama).toBe('llama3.2-vision');
    expect(DEFAULT_PROVIDER_MODELS.rule).toBe('deterministic-rule-v1');
    expect(STORAGE_KEYS.CHAT_HISTORY).toBe('visionagent_chat_history');
  });

  it('sendRuntimeMessage dispatches cleanly via chrome.runtime and handles unavailability', async () => {
    (globalThis as any).chrome = undefined;
    expect(await sendRuntimeMessage({ type: 'PING' })).toBeNull();

    (globalThis as any).chrome = {
      runtime: {
        lastError: null,
        sendMessage: vi.fn((_msg, cb) => cb({ status: 'ok' })),
      },
    };
    const res = await sendRuntimeMessage<{ status: string }>({ type: 'PING' });
    expect(res?.status).toBe('ok');
  });

  it('removes hardcoded sample mock datasets and retired UI model labels from secondary views', () => {
    const historySrc = readFileSync(
      resolve(__dirname, '../../extension/sidepanel/src/components/HistoryView.tsx'),
      'utf-8'
    );
    const tabsSrc = readFileSync(
      resolve(__dirname, '../../extension/sidepanel/src/components/TabsView.tsx'),
      'utf-8'
    );
    const settingsSrc = readFileSync(
      resolve(__dirname, '../../extension/sidepanel/src/components/SettingsView.tsx'),
      'utf-8'
    );

    expect(historySrc).not.toContain('Find security issues');
    expect(historySrc).not.toContain('National Scholarship Portal');
    expect(tabsSrc).not.toContain('National Scholarship Portal');
    expect(tabsSrc).not.toContain('Flipkart');
    expect(settingsSrc).not.toContain('Gemini 3.1 Pro');
    expect(settingsSrc).not.toContain('Gemini 1.5 Pro');
    expect(settingsSrc).not.toContain('Claude 3.5 Sonnet');
    expect(settingsSrc).not.toContain('••••••••••••••••');
    expect(settingsSrc).not.toContain('user@example.com');
  });
});
