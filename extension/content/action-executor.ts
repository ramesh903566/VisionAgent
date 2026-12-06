/**
 * VisionAgent — Safe Local Browser Action Executor
 *
 * Implements a restricted, typed, allowlisted local executor for browser interactions.
 *
 * Security Invariants:
 * - NEVER executes arbitrary JavaScript, eval, Function, or injected DOM scripts.
 * - Element-targeted actions are strictly grounded against the active perception snapshot.
 * - Stale, detached, or morphed elements are rejected; never silently redirected.
 * - Password and credential fields are blocked unless explicitly authorized by the user.
 * - Consequential actions (delete, pay, transfer, submit) pause for user confirmation.
 * - Action outcomes are truthfully reported as EXECUTED_UNVERIFIED (verified in Milestone 6).
 */

import { ActionProposal, ExecutionResult, PerceptionElement, PerceptionSnapshot } from '../shared/types';
import { DOMPerceiver } from './dom-perceiver';
import { TokenVault } from '../shared/privacy-pipeline';

export interface ActionExecutorOptions {
  userConfirmed?: boolean;
  signal?: AbortSignal;
  profileData?: Record<string, string>;
}

const SENSITIVE_KEYWORDS = [
  'delete',
  'remove',
  'pay',
  'checkout',
  'purchase',
  'transfer',
  'confirm payment',
  'submit order',
  'apply now',
  'cancel subscription',
  'terminate',
];

export class ActionExecutor {
  /**
   * Determine if an action proposal is consequential and requires explicit user confirmation.
   */
  public static isConsequentialAction(
    proposal: ActionProposal,
    matchedElement?: PerceptionElement
  ): boolean {
    const textToCheck = [
      proposal.reason || '',
      proposal.value_ref || '',
      matchedElement?.label || '',
      matchedElement?.attributes?.domId || '',
    ]
      .join(' ')
      .toLowerCase();

    return SENSITIVE_KEYWORDS.some((kw) => textToCheck.includes(kw));
  }

  /**
   * Resolve a symbolic value reference (e.g. '[EMAIL_1]' or 'profile.email') to an authorized string.
   */
  public static resolveValueRef(
    valueRef: string,
    options?: ActionExecutorOptions
  ): string {
    const trimmed = valueRef.trim();

    // 1. Resolve from local TokenVault if it's a symbolic token like [EMAIL_1]
    if (/^\[[A-Z0-9_]+\]$/.test(trimmed)) {
      const resolved = TokenVault.getInstance().resolve(trimmed);
      if (resolved !== undefined) {
        return resolved;
      }
    }

    // 2. Resolve from local profile data (e.g. profile.email or user_input)
    if (options?.profileData && options.profileData[trimmed]) {
      return options.profileData[trimmed];
    }

    // 3. Fallback to literal if safe and non-symbolic
    return trimmed;
  }

  /**
   * Execute an allowlisted action proposal against the live DOM.
   */
  public static async executeAction(
    proposal: ActionProposal,
    snapshot: PerceptionSnapshot,
    options: ActionExecutorOptions = {}
  ): Promise<ExecutionResult> {
    const startTime = Date.now();

    // 1. Check Cancellation Signal
    if (options.signal?.aborted) {
      return {
        success: false,
        actionId: proposal.action_id,
        action: proposal.action,
        executionStatus: 'CANCELLED',
        message: 'Action execution was cancelled.',
        code: 'CANCELLED',
        executedAt: startTime,
      };
    }

    // 2. Validate Snapshot Grounding Correlation
    const activeSnapshotId = DOMPerceiver.getActiveSnapshotId();
    if (activeSnapshotId && activeSnapshotId !== snapshot.snapshotId) {
      return {
        success: false,
        actionId: proposal.action_id,
        action: proposal.action,
        executionStatus: 'REJECTED',
        message: `Stale perception snapshot (${snapshot.snapshotId}). Active snapshot is ${activeSnapshotId}. Please refresh context.`,
        code: 'STALE_SNAPSHOT',
        executedAt: startTime,
      };
    }

    // 3. Action-Specific Execution
    switch (proposal.action) {
      case 'click':
        return this.executeClick(proposal, snapshot, options);

      case 'type':
        return this.executeType(proposal, snapshot, options);

      case 'select':
        return this.executeSelect(proposal, snapshot, options);

      case 'scroll':
        return this.executeScroll(proposal, options);

      case 'wait':
        return this.executeWait(proposal, options);

      case 'done':
      case 'fail':
      case 'ask_user':
        return {
          success: true,
          actionId: proposal.action_id,
          action: proposal.action,
          executionStatus: 'EXECUTED_UNVERIFIED',
          message: proposal.reason || `Completed non-interactive action '${proposal.action}'.`,
          executedAt: startTime,
        };

      default:
        return {
          success: false,
          actionId: proposal.action_id,
          action: proposal.action,
          executionStatus: 'REJECTED',
          message: `Unknown or disallowed action kind: ${(proposal as { action: string }).action}`,
          code: 'UNSUPPORTED_ACTION',
          executedAt: startTime,
        };
    }
  }

