import { DEFAULT_PROVIDER_MODELS, STORAGE_KEYS } from './constants';
import {
  ActionPermissionLevel,
  AgentModeOption,
  AgentSettings,
  HighRiskConfirmations,
  PagePerceptionMode,
  ReasoningVisibility,
  SiteSpecificRules,
} from './types';

export const MIN_MAX_STEPS = 3;
export const MAX_MAX_STEPS = 25;
export const DEFAULT_MAX_STEPS = 10;

export const DEFAULT_HIGH_RISK_CONFIRMATIONS: HighRiskConfirmations = {
  formSubmissionsAndLogins: true,
  financialAndCheckout: true,
  crossDomainNavigation: false,
};

export const DEFAULT_SITE_RULES: SiteSpecificRules = {
  blockedDomains: [],
  allowedDomains: [],
};

export const DEFAULT_AGENT_SETTINGS: AgentSettings = {
  mode: 'Balanced',
  model: `${DEFAULT_PROVIDER_MODELS.gemini} (Backend default)`,
  actionPermissionLevel: 'smart_approval',
  confirmations: { ...DEFAULT_HIGH_RISK_CONFIRMATIONS },
  perceptionMode: 'hybrid_vision',
  visualHighlightOverlay: true,
  autoScrollBelowFold: true,
  maxStepsPerTask: DEFAULT_MAX_STEPS,
  reasoningVisibility: 'collapsed',
  voiceLiveInterruptions: true,
  siteRules: {
    blockedDomains: [],
    allowedDomains: [],
  },
  autoSelectTargetTab: true,
  confirmBeforeActions: false,
  takeScreenshotsDuringTask: true,
  verifyTaskCompletion: true,
  planningDepth: 'Standard',
  executionSpeed: 'Normal',
};

const VALID_PERMISSION_LEVELS: ReadonlySet<ActionPermissionLevel> = new Set([
  'ask_every',
  'smart_approval',
  'autonomous',
]);

const VALID_PERCEPTION_MODES: ReadonlySet<PagePerceptionMode> = new Set([
  'dom_only',
  'hybrid_vision',
]);

const VALID_REASONING_VISIBILITIES: ReadonlySet<ReasoningVisibility> = new Set([
  'collapsed',
  'expanded',
  'hidden',
]);

export function clampMaxSteps(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_MAX_STEPS;
  return Math.min(MAX_MAX_STEPS, Math.max(MIN_MAX_STEPS, Math.round(value)));
}

export function deriveAgentModeFromPermission(level: ActionPermissionLevel): AgentModeOption {
  switch (level) {
    case 'ask_every':
      return 'Careful';
    case 'autonomous':
      return 'Fast';
    case 'smart_approval':
    default:
      return 'Balanced';
  }
}

/**
 * Normalize a user-supplied domain or URL (e.g. "https://Mail.Google.com/mail" -> "mail.google.com").
 * Returns null if the input is empty or not a plausible domain name.
 */
export function normalizeDomainInput(raw: string): string | null {
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return null;

  let candidate = trimmed;
  if (/^https?:\/\//.test(candidate)) {
    try {
      candidate = new URL(candidate).hostname.toLowerCase();
    } catch {
      return null;
    }
  } else {
    candidate = candidate.split('/')[0].split('?')[0].split('#')[0].split(':')[0];
  }

  candidate = candidate.replace(/^\.+|\.+$/g, '');
  if (!candidate || !candidate.includes('.')) return null;
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(candidate)) {
    return null;
  }

  return candidate;
}

export function extractHostname(urlOrHost: string): string | null {
  const trimmed = (urlOrHost || '').trim().toLowerCase();
  if (!trimmed) return null;
  try {
    const parsed = trimmed.includes('://') ? new URL(trimmed) : new URL(`https://${trimmed}`);
    return parsed.hostname.toLowerCase() || null;
  } catch {
    return null;
  }
}

/**
 * Check if a URL or hostname matches any rule in `domains` via exact or subdomain match.
 */
export function matchesDomainRule(urlOrHost: string, domains: string[]): string | null {
  const host = extractHostname(urlOrHost);
  if (!host || !Array.isArray(domains) || domains.length === 0) return null;

  for (const rawDomain of domains) {
    const rule = normalizeDomainInput(rawDomain);
    if (!rule) continue;
    if (host === rule || host.endsWith(`.${rule}`)) {
      return rule;
    }
  }

  return null;
}

