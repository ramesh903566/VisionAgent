import { STORAGE_KEYS } from './constants';

export type ComputeProfile = 'power_saver' | 'balanced' | 'max_accuracy';
export type RuntimeMode = 'live_backend' | 'rule_engine' | 'mock_mode';
export type ModelUnloadDelay = '5' | '15' | 'never';

export interface PowerUserSettings {
  computeProfile: ComputeProfile;
  modelUnloadDelay: ModelUnloadDelay;
  hardwareAcceleration: boolean;
  streamResponses: boolean;
  lowLatencyVoice: boolean;
  showResourceStrip: boolean;
  customSystemPrompt: string;
  shortcuts: {
    toggleSidePanel: string;
    toggleVoiceLive: string;
    pushToTalk: string;
    quickCapture: string;
  };
}

export const DEFAULT_POWER_USER_SETTINGS: PowerUserSettings = {
  computeProfile: 'balanced',
  modelUnloadDelay: '5',
  hardwareAcceleration: true,
  streamResponses: true,
  lowLatencyVoice: false,
  showResourceStrip: false,
  customSystemPrompt: '',
  shortcuts: {
    toggleSidePanel: 'Ctrl+Shift+V',
    toggleVoiceLive: 'Ctrl+Shift+L',
    pushToTalk: 'Space',
    quickCapture: 'Ctrl+Shift+S',
  },
};

const VALID_PROFILES: ReadonlySet<ComputeProfile> = new Set([
  'power_saver',
  'balanced',
  'max_accuracy',
]);

export function normalizePowerUserSettings(raw: unknown): PowerUserSettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_POWER_USER_SETTINGS };
  const value = raw as Record<string, unknown>;
  const rawShortcuts =
    value.shortcuts && typeof value.shortcuts === 'object'
      ? (value.shortcuts as Record<string, unknown>)
      : {};

  const shortcutValue = (key: keyof PowerUserSettings['shortcuts']) => {
    const shortcut = rawShortcuts[key];
    return typeof shortcut === 'string' && shortcut.trim()
      ? shortcut.trim().slice(0, 40)
      : DEFAULT_POWER_USER_SETTINGS.shortcuts[key];
  };

  return {
    computeProfile:
      typeof value.computeProfile === 'string' &&
      VALID_PROFILES.has(value.computeProfile as ComputeProfile)
        ? (value.computeProfile as ComputeProfile)
        : DEFAULT_POWER_USER_SETTINGS.computeProfile,
    modelUnloadDelay:
      value.modelUnloadDelay === '15' || value.modelUnloadDelay === 'never'
        ? value.modelUnloadDelay
        : DEFAULT_POWER_USER_SETTINGS.modelUnloadDelay,
    hardwareAcceleration:
      typeof value.hardwareAcceleration === 'boolean'
        ? value.hardwareAcceleration
        : DEFAULT_POWER_USER_SETTINGS.hardwareAcceleration,
    streamResponses:
      typeof value.streamResponses === 'boolean'
        ? value.streamResponses
        : DEFAULT_POWER_USER_SETTINGS.streamResponses,
    lowLatencyVoice:
      typeof value.lowLatencyVoice === 'boolean'
        ? value.lowLatencyVoice
        : DEFAULT_POWER_USER_SETTINGS.lowLatencyVoice,
    showResourceStrip:
      typeof value.showResourceStrip === 'boolean'
        ? value.showResourceStrip
        : DEFAULT_POWER_USER_SETTINGS.showResourceStrip,
    customSystemPrompt:
      typeof value.customSystemPrompt === 'string'
        ? value.customSystemPrompt.slice(0, 4000)
        : DEFAULT_POWER_USER_SETTINGS.customSystemPrompt,
    shortcuts: {
      toggleSidePanel: shortcutValue('toggleSidePanel'),
      toggleVoiceLive: shortcutValue('toggleVoiceLive'),
      pushToTalk: shortcutValue('pushToTalk'),
      quickCapture: shortcutValue('quickCapture'),
    },
  };
}

export function readPowerUserSettings(): PowerUserSettings {
  try {
    const saved =
      typeof localStorage === 'undefined'
        ? null
        : localStorage.getItem(STORAGE_KEYS.POWER_USER_SETTINGS);
    return saved ? normalizePowerUserSettings(JSON.parse(saved)) : { ...DEFAULT_POWER_USER_SETTINGS };
  } catch {
    return { ...DEFAULT_POWER_USER_SETTINGS };
  }
}

export function persistPowerUserSettings(settings: PowerUserSettings): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    localStorage.setItem(
      STORAGE_KEYS.POWER_USER_SETTINGS,
      JSON.stringify(normalizePowerUserSettings(settings))
    );
    return true;
  } catch (error) {
    console.error('Could not save power-user settings.', error);
    return false;
  }
}

export function readRuntimeMode(): RuntimeMode {
  try {
    const value =
      typeof localStorage === 'undefined'
        ? null
        : localStorage.getItem(STORAGE_KEYS.RUNTIME_MODE);
    return value === 'mock_mode' || value === 'rule_engine' ? value : 'live_backend';
  } catch {
    return 'live_backend';
  }
}

export function persistRuntimeMode(mode: RuntimeMode): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    localStorage.setItem(STORAGE_KEYS.RUNTIME_MODE, mode);
    return true;
  } catch (error) {
    console.error('Could not save runtime mode.', error);
    return false;
  }
}
