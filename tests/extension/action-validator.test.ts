import { describe, it, expect } from 'vitest';
import { ActionProposalValidator } from '../../extension/shared/action-validator';
import { ActionProposal, SanitizedContext } from '../../extension/shared/types';

describe('ActionProposalValidator', () => {
  const context: SanitizedContext = {
    page_title: 'Checkout Form',
    url_sanitized: 'https://shop.example.com/checkout',
    elements: [
      { id: 1, type: 'button', label: 'Submit Order', value: null },
      { id: 2, type: 'input', label: 'Email Address', value: null },
      { id: 3, type: 'select', label: 'Country', value: null },
    ],
    image_included: false,
  };

  it('validates a legitimate click action proposal', () => {
    const proposal: ActionProposal = {
      action_id: 'act-1',
      action: 'click',
      element_id: 1,
      confidence: 1.0,
      reason: 'Click the submit order button',
    };

    const res = ActionProposalValidator.validate(proposal, context);
    expect(res.valid).toBe(true);
    // Submit order is sensitive keyword, requiring user confirmation
    expect(res.requiresUserConfirmation).toBe(true);
  });

  it('validates a legitimate type action with symbolic value_ref', () => {
    const proposal: ActionProposal = {
      action_id: 'act-2',
      action: 'type',
      element_id: 2,
      value_ref: 'profile.email',
      confidence: 0.95,
      reason: 'Type user email from profile',
    };

    const res = ActionProposalValidator.validate(proposal, context);
    expect(res.valid).toBe(true);
  });

  it('validates a legitimate scroll action with bounded amount', () => {
    const proposal: ActionProposal = {
      action_id: 'act-3',
      action: 'scroll',
      direction: 'down',
      amount: 400,
      confidence: 0.9,
    };

    const res = ActionProposalValidator.validate(proposal, context);
    expect(res.valid).toBe(true);
  });

  it('rejects unsupported action kinds', () => {
    const proposal = {
      action_id: 'act-unsupported',
      action: 'execute_arbitrary_script',
      confidence: 0.5,
    } as unknown as ActionProposal;

    const res = ActionProposalValidator.validate(proposal, context);
    expect(res.valid).toBe(false);
    expect(res.code).toBe('UNSUPPORTED_ACTION');
  });

  it('rejects click actions missing an element_id', () => {
    const proposal: ActionProposal = {
      action_id: 'act-bad',
      action: 'click',
      confidence: 0.8,
    };

    const res = ActionProposalValidator.validate(proposal, context);
    expect(res.valid).toBe(false);
    expect(res.code).toBe('MISSING_ELEMENT_ID');
  });

  it('rejects element IDs not present in the perception context', () => {
    const proposal: ActionProposal = {
      action_id: 'act-hallucinated',
      action: 'click',
      element_id: 9999, // Does not exist in context
      confidence: 0.85,
    };

    const res = ActionProposalValidator.validate(proposal, context);
    expect(res.valid).toBe(false);
    expect(res.code).toBe('ELEMENT_NOT_FOUND');
    expect(res.error).toContain('9999');
  });

  it('rejects type action with raw literal email instead of symbolic reference', () => {
    const proposal: ActionProposal = {
      action_id: 'act-literal',
      action: 'type',
      element_id: 2,
      value_ref: 'alice@company.com', // Literal forbidden
      confidence: 0.9,
    };

    const res = ActionProposalValidator.validate(proposal, context);
    expect(res.valid).toBe(false);
    expect(res.code).toBe('LITERAL_VALUE_FORBIDDEN');
  });

  it('rejects scroll amount out of bounds (< 50 or > 2000)', () => {
    const proposalLow: ActionProposal = {
      action_id: 'act-low',
      action: 'scroll',
      direction: 'down',
      amount: 10,
      confidence: 0.9,
    };
    expect(ActionProposalValidator.validate(proposalLow, context).valid).toBe(false);

    const proposalHigh: ActionProposal = {
      action_id: 'act-high',
      action: 'scroll',
      direction: 'down',
      amount: 5000,
      confidence: 0.9,
    };
    expect(ActionProposalValidator.validate(proposalHigh, context).valid).toBe(false);
  });

  it('rejects wait duration out of bounds (< 100 or > 30000)', () => {
    const proposalWait: ActionProposal = {
      action_id: 'act-wait',
      action: 'wait',
      duration_ms: 60000,
      confidence: 0.9,
    };
    const res = ActionProposalValidator.validate(proposalWait, context);
    expect(res.valid).toBe(false);
    expect(res.code).toBe('OUT_OF_BOUNDS_DURATION');
  });

  it('rejects dangerous script injection in action proposal reason', () => {
    const proposal: ActionProposal = {
      action_id: 'act-inject',
      action: 'wait',
      duration_ms: 1000,
      confidence: 0.9,
      reason: '<script>alert(document.cookie)</script>',
    };

    const res = ActionProposalValidator.validate(proposal, context);
    expect(res.valid).toBe(false);
    expect(res.code).toBe('INJECTION_ATTEMPT');
  });

  it('rejects eval() execution injection in option', () => {
    const proposal: ActionProposal = {
      action_id: 'act-eval',
      action: 'select',
      element_id: 3,
      option: 'eval(window.location)',
      confidence: 0.9,
    };

    const res = ActionProposalValidator.validate(proposal, context);
    expect(res.valid).toBe(false);
    expect(res.code).toBe('INJECTION_ATTEMPT');
  });
});