function sanitizeDomainList(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  const unique = new Set<string>();
  for (const entry of list) {
    if (typeof entry !== 'string') continue;
    const normalized = normalizeDomainInput(entry);
    if (normalized) unique.add(normalized);
  }
  return Array.from(unique);
}

/**
 * Merge partial or legacy AgentSettings records into a valid, complete AgentSettings object.
 */
export function mergeAgentSettings(raw: unknown): AgentSettings {
  if (!raw || typeof raw !== 'object') {
    return {
      ...DEFAULT_AGENT_SETTINGS,
      confirmations: { ...DEFAULT_HIGH_RISK_CONFIRMATIONS },
      siteRules: { blockedDomains: [], allowedDomains: [] },
    };
  }

  const obj = raw as Record<string, unknown>;

  let actionPermissionLevel: ActionPermissionLevel = DEFAULT_AGENT_SETTINGS.actionPermissionLevel;
  if (
    typeof obj.actionPermissionLevel === 'string' &&
    VALID_PERMISSION_LEVELS.has(obj.actionPermissionLevel as ActionPermissionLevel)
  ) {
    actionPermissionLevel = obj.actionPermissionLevel as ActionPermissionLevel;
  } else if (obj.confirmBeforeActions === true || obj.mode === 'Careful') {
    actionPermissionLevel = 'ask_every';
  } else if (obj.mode === 'Fast') {
    actionPermissionLevel = 'autonomous';
  }

  const rawConfirmations =
    obj.confirmations && typeof obj.confirmations === 'object'
      ? (obj.confirmations as Record<string, unknown>)
      : {};

  const confirmations: HighRiskConfirmations = {
    formSubmissionsAndLogins:
      typeof rawConfirmations.formSubmissionsAndLogins === 'boolean'
        ? rawConfirmations.formSubmissionsAndLogins
        : DEFAULT_HIGH_RISK_CONFIRMATIONS.formSubmissionsAndLogins,
    financialAndCheckout:
      typeof rawConfirmations.financialAndCheckout === 'boolean'
        ? rawConfirmations.financialAndCheckout
        : DEFAULT_HIGH_RISK_CONFIRMATIONS.financialAndCheckout,
    crossDomainNavigation:
      typeof rawConfirmations.crossDomainNavigation === 'boolean'
        ? rawConfirmations.crossDomainNavigation
        : DEFAULT_HIGH_RISK_CONFIRMATIONS.crossDomainNavigation,
  };

  let perceptionMode: PagePerceptionMode = DEFAULT_AGENT_SETTINGS.perceptionMode;
  if (
    typeof obj.perceptionMode === 'string' &&
    VALID_PERCEPTION_MODES.has(obj.perceptionMode as PagePerceptionMode)
  ) {
    perceptionMode = obj.perceptionMode as PagePerceptionMode;
  } else if (obj.takeScreenshotsDuringTask === false) {
    perceptionMode = 'dom_only';
  }

  const reasoningVisibility: ReasoningVisibility =
    typeof obj.reasoningVisibility === 'string' &&
    VALID_REASONING_VISIBILITIES.has(obj.reasoningVisibility as ReasoningVisibility)
      ? (obj.reasoningVisibility as ReasoningVisibility)
      : DEFAULT_AGENT_SETTINGS.reasoningVisibility;

  const rawSiteRules =
    obj.siteRules && typeof obj.siteRules === 'object'
      ? (obj.siteRules as Record<string, unknown>)
      : {};

  const blockedDomains = sanitizeDomainList(rawSiteRules.blockedDomains);
  const blockedSet = new Set(blockedDomains);
  const allowedDomains = sanitizeDomainList(rawSiteRules.allowedDomains).filter(
    (d) => !blockedSet.has(d)
  );

  const mode = deriveAgentModeFromPermission(actionPermissionLevel);

  return {
    mode,
    model: typeof obj.model === 'string' && obj.model.trim() ? obj.model : DEFAULT_AGENT_SETTINGS.model,
    actionPermissionLevel,
    confirmations,
    perceptionMode,
    visualHighlightOverlay:
      typeof obj.visualHighlightOverlay === 'boolean'
        ? obj.visualHighlightOverlay
        : DEFAULT_AGENT_SETTINGS.visualHighlightOverlay,
    autoScrollBelowFold:
      typeof obj.autoScrollBelowFold === 'boolean'
        ? obj.autoScrollBelowFold
        : DEFAULT_AGENT_SETTINGS.autoScrollBelowFold,
    maxStepsPerTask:
      typeof obj.maxStepsPerTask === 'number'
        ? clampMaxSteps(obj.maxStepsPerTask)
        : DEFAULT_AGENT_SETTINGS.maxStepsPerTask,
    reasoningVisibility,
    voiceLiveInterruptions:
      typeof obj.voiceLiveInterruptions === 'boolean'
        ? obj.voiceLiveInterruptions
        : DEFAULT_AGENT_SETTINGS.voiceLiveInterruptions,
    siteRules: {
      blockedDomains,
      allowedDomains,
    },
    autoSelectTargetTab:
      typeof obj.autoSelectTargetTab === 'boolean'
        ? obj.autoSelectTargetTab
        : DEFAULT_AGENT_SETTINGS.autoSelectTargetTab,
    confirmBeforeActions: actionPermissionLevel === 'ask_every',
    takeScreenshotsDuringTask: perceptionMode === 'hybrid_vision',
    verifyTaskCompletion:
      typeof obj.verifyTaskCompletion === 'boolean'
        ? obj.verifyTaskCompletion
        : DEFAULT_AGENT_SETTINGS.verifyTaskCompletion,
    planningDepth:
      typeof obj.planningDepth === 'string'
        ? obj.planningDepth
        : DEFAULT_AGENT_SETTINGS.planningDepth,
    executionSpeed:
      typeof obj.executionSpeed === 'string'
        ? obj.executionSpeed
        : DEFAULT_AGENT_SETTINGS.executionSpeed,
  };
}

