/**
 * VisionAgent — Privacy & Security Settings, Site Exclusions, & Redaction Audit Helpers
 *
 * Centralizes defaults, safe migration/normalization, sensitive-category / excluded-domain
 * enforcement, and lightweight non-sensitive redaction audit logging.
 */

import { STORAGE_KEYS } from './constants';
import type {
  PrivacySecuritySettings,
  ProcessingBoundaryMode,
  RedactionAuditEntry,
  RetentionMode,
  VisualMaskingMode,
  VoiceListeningMode,
} from './types';

export const PRIVACY_SETTINGS_UPDATED_EVENT = 'visionagent:privacy-settings-changed';
export const REDACTION_AUDIT_UPDATED_EVENT = 'visionagent:redaction-audit-updated';

const MAX_AUDIT_ENTRIES = 200;

export const DEFAULT_PRIVACY_SECURITY_SETTINGS: PrivacySecuritySettings = {
  autoDetectPII: true,
  processScreenshotsLocally: true,
  sendOnlyRedactedToAI: true,
  sensitiveTypes: {
    pii: true,
    financial: true,
    contact: true,
    credentials: true,
    governmentIds: true,
    imagesFaces: true,
  },
  entityFilters: {
    passwordsAuthTokens: true,
    creditCardsFinancial: true,
    emailPhone: true,
    governmentIds: true,
    apiKeysSecrets: true,
  },
  visualMaskingMode: 'blur_and_redact',
  processingMode: 'local_only',
  retentionMode: 'ephemeral',
  autoPauseCategories: {
    bankingFinancial: true,
    incognitoPrivate: true,
    healthcareMedical: false,
  },
  excludedDomains: [],
  voicePrivacy: {
    listeningMode: 'push_to_talk',
    localSpeechToText: true,
  },
  requireConfirmation: true,
  blockHarmfulActions: true,
  sandboxInteractions: true,
};

const BANKING_DOMAIN_PATTERNS: RegExp[] = [
  /(?:^|\.)(?:chase|bankofamerica|wellsfargo|citibank|citi|capitalone|usbank|pnc|td|hsbc|barclays|lloyds|natwest|santander|bnpparibas|deutsche-bank)\./i,
  /(?:^|\.)(?:hdfcbank|icicibank|onlinesbi|sbi\.co\.in|axisbank|kotak|yesbank|indusind|idfcfirstbank|federalbank)\./i,
  /(?:^|\.)(?:paypal|stripe|wise|revolut|venmo|cash\.app|robinhood|coinbase|kraken|binance|fidelity|schwab|vanguard|etrade|zerodha|groww|razorpay|paytm)\./i,
  /(?:^|\.)(?:netbanking|onlinebanking|ibank|ibanking|ebanking)\./i,
];

const HEALTHCARE_DOMAIN_PATTERNS: RegExp[] = [
  /(?:^|\.)(?:mychart|epic|cerner|athenahealth|teladoc|amwell|zocdoc|practo|1mg|pharmeasy|apollo247|medicare|medicaid|uhc|unitedhealthcare|aetna|cigna|humana|anthem|kaiserpermanente|kp\.org|mayoclinic|clevelandclinic|webmd|healthline)\./i,
  /(?:^|\.)(?:patient|portal|telehealth|clinic|hospital|medical|healthcare|health)\./i,
];

const VALID_DOMAIN_REGEX =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$|^localhost$/i;