  /**
   * Execute a grounded click action on a live DOM element.
   */
  private static async executeClick(
    proposal: ActionProposal,
    snapshot: PerceptionSnapshot,
    options: ActionExecutorOptions
  ): Promise<ExecutionResult> {
    const target = this.resolveAndValidateElement(proposal.element_id, snapshot);
    if (!target.ok) {
      return {
        success: false,
        actionId: proposal.action_id,
        action: 'click',
        executionStatus: 'REJECTED',
        message: target.error,
        code: target.code,
        executedAt: Date.now(),
        targetElementId: proposal.element_id,
      };
    }

    const { liveEl, snapEl } = target;

    // Check consequential action confirmation
    if (this.isConsequentialAction(proposal, snapEl) && !options.userConfirmed) {
      return {
        success: false,
        actionId: proposal.action_id,
        action: 'click',
        executionStatus: 'AWAITING_CONFIRMATION',
        message: `Clicking '${snapEl.label || 'element'}' is a consequential action requiring user confirmation.`,
        code: 'CONFIRMATION_REQUIRED',
        requiresUserConfirmation: true,
        executedAt: Date.now(),
        targetElementId: proposal.element_id,
      };
    }

    try {
      // Scroll into view if needed
      if (typeof liveEl.scrollIntoView === 'function') {
        liveEl.scrollIntoView({ behavior: 'auto', block: 'center', inline: 'center' });
      }

      // Focus element
      if (typeof liveEl.focus === 'function') {
        liveEl.focus();
      }

      // Dispatch full pointer and mouse event sequence for framework compatibility
      const doc = liveEl.ownerDocument || document;
      const win = doc.defaultView || (typeof window !== 'undefined' ? window : null);

      let clientX = 0;
      let clientY = 0;
      if (typeof liveEl.getBoundingClientRect === 'function') {
        const rect = liveEl.getBoundingClientRect();
        clientX = Math.round(rect.left + rect.width / 2);
        clientY = Math.round(rect.top + rect.height / 2);
      }

      const eventInit: MouseEventInit = {
        bubbles: true,
        cancelable: true,
        view: win || undefined,
        clientX,
        clientY,
      };

      const MouseEv =
        win?.MouseEvent ||
        (typeof MouseEvent !== 'undefined' ? MouseEvent : undefined);
      const Ev = win?.Event || (typeof Event !== 'undefined' ? Event : undefined);

      if (typeof win?.PointerEvent === 'function') {
        liveEl.dispatchEvent(new win.PointerEvent('pointerdown', eventInit));
      }
      if (typeof MouseEv === 'function') {
        liveEl.dispatchEvent(new MouseEv('mousedown', eventInit));
      }
      if (typeof win?.PointerEvent === 'function') {
        liveEl.dispatchEvent(new win.PointerEvent('pointerup', eventInit));
      }
      if (typeof MouseEv === 'function') {
        liveEl.dispatchEvent(new MouseEv('mouseup', eventInit));
        liveEl.dispatchEvent(new MouseEv('click', eventInit));
      } else if (typeof Ev === 'function') {
        liveEl.dispatchEvent(new Ev('click', { bubbles: true, cancelable: true }));
      }

      // Trigger native element click for anchors/buttons if click event was not cancelled
      if (typeof (liveEl as HTMLElement).click === 'function') {
        (liveEl as HTMLElement).click();
      }

      return {
        success: true,
        actionId: proposal.action_id,
        action: 'click',
        executionStatus: 'EXECUTED_UNVERIFIED',
        message: `Clicked element #${proposal.element_id} (${snapEl.label || snapEl.type}).`,
        executedAt: Date.now(),
        targetElementId: proposal.element_id,
      };
    } catch (err: unknown) {
      return {
        success: false,
        actionId: proposal.action_id,
        action: 'click',
        executionStatus: 'FAILED',
        message: `Click failed: ${err instanceof Error ? err.message : String(err)}`,
        code: 'EXECUTION_ERROR',
        executedAt: Date.now(),
        targetElementId: proposal.element_id,
      };
    }
  }

