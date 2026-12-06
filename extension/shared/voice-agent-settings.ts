import { VoiceAgentLanguage, VoiceAgentSettings } from './types';

const STORAGE_KEY = 'visionagent_voice_agent_settings';

export const DEFAULT_VOICE_AGENT_SETTINGS: VoiceAgentSettings = {
  enabled: true,
  speakReplies: true,
  language: 'device',
};

const supportedLanguages: VoiceAgentLanguage[] = [
  'device',
  'en-US',
  'en-GB',
  'es-ES',
  'fr-FR',
  'de-DE',
  'hi-IN',
];

export function isVoiceAgentLanguage(value: string): value is VoiceAgentLanguage {
  return supportedLanguages.some((language) => language === value);
}

export function readVoiceAgentSettings(): VoiceAgentSettings {
  if (typeof localStorage === 'undefined') return { ...DEFAULT_VOICE_AGENT_SETTINGS };

  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (!saved) return { ...DEFAULT_VOICE_AGENT_SETTINGS };

    const parsed: unknown = JSON.parse(saved);
    if (!parsed || typeof parsed !== 'object') {
      return { ...DEFAULT_VOICE_AGENT_SETTINGS };
    }

    const settings = parsed as Record<string, unknown>;
    const language =
      typeof settings.language === 'string' && isVoiceAgentLanguage(settings.language)
        ? settings.language
        : DEFAULT_VOICE_AGENT_SETTINGS.language;
    return {
      enabled:
        typeof settings.enabled === 'boolean'
          ? settings.enabled
          : DEFAULT_VOICE_AGENT_SETTINGS.enabled,
      speakReplies:
        typeof settings.speakReplies === 'boolean'
          ? settings.speakReplies
          : DEFAULT_VOICE_AGENT_SETTINGS.speakReplies,
      language,
    };
  } catch {
    return { ...DEFAULT_VOICE_AGENT_SETTINGS };
  }
}

export function persistVoiceAgentSettings(settings: VoiceAgentSettings): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    return true;
  } catch (error) {
    console.error('Could not save voice agent settings.', error);
    return false;
  }
}