export function normalizeDomainEntry(rawInput: string): string | null {
  const trimmed = rawInput.trim().toLowerCase();
  if (!trimmed) return null;

  let candidate = trimmed
    .replace(/^[a-z]+:\/\//i, '')
    .replace(/^\*\./, '')
    .split('/')[0]
    .split('?')[0]
    .split('#')[0]
    .split(':')[0]
    .replace(/\.+$/, '');

  if (!candidate || candidate.length > 253) return null;
  if (!VALID_DOMAIN_REGEX.test(candidate)) return null;
  return candidate;
}

export function normalizePrivacySettings(raw: unknown): PrivacySecuritySettings {
  const base = DEFAULT_PRIVACY_SECURITY_SETTINGS;
  if (!raw || typeof raw !== 'object') {
    return structuredCloneSafe(base);
  }
  const obj = raw as Record<string, unknown>;
  const rawSensitive = (obj.sensitiveTypes && typeof obj.sensitiveTypes === 'object'
    ? obj.sensitiveTypes
    : {}) as Record<string, unknown>;
  const rawEntity = (obj.entityFilters && typeof obj.entityFilters === 'object'
    ? obj.entityFilters
    : {}) as Record<string, unknown>;
  const rawAutoPause = (obj.autoPauseCategories && typeof obj.autoPauseCategories === 'object'
    ? obj.autoPauseCategories
    : {}) as Record<string, unknown>;
  const rawVoice = (obj.voicePrivacy && typeof obj.voicePrivacy === 'object'
    ? obj.voicePrivacy
    : {}) as Record<string, unknown>;

  const creditCardsFinancial =
    typeof rawEntity.creditCardsFinancial === 'boolean'
      ? rawEntity.creditCardsFinancial
      : typeof rawSensitive.financial === 'boolean'
        ? rawSensitive.financial
        : base.entityFilters.creditCardsFinancial;

  const emailPhone =
    typeof rawEntity.emailPhone === 'boolean'
      ? rawEntity.emailPhone
      : typeof rawSensitive.contact === 'boolean'
        ? rawSensitive.contact
        : base.entityFilters.emailPhone;

  const governmentIds =
    typeof rawEntity.governmentIds === 'boolean'
      ? rawEntity.governmentIds
      : typeof rawSensitive.governmentIds === 'boolean'
        ? rawSensitive.governmentIds
        : base.entityFilters.governmentIds;

  const apiKeysSecrets =
    typeof rawEntity.apiKeysSecrets === 'boolean'
      ? rawEntity.apiKeysSecrets
      : typeof rawSensitive.credentials === 'boolean'
        ? rawSensitive.credentials
        : base.entityFilters.apiKeysSecrets;

  const visualMaskingMode: VisualMaskingMode =
    obj.visualMaskingMode === 'strict_block' ? 'strict_block' : 'blur_and_redact';

  const processingMode: ProcessingBoundaryMode =
    obj.processingMode === 'hybrid_cloud' ? 'hybrid_cloud' : 'local_only';

  const retentionMode: RetentionMode =
    obj.retentionMode === 'session' ? 'session' : 'ephemeral';

  const listeningMode: VoiceListeningMode =
    rawVoice.listeningMode === 'continuous' ? 'continuous' : 'push_to_talk';

  const excludedDomains = Array.isArray(obj.excludedDomains)
    ? Array.from(
        new Set(
          obj.excludedDomains
            .filter((d): d is string => typeof d === 'string')
            .map(normalizeDomainEntry)
            .filter((d): d is string => Boolean(d))
        )
      )
    : [];

  return {
    autoDetectPII:
      typeof obj.autoDetectPII === 'boolean' ? obj.autoDetectPII : base.autoDetectPII,
    processScreenshotsLocally:
      typeof obj.processScreenshotsLocally === 'boolean'
        ? obj.processScreenshotsLocally
        : base.processScreenshotsLocally,
    sendOnlyRedactedToAI:
      typeof obj.sendOnlyRedactedToAI === 'boolean'
        ? obj.sendOnlyRedactedToAI
        : base.sendOnlyRedactedToAI,
    sensitiveTypes: {
      pii: typeof rawSensitive.pii === 'boolean' ? rawSensitive.pii : governmentIds,
      financial: creditCardsFinancial,
      contact: emailPhone,
      credentials: true,
      governmentIds,
      imagesFaces:
        typeof rawSensitive.imagesFaces === 'boolean'
          ? rawSensitive.imagesFaces
          : base.sensitiveTypes.imagesFaces,
    },
    entityFilters: {
      passwordsAuthTokens: true, // Always locked ON for safety
      creditCardsFinancial,
      emailPhone,
      governmentIds,
      apiKeysSecrets,
    },
    visualMaskingMode,
    processingMode,
    retentionMode,
    autoPauseCategories: {
      bankingFinancial:
        typeof rawAutoPause.bankingFinancial === 'boolean'
          ? rawAutoPause.bankingFinancial
          : base.autoPauseCategories.bankingFinancial,
      incognitoPrivate:
        typeof rawAutoPause.incognitoPrivate === 'boolean'
          ? rawAutoPause.incognitoPrivate
          : base.autoPauseCategories.incognitoPrivate,
      healthcareMedical:
        typeof rawAutoPause.healthcareMedical === 'boolean'
          ? rawAutoPause.healthcareMedical
          : base.autoPauseCategories.healthcareMedical,
    },
    excludedDomains,
    voicePrivacy: {
      listeningMode,
      localSpeechToText:
        typeof rawVoice.localSpeechToText === 'boolean'
          ? rawVoice.localSpeechToText
          : base.voicePrivacy.localSpeechToText,
    },
    requireConfirmation:
      typeof obj.requireConfirmation === 'boolean'
        ? obj.requireConfirmation
        : base.requireConfirmation,
    blockHarmfulActions:
      typeof obj.blockHarmfulActions === 'boolean'
        ? obj.blockHarmfulActions
        : base.blockHarmfulActions,
    sandboxInteractions:
      typeof obj.sandboxInteractions === 'boolean'
        ? obj.sandboxInteractions
        : base.sandboxInteractions,
  };
}

function structuredCloneSafe<T>(val: T): T {
  return JSON.parse(JSON.stringify(val)) as T;
}

export function readPrivacySettings(): PrivacySecuritySettings {
  if (typeof localStorage === 'undefined') {
    return structuredCloneSafe(DEFAULT_PRIVACY_SECURITY_SETTINGS);
  }
  try {
    const saved = localStorage.getItem(STORAGE_KEYS.PRIVACY_SETTINGS);
    if (!saved) return structuredCloneSafe(DEFAULT_PRIVACY_SECURITY_SETTINGS);
    return normalizePrivacySettings(JSON.parse(saved));
  } catch {
    return structuredCloneSafe(DEFAULT_PRIVACY_SECURITY_SETTINGS);
  }
}

export function persistPrivacySettings(settings: PrivacySecuritySettings): void {
  const normalized = normalizePrivacySettings(settings);
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(STORAGE_KEYS.PRIVACY_SETTINGS, JSON.stringify(normalized));
    } catch {
      // ignore storage errors
    }
  }
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    try {
      chrome.storage.local.set({ [STORAGE_KEYS.PRIVACY_SETTINGS]: normalized });
    } catch {
      // ignore
    }
  }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    try {
      window.dispatchEvent(
        new CustomEvent(PRIVACY_SETTINGS_UPDATED_EVENT, { detail: normalized })
      );
    } catch {
      // ignore
    }
  }
}

