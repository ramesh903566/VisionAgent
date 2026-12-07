import { STORAGE_KEYS } from './constants';
import type {
  AgentVoiceOption,
  DefaultInteractionMode,
  ResponseStyleOption,
  StartupBehavior,
  ThemeMode,
  UserSettings,
  VoiceAgentLanguage,
} from './types';

export interface GeneralLanguageOption {
  label: string;
  voiceLanguage: VoiceAgentLanguage;
}

export const GENERAL_LANGUAGE_OPTIONS: GeneralLanguageOption[] = [
  { label: 'English (US)', voiceLanguage: 'en-US' },
  { label: 'English (UK)', voiceLanguage: 'en-GB' },
  { label: 'Spanish', voiceLanguage: 'es-ES' },
  { label: 'French', voiceLanguage: 'fr-FR' },
  { label: 'German', voiceLanguage: 'de-DE' },
  { label: 'Hindi', voiceLanguage: 'hi-IN' },
  { label: 'Device language', voiceLanguage: 'device' },
];

export const STARTUP_BEHAVIOR_OPTIONS: StartupBehavior[] = [
  'Start fresh new chat',
  'Resume last session',
  'Open directly in Voice Live mode',
];

export interface AgentVoiceProfile {
  id: AgentVoiceOption;
  label: string;
  description: string;
  rate: number;
  pitch: number;
  previewText: string;
}

export const AGENT_VOICE_OPTIONS: AgentVoiceProfile[] = [
  {
    id: 'Nova',
    label: 'Nova',
    description: 'Warm & balanced',
    rate: 1.0,
    pitch: 1.04,
    previewText: "Hi, I'm Nova. Ready to help you browse and automate safely.",
  },
  {
    id: 'Orion',
    label: 'Orion',
    description: 'Calm & grounded',
    rate: 0.96,
    pitch: 0.9,
    previewText: "Hello, I'm Orion. Let's tackle your next browser task together.",
  },
  {
    id: 'Lyra',
    label: 'Lyra',
    description: 'Bright & crisp',
    rate: 1.04,
    pitch: 1.12,
    previewText: "Hey there, I'm Lyra. Tell me what you'd like to get done on this tab.",
  },
];

export interface ResponseStyleProfile {
  id: ResponseStyleOption;
  label: string;
  summary: string;
}

export const RESPONSE_STYLE_OPTIONS: ResponseStyleProfile[] = [
  {
    id: 'Balanced',
    label: 'Balanced',
    summary: 'Clear answers with essential page context.',
  },
  {
    id: 'Concise',
    label: 'Concise',
    summary: 'Quick bullet summaries ideal for a narrow side panel.',
  },
  {
    id: 'Detailed',
    label: 'Detailed',
    summary: 'Deep step-by-step explanations and full reasoning.',
  },
];

export const DEFAULT_GENERAL_SETTINGS: UserSettings = {
  theme: 'dark',
  language: 'English (US)',
  startup: 'Resume last session',
  defaultInteractionMode: 'chat',
  autoAttachActiveTab: true,
  agentVoice: 'Nova',
  autoReadChatResponses: false,
  responseStyle: 'Balanced',
  showWelcomeScreen: true,
  enableSounds: true,
  showNotifications: true,
  agentMode: 'Balanced',
  screenshotQuality: 'High (1920x1080)',
  localStorageUsed: 'Local cache',
  defaultBrowser: 'Google Chrome',
  keepDataOnDevice: true,
  autoDetectPII: true,
  userName: 'VisionAgent User',
  userEmail: '',
};

export function normalizeStartupBehavior(value: unknown): StartupBehavior {
  if (value === 'Start fresh new chat') return 'Start fresh new chat';
  if (value === 'Open directly in Voice Live mode') return 'Open directly in Voice Live mode';
  if (value === 'Resume last session' || value === 'Open last session') {
    return 'Resume last session';
  }
  return DEFAULT_GENERAL_SETTINGS.startup as StartupBehavior;
}

export function normalizeLanguageLabel(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_GENERAL_SETTINGS.language;
  if (value === 'English') return 'English (US)';
  const matched = GENERAL_LANGUAGE_OPTIONS.find(
    (opt) => opt.label === value || opt.voiceLanguage === value
  );
  return matched ? matched.label : DEFAULT_GENERAL_SETTINGS.language;
}

export function languageLabelToVoiceLanguage(label: string): VoiceAgentLanguage {
  if (label === 'English') return 'en-US';
  const matched = GENERAL_LANGUAGE_OPTIONS.find((opt) => opt.label === label);
  return matched ? matched.voiceLanguage : 'en-US';
}

export function voiceLanguageToLanguageLabel(voiceLang: VoiceAgentLanguage): string {
  const matched = GENERAL_LANGUAGE_OPTIONS.find((opt) => opt.voiceLanguage === voiceLang);
  return matched ? matched.label : DEFAULT_GENERAL_SETTINGS.language;
}