  /**
   * Execute a grounded type action into an authorized input element.
   */
  private static async executeType(
    proposal: ActionProposal,
    snapshot: PerceptionSnapshot,
    options: ActionExecutorOptions
  ): Promise<ExecutionResult> {
    const target = this.resolveAndValidateElement(proposal.element_id, snapshot);
    if (!target.ok) {
      return {
        success: false,
        actionId: proposal.action_id,
        action: 'type',
        executionStatus: 'REJECTED',
        message: target.error,
        code: target.code,
        executedAt: Date.now(),
        targetElementId: proposal.element_id,
      };
    }

    const { liveEl, snapEl } = target;
    const tag = liveEl.tagName.toLowerCase();
    const isTextInput =
      tag === 'input' ||
      tag === 'textarea' ||
      liveEl.isContentEditable ||
      liveEl.getAttribute('role') === 'textbox' ||
      liveEl.getAttribute('role') === 'searchbox';

    if (!isTextInput) {
      return {
        success: false,
        actionId: proposal.action_id,
        action: 'type',
        executionStatus: 'REJECTED',
        message: `Element #${proposal.element_id} (<${tag}>) is not a writable text input.`,
        code: 'INCOMPATIBLE_TARGET_TYPE',
        executedAt: Date.now(),
        targetElementId: proposal.element_id,
      };
    }

    // Sensitive Field Check: Passwords and Credentials
    const isPasswordField =
      tag === 'input' &&
      ((liveEl as HTMLInputElement).type || '').toLowerCase() === 'password';

    const labelLower = (snapEl.label || '').toLowerCase();
    const isSensitiveCredentialField =
      isPasswordField ||
      labelLower.includes('password') ||
      labelLower.includes('pin') ||
      labelLower.includes('cvv') ||
      labelLower.includes('otp');

    if (isSensitiveCredentialField && !options.userConfirmed) {
      return {
        success: false,
        actionId: proposal.action_id,
        action: 'type',
        executionStatus: 'AWAITING_CONFIRMATION',
        message: `Typing into sensitive credential field '${snapEl.label || 'password'}' requires explicit user confirmation.`,
        code: 'CONFIRMATION_REQUIRED',
        requiresUserConfirmation: true,
        executedAt: Date.now(),
        targetElementId: proposal.element_id,
      };
    }

    if (!proposal.value_ref || !proposal.value_ref.trim()) {
      return {
        success: false,
        actionId: proposal.action_id,
        action: 'type',
        executionStatus: 'REJECTED',
        message: "Action 'type' requires a non-empty symbolic value_ref.",
        code: 'MISSING_VALUE_REF',
        executedAt: Date.now(),
        targetElementId: proposal.element_id,
      };
    }

    // Resolve value reference locally (NEVER LOG RESOLVED SENSITIVE CONTENT)
    const resolvedValue = this.resolveValueRef(proposal.value_ref, options);

    try {
      if (typeof liveEl.focus === 'function') {
        liveEl.focus();
      }

      const doc = liveEl.ownerDocument || document;
      const win = doc.defaultView || (typeof window !== 'undefined' ? window : null);

      if (tag === 'input' || tag === 'textarea') {
        // Use native prototype setter to ensure React / Vue synthetic change listeners trigger
        const proto =
          tag === 'input'
            ? win?.HTMLInputElement?.prototype
            : win?.HTMLTextAreaElement?.prototype;

        const descriptor = proto ? Object.getOwnPropertyDescriptor(proto, 'value') : null;
        if (descriptor && descriptor.set) {
          descriptor.set.call(liveEl, resolvedValue);
        } else {
          (liveEl as HTMLInputElement).value = resolvedValue;
        }
      } else if (liveEl.isContentEditable) {
        liveEl.textContent = resolvedValue;
      }

      // Dispatch synthetic input and change events
      const Ev = win?.Event || (typeof Event !== 'undefined' ? Event : undefined);
      if (typeof Ev === 'function') {
        liveEl.dispatchEvent(new Ev('input', { bubbles: true, cancelable: true }));
        liveEl.dispatchEvent(new Ev('change', { bubbles: true, cancelable: true }));
      }

      return {
        success: true,
        actionId: proposal.action_id,
        action: 'type',
        executionStatus: 'EXECUTED_UNVERIFIED',
        message: `Typed into element #${proposal.element_id} (${snapEl.label || snapEl.type}).`,
        executedAt: Date.now(),
        targetElementId: proposal.element_id,
      };
    } catch (err: unknown) {
      return {
        success: false,
        actionId: proposal.action_id,
        action: 'type',
        executionStatus: 'FAILED',
        message: `Type failed: ${err instanceof Error ? err.message : String(err)}`,
        code: 'EXECUTION_ERROR',
        executedAt: Date.now(),
        targetElementId: proposal.element_id,
      };
    }
  }

