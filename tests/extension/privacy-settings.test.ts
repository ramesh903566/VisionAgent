// @vitest-environment jsdom
import React from 'react';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  DEFAULT_PRIVACY_SECURITY_SETTINGS,
  formatAuditLogAsCsv,
  formatAuditLogAsJson,
  isTabExcludedOrAutoPaused,
  normalizeDomainEntry,
  normalizePrivacySettings,
} from '../../extension/shared/privacy-settings';
import { STORAGE_KEYS } from '../../extension/shared/constants';
import { handleMessage } from '../../extension/background/service-worker';
import { BackendClient } from '../../extension/shared/backend-client';
import { SettingsView } from '../../extension/sidepanel/src/components/SettingsView';
import { DEFAULT_VOICE_AGENT_SETTINGS } from '../../extension/shared/voice-agent-settings';
import type { PerceptionSnapshot, RedactionAuditEntry } from '../../extension/shared/types';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('Privacy & Security Settings, Exclusions, & PROTECT Controls', () => {
  let storageMap: Map<string, string>;

  beforeEach(() => {
    vi.restoreAllMocks();
    storageMap = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storageMap.get(key) ?? null,
      setItem: (key: string, value: string) => {
        storageMap.set(key, value);
      },
      removeItem: (key: string) => {
        storageMap.delete(key);
      },
    });
  });

  it('provides privacy-first defaults and keeps Passwords & Auth Tokens locked on', () => {
    expect(DEFAULT_PRIVACY_SECURITY_SETTINGS.autoDetectPII).toBe(true);
    expect(DEFAULT_PRIVACY_SECURITY_SETTINGS.entityFilters.passwordsAuthTokens).toBe(true);
    expect(DEFAULT_PRIVACY_SECURITY_SETTINGS.visualMaskingMode).toBe('blur_and_redact');
    expect(DEFAULT_PRIVACY_SECURITY_SETTINGS.processingMode).toBe('local_only');
    expect(DEFAULT_PRIVACY_SECURITY_SETTINGS.retentionMode).toBe('ephemeral');
    expect(DEFAULT_PRIVACY_SECURITY_SETTINGS.autoPauseCategories).toEqual({
      bankingFinancial: true,
      incognitoPrivate: true,
      healthcareMedical: false,
    });
    expect(DEFAULT_PRIVACY_SECURITY_SETTINGS.voicePrivacy).toEqual({
      listeningMode: 'push_to_talk',
      localSpeechToText: true,
    });

    // Attempting to tamper passwordsAuthTokens to false must fail closed to true
    const normalized = normalizePrivacySettings({
      autoDetectPII: false,
      entityFilters: {
        passwordsAuthTokens: false,
        creditCardsFinancial: false,
        apiKeysSecrets: true,
      },
      excludedDomains: ['HTTPS://Mail.Google.com/mail/u/0', 'invalid domain!'],
    });

    expect(normalized.autoDetectPII).toBe(false);
    expect(normalized.entityFilters.passwordsAuthTokens).toBe(true);
    expect(normalized.entityFilters.creditCardsFinancial).toBe(false);
    expect(normalized.entityFilters.apiKeysSecrets).toBe(true);
    expect(normalized.excludedDomains).toEqual(['mail.google.com']);
  });

  it('normalizes excluded domain inputs cleanly', () => {
    expect(normalizeDomainEntry('https://mail.google.com/mail/u/0')).toBe('mail.google.com');
    expect(normalizeDomainEntry('*.1password.com')).toBe('1password.com');
    expect(normalizeDomainEntry('Chase.com:443')).toBe('chase.com');
    expect(normalizeDomainEntry('')).toBeNull();
    expect(normalizeDomainEntry('not a domain')).toBeNull();
  });

  it('enforces excluded domains and auto-pause categories', () => {
    const settings = normalizePrivacySettings({
      excludedDomains: ['mail.google.com', '1password.com'],
      autoPauseCategories: {
        bankingFinancial: true,
        incognitoPrivate: true,
        healthcareMedical: false,
      },
    });

    expect(
      isTabExcludedOrAutoPaused('https://mail.google.com/mail/u/0', false, settings)
    ).toMatchObject({ blocked: true, code: 'EXCLUDED_DOMAIN' });

    expect(
      isTabExcludedOrAutoPaused('https://app.1password.com/vaults', false, settings)
    ).toMatchObject({ blocked: true, code: 'EXCLUDED_DOMAIN' });

    expect(isTabExcludedOrAutoPaused('https://example.com', true, settings)).toMatchObject({
      blocked: true,
      code: 'INCOGNITO_PAUSED',
    });

    expect(
      isTabExcludedOrAutoPaused('https://secure.chase.com/web/auth', false, settings)
    ).toMatchObject({ blocked: true, code: 'BANKING_PAUSED' });

    // Healthcare is off by default
    expect(
      isTabExcludedOrAutoPaused('https://mychart.examplehealth.org/login', false, settings)
    ).toMatchObject({ blocked: false });

    const withHealthcare = normalizePrivacySettings({
      ...settings,
      autoPauseCategories: { ...settings.autoPauseCategories, healthcareMedical: true },
    });
    expect(
      isTabExcludedOrAutoPaused('https://mychart.examplehealth.org/login', false, withHealthcare)
    ).toMatchObject({ blocked: true, code: 'HEALTHCARE_PAUSED' });
  });

  it('formats non-sensitive redaction audit logs as JSON and CSV', () => {
    const entries: RedactionAuditEntry[] = [
      {
        id: 'audit_1',
        timestamp: '2026-12-07T18:00:00.000Z',
        domain: 'github.com',
        categories: ['API Keys & Secrets', 'On-Device PII Tokens'],
        tokensMasked: 3,
        visualMaskingMode: 'blur_and_redact',
        processingMode: 'local_only',
      },
    ];

    const json = JSON.parse(formatAuditLogAsJson(entries, DEFAULT_PRIVACY_SECURITY_SETTINGS));
    expect(json.pipelinePillar).toBe('PROTECT');
    expect(json.summary.totalEvents).toBe(1);
    expect(json.summary.totalTokensMasked).toBe(3);
    expect(json.summary.rawSensitiveValuesIncluded).toBe(false);

    const csv = formatAuditLogAsCsv(entries);
    expect(csv).toContain('id,timestamp,domain,categories,tokens_masked');
    expect(csv).toContain('github.com');
    expect(csv).toContain('API Keys & Secrets; On-Device PII Tokens');
  });

  it('service worker blocks excluded domains and Strict Block sensitive forms before reasoning', async () => {
    const simulatedStorage: Record<string, unknown> = {
      [STORAGE_KEYS.PRIVACY_SETTINGS]: {
        ...DEFAULT_PRIVACY_SECURITY_SETTINGS,
        excludedDomains: ['1password.com'],
      },
    };

    const mockChrome = {
      runtime: { id: 'test-ext', lastError: null, sendMessage: vi.fn() },
      storage: {
        local: {
          get: vi.fn((keys: string[], cb?: (res: Record<string, unknown>) => void) => {
            const out: Record<string, unknown> = {};
            for (const k of keys) {
              if (k in simulatedStorage) out[k] = simulatedStorage[k];
            }
            if (cb) cb(out);
            return Promise.resolve(out);
          }),
          set: vi.fn(async (items: Record<string, unknown>) => {
            Object.assign(simulatedStorage, items);
          }),
        },
      },
      tabs: {
        get: vi.fn(async (tabId: number) => ({
          id: tabId,
          url: 'https://app.1password.com/signin',
          incognito: false,
          windowId: 1,
        })),
      },
    };
    vi.stubGlobal('chrome', mockChrome);

    const backend = new BackendClient({ baseUrl: 'http://127.0.0.1:8000' });
    const reasonSpy = vi.spyOn(backend, 'reason');

    const excludedRes = (await handleMessage(
      {
        type: 'SUBMIT_TASK',
        payload: {
          conversationId: '123e4567-e89b-12d3-a456-426614174000',
          taskId: '123e4567-e89b-12d3-a456-426614174011',
          targetTabId: 7,
          task: 'Read vault',
          useRealBackend: true,
        },
      },
      backend
    )) as { success: boolean; executionStatus: string; error?: string };

    expect(excludedRes.success).toBe(false);
    expect(excludedRes.executionStatus).toBe('PRIVACY_REJECTED');
    expect(excludedRes.error).toBe('EXCLUDED_DOMAIN');
    expect(reasonSpy).not.toHaveBeenCalled();

    // Now test Strict Block on a non-excluded page with a password input
    simulatedStorage[STORAGE_KEYS.PRIVACY_SETTINGS] = {
      ...DEFAULT_PRIVACY_SECURITY_SETTINGS,
      visualMaskingMode: 'strict_block',
    };
    mockChrome.tabs.get = vi.fn(async (tabId: number) => ({
      id: tabId,
      url: 'https://example.com/login',
      incognito: false,
      windowId: 1,
    }));
    const sensitiveSnap: PerceptionSnapshot = {
      snapshotId: 'snap_strict_1',
      generationId: 1,
      tabId: 8,
      url: 'https://example.com/login',
      urlSanitized: 'https://example.com/login',
      title: 'Login',
      elements: [
        {
          id: 1,
          type: 'password',
          label: 'Password',
          value: '[PROTECTED_PASSWORD]',
          isInteractive: true,
          isVisible: true,
          isEnabled: true,
          isSensitive: true,
          piiType: 'password',
        },
      ],
      redactedTokensCount: 1,
      capturedAt: Date.now(),
    };
    (mockChrome.tabs as Record<string, unknown>).sendMessage = vi.fn(
      (_tabId: number, _msg: unknown, cb: (res: unknown) => void) => {
        cb({ ok: true, snapshot: sensitiveSnap });
      }
    );

    const strictRes = (await handleMessage(
      {
        type: 'SUBMIT_TASK',
        payload: {
          conversationId: '123e4567-e89b-12d3-a456-426614174000',
          taskId: '123e4567-e89b-12d3-a456-426614174012',
          targetTabId: 8,
          task: 'Fill login',
          useRealBackend: true,
        },
      },
      backend
    )) as { success: boolean; executionStatus: string; error?: string };

    expect(strictRes.success).toBe(false);
    expect(strictRes.executionStatus).toBe('PRIVACY_REJECTED');
    expect(strictRes.error).toBe('PRIVACY_STRICT_BLOCK');
    expect(reasonSpy).not.toHaveBeenCalled();
  });

  describe('SettingsView Privacy & Security Tab UI', () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
      (globalThis as unknown as { chrome?: unknown }).chrome = undefined;
      container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);
    });

    afterEach(async () => {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    });

    it('renders all 4 Privacy & Security sections and persists user controls', async () => {
      const onClearHistory = vi.fn();

      await act(async () => {
        root.render(
          React.createElement(SettingsView, {
            initialCategory: 'privacy',
            onClearHistory,
            voiceAgentSettings: DEFAULT_VOICE_AGENT_SETTINGS,
            onVoiceAgentSettingsChange: vi.fn(),
          })
        );
      });

      const text = container.textContent || '';
      expect(text).toContain('1. Local Data & PII Redaction');
      expect(text).toContain('2. Processing & Network Boundary');
      expect(text).toContain('3. Sensitive Site & Tab Exclusions');
      expect(text).toContain('4. Voice & Microphone Privacy');
      expect(text).toContain('Zero external data egress');

      // Passwords & Auth Tokens chip is locked on and disabled
      const pwChip = container.querySelector(
        '[data-testid="entity-filter-passwords"]'
      ) as HTMLButtonElement;
      expect(pwChip).not.toBeNull();
      expect(pwChip.disabled).toBe(true);

      // Switch Visual Masking Mode to Strict Block
      const strictBtn = container.querySelector(
        '[data-testid="visual-masking-strict_block"]'
      ) as HTMLButtonElement;
      await act(async () => {
        strictBtn.click();
      });

      // Switch Processing Mode to Hybrid / Cloud Fallback
      const hybridBtn = container.querySelector(
        '[data-testid="processing-mode-hybrid"]'
      ) as HTMLButtonElement;
      await act(async () => {
        hybridBtn.click();
      });

      // Switch Retention to Session-Only
      const sessionBtn = container.querySelector(
        '[data-testid="retention-mode-session"]'
      ) as HTMLButtonElement;
      await act(async () => {
        sessionBtn.click();
      });

      // Add an excluded domain
      const domainInput = container.querySelector('#excluded-domains-input') as HTMLInputElement;
      const addDomainBtn = container.querySelector(
        '[data-testid="add-excluded-domain-btn"]'
      ) as HTMLButtonElement;
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          'value'
        )?.set;
        setter?.call(domainInput, 'mail.google.com');
        domainInput.dispatchEvent(new Event('input', { bubbles: true }));
      });
      await act(async () => {
        addDomainBtn.click();
      });

      expect(container.textContent).toContain('mail.google.com');

      // Switch Voice Microphone mode to Continuous Listening
      const continuousBtn = container.querySelector(
        '[data-testid="voice-mode-continuous"]'
      ) as HTMLButtonElement;
      await act(async () => {
        continuousBtn.click();
      });

      const savedRaw = storageMap.get(STORAGE_KEYS.PRIVACY_SETTINGS);
      expect(savedRaw).toBeDefined();
      const saved = JSON.parse(savedRaw!);
      expect(saved.visualMaskingMode).toBe('strict_block');
      expect(saved.processingMode).toBe('hybrid_cloud');
      expect(saved.retentionMode).toBe('session');
      expect(saved.excludedDomains).toContain('mail.google.com');
      expect(saved.voicePrivacy.listeningMode).toBe('continuous');

      // Clear Chat & Voice History triggers callback
      const clearBtn = container.querySelector(
        '[data-testid="clear-chat-voice-history-btn"]'
      ) as HTMLButtonElement;
      await act(async () => {
        clearBtn.click();
      });
      expect(onClearHistory).toHaveBeenCalledTimes(1);
    });
  });
});
