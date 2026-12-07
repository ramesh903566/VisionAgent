import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createVoiceRecognition,
  getFinalTranscript,
  getVoiceTranscript,
  speakAgentResponse,
  VoiceRecognitionEvent,
  VoiceRecognitionLike,
} from '../../extension/sidepanel/src/voice-agent';
import {
  DEFAULT_VOICE_AGENT_SETTINGS,
  persistVoiceAgentSettings,
  readVoiceAgentSettings,
} from '../../extension/shared/voice-agent-settings';
import { VoiceAgentSettings } from '../../extension/shared/types';

class MockRecognition implements VoiceRecognitionLike {
  continuous = true;
  interimResults = true;
  lang = '';
  onresult: VoiceRecognitionLike['onresult'] = null;
  onerror: VoiceRecognitionLike['onerror'] = null;
  onend: VoiceRecognitionLike['onend'] = null;

  start() {}
  stop() {}
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('voice agent speech helpers', () => {
  it('uses the browser speech recognition API and configures a single final result', () => {
    vi.stubGlobal(
      'window',
      {
        SpeechRecognition: MockRecognition,
        navigator: { language: 'en-GB' },
      }
    );

    const recognition = createVoiceRecognition();

    expect(recognition).toBeInstanceOf(MockRecognition);
    expect(recognition).toMatchObject({
      continuous: false,
      interimResults: false,
      lang: 'en-GB',
    });
    expect(createVoiceRecognition('fr-FR')?.lang).toBe('fr-FR');
    expect(
      createVoiceRecognition('en-US', { interimResults: true, continuous: true })
    ).toMatchObject({
      continuous: true,
      interimResults: true,
      lang: 'en-US',
    });
  });

  it('extracts interim and final transcripts via getVoiceTranscript', () => {
    const interimEvent = {
      results: [
        Object.assign([{ transcript: 'Find Tokyo' }], { isFinal: false }),
      ],
    } as VoiceRecognitionEvent;

    expect(getVoiceTranscript(interimEvent)).toEqual({
      transcript: 'Find Tokyo',
      isFinal: false,
    });

    const finalEvent = {
      results: [
        Object.assign([{ transcript: 'Find Tokyo' }], { isFinal: true }),
        Object.assign([{ transcript: 'flights' }], { isFinal: true }),
      ],
    } as VoiceRecognitionEvent;

    expect(getVoiceTranscript(finalEvent)).toEqual({
      transcript: 'Find Tokyo flights',
      isFinal: true,
    });
  });

  it('returns only final transcript segments', () => {
    const event = {
      results: [
        Object.assign([{ transcript: 'click the' }], { isFinal: false }),
        Object.assign([{ transcript: 'Save button' }], { isFinal: true }),
      ],
    } as VoiceRecognitionEvent;

    expect(getFinalTranscript(event)).toBe('Save button');
  });

  it('joins final segments and reports unsupported browsers without starting recognition', () => {
    vi.stubGlobal('window', {
      SpeechRecognition: undefined,
      webkitSpeechRecognition: undefined,
      navigator: { language: 'en-US' },
    });

    const event = {
      results: [
        Object.assign([{ transcript: 'open settings' }], { isFinal: true }),
        Object.assign([{ transcript: 'and turn on dark mode' }], { isFinal: true }),
      ],
    } as VoiceRecognitionEvent;

    expect(getFinalTranscript(event)).toBe('open settings and turn on dark mode');
    expect(createVoiceRecognition()).toBeNull();
  });

  it('speaks replies using the selected language and resumes after playback', () => {
    class MockUtterance {
      lang = '';
      onend: (() => void) | null = null;
      onerror: (() => void) | null = null;

      constructor(readonly text: string) {}
    }

    const utterances: MockUtterance[] = [];
    const speechSynthesis = {
      cancel: vi.fn(),
      speak: vi.fn((utterance: MockUtterance) => utterances.push(utterance)),
    };
    vi.stubGlobal('window', {
      navigator: { language: 'en-US' },
      speechSynthesis,
    });
    vi.stubGlobal('SpeechSynthesisUtterance', MockUtterance);

    const onEnd = vi.fn();
    expect(speakAgentResponse('Task complete.', 'fr-FR', onEnd)).toBe(true);
    expect(speechSynthesis.cancel).toHaveBeenCalledOnce();
    expect(utterances[0]).toMatchObject({ text: 'Task complete.', lang: 'fr-FR' });
    utterances[0].onend?.();
    expect(onEnd).toHaveBeenCalledOnce();
  });
});

describe('voice agent settings', () => {
  it('uses defaults when no saved settings exist', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {},
    });

    expect(readVoiceAgentSettings()).toEqual(DEFAULT_VOICE_AGENT_SETTINGS);
  });

  it('persists user choices and fills missing values from defaults', () => {
    const values = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    });

    const settings: VoiceAgentSettings = {
      enabled: false,
      speakReplies: false,
      language: 'fr-FR',
    };
    expect(persistVoiceAgentSettings(settings)).toBe(true);
    expect(readVoiceAgentSettings()).toEqual(settings);

    values.set('visionagent_voice_agent_settings', JSON.stringify({ enabled: false }));
    expect(readVoiceAgentSettings()).toEqual({
      ...DEFAULT_VOICE_AGENT_SETTINGS,
      enabled: false,
    });
  });
});

