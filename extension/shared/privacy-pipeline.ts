/**
 * VisionAgent — Local Privacy Pipeline & Token Vault
 *
 * Implements client-side, on-device privacy protection before any context
 * or text is permitted to cross the network boundary to the reasoning backend.
 *
 * Invariants:
 * - Redacts sensitive PII (emails, phone numbers, payment cards, national IDs, credentials).
 * - Generates deterministic symbolic references ([EMAIL_1], [PHONE_1], [CARD_1], [ID_1], [SECRET_1]).
 * - TokenVault mapping remains 100% local on the device and is NEVER sent to the backend.
 * - Password input values are NEVER collected or transmitted.
 * - Fails closed on any unexpected redaction or inspection error.
 */

// Zero-width and invisible formatting characters used for obfuscation
const ZERO_WIDTH_CHAR_REGEX = /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u00AD]/g;

// Regular expressions for client-side PII and credential detection
export const PII_PATTERNS = {
  EMAIL: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
  INDIAN_PHONE: /\b(?:\+?91[\s-]?)?[6-9]\d{9}\b/g,
  US_INTL_PHONE: /\b(?:\+?1[\s-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/g,
  PAN_CARD: /\b[A-Z]{5}[0-9]{4}[A-Z]{1}\b/g,
  // Aadhaar: 12 digits, first digit 2-9, with spaces
  AADHAAR: /(?<!\d[\s-])\b[2-9]\d{3}\s\d{4}\s\d{4}\b(?![\s-]\d)/g,
  SSN: /\b\d{3}-\d{2}-\d{4}\b/g,
  OPENAI_KEY: /\bsk-(?:ant-)?[A-Za-z0-9_-]{16,}\b/g,
  GOOGLE_KEY: /\bAIza[0-9A-Za-z-_]{30,}\b/g,
  AWS_ACCESS_KEY: /\b(?:AKIA|ASIA|AROA|AIDA|ANPA|ANVA|APKA)[0-9A-Z]{16}\b/g,
  AWS_SECRET_KEY: /\b(?:aws_secret_access_key|aws_secret_key|secret_access_key)\s*[:=]\s*['"]?[A-Za-z0-9/+=]{40}['"]?/gi,
  SLACK_TOKEN: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
  SLACK_WEBHOOK: /https:\/\/hooks\.slack\.com\/services\/T[A-Z0-9]+\/B[A-Z0-9]+\/[A-Za-z0-9]+/g,
  GITHUB_TOKEN: /\b(?:gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
  PEM_PRIVATE_KEY: /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z0-9 ]+ )?PRIVATE KEY-----|$)/g,
  COOKIE_HEADER: /\b(?:set-cookie|cookie)\s*:\s*[A-Za-z0-9_.-]+=[^\s;]{3,}[^\r\n]*/gi,
  AUTH_HEADER: /\bAuthorization\s*:\s*(?:Bearer|Basic|Token|ApiKey|Digest)\s+[A-Za-z0-9._~+/=-]{8,}\b/gi,
  BEARER_TOKEN: /\bBearer\s+[A-Za-z0-9._~+/=-]{12,}\b/gi,
  JWT: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
  RECOVERY_CODE:
    /\b(?:recovery|backup|emergency)\s*(?:code|key|phrase|token)s?\s*(?:is|:|=|-)?\s*[A-Z0-9]{4,8}(?:-[A-Z0-9]{4,8}){1,5}\b|\b(?:RCV|REC)-[A-Z0-9]{4,}-[A-Z0-9]{4,}(?:-[A-Z0-9]{4,})*\b/gi,
  CREDIT_CARD_CANDIDATE: /\b(?:\d[ -]*?){13,19}\b/g,
};

const SENSITIVE_URL_PARAM_KEYS = new Set([
  'token',
  'access_token',
  'id_token',
  'refresh_token',
  'auth',
  'authorization',
  'api_key',
  'apikey',
  'password',
  'passwd',
  'pwd',
  'secret',
  'client_secret',
  'session',
  'session_id',
  'sid',
  'cookie',
  'key',
  'private_key',
  'otp',
  'code',
  'signature',
  'sig',
]);

function safeDecodeUrl(input: string, plusAsSpace: boolean): string {
  const prepped = plusAsSpace ? input.replace(/\+/g, ' ') : input;
  try {
    return decodeURIComponent(prepped);
  } catch {
    return prepped;
  }
}

export function normalizeTextForScan(text: string): string {
  return text.normalize('NFKC').replace(ZERO_WIDTH_CHAR_REGEX, '');
}

/**
 * Validates a payment card number using the Luhn checksum algorithm.
 */
export function isValidLuhn(cardNumber: string): boolean {
  const digits = cardNumber.replace(/\D/g, '').split('').map(Number);
  if (digits.length < 13 || digits.length > 19) {
    return false;
  }
  // Standard card brands start with 3 (Amex), 4 (Visa), 5 (Mastercard), 6 (Discover/RuPay)
  if (![3, 4, 5, 6].includes(digits[0])) {
    return false;
  }

  let sum = 0;
  const reversed = digits.slice().reverse();
  for (let i = 0; i < reversed.length; i++) {
    let digit = reversed[i];
    if (i % 2 === 1) {
      digit *= 2;
      sum += digit > 9 ? digit - 9 : digit;
    } else {
      sum += digit;
    }
  }
  return sum % 10 === 0;
}

export interface RedactionResult {
  redactedText: string;
  tokensCount: number;
  mapping: Map<string, string>; // symbolic token -> raw value (stored locally only)
}

/**
 * Local-only TokenVault for storing mapping between symbolic tokens and actual values.
 * Strictly in-memory on the user's local device.
 */
export class TokenVault {
  private static instance: TokenVault;
  private vault = new Map<string, string>();
  private reverseVault = new Map<string, string>();
  private counters: Record<string, number> = {
    EMAIL: 0,
    PHONE: 0,
    CARD: 0,
    ID: 0,
    SECRET: 0,
    VALUE: 0,
  };

  private constructor() {}

  public static getInstance(): TokenVault {
    if (!TokenVault.instance) {
      TokenVault.instance = new TokenVault();
    }
    return TokenVault.instance;
  }

  /**
   * Acquire or create a deterministic symbolic token for a raw sensitive value.
   */
  public tokenize(category: 'EMAIL' | 'PHONE' | 'CARD' | 'ID' | 'SECRET' | 'VALUE', rawValue: string): string {
    const trimmed = rawValue.trim();
    if (this.reverseVault.has(trimmed)) {
      return this.reverseVault.get(trimmed)!;
    }

    this.counters[category] = (this.counters[category] || 0) + 1;
    const token = `[${category}_${this.counters[category]}]`;
    this.vault.set(token, trimmed);
    this.reverseVault.set(trimmed, token);
    return token;
  }

  /**
   * Resolve a symbolic token locally (only permitted during local action execution).
   */
  public resolve(token: string): string | undefined {
    return this.vault.get(token);
  }

  public clear(): void {
    this.vault.clear();
    this.reverseVault.clear();
    this.counters = { EMAIL: 0, PHONE: 0, CARD: 0, ID: 0, SECRET: 0, VALUE: 0 };
  }
}

export class LocalPrivacyGuard {
  private static redactNormalizedPass(
    input: string,
    vault: TokenVault,
    localMapping: Map<string, string>
  ): { text: string; tokensCount: number } {
    let processed = input;
    let tokensCount = 0;

    const replaceWithCategory = (
      pattern: RegExp,
      category: 'EMAIL' | 'PHONE' | 'CARD' | 'ID' | 'SECRET' | 'VALUE'
    ) => {
      processed = processed.replace(pattern, (match) => {
        const token = vault.tokenize(category, match);
        localMapping.set(token, match);
        tokensCount++;
        return token;
      });
    };

    // 1. Redact credentials, PEM keys, headers, JWTs, cloud/SaaS tokens
    replaceWithCategory(PII_PATTERNS.PEM_PRIVATE_KEY, 'SECRET');
    replaceWithCategory(PII_PATTERNS.AUTH_HEADER, 'SECRET');
    replaceWithCategory(PII_PATTERNS.COOKIE_HEADER, 'SECRET');
    replaceWithCategory(PII_PATTERNS.BEARER_TOKEN, 'SECRET');
    replaceWithCategory(PII_PATTERNS.JWT, 'SECRET');
    replaceWithCategory(PII_PATTERNS.AWS_SECRET_KEY, 'SECRET');
    replaceWithCategory(PII_PATTERNS.AWS_ACCESS_KEY, 'SECRET');
    replaceWithCategory(PII_PATTERNS.SLACK_WEBHOOK, 'SECRET');
    replaceWithCategory(PII_PATTERNS.SLACK_TOKEN, 'SECRET');
    replaceWithCategory(PII_PATTERNS.GITHUB_TOKEN, 'SECRET');
    replaceWithCategory(PII_PATTERNS.OPENAI_KEY, 'SECRET');
    replaceWithCategory(PII_PATTERNS.GOOGLE_KEY, 'SECRET');
    replaceWithCategory(PII_PATTERNS.RECOVERY_CODE, 'SECRET');

    // 2. Redact Credit Card Numbers (with Luhn check)
    processed = processed.replace(PII_PATTERNS.CREDIT_CARD_CANDIDATE, (match) => {
      const cleaned = match.replace(/[\s-]/g, '');
      if (cleaned.length >= 13 && cleaned.length <= 19 && isValidLuhn(cleaned)) {
        const token = vault.tokenize('CARD', match);
        localMapping.set(token, match);
        tokensCount++;
        return token;
      }
      return match;
    });

    // 3. Redact National Identifiers (PAN, Aadhaar, SSN)
    replaceWithCategory(PII_PATTERNS.PAN_CARD, 'ID');
    replaceWithCategory(PII_PATTERNS.AADHAAR, 'ID');
    replaceWithCategory(PII_PATTERNS.SSN, 'ID');

    // 4. Redact Email Addresses
    replaceWithCategory(PII_PATTERNS.EMAIL, 'EMAIL');

    // 5. Redact Phone Numbers
    replaceWithCategory(PII_PATTERNS.INDIAN_PHONE, 'PHONE');
    replaceWithCategory(PII_PATTERNS.US_INTL_PHONE, 'PHONE');

    return { text: processed, tokensCount };
  }

  /**
   * Redacts sensitive PII from a text string, returning the sanitized string
   * and populating the local TokenVault with symbolic replacements.
   * Normalizes Unicode/zero-width and URL/plus encodings before scanning while
   * preserving original content unchanged when safe.
   */
  public static redact(text: string): RedactionResult {
    if (!text || typeof text !== 'string') {
      return { redactedText: text || '', tokensCount: 0, mapping: new Map() };
    }

    try {
      const vault = TokenVault.getInstance();
      const localMapping = new Map<string, string>();

      // Pass 1: Direct scan on original text
      const direct = this.redactNormalizedPass(text, vault, localMapping);
      let processed = direct.text;
      let tokensCount = direct.tokensCount;

      // Pass 2: Check NFKC + zero-width-stripped form (catches homoglyph/zero-width obfuscation)
      const nfkcStripped = normalizeTextForScan(processed);
      if (nfkcStripped !== processed) {
        const normRes = this.redactNormalizedPass(nfkcStripped, vault, localMapping);
        if (normRes.tokensCount > 0) {
          processed = normRes.text;
          tokensCount += normRes.tokensCount;
        }
      }

      // Pass 3: Check URL-encoded and plus-encoded tokens (preserving safe tokens verbatim)
      if (/%[0-9A-Fa-f]{2}/.test(processed) || /\+/.test(processed)) {
        const segments = processed.split(/(\s+)/);
        let segmentChanged = false;
        const rebuilt = segments.map((seg) => {
          if (!seg || /^\s+$/.test(seg) || /^\[[A-Z0-9_]+\]$/.test(seg)) {
            return seg;
          }
          for (const plusAsSpace of [false, true]) {
            const decoded = normalizeTextForScan(safeDecodeUrl(seg, plusAsSpace));
            if (decoded !== seg) {
              const decRes = this.redactNormalizedPass(decoded, vault, localMapping);
              if (decRes.tokensCount > 0) {
                tokensCount += decRes.tokensCount;
                segmentChanged = true;
                return decRes.text;
              }
            }
          }
          return seg;
        });
        if (segmentChanged) {
          processed = rebuilt.join('');
        }
      }

      return {
        redactedText: processed,
        tokensCount,
        mapping: localMapping,
      };
    } catch {
      // Fail closed: return empty or safe fallback on any redaction failure
      return {
        redactedText: '[REDACTION_ERROR]',
        tokensCount: 1,
        mapping: new Map(),
      };
    }
  }

  /**
   * Sanitizes a URL by stripping credential and authentication query parameters and fragments.
   */
  public static sanitizeUrl(rawUrl: string): string {
    if (!rawUrl) return 'https://example.com';
    try {
      const parsed = new URL(rawUrl);
      // Strip sensitive query parameters (case-insensitive)
      for (const k of Array.from(parsed.searchParams.keys())) {
        if (SENSITIVE_URL_PARAM_KEYS.has(k.toLowerCase())) {
          parsed.searchParams.delete(k);
        }
      }
      // Redact any PII/credentials remaining in query parameter values
      for (const [k, v] of Array.from(parsed.searchParams.entries())) {
        const res = this.redact(v);
        if (res.tokensCount > 0) {
          parsed.searchParams.set(k, res.redactedText);
        }
      }

      // Strip sensitive URL fragments (e.g. #access_token=... or #token=...)
      if (parsed.hash && parsed.hash.length > 1) {
        const frag = parsed.hash.slice(1);
        if (frag.includes('=')) {
          const fragParams = new URLSearchParams(frag);
          let hasParams = false;
          for (const k of Array.from(fragParams.keys())) {
            hasParams = true;
            if (SENSITIVE_URL_PARAM_KEYS.has(k.toLowerCase())) {
              fragParams.delete(k);
            } else {
              const val = fragParams.get(k) || '';
              const red = this.redact(val);
              if (red.tokensCount > 0) {
                fragParams.set(k, red.redactedText);
              }
            }
          }
          if (hasParams) {
            const cleanedFrag = fragParams.toString();
            parsed.hash = cleanedFrag ? `#${cleanedFrag}` : '';
          }
        } else {
          const redFrag = this.redact(frag);
          if (redFrag.tokensCount > 0) {
            parsed.hash = `#${redFrag.redactedText}`;
          }
        }
      }

      const out = parsed.toString();
      const finalRed = this.redact(out);
      return finalRed.tokensCount > 0 ? finalRed.redactedText : out;
    } catch {
      const base = rawUrl.split('#')[0].split('?')[0] || 'https://example.com';
      const red = this.redact(base);
      return red.tokensCount > 0 ? red.redactedText : base;
    }
  }

  /**
   * Verifies that an element's value or label does not leak raw passwords or unapproved PII.
   */
  public static sanitizeElementValue(
    label: string | null | undefined,
    value: string | null | undefined,
    isPasswordField: boolean,
    sensitivity?: { isSensitive?: boolean; piiType?: string }
  ): { sanitizedValue: string | null; redacted: boolean } {
    if (isPasswordField || sensitivity?.piiType === 'password') {
      return { sanitizedValue: '[PROTECTED_PASSWORD]', redacted: true };
    }

    if (!value || typeof value !== 'string') {
      return { sanitizedValue: null, redacted: false };
    }

    const trimmed = value.trim();
    if (!trimmed) {
      return { sanitizedValue: null, redacted: false };
    }

    // Already a safe symbolic placeholder like [EMAIL_1] or [VALUE_1]
    if (/^\[[A-Z0-9_]+\]$/.test(trimmed)) {
      return { sanitizedValue: trimmed, redacted: false };
    }

    const vault = TokenVault.getInstance();

    // If sensitivity classifier flagged the element (OTP, CVV, card, recovery code, secret, ID, bank),
    // never expose the raw value even if its format doesn't match a standalone regex.
    if (sensitivity?.isSensitive) {
      const pii = (sensitivity.piiType || 'secret').toLowerCase();
      const category =
        pii === 'card'
          ? 'CARD'
          : pii === 'id'
            ? 'ID'
            : 'SECRET';
      const token = vault.tokenize(category, trimmed);
      return { sanitizedValue: token, redacted: true };
    }

    // If label indicates sensitive credential, redact unconditionally
    const lbl = (label || '').toLowerCase();
    if (
      lbl.includes('password') ||
      lbl.includes('passwd') ||
      lbl.includes('passphrase') ||
      lbl.includes('cvv') ||
      lbl.includes('cvc') ||
      lbl.includes('ccv') ||
      /\bpin\b/.test(lbl) ||
      /\bssn\b/.test(lbl) ||
      /\botp\b/.test(lbl) ||
      lbl.includes('one-time') ||
      lbl.includes('verification code') ||
      lbl.includes('credit card') ||
      lbl.includes('debit card') ||
      lbl.includes('card number') ||
      lbl.includes('recovery code') ||
      lbl.includes('backup code') ||
      lbl.includes('api key') ||
      lbl.includes('api_key') ||
      lbl.includes('private key') ||
      lbl.includes('access token') ||
      lbl.includes('secret')
    ) {
      const token = vault.tokenize('SECRET', trimmed);
      return { sanitizedValue: token, redacted: true };
    }

    // Check against standard PII redaction
    const result = this.redact(trimmed);
    if (result.tokensCount > 0) {
      return { sanitizedValue: result.redactedText, redacted: true };
    }

    return { sanitizedValue: trimmed.slice(0, 256), redacted: false };
  }
}
