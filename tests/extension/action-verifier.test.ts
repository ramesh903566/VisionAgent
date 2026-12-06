import { describe, it, expect, beforeEach } from 'vitest';
import { JSDOM } from 'jsdom';
import { ActionVerifier } from '../../extension/content/action-verifier';
import { DOMPerceiver } from '../../extension/content/dom-perceiver';
import { TokenVault } from '../../extension/shared/privacy-pipeline';
import {
  ActionProposal,
  PerceptionSnapshot,
  TaskSuccessCriterion,
} from '../../extension/shared/types';

describe('ActionVerifier', () => {
  beforeEach(() => {
    TokenVault.getInstance().clear();
    DOMPerceiver.clearLiveElements();
  });

  const createMockSnapshot = (
    tabId: number,
    generationId: number,
    url: string,
    title: string,
    elements: any[] = []
  ): PerceptionSnapshot => ({
    snapshotId: `snap_tab${tabId}_gen${generationId}`,
    generationId,
    tabId,
    url,
    urlSanitized: url.split('?')[0],
    title,
    elements: elements.map((e) => ({
      ...e,
      isVisible: e.isVisible ?? true,
      isEnabled: e.isEnabled ?? true,
      isInteractive: e.isInteractive ?? true,
    })),
    redactedTokensCount: 0,
    capturedAt: Date.now(),
  });

  describe('Snapshot Correlation & Security Controls', () => {
    it('rejects verification when pre- and post-snapshots have tab mismatch', () => {
      const pre = createMockSnapshot(1, 1, 'https://example.com', 'Page 1');
      const post = createMockSnapshot(2, 2, 'https://example.com/next', 'Page 2');

      const proposal: ActionProposal = {
        action_id: 'act-1',
        action: 'click',
        element_id: 1,
        confidence: 1.0,
      };

      const result = ActionVerifier.verifyAction(proposal, pre, post);
      expect(result.isVerified).toBe(false);
      expect(result.status).toBe('VERIFICATION_FAILED');
      expect(result.reasonCode).toBe('TAB_MISMATCH');
      expect(result.retryEligible).toBe(false);
    });

    it('rejects verification when post-snapshot has backwards or stale generation ID', () => {
      const pre = createMockSnapshot(1, 5, 'https://example.com', 'Page');
      const post = createMockSnapshot(1, 3, 'https://example.com', 'Page');

      const proposal: ActionProposal = {
        action_id: 'act-2',
        action: 'click',
        element_id: 1,
        confidence: 1.0,
      };

      const result = ActionVerifier.verifyAction(proposal, pre, post);
      expect(result.isVerified).toBe(false);
      expect(result.reasonCode).toBe('STALE_POST_SNAPSHOT');
    });
  });

  describe('Click Action Verification', () => {
    it('verifies click when navigation URL changes', () => {
      const pre = createMockSnapshot(1, 1, 'https://example.com/dashboard', 'Dashboard', [
        { id: 1, type: 'button', label: 'View Profile', value: null, isInteractive: true, isVisible: true },
      ]);
      const post = createMockSnapshot(1, 2, 'https://example.com/profile', 'User Profile', [
        { id: 1, type: 'heading', label: 'User Profile', value: null, isInteractive: false, isVisible: true },
      ]);

      const proposal: ActionProposal = {
        action_id: 'click-nav-1',
        action: 'click',
        element_id: 1,
        confidence: 1.0,
      };

      const result = ActionVerifier.verifyAction(proposal, pre, post);
      expect(result.isVerified).toBe(true);
      expect(result.status).toBe('VERIFIED');
      expect(result.reasonCode).toBe('CLICK_NAVIGATION_VERIFIED');
      expect(result.evidence.urlChanged).toBe(true);
      expect(result.evidence.matchedExpectedOutcome).toBe(true);
    });

    it('verifies click when page title changes', () => {
      const pre = createMockSnapshot(1, 1, 'https://example.com/tab', 'Initial Title', [
        { id: 1, type: 'button', label: 'Update Tab', value: null, isInteractive: true, isVisible: true },
      ]);
      const post = createMockSnapshot(1, 2, 'https://example.com/tab', 'Updated Title', [
        { id: 1, type: 'button', label: 'Update Tab', value: null, isInteractive: true, isVisible: true },
      ]);

      const proposal: ActionProposal = {
        action_id: 'click-title-1',
        action: 'click',
        element_id: 1,
        confidence: 1.0,
      };

      const result = ActionVerifier.verifyAction(proposal, pre, post);
      expect(result.isVerified).toBe(true);
      expect(result.reasonCode).toBe('CLICK_TITLE_CHANGED');
      expect(result.evidence.titleChanged).toBe(true);
    });

    it('verifies click when target element is removed from DOM (e.g. dismissed modal, removed item)', () => {
      const pre = createMockSnapshot(1, 1, 'https://example.com', 'List', [
        { id: 1, type: 'button', label: 'Dismiss Banner', value: null, isInteractive: true, isVisible: true, attributes: { domId: 'banner-close' } },
        { id: 2, type: 'text', label: 'Welcome to App', value: null, isInteractive: false, isVisible: true },
      ]);
      const post = createMockSnapshot(1, 2, 'https://example.com', 'List', [
        { id: 2, type: 'text', label: 'Welcome to App', value: null, isInteractive: false, isVisible: true },
      ]);

      const proposal: ActionProposal = {
        action_id: 'click-remove-1',
        action: 'click',
        element_id: 1,
        confidence: 1.0,
      };

      const result = ActionVerifier.verifyAction(proposal, pre, post);
      expect(result.isVerified).toBe(true);
      expect(result.reasonCode).toBe('ELEMENT_DISAPPEARED_AS_EXPECTED');
      expect(result.evidence.observedChanges.length).toBeGreaterThan(0);
    });

    it('verifies click when element attributes toggle (e.g. aria-expanded changes)', () => {
      const pre = createMockSnapshot(1, 1, 'https://example.com', 'Accordion', [
        {
          id: 1,
          type: 'button',
          label: 'FAQ Details',
          value: null,
          isInteractive: true,
          isVisible: true,
          attributes: { domId: 'faq-btn', 'aria-expanded': 'false' },
        },
      ]);
      const post = createMockSnapshot(1, 2, 'https://example.com', 'Accordion', [
        {
          id: 1,
          type: 'button',
          label: 'FAQ Details',
          value: null,
          isInteractive: true,
          isVisible: true,
          attributes: { domId: 'faq-btn', 'aria-expanded': 'true' },
        },
        { id: 2, type: 'text', label: 'Here is the answered question.', value: null, isInteractive: false, isVisible: true },
      ]);

      const proposal: ActionProposal = {
        action_id: 'click-attr-1',
        action: 'click',
        element_id: 1,
        confidence: 1.0,
      };

      const result = ActionVerifier.verifyAction(proposal, pre, post);
      expect(result.isVerified).toBe(true);
      expect(result.reasonCode).toBe('ELEMENT_STATE_CHANGED');
      expect(result.evidence.elementStateChanged).toBe(true);
    });

    it('detects no-op click when click produces zero observable state change', () => {
      const pre = createMockSnapshot(1, 1, 'https://example.com', 'Static Page', [
        { id: 1, type: 'button', label: 'No-Op Button', value: null, isInteractive: true, isVisible: true, attributes: { domId: 'noop-btn' } },
      ]);
      const post = createMockSnapshot(1, 2, 'https://example.com', 'Static Page', [
        { id: 1, type: 'button', label: 'No-Op Button', value: null, isInteractive: true, isVisible: true, attributes: { domId: 'noop-btn' } },
      ]);

      const proposal: ActionProposal = {
        action_id: 'click-noop-1',
        action: 'click',
        element_id: 1,
        confidence: 1.0,
      };

      const result = ActionVerifier.verifyAction(proposal, pre, post);
      expect(result.isVerified).toBe(false);
      expect(result.status).toBe('VERIFICATION_FAILED');
      expect(result.reasonCode).toBe('CLICK_NO_OBSERVABLE_EFFECT');
      expect(result.explanation).toContain('no observable effect on page state');
      expect(result.retryEligible).toBe(true);
    });
  });

  describe('Type Action Verification', () => {
    it('verifies type action when input value is updated with expected string', () => {
      const pre = createMockSnapshot(1, 1, 'https://example.com/form', 'Form', [
        { id: 2, type: 'input', label: 'Search term', value: '', isInteractive: true, isVisible: true, attributes: { domId: 'search-input' } },
      ]);
      const post = createMockSnapshot(1, 2, 'https://example.com/form', 'Form', [
        { id: 2, type: 'input', label: 'Search term', value: 'vitest runners', isInteractive: true, isVisible: true, attributes: { domId: 'search-input' } },
      ]);

      const proposal: ActionProposal = {
        action_id: 'type-act-1',
        action: 'type',
        element_id: 2,
        value_ref: 'vitest runners',
        confidence: 1.0,
      };

      const result = ActionVerifier.verifyAction(proposal, pre, post);
      expect(result.isVerified).toBe(true);
      expect(result.reasonCode).toBe('INPUT_VALUE_UPDATED');
      expect(result.evidence.elementStateChanged).toBe(true);
    });

    it('verifies type action with TokenVault masked sensitive reference without leaking secret in explanation', () => {
      const vault = TokenVault.getInstance();
      const token = vault.tokenize('EMAIL', 'sensitive_customer_email@example.com');

      const pre = createMockSnapshot(1, 1, 'https://example.com/login', 'Login', [
        { id: 3, type: 'input', label: 'Email address', value: '', isInteractive: true, isVisible: true, attributes: { domId: 'email-input' } },
      ]);
      const post = createMockSnapshot(1, 2, 'https://example.com/login', 'Login', [
        {
          id: 3,
          type: 'input',
          label: 'Email address',
          value: 'sensitive_customer_email@example.com',
          isInteractive: true,
          isVisible: true,
          attributes: { domId: 'email-input' },
        },
      ]);

      const proposal: ActionProposal = {
        action_id: 'type-token-1',
        action: 'type',
        element_id: 3,
        value_ref: token,
        confidence: 1.0,
      };

      const result = ActionVerifier.verifyAction(proposal, pre, post);
      expect(result.isVerified).toBe(true);
      expect(result.reasonCode).toBe('INPUT_VALUE_UPDATED');
      // Verify raw secret is NOT leaked in explanation or evidence
      expect(result.explanation).not.toContain('sensitive_customer_email@example.com');
      expect(result.evidence.observedChanges.join(' ')).not.toContain('sensitive_customer_email@example.com');
    });

    it('fails verification when input value remains empty or unchanged after type action', () => {
      const pre = createMockSnapshot(1, 1, 'https://example.com/form', 'Form', [
        { id: 2, type: 'input', label: 'Name', value: '', isInteractive: true, isVisible: true, attributes: { domId: 'name-input' } },
      ]);
      const post = createMockSnapshot(1, 2, 'https://example.com/form', 'Form', [
        { id: 2, type: 'input', label: 'Name', value: '', isInteractive: true, isVisible: true, attributes: { domId: 'name-input' } },
      ]);

      const proposal: ActionProposal = {
        action_id: 'type-fail-1',
        action: 'type',
        element_id: 2,
        value_ref: 'Alice',
        confidence: 1.0,
      };

      const result = ActionVerifier.verifyAction(proposal, pre, post);
      expect(result.isVerified).toBe(false);
      expect(result.reasonCode).toBe('INPUT_VALUE_UNCHANGED');
      expect(result.retryEligible).toBe(true);
    });
  });

  describe('Select Action Verification', () => {
    it('verifies select action when option changes to expected value', () => {
      const pre = createMockSnapshot(1, 1, 'https://example.com', 'Settings', [
        { id: 4, type: 'select', label: 'Country', value: 'US', isInteractive: true, isVisible: true, attributes: { domId: 'country-select' } },
      ]);
      const post = createMockSnapshot(1, 2, 'https://example.com', 'Settings', [
        { id: 4, type: 'select', label: 'Country', value: 'CA', isInteractive: true, isVisible: true, attributes: { domId: 'country-select' } },
      ]);

      const proposal: ActionProposal = {
        action_id: 'select-1',
        action: 'select',
        element_id: 4,
        value_ref: 'CA',
        confidence: 1.0,
      };

      const result = ActionVerifier.verifyAction(proposal, pre, post);
      expect(result.isVerified).toBe(true);
      expect(result.reasonCode).toBe('SELECT_OPTION_UPDATED');
    });

    it('fails select verification when option value did not update', () => {
      const pre = createMockSnapshot(1, 1, 'https://example.com', 'Settings', [
        { id: 4, type: 'select', label: 'Country', value: 'US', isInteractive: true, isVisible: true, attributes: { domId: 'country-select' } },
      ]);
      const post = createMockSnapshot(1, 2, 'https://example.com', 'Settings', [
        { id: 4, type: 'select', label: 'Country', value: 'US', isInteractive: true, isVisible: true, attributes: { domId: 'country-select' } },
      ]);

      const proposal: ActionProposal = {
        action_id: 'select-fail-1',
        action: 'select',
        element_id: 4,
        value_ref: 'CA',
        confidence: 1.0,
      };

      const result = ActionVerifier.verifyAction(proposal, pre, post);
      expect(result.isVerified).toBe(false);
      expect(result.reasonCode).toBe('SELECT_OPTION_UNCHANGED');
    });
  });

  describe('Scroll & Wait Action Verification', () => {
    it('verifies scroll when viewport coordinates move in requested direction', () => {
      const pre = createMockSnapshot(1, 1, 'https://example.com', 'Page');
      const post = createMockSnapshot(1, 2, 'https://example.com', 'Page');

      const proposal: ActionProposal = {
        action_id: 'scroll-1',
        action: 'scroll',
        direction: 'down',
        amount: 300,
        confidence: 1.0,
      };

      const result = ActionVerifier.verifyAction(proposal, pre, post, {
        preScroll: { x: 0, y: 0 },
        postScroll: { x: 0, y: 300 },
      });

      expect(result.isVerified).toBe(true);
      expect(result.reasonCode).toBe('SCROLL_MOVED');
    });

    it('verifies scroll boundary reached gracefully without false failure', () => {
      const pre = createMockSnapshot(1, 1, 'https://example.com', 'Page');
      const post = createMockSnapshot(1, 2, 'https://example.com', 'Page');

      const proposal: ActionProposal = {
        action_id: 'scroll-boundary-1',
        action: 'scroll',
        direction: 'up',
        amount: 300,
        confidence: 1.0,
      };

      // Already at top y: 0
      const result = ActionVerifier.verifyAction(proposal, pre, post, {
        preScroll: { x: 0, y: 0 },
        postScroll: { x: 0, y: 0 },
      });

      expect(result.isVerified).toBe(true);
      expect(result.reasonCode).toBe('SCROLL_BOUNDARY_REACHED');
    });

    it('verifies wait action as satisfied duration', () => {
      const pre = createMockSnapshot(1, 1, 'https://example.com', 'Page');
      const post = createMockSnapshot(1, 2, 'https://example.com', 'Page');

      const proposal: ActionProposal = {
        action_id: 'wait-1',
        action: 'wait',
        duration_ms: 500,
        confidence: 1.0,
      };

      const result = ActionVerifier.verifyAction(proposal, pre, post);
      expect(result.isVerified).toBe(true);
      expect(result.reasonCode).toBe('WAIT_COMPLETED');
    });

    it('verifies terminal actions (done, fail, ask_user)', () => {
      const pre = createMockSnapshot(1, 1, 'https://example.com', 'Page');
      const post = createMockSnapshot(1, 2, 'https://example.com', 'Page');

      const doneProp: ActionProposal = { action_id: 'done-1', action: 'done', confidence: 1.0 };
      const failProp: ActionProposal = { action_id: 'fail-1', action: 'fail', confidence: 1.0 };
      const askProp: ActionProposal = { action_id: 'ask-1', action: 'ask_user', question: 'Confirm?', confidence: 1.0 };

      expect(ActionVerifier.verifyAction(doneProp, pre, post).isVerified).toBe(true);
      expect(ActionVerifier.verifyAction(failProp, pre, post).isVerified).toBe(true);
      expect(ActionVerifier.verifyAction(askProp, pre, post).isVerified).toBe(true);
    });
  });

  describe('Consequential Action Safety Gate & Recovery Boundary', () => {
    it('identifies consequential keywords across labels, domIds, and proposal reason', () => {
      const payProposal: ActionProposal = {
        action_id: 'p-1',
        action: 'click',
        reason: 'Proceed to checkout payment',
      };
      expect(ActionVerifier.isConsequential(payProposal)).toBe(true);

      const delProposal: ActionProposal = {
        action_id: 'd-1',
        action: 'click',
        reason: 'Click the button',
      };
      const delEl = { id: 1, type: 'button', label: 'Delete Account', value: null, isInteractive: true };
      expect(ActionVerifier.isConsequential(delProposal, delEl)).toBe(true);

      const safeProposal: ActionProposal = {
        action_id: 's-1',
        action: 'click',
        reason: 'Open navigation dropdown',
      };
      const safeEl = { id: 2, type: 'button', label: 'Menu', value: null, isInteractive: true };
      expect(ActionVerifier.isConsequential(safeProposal, safeEl)).toBe(false);
    });

    it('strictly forbids automated recovery / retries on consequential actions', () => {
      const pre = createMockSnapshot(1, 1, 'https://example.com', 'Cart', [
        { id: 1, type: 'button', label: 'Confirm Payment $100', value: null, isInteractive: true, isVisible: true },
      ]);
      const post = createMockSnapshot(1, 2, 'https://example.com', 'Cart', [
        { id: 1, type: 'button', label: 'Confirm Payment $100', value: null, isInteractive: true, isVisible: true },
      ]);

      const proposal: ActionProposal = {
        action_id: 'pay-act-1',
        action: 'click',
        element_id: 1,
        confidence: 1.0,
        reason: 'Confirm payment',
      };

      const result = ActionVerifier.verifyAction(proposal, pre, post);
      expect(result.isVerified).toBe(false);
      // Consequential actions MUST NOT be retry eligible
      expect(result.retryEligible).toBe(false);

      const recovery = ActionVerifier.createRecoveryProposal(proposal, pre, post, 0);
      expect(recovery).toBeNull();
    });

    it('creates bounded recovery proposal for non-consequential action by re-grounding target in fresh snapshot', () => {
      const pre = createMockSnapshot(1, 1, 'https://example.com', 'App', [
        { id: 5, type: 'button', label: 'Save Draft', value: null, isInteractive: true, isVisible: true, attributes: { domId: 'save-draft-btn' } },
      ]);
      // In fresh snapshot, dynamic DOM reordering shifted Save Draft to ID 12
      const fresh = createMockSnapshot(1, 2, 'https://example.com', 'App', [
        { id: 1, type: 'button', label: 'Random Ad', value: null, isInteractive: true, isVisible: true },
        { id: 12, type: 'button', label: 'Save Draft', value: null, isInteractive: true, isVisible: true, attributes: { domId: 'save-draft-btn' } },
      ]);

      const failedProposal: ActionProposal = {
        action_id: 'act-save-1',
        action: 'click',
        element_id: 5,
        confidence: 1.0,
        reason: 'Save document draft',
      };

      const recovery = ActionVerifier.createRecoveryProposal(failedProposal, pre, fresh, 0, 2);
      expect(recovery).not.toBeNull();
      expect(recovery!.proposal.element_id).toBe(12);
      expect(recovery!.proposal.action_id).toBe('act-save-1_retry_1');
      expect(recovery!.reGroundedElement.id).toBe(12);
    });

    it('halts recovery when max retry attempts reached', () => {
      const pre = createMockSnapshot(1, 1, 'https://example.com', 'App', [
        { id: 5, type: 'button', label: 'Submit', value: null, isInteractive: true, isVisible: true },
      ]);
      const fresh = createMockSnapshot(1, 2, 'https://example.com', 'App', [
        { id: 5, type: 'button', label: 'Submit', value: null, isInteractive: true, isVisible: true },
      ]);

      const proposal: ActionProposal = { action_id: 'act-1', action: 'click', element_id: 5 };
      // Current retries 2 >= maxRetries 2 -> null
      const recovery = ActionVerifier.createRecoveryProposal(proposal, pre, fresh, 2, 2);
      expect(recovery).toBeNull();
    });
  });

  describe('Explicit Task Completion Verification', () => {
    it('verifies task completion when all explicit criteria are satisfied', () => {
      const snapshot = createMockSnapshot(1, 3, 'https://example.com/checkout/success?ref=123', 'Order Confirmed', [
        { id: 10, type: 'heading', label: 'Thank you for your order!', value: null, isInteractive: false, isVisible: true },
        { id: 11, type: 'text', label: 'Order #98765 confirmed', value: null, isInteractive: false, isVisible: true },
      ]);

      const criteria: TaskSuccessCriterion[] = [
        { id: 'c1', description: 'URL should be success page', type: 'url_contains', expected: '/checkout/success' },
        { id: 'c2', description: 'Heading confirms order', type: 'element_text_matches', expected: 'thank you for your order' },
      ];

      const history = [
        {
          actionId: 'act-1',
          taskId: 'task-100',
          action: 'click' as const,
          status: 'VERIFIED' as const,
          executionStatus: 'VERIFIED' as const,
          isVerified: true,
          reasonCode: 'TARGET_REMOVED',
          explanation: 'Verified',
          evidence: {
            preSnapshotId: '1',
            postSnapshotId: '2',
            urlChanged: true,
            titleChanged: false,
            elementStateChanged: true,
            observedChanges: [],
            matchedExpectedOutcome: true,
          },
          retryEligible: false,
          retryCount: 0,
          maxRetries: 2,
          verifiedAt: Date.now(),
        },
      ];

      const completion = ActionVerifier.verifyTaskCompletion('task-100', criteria, snapshot, history);
      expect(completion.isComplete).toBe(true);
      expect(completion.status).toBe('TASK_COMPLETED');
      expect(completion.satisfiedCriteria).toEqual(['c1', 'c2']);
      expect(completion.missingCriteria).toHaveLength(0);
    });

    it('marks task INCOMPLETE when one or more explicit criteria are not met', () => {
      const snapshot = createMockSnapshot(1, 2, 'https://example.com/cart', 'Cart', [
        { id: 1, type: 'heading', label: 'Your Cart Items', value: null, isInteractive: false, isVisible: true },
      ]);

      const criteria: TaskSuccessCriterion[] = [
        { id: 'c1', description: 'URL is success', type: 'url_contains', expected: '/checkout/success' },
      ];

      const completion = ActionVerifier.verifyTaskCompletion('task-200', criteria, snapshot, []);
      expect(completion.isComplete).toBe(false);
      expect(completion.status).toBe('INCOMPLETE');
      expect(completion.missingCriteria).toEqual(['c1']);
    });

    it('does NOT treat done proposal alone as proof of completion when criteria are missing', () => {
      const snapshot = createMockSnapshot(1, 1, 'https://example.com/still-on-form', 'Form Page', []);
      const criteria: TaskSuccessCriterion[] = [
        { id: 'c1', description: 'Requires confirmed text', type: 'element_text_matches', expected: 'Application Submitted' },
      ];

      const completion = ActionVerifier.verifyTaskCompletion('task-300', criteria, snapshot, []);
      expect(completion.isComplete).toBe(false);
      expect(completion.status).toBe('INCOMPLETE');
    });
  });
});