describe('chat mode and voice mode separation', () => {
  it('keeps ChatCenter dedicated to chat and routes Aura Voice UI into VoiceAgentView', () => {
    const chatSrc = readFileSync(
      resolve(__dirname, '../../extension/sidepanel/src/components/ChatCenter.tsx'),
      'utf-8'
    );
    const voiceSrc = readFileSync(
      resolve(__dirname, '../../extension/sidepanel/src/components/VoiceAgentView.tsx'),
      'utf-8'
    );
    const appSrc = readFileSync(
      resolve(__dirname, '../../extension/sidepanel/src/App.tsx'),
      'utf-8'
    );

    const sidebarSrc = readFileSync(
      resolve(__dirname, '../../extension/sidepanel/src/components/Sidebar.tsx'),
      'utf-8'
    );
    const rightPanelSrc = readFileSync(
      resolve(__dirname, '../../extension/sidepanel/src/components/RightPanel.tsx'),
      'utf-8'
    );

    expect(chatSrc).toContain('onSwitchToVoice');
    expect(chatSrc).toContain('expandedSteps');
    expect(chatSrc).not.toContain('createVoiceRecognition');
    expect(chatSrc).not.toContain('speakAgentResponse');

    expect(voiceSrc).toContain('onSwitchToChat');
    expect(voiceSrc).toContain('activeStepPill');
    expect(voiceSrc).toContain('w-64 h-64 sm:w-72 sm:h-72');
    expect(voiceSrc).not.toContain('<span>Stop</span>');
    expect(voiceSrc).toContain('stopBargeInMonitor');
    expect(voiceSrc).toContain('activeLlm');
    expect(voiceSrc).toContain('createVoiceRecognition');
    expect(voiceSrc).toContain('speakAgentResponse');

    expect(sidebarSrc).toContain('New Session');
    expect(sidebarSrc).toContain('app-drawer-left');
    expect(rightPanelSrc).toContain('Agent Inspector');
    expect(rightPanelSrc).not.toContain('Quick Actions');

    const settingsSrc = readFileSync(
      resolve(__dirname, '../../extension/sidepanel/src/components/SettingsView.tsx'),
      'utf-8'
    );
    expect(settingsSrc).toContain('applyActingLlmSelection');

    expect(appSrc).toContain("workspaceMode === 'voice'");
    expect(appSrc).toContain('leftDrawerOpen');
    expect(appSrc).toContain('rightDrawerOpen');
    expect(appSrc).toContain('<VoiceAgentView');
    expect(appSrc).toContain('<ChatCenter');
  });
});
