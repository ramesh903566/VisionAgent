import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_POWER_USER_SETTINGS,
  normalizePowerUserSettings,
  persistPowerUserSettings,
  persistRuntimeMode,
  readPowerUserSettings,
  readRuntimeMode,
} from '../../extension/shared/power-user-settings';
import {
  readPipelineTimingLogs,
  recordPipelineTiming,
} from '../../extension/shared/debug-logs';
import { DEFAULT_VOICE_AGENT_SETTINGS } from '../../extension/shared/voice-agent-settings';
import { SettingsView } from '../../extension/sidepanel/src/components/SettingsView';

afterEach(() => {
  vi.unstubAllGlobals();
});

function renderSettings(initialCategory: 'performance' | 'shortcuts' | 'advanced') {
  vi.stubGlobal('localStorage', {
    getItem: () => null,
    setItem: () => {},
  });
  return renderToStaticMarkup(
    React.createElement(SettingsView, {
      initialCategory,
      voiceAgentSettings: DEFAULT_VOICE_AGENT_SETTINGS,
      onVoiceAgentSettingsChange: () => {},
    })
  );
}

describe('Power-user settings persistence', () => {
  it('uses balanced, streaming-on defaults and safely normalizes saved preferences', () => {
    expect(DEFAULT_POWER_USER_SETTINGS.computeProfile).toBe('balanced');
    expect(DEFAULT_POWER_USER_SETTINGS.streamResponses).toBe(true);

    const normalized = normalizePowerUserSettings({
      computeProfile: 'invalid',
      modelUnloadDelay: 'never',
      streamResponses: false,
      customSystemPrompt: 'x'.repeat(5000),
      shortcuts: { quickCapture: 'Ctrl+Alt+Q' },
    });

    expect(normalized.computeProfile).toBe('balanced');
    expect(normalized.modelUnloadDelay).toBe('never');
    expect(normalized.streamResponses).toBe(false);
    expect(normalized.customSystemPrompt).toHaveLength(4000);
    expect(normalized.shortcuts.quickCapture).toBe('Ctrl+Alt+Q');
    expect(normalized.shortcuts.toggleSidePanel).toBe('Ctrl+Shift+V');
  });

  it('persists power preferences and runtime mode', () => {
    const values = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    });
    const updated = {
      ...DEFAULT_POWER_USER_SETTINGS,
      computeProfile: 'power_saver' as const,
      lowLatencyVoice: true,
    };

    expect(persistPowerUserSettings(updated)).toBe(true);
    expect(readPowerUserSettings()).toEqual(updated);
    expect(persistRuntimeMode('mock_mode')).toBe(true);
    expect(readRuntimeMode()).toBe('mock_mode');
  });

  it('records only pipeline stage timings when local diagnostics are enabled', () => {
    const values = new Map<string, string>([
      ['visionagent_advanced_settings', JSON.stringify({ enableDebugLogs: true })],
    ]);
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    });

    recordPipelineTiming('REASON', 180.4);
    expect(readPipelineTimingLogs()).toHaveLength(1);
    expect(readPipelineTimingLogs()[0]).toMatchObject({
      stage: 'REASON',
      durationMs: 180,
    });
    expect(readPipelineTimingLogs()[0]).not.toHaveProperty('pageContent');

    values.set('visionagent_advanced_settings', JSON.stringify({ enableDebugLogs: false }));
    recordPipelineTiming('ACT', 50);
    expect(readPipelineTimingLogs()).toHaveLength(1);
  });
});

describe('Power-user settings sections', () => {
  it('offers compute profiles and local runtime preferences', () => {
    const html = renderSettings('performance');
    expect(html).toContain('Power Saver');
    expect(html).toContain('Balanced');
    expect(html).toContain('Max Accuracy');
    expect(html).toContain('Local model memory');
    expect(html).toContain('WebGPU / hardware acceleration');
    expect(html).toContain('Stream responses token-by-token');
    expect(html).toContain('Low-latency voice buffer');
  });

  it('shows editable shortcut references and the Chrome shortcut manager link', () => {
    const html = renderSettings('shortcuts');
    expect(html).toContain('Open / toggle side panel');
    expect(html).toContain('Emergency stop agent action');
    expect(html).toContain('chrome://extensions/shortcuts');
    expect(html).toContain('⌘ / Ctrl + K');
  });

  it('keeps runtime, backup, and destructive controls in Advanced', () => {
    const html = renderSettings('advanced');
    expect(html).toContain('Backend mode override');
    expect(html).toContain('Custom system prompt');
    expect(html).toContain('Export Settings');
    expect(html).toContain('Import Settings (.json)');
    expect(html).toContain('Wipe local history');
    expect(html).toContain('Reset all settings to default');
  });
});