export function normalizeDefaultInteractionMode(value: unknown): DefaultInteractionMode {
  return value === 'voice' ? 'voice' : 'chat';
}

export function normalizeAgentVoice(value: unknown): AgentVoiceOption {
  if (value === 'Orion' || value === 'Lyra' || value === 'Nova') return value;
  return 'Nova';
}

export function normalizeResponseStyle(value: unknown): ResponseStyleOption {
  if (value === 'Concise' || value === 'Detailed' || value === 'Balanced') return value;
  return 'Balanced';
}

function normalizeThemeMode(value: unknown): ThemeMode {
  if (value === 'light' || value === 'dark' || value === 'system') return value;
  return DEFAULT_GENERAL_SETTINGS.theme;
}

export function normalizeGeneralSettings(raw: unknown): UserSettings {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_GENERAL_SETTINGS };
  }
  const obj = raw as Record<string, unknown>;
  return {
    ...DEFAULT_GENERAL_SETTINGS,
    theme: normalizeThemeMode(obj.theme),
    language: normalizeLanguageLabel(obj.language),
    startup: normalizeStartupBehavior(obj.startup),
    defaultInteractionMode: normalizeDefaultInteractionMode(obj.defaultInteractionMode),
    autoAttachActiveTab:
      typeof obj.autoAttachActiveTab === 'boolean'
        ? obj.autoAttachActiveTab
        : DEFAULT_GENERAL_SETTINGS.autoAttachActiveTab,
    agentVoice: normalizeAgentVoice(obj.agentVoice),
    autoReadChatResponses:
      typeof obj.autoReadChatResponses === 'boolean'
        ? obj.autoReadChatResponses
        : DEFAULT_GENERAL_SETTINGS.autoReadChatResponses,
    responseStyle: normalizeResponseStyle(obj.responseStyle),
    showWelcomeScreen:
      typeof obj.showWelcomeScreen === 'boolean'
        ? obj.showWelcomeScreen
        : DEFAULT_GENERAL_SETTINGS.showWelcomeScreen,
    enableSounds:
      typeof obj.enableSounds === 'boolean'
        ? obj.enableSounds
        : DEFAULT_GENERAL_SETTINGS.enableSounds,
    showNotifications:
      typeof obj.showNotifications === 'boolean'
        ? obj.showNotifications
        : DEFAULT_GENERAL_SETTINGS.showNotifications,
    agentMode:
      obj.agentMode === 'Fast' || obj.agentMode === 'Thorough' || obj.agentMode === 'Balanced'
        ? obj.agentMode
        : DEFAULT_GENERAL_SETTINGS.agentMode,
    screenshotQuality:
      typeof obj.screenshotQuality === 'string' && obj.screenshotQuality.trim()
        ? obj.screenshotQuality
        : DEFAULT_GENERAL_SETTINGS.screenshotQuality,
    localStorageUsed:
      typeof obj.localStorageUsed === 'string' && obj.localStorageUsed.trim()
        ? obj.localStorageUsed
        : DEFAULT_GENERAL_SETTINGS.localStorageUsed,
    defaultBrowser:
      typeof obj.defaultBrowser === 'string' && obj.defaultBrowser.trim()
        ? obj.defaultBrowser
        : DEFAULT_GENERAL_SETTINGS.defaultBrowser,
    keepDataOnDevice:
      typeof obj.keepDataOnDevice === 'boolean'
        ? obj.keepDataOnDevice
        : DEFAULT_GENERAL_SETTINGS.keepDataOnDevice,
    autoDetectPII:
      typeof obj.autoDetectPII === 'boolean'
        ? obj.autoDetectPII
        : DEFAULT_GENERAL_SETTINGS.autoDetectPII,
    userName:
      typeof obj.userName === 'string' && obj.userName.trim()
        ? obj.userName
        : DEFAULT_GENERAL_SETTINGS.userName,
    userEmail: typeof obj.userEmail === 'string' ? obj.userEmail : DEFAULT_GENERAL_SETTINGS.userEmail,
  };
}

export function readGeneralSettings(): UserSettings {
  if (typeof localStorage === 'undefined') {
    return { ...DEFAULT_GENERAL_SETTINGS };
  }
  try {
    const saved = localStorage.getItem(STORAGE_KEYS.GENERAL_SETTINGS);
    if (!saved) return { ...DEFAULT_GENERAL_SETTINGS };
    return normalizeGeneralSettings(JSON.parse(saved));
  } catch {
    return { ...DEFAULT_GENERAL_SETTINGS };
  }
}

export function persistGeneralSettings(settings: UserSettings): boolean {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEYS.GENERAL_SETTINGS, JSON.stringify(settings));
    }
    return true;
  } catch (error) {
    console.error('Could not save general settings.', error);
    return false;
  }
}
