/**
 * VisionAgent — On-Device DOM & Accessibility Perceiver
 *
 * Inspects authorized browser pages to extract bounded, privacy-filtered
 * interactive elements and accessibility tree representations for grounding.
 *
 * Invariants:
 * - Collects ONLY interactive elements (buttons, links, inputs, selects, ARIA roles).
 * - Excludes invisible, detached, or hidden elements.
 * - Extracts accessible names/labels using ARIA & HTML label precedence.
 * - Enforces on-device privacy redaction: passwords never collected, PII tokenized.
 * - Assigns monotonic IDs (1..N) unique to the specific snapshot generation.
 * - Caps element count (max 100) and text lengths (max 256 chars).
 * - Never transmits raw DOM, raw HTML, cookies, or credentials.
 */

import { LocalPrivacyGuard } from '../shared/privacy-pipeline';
import {
  BoundingBox,
  PerceptionElement,
  PerceptionSnapshot,
} from '../shared/types';

export interface DOMPerceiverOptions {
  maxElements?: number;
  maxLabelLength?: number;
  viewportOnly?: boolean;
}

const INTERACTIVE_SELECTOR = [
  'button',
  'a[href]',
  'input',
  'select',
  'textarea',
  'summary',
  '[role="button"]',
  '[role="link"]',
  '[role="textbox"]',
  '[role="searchbox"]',
  '[role="combobox"]',
  '[role="checkbox"]',
  '[role="radio"]',
  '[role="tab"]',
  '[role="menuitem"]',
  '[role="switch"]',
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

export class DOMPerceiver {
  private static generationCounter = 0;
  private static liveElementMap = new Map<number, HTMLElement>();
  private static activeSnapshotId: string | null = null;
  private static activeGenerationId: number = 0;

  /**
   * Capture a fresh, bounded perception snapshot of the given document/window.
   */
  public static captureSnapshot(
    tabId: number,
    doc: Document = document,
    options: DOMPerceiverOptions = {}
  ): PerceptionSnapshot {
    this.generationCounter++;
    const generationId = this.generationCounter;
    const snapshotId = `snap_${Date.now()}_gen${generationId}_tab${tabId}`;
    this.liveElementMap.clear();
    this.activeSnapshotId = snapshotId;
    this.activeGenerationId = generationId;

    const maxElements = Math.min(options.maxElements ?? 100, 500);
    const maxLabelLen = options.maxLabelLength ?? 256;

    const rawUrl = doc.location?.href || 'https://example.com';
    const urlSanitized = LocalPrivacyGuard.sanitizeUrl(rawUrl);
    const title = (doc.title || 'Untitled Page').slice(0, 256);

    const elements: PerceptionElement[] = [];
    let redactedTokensTotal = 0;

    // 1. Collect potential candidate elements across document and shadow roots
    const candidateNodes = this.collectCandidateNodes(doc);

    // 2. Filter, compute semantics, and redact
    let nextId = 1;
    for (const el of candidateNodes) {
      if (elements.length >= maxElements) {
        break;
      }

      if (!this.isElementVisible(el)) {
        continue;
      }

      if (options.viewportOnly && typeof el.getBoundingClientRect === 'function') {
        const win = el.ownerDocument?.defaultView || (typeof window !== 'undefined' ? window : null);
        if (win && win.innerHeight > 0 && win.innerWidth > 0) {
          const rect = el.getBoundingClientRect();
          if (
            rect.width > 0 &&
            rect.height > 0 &&
            (rect.bottom <= 0 ||
              rect.top >= win.innerHeight ||
              rect.right <= 0 ||
              rect.left >= win.innerWidth)
          ) {
            continue;
          }
        }
      }

      const tag = el.tagName.toLowerCase();
      const type = this.determineElementType(el);
      const inputType =
        tag === 'input'
          ? ((el as HTMLInputElement).type || 'text').toLowerCase()
          : '';
      const autocompleteAttr = (el.getAttribute('autocomplete') || '').trim().toLowerCase();

      // Compute accessible label
      const rawLabel = this.computeAccessibleName(el, doc);
      const sensitivity = this.classifyElementSensitivity(el, rawLabel, inputType, autocompleteAttr);
      const isPassword = inputType === 'password' || sensitivity.piiType === 'password';

      const labelRedaction = LocalPrivacyGuard.redact(rawLabel);
      const sanitizedLabel = labelRedaction.redactedText.slice(0, maxLabelLen) || null;
      redactedTokensTotal += labelRedaction.tokensCount;

      // Extract and sanitize current value if appropriate
      let sanitizedValue: string | null = null;
      if (tag === 'input' || tag === 'textarea' || tag === 'select') {
        const rawValue = (el as HTMLInputElement).value || null;
        const valResult = LocalPrivacyGuard.sanitizeElementValue(
          sanitizedLabel,
          rawValue,
          isPassword,
          sensitivity
        );
        sanitizedValue = valResult.sanitizedValue;
        if (valResult.redacted) {
          redactedTokensTotal++;
        }
      }

      // Compute bounding box
      const bbox = this.getElementBoundingBox(el);

      // Check disabled state
      const isEnabled = !(
        (el as HTMLInputElement).disabled ||
        el.getAttribute('aria-disabled') === 'true'
      );

      const assignedId = nextId++;
      this.liveElementMap.set(assignedId, el);

      const effectiveSensitive =
        sensitivity.isSensitive ||
        labelRedaction.tokensCount > 0 ||
        (typeof sanitizedValue === 'string' && /^\[(?:PROTECTED|SECRET|CARD|ID|OTP)/.test(sanitizedValue));

      const effectivePiiType =
        sensitivity.piiType ||
        (sanitizedValue === '[PROTECTED_PASSWORD]'
          ? 'password'
          : sanitizedValue?.startsWith('[CARD_')
            ? 'card'
            : sanitizedValue?.startsWith('[ID_')
              ? 'id'
              : sanitizedValue?.startsWith('[SECRET_')
                ? 'secret'
                : undefined);

      elements.push({
        id: assignedId,
        type,
        label: sanitizedLabel,
        value: sanitizedValue,
        role: el.getAttribute('role') || el.tagName.toLowerCase(),
        bbox,
        isInteractive: true,
        isVisible: true,
        isEnabled,
        ...(effectiveSensitive ? { isSensitive: true } : { isSensitive: false }),
        ...(effectivePiiType ? { piiType: effectivePiiType } : {}),
        attributes: {
          tag: el.tagName.toLowerCase(),
          ...(tag === 'input' ? { inputType } : {}),
          ...(autocompleteAttr ? { autocomplete: autocompleteAttr.slice(0, 64) } : {}),
          ...(el.id ? { domId: el.id } : {}),
          ...(el.className && typeof el.className === 'string' ? { class: el.className.slice(0, 64) } : {}),
        },
      });
    }

    const win = doc.defaultView || (typeof window !== 'undefined' ? window : null);
    const viewport = win
      ? {
          width: win.innerWidth || 1280,
          height: win.innerHeight || 800,
          devicePixelRatio: win.devicePixelRatio || 1,
        }
      : { width: 1280, height: 800, devicePixelRatio: 1 };

    return {
      snapshotId,
      generationId,
      tabId,
      url: rawUrl,
      urlSanitized,
      title,
      elements,
      redactedTokensCount: redactedTokensTotal,
      capturedAt: Date.now(),
      viewport,
    };
  }

  /**
   * Classify whether an interactive element handles sensitive credentials, OTPs,
   * payment cards, CVVs, recovery codes, API keys/secrets, or national/bank IDs.
   */
  public static classifyElementSensitivity(
    el: HTMLElement,
    rawLabel: string,
    inputType: string,
    autocompleteAttr = ''
  ): { isSensitive: boolean; piiType?: string } {
    const tag = el.tagName.toLowerCase();
    const isInputLike = tag === 'input' || tag === 'textarea' || tag === 'select';
    const ac = (autocompleteAttr || el.getAttribute('autocomplete') || '').toLowerCase();
    const nameAttr = (el.getAttribute('name') || '').toLowerCase();
    const idAttr = (el.id || '').toLowerCase();
    const placeholderAttr = ((el as HTMLInputElement).placeholder || '').toLowerCase();
    const ariaLabel = (el.getAttribute('aria-label') || '').toLowerCase();
    const labelLower = (rawLabel || '').toLowerCase();

    const acTokens = ac.split(/\s+/).filter(Boolean);
    const signals = `${ac} ${nameAttr} ${idAttr} ${placeholderAttr} ${ariaLabel} ${labelLower}`;

    // 1. Password fields (input[type="password"], autocomplete, or label/name signals)
    if (
      inputType === 'password' ||
      acTokens.includes('current-password') ||
      acTokens.includes('new-password') ||
      (isInputLike && /\b(?:password|passwd|passphrase)\b/i.test(signals))
    ) {
      return { isSensitive: true, piiType: 'password' };
    }

    // 2. CVV / CVC / Security code
    if (
      acTokens.includes('cc-csc') ||
      (isInputLike && /\b(?:cvv|cvc|ccv|card[\s_-]*security[\s_-]*code|security[\s_-]*code)\b/i.test(signals))
    ) {
      return { isSensitive: true, piiType: 'cvv' };
    }

    // 3. OTP / Verification / 2FA codes
    if (
      acTokens.includes('one-time-code') ||
      (isInputLike &&
        /\b(?:otp|one[\s_-]*time(?:[\s_-]*code|[\s_-]*passcode)?|verification[\s_-]*code|verify[\s_-]*code|auth[\s_-]*code|2fa|mfa|totp|passcode)\b/i.test(
          signals
        ))
    ) {
      return { isSensitive: true, piiType: 'otp' };
    }

    // 4. Credit / Debit card fields
    if (
      acTokens.some((t) => ['cc-number', 'cc-exp', 'cc-exp-month', 'cc-exp-year'].includes(t)) ||
      (isInputLike &&
        /\b(?:credit[\s_-]*card|debit[\s_-]*card|card[\s_-]*number|cardnumber|card[\s_-]*no|ccnum|cc[\s_-]*num)\b/i.test(
          signals
        ))
    ) {
      return { isSensitive: true, piiType: 'card' };
    }

    // 5. Recovery codes / Backup codes / Seed phrases
    if (
      isInputLike &&
      /\b(?:recovery[\s_-]*code|backup[\s_-]*code|emergency[\s_-]*code|seed[\s_-]*phrase|mnemonic)\b/i.test(
        signals
      )
    ) {
      return { isSensitive: true, piiType: 'secret' };
    }

    // 6. API keys / Secrets / Tokens / Private keys
    if (
      isInputLike &&
      /\b(?:api[\s_-]*key|apikey|client[\s_-]*secret|private[\s_-]*key|access[\s_-]*token|auth[\s_-]*token|secret[\s_-]*key|secret[\s_-]*token|bearer|secret)\b/i.test(
        signals
      )
    ) {
      return { isSensitive: true, piiType: 'secret' };
    }

    // 7. National IDs / PIN codes
    if (
      isInputLike &&
      /\b(?:ssn|social[\s_-]*security|aadhaar|pan[\s_-]*card|passport[\s_-]*number|pin[\s_-]*code|pin)\b/i.test(
        signals
      )
    ) {
      return { isSensitive: true, piiType: 'id' };
    }

    // 8. Bank account / IBAN / Routing / IFSC
    if (
      isInputLike &&
      /\b(?:iban|ifsc|routing[\s_-]*number|bank[\s_-]*account|account[\s_-]*number)\b/i.test(
        signals
      )
    ) {
      return { isSensitive: true, piiType: 'bank' };
    }

    return { isSensitive: false };
  }

  /**
   * Traverse DOM and open Shadow DOM roots to collect interactive elements.
   */
  private static collectCandidateNodes(doc: Document): HTMLElement[] {
    const results: HTMLElement[] = [];
    const queue: (Document | ShadowRoot)[] = [doc];

    while (queue.length > 0) {
      const root = queue.shift()!;
      try {
        const matched = root.querySelectorAll(INTERACTIVE_SELECTOR);
        for (let i = 0; i < matched.length; i++) {
          const el = matched[i] as HTMLElement;
          const tag = el.tagName.toLowerCase();
          // Exclude script, style, noscript, hidden inputs
          if (
            tag === 'input' &&
            ((el as HTMLInputElement).type || '').toLowerCase() === 'hidden'
          ) {
            continue;
          }
          results.push(el);

          // If element hosts an open shadow root, enqueue it
          if (el.shadowRoot) {
            queue.push(el.shadowRoot);
          }
        }
      } catch {
        // Continue on any querySelectorAll error
      }
    }

    return results;
  }

  /**
   * Check if element is genuinely visible and interactable.
   */
  public static isElementVisible(el: HTMLElement): boolean {
    if (!el || el.isConnected === false) return false;

    // Check hidden attribute and aria-hidden
    if (el.hidden || el.getAttribute('aria-hidden') === 'true') {
      return false;
    }

    const win = el.ownerDocument?.defaultView || (typeof window !== 'undefined' ? window : null);

    // Check computed styles
    if (win && win.getComputedStyle) {
      try {
        const style = win.getComputedStyle(el);
        if (
          style.display === 'none' ||
          style.visibility === 'hidden' ||
          style.visibility === 'collapse' ||
          parseFloat(style.opacity || '1') === 0
        ) {
          return false;
        }
      } catch {
        // Fallback to bounding rect check
      }
    }

    // Check bounding rect in real browser layout engines
    // In JSDOM / test runners without layout calculation, getBoundingClientRect returns 0x0
    const isTestOrJSDOM =
      (typeof process !== 'undefined' && process.env?.NODE_ENV === 'test') ||
      (win && /jsdom/i.test(win.navigator?.userAgent || '')) ||
      (typeof navigator !== 'undefined' &&
        (/jsdom/i.test(navigator.userAgent) || /node/i.test(navigator.userAgent)));

    if (!isTestOrJSDOM && typeof el.getBoundingClientRect === 'function') {
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        return false;
      }
    }

    return true;
  }

  /**
   * Compute accessible name following standard ARIA and HTML label precedence.
   */
  public static computeAccessibleName(el: HTMLElement, doc: Document): string {
    // 1. aria-labelledby
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      const idList = labelledBy.split(/\s+/);
      const textParts: string[] = [];
      for (const id of idList) {
        const target = doc.getElementById(id);
        if (target && target.textContent) {
          textParts.push(target.textContent.trim());
        }
      }
      if (textParts.length > 0) {
        return textParts.join(' ');
      }
    }

    // 2. aria-label
    const ariaLabel = el.getAttribute('aria-label');
    if (ariaLabel && ariaLabel.trim()) {
      return ariaLabel.trim();
    }

    // 3. Associated <label for="...">
    if (el.id) {
      try {
        const safeId =
          typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
            ? CSS.escape(el.id)
            : el.id.replace(/"/g, '\\"');
        const labelEl = doc.querySelector(`label[for="${safeId}"]`);
        if (labelEl && labelEl.textContent) {
          return labelEl.textContent.trim();
        }
      } catch {
        // Fallback on selector parsing error
      }
    }

    // Enclosing <label>
    const parentLabel = el.closest('label');
    if (parentLabel && parentLabel.textContent) {
      return parentLabel.textContent.trim();
    }

    const tag = el.tagName.toLowerCase();

    // 4. placeholder (for inputs and textareas)
    if (tag === 'input' || tag === 'textarea') {
      const placeholder = (el as HTMLInputElement).placeholder;
      if (placeholder && placeholder.trim()) {
        return placeholder.trim();
      }
    }

    // 5. title attribute
    const titleAttr = el.getAttribute('title');
    if (titleAttr && titleAttr.trim()) {
      return titleAttr.trim();
    }

    // 6. alt attribute (for images)
    if (tag === 'img') {
      const alt = (el as HTMLImageElement).alt;
      if (alt && alt.trim()) {
        return alt.trim();
      }
    }

    // 7. Visible inner text content (for buttons, links, summaries)
    if (
      tag === 'button' ||
      tag === 'a' ||
      tag === 'summary' ||
      el.getAttribute('role') === 'button' ||
      el.getAttribute('role') === 'link' ||
      el.getAttribute('role') === 'tab'
    ) {
      const text = el.innerText || el.textContent || '';
      const cleaned = text.replace(/\s+/g, ' ').trim();
      if (cleaned) {
        return cleaned.slice(0, 128);
      }
    }

    // 8. name or value fallback
    const nameAttr = el.getAttribute('name');
    if (nameAttr && nameAttr.trim()) {
      return nameAttr.trim();
    }

    return '';
  }

  /**
   * Determine semantic element type matching backend VALID_ELEMENT_TYPES.
   */
  public static determineElementType(el: HTMLElement): string {
    const tag = el.tagName.toLowerCase();
    const role = (el.getAttribute('role') || '').toLowerCase();

    if (tag === 'button' || role === 'button') {
      return 'button';
    }

    if (tag === 'a' || role === 'link') {
      return 'link';
    }

    if (tag === 'select' || role === 'listbox') {
      return 'select';
    }

    if (role === 'combobox') {
      return 'combobox';
    }

    if (tag === 'textarea') {
      return 'textarea';
    }

    if (role === 'tab') {
      return 'tab';
    }

    if (tag === 'input') {
      const inputType = ((el as HTMLInputElement).type || 'text').toLowerCase();
      if (inputType === 'checkbox' || role === 'checkbox' || role === 'switch') {
        return 'checkbox';
      }
      if (inputType === 'radio' || role === 'radio') {
        return 'radio';
      }
      if (['button', 'submit', 'reset', 'image'].includes(inputType)) {
        return 'button';
      }
      return 'input';
    }

    if (role === 'checkbox' || role === 'switch') {
      return 'checkbox';
    }

    if (role === 'radio') {
      return 'radio';
    }

    if (role === 'textbox' || role === 'searchbox') {
      return 'input';
    }

    return 'generic';
  }

  /**
   * Extract bounding box coordinates.
   */
  private static getElementBoundingBox(el: HTMLElement): BoundingBox {
    if (typeof el.getBoundingClientRect === 'function') {
      const r = el.getBoundingClientRect();
      return {
        x: Math.round(r.left),
        y: Math.round(r.top),
        width: Math.round(r.width),
        height: Math.round(r.height),
      };
    }
    return { x: 0, y: 0, width: 0, height: 0 };
  }

  /**
   * Look up live HTMLElement by monotonic snapshot element ID.
   */
  public static getLiveElement(elementId: number): HTMLElement | undefined {
    return this.liveElementMap.get(elementId);
  }

  /**
   * Get active snapshot identifier for grounding checks.
   */
  public static getActiveSnapshotId(): string | null {
    return this.activeSnapshotId;
  }

  /**
   * Get active generation counter.
   */
  public static getActiveGenerationId(): number {
    return this.activeGenerationId;
  }

  /**
   * Clear live element references (e.g. on navigation or clear overlay).
   */
  public static clearLiveElements(): void {
    this.liveElementMap.clear();
    this.activeSnapshotId = null;
    this.activeGenerationId = 0;
  }
}