export function readAgentSettings(): AgentSettings {
  if (typeof localStorage === 'undefined') {
    return mergeAgentSettings(null);
  }
  try {
    const saved = localStorage.getItem(STORAGE_KEYS.AGENT_SETTINGS);
    if (!saved) return mergeAgentSettings(null);
    return mergeAgentSettings(JSON.parse(saved));
  } catch {
    return mergeAgentSettings(null);
  }
}

export async function readStoredAgentSettingsIfSet(): Promise<AgentSettings | null> {
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    try {
      const getRes = chrome.storage.local.get([STORAGE_KEYS.AGENT_SETTINGS]);
      if (getRes && typeof (getRes as unknown as Promise<unknown>).then === 'function') {
        const result = (await getRes) as Record<string, unknown> | undefined;
        if (result && result[STORAGE_KEYS.AGENT_SETTINGS]) {
          return mergeAgentSettings(result[STORAGE_KEYS.AGENT_SETTINGS]);
        }
      } else {
        const result = await new Promise<Record<string, unknown>>((resolve) => {
          chrome.storage.local.get([STORAGE_KEYS.AGENT_SETTINGS], (items) => {
            if (chrome.runtime?.lastError) {
              resolve({});
            } else {
              resolve((items || {}) as Record<string, unknown>);
            }
          });
        });
        if (result && result[STORAGE_KEYS.AGENT_SETTINGS]) {
          return mergeAgentSettings(result[STORAGE_KEYS.AGENT_SETTINGS]);
        }
      }
    } catch {
      // Ignore storage read error
    }
  }
  if (typeof localStorage !== 'undefined') {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.AGENT_SETTINGS);
      if (saved) return mergeAgentSettings(JSON.parse(saved));
    } catch {
      // Ignore storage read error
    }
  }
  return null;
}

export async function readStoredAgentSettings(): Promise<AgentSettings> {
  return (await readStoredAgentSettingsIfSet()) || readAgentSettings();
}

export function persistAgentSettings(settings: AgentSettings): boolean {
  const normalized = mergeAgentSettings(settings);
  let saved = false;

  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(STORAGE_KEYS.AGENT_SETTINGS, JSON.stringify(normalized));
      saved = true;
    } catch (error) {
      console.error('Could not save agent settings to localStorage.', error);
    }
  }

  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    try {
      chrome.storage.local.set({ [STORAGE_KEYS.AGENT_SETTINGS]: normalized });
      saved = true;
    } catch (error) {
      console.error('Could not save agent settings to chrome.storage.local.', error);
    }
  }

  return saved;
}