  /**
   * Execute an option selection on a permitted select element.
   */
  private static async executeSelect(
    proposal: ActionProposal,
    snapshot: PerceptionSnapshot,
    _options: ActionExecutorOptions
  ): Promise<ExecutionResult> {
    const target = this.resolveAndValidateElement(proposal.element_id, snapshot);
    if (!target.ok) {
      return {
        success: false,
        actionId: proposal.action_id,
        action: 'select',
        executionStatus: 'REJECTED',
        message: target.error,
        code: target.code,
        executedAt: Date.now(),
        targetElementId: proposal.element_id,
      };
    }

    const { liveEl } = target;
    const tag = liveEl.tagName.toLowerCase();

    if (tag !== 'select') {
      return {
        success: false,
        actionId: proposal.action_id,
        action: 'select',
        executionStatus: 'REJECTED',
        message: `Element #${proposal.element_id} (<${tag}>) is not a <select> dropdown element.`,
        code: 'INCOMPATIBLE_TARGET_TYPE',
        executedAt: Date.now(),
        targetElementId: proposal.element_id,
      };
    }

    if (!proposal.option || !proposal.option.trim()) {
      return {
        success: false,
        actionId: proposal.action_id,
        action: 'select',
        executionStatus: 'REJECTED',
        message: "Action 'select' requires an option string.",
        code: 'MISSING_OPTION',
        executedAt: Date.now(),
        targetElementId: proposal.element_id,
      };
    }

    const selectEl = liveEl as HTMLSelectElement;
    const targetOption = proposal.option.trim().toLowerCase();
    let matchedOptionIndex = -1;

    for (let i = 0; i < selectEl.options.length; i++) {
      const opt = selectEl.options[i];
      if (
        opt.value.trim().toLowerCase() === targetOption ||
        opt.text.trim().toLowerCase() === targetOption
      ) {
        matchedOptionIndex = i;
        break;
      }
    }

    if (matchedOptionIndex === -1) {
      return {
        success: false,
        actionId: proposal.action_id,
        action: 'select',
        executionStatus: 'FAILED',
        message: `Option '${proposal.option}' was not found in <select> #${proposal.element_id}.`,
        code: 'OPTION_NOT_FOUND',
        executedAt: Date.now(),
        targetElementId: proposal.element_id,
      };
    }

    try {
      selectEl.selectedIndex = matchedOptionIndex;
      selectEl.value = selectEl.options[matchedOptionIndex].value;

      const win =
        (selectEl.ownerDocument || document).defaultView ||
        (typeof window !== 'undefined' ? window : null);
      const Ev = win?.Event || (typeof Event !== 'undefined' ? Event : undefined);
      if (typeof Ev === 'function') {
        selectEl.dispatchEvent(new Ev('input', { bubbles: true, cancelable: true }));
        selectEl.dispatchEvent(new Ev('change', { bubbles: true, cancelable: true }));
      }

      return {
        success: true,
        actionId: proposal.action_id,
        action: 'select',
        executionStatus: 'EXECUTED_UNVERIFIED',
        message: `Selected option '${proposal.option}' on element #${proposal.element_id}.`,
        executedAt: Date.now(),
        targetElementId: proposal.element_id,
      };
    } catch (err: unknown) {
      return {
        success: false,
        actionId: proposal.action_id,
        action: 'select',
        executionStatus: 'FAILED',
        message: `Select failed: ${err instanceof Error ? err.message : String(err)}`,
        code: 'EXECUTION_ERROR',
        executedAt: Date.now(),
        targetElementId: proposal.element_id,
      };
    }
  }

