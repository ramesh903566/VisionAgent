/**
 * VisionAgent — Client-Side Action Proposal Validator
 *
 * Enforces zero-trust defense on AI-generated action proposals before execution.
 *
 * Rules:
 * - Proposals are untrusted suggestions, never direct execution instructions.
 * - Checks element reference existence against latest perception context.
 * - Prevents arbitrary script injection, eval, or raw credential leakage.
 * - Strictly validates argument bounds (scroll amount, wait durations).
 */

import {
  ActionProposal,
  AgentSettings,
  PerceptionElement,
  PerceptionSnapshot,
  SanitizedContext,
} from './types';
import { extractHostname, matchesDomainRule, mergeAgentSettings } from './agent-settings';

export interface ActionValidationResult {
  valid: boolean;
  error?: string;
  code?: string;
  requiresUserConfirmation?: boolean;
  blockedByDomainRule?: string;
  matchedElement?: PerceptionElement;
}

export interface ActionValidationOptions {
  agentSettings?: Partial<AgentSettings>;
  currentUrl?: string;
}

const SUPPORTED_ACTIONS = new Set([
  'click',
  'type',
  'scroll',
  'select',
  'wait',
  'done',
  'fail',
  'ask_user',
]);

const SENSITIVE_ACTION_KEYWORDS = [
  'delete',
  'remove',
  'pay',
  'checkout',
  'purchase',
  'transfer',
  'confirm payment',
  'submit order',
];

const DESTRUCTIVE_ACTION_KEYWORDS = [
  'delete',
  'remove',
  'destroy',
  'erase',
  'cancel subscription',
  'deactivate',
  'close account',
];

const FINANCIAL_ACTION_KEYWORDS = [
  'pay',
  'checkout',
  'purchase',
  'transfer',
  'confirm payment',
  'submit order',
  'buy now',
  'place order',
  'billing',
];

const FORM_AND_LOGIN_KEYWORDS = [
  'submit',
  'login',
  'log in',
  'sign in',
  'signin',
  'sign up',
  'signup',
  'register',
  'authenticate',
  'password',
];