export async function getStoredPrivacySettings(): Promise<PrivacySecuritySettings> {
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    try {
      const getRes = chrome.storage.local.get([STORAGE_KEYS.PRIVACY_SETTINGS]);
      if (getRes && typeof (getRes as Promise<Record<string, unknown>>).then === 'function') {
        const data = await getRes;
        if (data?.[STORAGE_KEYS.PRIVACY_SETTINGS]) {
          return normalizePrivacySettings(data[STORAGE_KEYS.PRIVACY_SETTINGS]);
        }
      } else {
        const data = await new Promise<Record<string, unknown>>((resolve) => {
          chrome.storage.local.get([STORAGE_KEYS.PRIVACY_SETTINGS], (items) => {
            if (chrome.runtime?.lastError || !items) {
              resolve({});
            } else {
              resolve(items);
            }
          });
        });
        if (data?.[STORAGE_KEYS.PRIVACY_SETTINGS]) {
          return normalizePrivacySettings(data[STORAGE_KEYS.PRIVACY_SETTINGS]);
        }
      }
    } catch {
      // fallback below
    }
  }
  return readPrivacySettings();
}

export interface TabPrivacyCheckResult {
  blocked: boolean;
  code?: 'EXCLUDED_DOMAIN' | 'INCOGNITO_PAUSED' | 'BANKING_PAUSED' | 'HEALTHCARE_PAUSED';
  reason?: string;
}

export function extractHostname(rawUrl: string): string {
  if (!rawUrl) return '';
  try {
    return new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return normalizeDomainEntry(rawUrl) || '';
  }
}

export function isDomainMatch(hostname: string, excludedDomain: string): boolean {
  if (!hostname || !excludedDomain) return false;
  return hostname === excludedDomain || hostname.endsWith(`.${excludedDomain}`);
}

/**
 * Check whether reading/capturing a tab must be paused or blocked according to
 * Excluded Domains and Auto-Pause Sensitive Categories.
 */
export function isTabExcludedOrAutoPaused(
  rawUrl: string,
  isIncognito: boolean,
  settings: PrivacySecuritySettings
): TabPrivacyCheckResult {
  if (settings.autoPauseCategories.incognitoPrivate && isIncognito) {
    return {
      blocked: true,
      code: 'INCOGNITO_PAUSED',
      reason: 'Auto-paused in Incognito / Private window by Privacy & Security policy.',
    };
  }

  const hostname = extractHostname(rawUrl);
  if (hostname) {
    const matchedDomain = settings.excludedDomains.find((d) => isDomainMatch(hostname, d));
    if (matchedDomain) {
      return {
        blocked: true,
        code: 'EXCLUDED_DOMAIN',
        reason: `Domain "${matchedDomain}" is in your Excluded Domains list and cannot be read or captured.`,
      };
    }

    if (
      settings.autoPauseCategories.bankingFinancial &&
      BANKING_DOMAIN_PATTERNS.some((rx) => rx.test(hostname))
    ) {
      return {
        blocked: true,
        code: 'BANKING_PAUSED',
        reason: `Auto-paused on banking/financial site (${hostname}) by Privacy & Security policy.`,
      };
    }

    if (
      settings.autoPauseCategories.healthcareMedical &&
      HEALTHCARE_DOMAIN_PATTERNS.some((rx) => rx.test(hostname))
    ) {
      return {
        blocked: true,
        code: 'HEALTHCARE_PAUSED',
        reason: `Auto-paused on healthcare/medical portal (${hostname}) by Privacy & Security policy.`,
      };
    }
  }

  return { blocked: false };
}