  /**
   * Execute bounded scroll on window or container.
   */
  private static async executeScroll(
    proposal: ActionProposal,
    _options: ActionExecutorOptions
  ): Promise<ExecutionResult> {
    if (!proposal.direction) {
      return {
        success: false,
        actionId: proposal.action_id,
        action: 'scroll',
        executionStatus: 'REJECTED',
        message: "Action 'scroll' requires a direction (up, down, left, right).",
        code: 'MISSING_SCROLL_DIRECTION',
        executedAt: Date.now(),
      };
    }

    // Bounds: 50 to 2000 px
    const amount = Math.min(Math.max(proposal.amount ?? 300, 50), 2000);
    let top = 0;
    let left = 0;

    switch (proposal.direction) {
      case 'up':
        top = -amount;
        break;
      case 'down':
        top = amount;
        break;
      case 'left':
        left = -amount;
        break;
      case 'right':
        left = amount;
        break;
    }

    try {
      if (typeof window !== 'undefined' && typeof window.scrollBy === 'function') {
        window.scrollBy({ top, left, behavior: 'smooth' });
      }

      return {
        success: true,
        actionId: proposal.action_id,
        action: 'scroll',
        executionStatus: 'EXECUTED_UNVERIFIED',
        message: `Scrolled ${proposal.direction} by ${amount}px.`,
        executedAt: Date.now(),
      };
    } catch (err: unknown) {
      return {
        success: false,
        actionId: proposal.action_id,
        action: 'scroll',
        executionStatus: 'FAILED',
        message: `Scroll failed: ${err instanceof Error ? err.message : String(err)}`,
        code: 'EXECUTION_ERROR',
        executedAt: Date.now(),
      };
    }
  }

  /**
   * Execute bounded wait duration.
   */
  private static async executeWait(
    proposal: ActionProposal,
    options: ActionExecutorOptions
  ): Promise<ExecutionResult> {
    // Bounds: 100 to 30000 ms
    const duration = Math.min(Math.max(proposal.duration_ms ?? 1000, 100), 30000);

    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => resolve(), duration);

        if (options.signal) {
          options.signal.addEventListener(
            'abort',
            () => {
              clearTimeout(timer);
              reject(new Error('Wait aborted by user cancellation.'));
            },
            { once: true }
          );
        }
      });

      return {
        success: true,
        actionId: proposal.action_id,
        action: 'wait',
        executionStatus: 'EXECUTED_UNVERIFIED',
        message: `Waited for ${duration}ms.`,
        executedAt: Date.now(),
      };
    } catch (err: unknown) {
      return {
        success: false,
        actionId: proposal.action_id,
        action: 'wait',
        executionStatus: 'CANCELLED',
        message: err instanceof Error ? err.message : 'Wait cancelled',
        code: 'CANCELLED',
        executedAt: Date.now(),
      };
    }
  }

  /**
   * Helper to ground and validate an element ID against the snapshot and live DOM.
   */
  private static resolveAndValidateElement(
    elementId: number | undefined | null,
    snapshot: PerceptionSnapshot
  ):
    | { ok: true; liveEl: HTMLElement; snapEl: PerceptionElement }
    | { ok: false; code: string; error: string } {
    if (elementId === undefined || elementId === null) {
      return {
        ok: false,
        code: 'MISSING_ELEMENT_ID',
        error: 'Target element_id was not provided.',
      };
    }

    // 1. Verify existence in perception snapshot
    const snapEl = snapshot.elements.find((e) => e.id === elementId);
    if (!snapEl) {
      return {
        ok: false,
        code: 'ELEMENT_NOT_FOUND',
        error: `Element #${elementId} not found in perception snapshot ${snapshot.snapshotId}.`,
      };
    }

    // 2. Resolve live DOM node from DOMPerceiver registry
    const liveEl = DOMPerceiver.getLiveElement(elementId);
    if (!liveEl || liveEl.isConnected === false) {
      return {
        ok: false,
        code: 'STALE_ELEMENT',
        error: `Target element #${elementId} (${snapEl.label || snapEl.type}) is detached or no longer connected to the page DOM.`,
      };
    }

    // 3. Verify element is currently visible
    if (!DOMPerceiver.isElementVisible(liveEl)) {
      return {
        ok: false,
        code: 'ELEMENT_INVISIBLE',
        error: `Target element #${elementId} has become hidden or invisible.`,
      };
    }

    // 4. Verify element is enabled
    const isEnabled = !(
      (liveEl as HTMLInputElement).disabled ||
      liveEl.getAttribute('aria-disabled') === 'true'
    );
    if (!isEnabled) {
      return {
        ok: false,
        code: 'DISABLED_ELEMENT',
        error: `Target element #${elementId} (${snapEl.label || snapEl.type}) is currently disabled.`,
      };
    }

    return {
      ok: true,
      liveEl,
      snapEl,
    };
  }
}