export class ActionProposalValidator {
  /**
   * Validate an untrusted ActionProposal against client perception context and security constraints.
   */
  static validate(
    proposal: ActionProposal,
    context?: SanitizedContext,
    snapshot?: PerceptionSnapshot,
    options?: ActionValidationOptions
  ): ActionValidationResult {
    // 1. Basic Action Kind
    if (!proposal || !proposal.action) {
      return {
        valid: false,
        code: 'MISSING_ACTION',
        error: 'Action proposal is empty or missing action field.',
      };
    }

    if (!SUPPORTED_ACTIONS.has(proposal.action)) {
      return {
        valid: false,
        code: 'UNSUPPORTED_ACTION',
        error: `Action kind '${proposal.action}' is not supported by the client executor.`,
      };
    }

    // 2. Prevent code execution / injection attempts in reason or options
    const dangerousPatterns = [
      /<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi,
      /javascript:/gi,
      /\beval\s*\(/gi,
      /\bFunction\s*\(/gi,
    ];

    const stringsToCheck = [
      proposal.reason || '',
      proposal.option || '',
      proposal.value_ref || '',
    ];

    for (const str of stringsToCheck) {
      for (const pattern of dangerousPatterns) {
        if (pattern.test(str)) {
          return {
            valid: false,
            code: 'INJECTION_ATTEMPT',
            error:
              'Dangerous script or executable code detected in action proposal.',
          };
        }
      }
    }

    // 3. Snapshot and Element Existence Check
    let matchedElement: PerceptionElement | undefined;
    if (
      (proposal.action === 'click' ||
        proposal.action === 'type' ||
        proposal.action === 'select') &&
      proposal.element_id !== undefined &&
      proposal.element_id !== null
    ) {
      // Check snapshot if available
      if (snapshot && snapshot.elements) {
        matchedElement = snapshot.elements.find((e) => e.id === proposal.element_id);
        if (!matchedElement) {
          return {
            valid: false,
            code: 'ELEMENT_NOT_FOUND',
            error: `Proposed element #${proposal.element_id} was not found in latest perception snapshot ${snapshot.snapshotId}.`,
          };
        }
        if (!matchedElement.isEnabled) {
          return {
            valid: false,
            code: 'DISABLED_ELEMENT',
            error: `Proposed element #${proposal.element_id} (${matchedElement.label || matchedElement.type}) is disabled and cannot be interacted with.`,
          };
        }
      } else if (context?.elements && context.elements.length > 0) {
        const exists = context.elements.some((e) => e.id === proposal.element_id);
        if (!exists) {
          return {
            valid: false,
            code: 'ELEMENT_NOT_FOUND',
            error: `Proposed element #${proposal.element_id} was not found in the latest perception context.`,
          };
        }
      }
    }

    // 4. Per-Action Semantic Rules
    switch (proposal.action) {
      case 'click':
        if (proposal.element_id === undefined || proposal.element_id === null) {
          return {
            valid: false,
            code: 'MISSING_ELEMENT_ID',
            error: "Action 'click' requires a target element_id.",
          };
        }
        break;

      case 'type':
        if (proposal.element_id === undefined || proposal.element_id === null) {
          return {
            valid: false,
            code: 'MISSING_ELEMENT_ID',
            error: "Action 'type' requires a target element_id.",
          };
        }
        if (!proposal.value_ref || !proposal.value_ref.trim()) {
          return {
            valid: false,
            code: 'MISSING_VALUE_REF',
            error: "Action 'type' requires a symbolic value_ref.",
          };
        }
        // value_ref must be symbolic (e.g. profile.email), never a literal secret
        if (proposal.value_ref.includes('@')) {
          return {
            valid: false,
            code: 'LITERAL_VALUE_FORBIDDEN',
            error:
              "Action 'type' value_ref must be a symbolic reference, not a raw email or literal.",
          };
        }
        break;

      case 'scroll':
        if (!proposal.direction) {
          return {
            valid: false,
            code: 'MISSING_SCROLL_DIRECTION',
            error: "Action 'scroll' requires a direction (up, down, left, right).",
          };
        }
        if (
          proposal.amount === undefined ||
          proposal.amount === null ||
          proposal.amount < 50 ||
          proposal.amount > 2000
        ) {
          return {
            valid: false,
            code: 'OUT_OF_BOUNDS_AMOUNT',
            error: "Action 'scroll' amount must be bounded between 50 and 2000 pixels.",
          };
        }
        break;

      case 'select':
        if (proposal.element_id === undefined || proposal.element_id === null) {
          return {
            valid: false,
            code: 'MISSING_ELEMENT_ID',
            error: "Action 'select' requires a target element_id.",
          };
        }
        if (!proposal.option || !proposal.option.trim()) {
          return {
            valid: false,
            code: 'MISSING_OPTION',
            error: "Action 'select' requires an option string.",
          };
        }
        break;

      case 'wait':
        if (
          proposal.duration_ms === undefined ||
          proposal.duration_ms === null ||
          proposal.duration_ms < 100 ||
          proposal.duration_ms > 30000
        ) {
          return {
            valid: false,
            code: 'OUT_OF_BOUNDS_DURATION',
            error: "Action 'wait' duration must be bounded between 100 and 30000 ms.",
          };
        }
        break;

      case 'done':
      case 'fail':
      case 'ask_user':
        if (!proposal.reason || !proposal.reason.trim()) {
          return {
            valid: false,
            code: 'MISSING_REASON',
            error: `Action '${proposal.action}' requires an explanatory reason.`,
          };
        }
        break;
    }

    // 5. Confidence Bounds Check
    if (
      proposal.confidence === undefined ||
      proposal.confidence === null ||
      proposal.confidence < 0.0 ||
      proposal.confidence > 1.0
    ) {
      return {
        valid: false,
        code: 'INVALID_CONFIDENCE',
        error: 'Confidence score must be between 0.0 and 1.0.',
      };
    }

    // 6. Check for high-risk / irreversible actions requiring explicit user confirmation
    const reasonLower = (proposal.reason || '').toLowerCase();
    const elementTextLower = [
      matchedElement?.label || '',
      matchedElement?.attributes?.id || '',
      matchedElement?.role || '',
      matchedElement?.type || '',
    ]
      .join(' ')
      .toLowerCase();
    const combinedText = `${reasonLower} ${elementTextLower}`.trim();

    if (!options?.agentSettings) {
      const isSensitive = SENSITIVE_ACTION_KEYWORDS.some((kw) => reasonLower.includes(kw));
      return {
        valid: true,
        requiresUserConfirmation: isSensitive,
        matchedElement,
      };
    }

    const effectiveSettings = mergeAgentSettings(options.agentSettings);
    const activeUrl =
      options.currentUrl || snapshot?.urlSanitized || snapshot?.url || context?.url_sanitized || '';
    const isInteractiveAction =
      proposal.action === 'click' ||
      proposal.action === 'type' ||
      proposal.action === 'select' ||
      proposal.action === 'scroll';

    // Site-specific blocked domain rule: never auto-act on blocked domains
    const blockedDomain = matchesDomainRule(activeUrl, effectiveSettings.siteRules.blockedDomains);
    if (blockedDomain && isInteractiveAction) {
      return {
        valid: true,
        requiresUserConfirmation: true,
        blockedByDomainRule: blockedDomain,
        matchedElement,
      };
    }

    if (effectiveSettings.actionPermissionLevel === 'ask_every') {
      const needsConfirm =
        proposal.action === 'click' ||
        proposal.action === 'type' ||
        proposal.action === 'select';
      return {
        valid: true,
        requiresUserConfirmation: needsConfirm,
        matchedElement,
      };
    }

    if (effectiveSettings.actionPermissionLevel === 'autonomous') {
      return {
        valid: true,
        requiresUserConfirmation: false,
        matchedElement,
      };
    }

    // Smart Approval (Recommended):
    // Auto-executes safe read/navigation actions (scroll, wait, filtering), pauses on high-risk or destructive actions.
    let requiresConfirm = DESTRUCTIVE_ACTION_KEYWORDS.some((kw) => combinedText.includes(kw));

    if (!requiresConfirm && effectiveSettings.confirmations.financialAndCheckout) {
      requiresConfirm = FINANCIAL_ACTION_KEYWORDS.some((kw) => combinedText.includes(kw));
    }

    if (!requiresConfirm && effectiveSettings.confirmations.formSubmissionsAndLogins) {
      const isPasswordTarget =
        matchedElement?.type === 'password' || matchedElement?.piiType === 'password';
      requiresConfirm =
        isPasswordTarget || FORM_AND_LOGIN_KEYWORDS.some((kw) => combinedText.includes(kw));
    }

    if (!requiresConfirm && effectiveSettings.confirmations.crossDomainNavigation && isInteractiveAction) {
      const currentHost = extractHostname(activeUrl);
      const urlMatches = `${proposal.reason || ''} ${matchedElement?.label || ''}`.match(
        /https?:\/\/[^\s"'<>]+/gi
      );
      if (urlMatches && currentHost) {
        requiresConfirm = urlMatches.some((candidateUrl) => {
          const targetHost = extractHostname(candidateUrl);
          return Boolean(targetHost && targetHost !== currentHost);
        });
      }
      if (!requiresConfirm && /\b(external site|cross-domain|different domain|new domain)\b/i.test(combinedText)) {
        requiresConfirm = true;
      }
    }

    return {
      valid: true,
      requiresUserConfirmation: requiresConfirm,
      matchedElement,
    };
  }
}
