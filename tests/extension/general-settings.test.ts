import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_GENERAL_SETTINGS,
  languageLabelToVoiceLanguage,
  normalizeGeneralSettings,
  persistGeneralSettings,
  readGeneralSettings,
  voiceLanguageToLanguageLabel,
} from '../../extension/shared/general-settings';
import { DEFAULT_VOICE_AGENT_SETTINGS } from '../../extension/shared/voice-agent-settings';
import { SettingsView } from '../../extension/sidepanel/src/components/SettingsView';
import { ChatCenter } from '../../extension/sidepanel/src/components/ChatCenter';
import { speakAgentResponse } from '../../extension/sidepanel/src/voice-agent';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('general settings helpers and persistence', () => {
  it('returns sensible defaults and normalizes legacy startup/language values', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {},
    });
    expect(readGeneralSettings()).toEqual(DEFAULT_GENERAL_SETTINGS);

    const migrated = normalizeGeneralSettings({
      language: 'English',
      startup: 'Open last session',
      theme: 'system',
    });
    expect(migrated.language).toBe('English (US)');
    expect(migrated.startup).toBe('Resume last session');
    expect(migrated.theme).toBe('system');
    expect(migrated.defaultInteractionMode).toBe('chat');
    expect(migrated.autoAttachActiveTab).toBe(true);
    expect(migrated.agentVoice).toBe('Nova');
    expect(migrated.autoReadChatResponses).toBe(false);
    expect(migrated.responseStyle).toBe('Balanced');
  });

  it('persists and reads back all new General settings fields', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, val: string) => store.set(key, val),
    });

    const updated = {
      ...DEFAULT_GENERAL_SETTINGS,
      theme: 'system' as const,
      language: 'French',
      startup: 'Open directly in Voice Live mode',
      defaultInteractionMode: 'voice' as const,
      autoAttachActiveTab: false,
      agentVoice: 'Lyra' as const,
      autoReadChatResponses: true,
      responseStyle: 'Concise' as const,
      userName: 'Aditi Sharma',
    };

    expect(persistGeneralSettings(updated)).toBe(true);
    expect(readGeneralSettings()).toEqual(updated);
  });

  it('maps between UI language labels and Voice Live language codes', () => {
    expect(languageLabelToVoiceLanguage('English (US)')).toBe('en-US');
    expect(languageLabelToVoiceLanguage('Hindi')).toBe('hi-IN');
    expect(languageLabelToVoiceLanguage('Device language')).toBe('device');
    expect(voiceLanguageToLanguageLabel('es-ES')).toBe('Spanish');
    expect(voiceLanguageToLanguageLabel('device')).toBe('Device language');
  });

  it('applies voice persona pitch and rate when speaking responses', () => {
    class MockUtterance {
      lang = '';
      rate = 1;
      pitch = 1;
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(readonly text: string) {}
    }
    const utterances: MockUtterance[] = [];
    vi.stubGlobal('window', {
      navigator: { language: 'en-US' },
      speechSynthesis: {
        cancel: vi.fn(),
        speak: vi.fn((u: MockUtterance) => utterances.push(u)),
      },
    });
    vi.stubGlobal('SpeechSynthesisUtterance', MockUtterance);

    const onEnd = vi.fn();
    expect(
      speakAgentResponse('Previewing Orion voice', 'en-US', { voice: 'Orion', onEnd })
    ).toBe(true);
    expect(utterances[0].rate).toBe(0.96);
    expect(utterances[0].pitch).toBe(0.9);
    utterances[0].onend?.();
    expect(onEnd).toHaveBeenCalledOnce();
  });
});

describe('Settings → General focused single-column layout', () => {
  it('renders General as a single content column without the right summary column and includes all new controls', () => {
    vi.stubGlobal('localStorage', {
      getItem: (key: string) =>
        key === 'visionagent_general_settings'
          ? JSON.stringify({ ...DEFAULT_GENERAL_SETTINGS, theme: 'system' })
          : null,
      setItem: () => {},
    });

    const html = renderToStaticMarkup(
      React.createElement(SettingsView, {
        initialCategory: 'general',
        voiceAgentSettings: DEFAULT_VOICE_AGENT_SETTINGS,
        onVoiceAgentSettingsChange: () => {},
      })
    );

    // Focused single column (no right settings-summary column on General)
    expect(html).not.toContain('settings-summary');
    expect(html).not.toContain('Danger Zone');
    expect(html).not.toContain('Reset all settings');

    // Profile banner moved to top of General center column
    expect(html).toContain('VisionAgent User');

    // Appearance uses #3B82F6 selection border instead of gold/amber
    expect(html).toContain('border-[#3B82F6]');
    expect(html).not.toContain('border-gold/60');

    // Language clarifies Voice Live usage
    expect(html).toContain('Controls UI display and default Voice Live language.');
    expect(html).toContain('Used for voice recognition and responses');

    // Startup & new General controls
    expect(html).toContain('Resume last session');
    expect(html).toContain('Default Interaction Mode');
    expect(html).toContain('Voice Live');
    expect(html).toContain('Auto-attach active tab');
    expect(html).toContain('Automatically share active tab context when opening VisionAgent.');
    expect(html).toContain('Voice &amp; Audio Output');
    expect(html).toContain('Agent Voice');
    expect(html).toContain('Preview');
    expect(html).toContain('Auto-read responses in Chat');
    expect(html).toContain('Response Style');
    expect(html).toContain('Balanced');
    expect(html).toContain('Concise');
    expect(html).toContain('Detailed');
  });

  it('places Danger Zone (Reset all settings) at the bottom of the Advanced tab', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {},
    });

    const html = renderToStaticMarkup(
      React.createElement(SettingsView, {
        initialCategory: 'advanced',
        voiceAgentSettings: DEFAULT_VOICE_AGENT_SETTINGS,
        onVoiceAgentSettingsChange: () => {},
      })
    );

    expect(html).toContain('settings-summary');
    expect(html).toContain('Danger Zone');
    expect(html).toContain('Reset all settings');
  });

  it('shows blank-slate prompt state in ChatCenter when autoAttachActiveTab is disabled', () => {
    const html = renderToStaticMarkup(
      React.createElement(ChatCenter, {
        chatTitle: 'New Chat',
        onRenameTitle: () => {},
        status: 'Ready',
        messages: [],
        onSendMessage: () => {},
        onResetChat: () => {},
        onSwitchToVoice: () => {},
        onOpenLeftDrawer: () => {},
        onOpenInspector: () => {},
        targetTabs: [{ id: 1, title: 'GitHub', url: 'https://github.com' }],
        selectedTabId: 1,
        autoAttachActiveTab: false,
      })
    );

    expect(html).toContain('How can I help today?');
    expect(html).toContain('No tab attached');
    expect(html).not.toContain('How can I help with github.com?');
  });
});