export function readRedactionAuditLog(): RedactionAuditEntry[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.REDACTION_AUDIT_LOG);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as RedactionAuditEntry[]) : [];
  } catch {
    return [];
  }
}

export async function getStoredRedactionAuditLog(): Promise<RedactionAuditEntry[]> {
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    try {
      const getRes = chrome.storage.local.get([STORAGE_KEYS.REDACTION_AUDIT_LOG]);
      const data =
        getRes && typeof (getRes as Promise<Record<string, unknown>>).then === 'function'
          ? await getRes
          : await new Promise<Record<string, unknown>>((resolve) => {
              chrome.storage.local.get([STORAGE_KEYS.REDACTION_AUDIT_LOG], (items) => {
                resolve(chrome.runtime?.lastError || !items ? {} : items);
              });
            });
      if (Array.isArray(data?.[STORAGE_KEYS.REDACTION_AUDIT_LOG])) {
        return data[STORAGE_KEYS.REDACTION_AUDIT_LOG] as RedactionAuditEntry[];
      }
    } catch {
      // fall back to localStorage
    }
  }
  return readRedactionAuditLog();
}

export async function appendRedactionAuditEntry(
  entry: Omit<RedactionAuditEntry, 'id' | 'timestamp'> & { timestamp?: string }
): Promise<void> {
  const fullEntry: RedactionAuditEntry = {
    id: `audit_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    timestamp: entry.timestamp || new Date().toISOString(),
    domain: entry.domain || 'active-tab',
    categories: Array.from(new Set(entry.categories)),
    tokensMasked: Math.max(0, entry.tokensMasked),
    visualMaskingMode: entry.visualMaskingMode,
    processingMode: entry.processingMode,
  };

  const existing = await getStoredRedactionAuditLog();
  const next = [fullEntry, ...existing].slice(0, MAX_AUDIT_ENTRIES);

  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(STORAGE_KEYS.REDACTION_AUDIT_LOG, JSON.stringify(next));
    } catch {
      // ignore
    }
  }
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    try {
      await chrome.storage.local.set({ [STORAGE_KEYS.REDACTION_AUDIT_LOG]: next });
    } catch {
      // ignore
    }
  }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    try {
      window.dispatchEvent(new CustomEvent(REDACTION_AUDIT_UPDATED_EVENT, { detail: next }));
    } catch {
      // ignore
    }
  }
}

export async function clearRedactionAuditLog(): Promise<void> {
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.removeItem(STORAGE_KEYS.REDACTION_AUDIT_LOG);
    } catch {
      // ignore
    }
  }
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    try {
      await chrome.storage.local.set({ [STORAGE_KEYS.REDACTION_AUDIT_LOG]: [] });
    } catch {
      // ignore
    }
  }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    try {
      window.dispatchEvent(new CustomEvent(REDACTION_AUDIT_UPDATED_EVENT, { detail: [] }));
    } catch {
      // ignore
    }
  }
}

export function formatAuditLogAsJson(
  entries: RedactionAuditEntry[],
  settings: PrivacySecuritySettings
): string {
  return JSON.stringify(
    {
      exportedAt: new Date().toISOString(),
      pipelinePillar: 'PROTECT',
      summary: {
        totalEvents: entries.length,
        totalTokensMasked: entries.reduce((sum, e) => sum + e.tokensMasked, 0),
        onDeviceRedactionEnabled: settings.autoDetectPII,
        visualMaskingMode: settings.visualMaskingMode,
        processingMode: settings.processingMode,
        retentionMode: settings.retentionMode,
        rawSensitiveValuesIncluded: false,
      },
      entries,
    },
    null,
    2
  );
}

function escapeCsvCell(value: string | number): string {
  const str = String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function formatAuditLogAsCsv(entries: RedactionAuditEntry[]): string {
  const header = [
    'id',
    'timestamp',
    'domain',
    'categories',
    'tokens_masked',
    'visual_masking_mode',
    'processing_mode',
  ].join(',');
  const rows = entries.map((e) =>
    [
      escapeCsvCell(e.id),
      escapeCsvCell(e.timestamp),
      escapeCsvCell(e.domain),
      escapeCsvCell(e.categories.join('; ')),
      escapeCsvCell(e.tokensMasked),
      escapeCsvCell(e.visualMaskingMode),
      escapeCsvCell(e.processingMode),
    ].join(',')
  );
  return [header, ...rows].join('\n');
}
