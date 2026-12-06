import { describe, it, expect, beforeEach } from 'vitest';
import { JSDOM } from 'jsdom';
import { ActionExecutor } from '../../extension/content/action-executor';
import { DOMPerceiver } from '../../extension/content/dom-perceiver';
import { TokenVault } from '../../extension/shared/privacy-pipeline';
import { ActionProposal } from '../../extension/shared/types';

describe('ActionExecutor', () => {
  beforeEach(() => {
    TokenVault.getInstance().clear();
    DOMPerceiver.clearLiveElements();
  });

  const setupTestDom = (htmlBody: string) => {
    const fullHtml = `
      <!DOCTYPE html>
      <html>
        <head><title>Executor Testbed</title></head>
        <body>${htmlBody}</body>
      </html>
    `;
    const dom = new JSDOM(fullHtml, { url: 'https://example.com/test' });
    const snapshot = DOMPerceiver.captureSnapshot(100, dom.window.document);
    return { dom, snapshot };
  };

  it('executes a valid click on an eligible button and triggers DOM click event', async () => {
    const { dom, snapshot } = setupTestDom(`
      <button id="btn-save">Save Progress</button>
    `);

    const button = dom.window.document.getElementById('btn-save') as HTMLButtonElement;
    let clicked = false;
    button.addEventListener('click', () => {
      clicked = true;
    });

    const btnSnap = snapshot.elements.find((e) => e.label === 'Save Progress')!;
    expect(btnSnap).toBeDefined();

    const proposal: ActionProposal = {
      action_id: 'act-click-1',
      action: 'click',
      element_id: btnSnap.id,
      confidence: 1.0,
      reason: 'Click the save progress button',
    };

    const result = await ActionExecutor.executeAction(proposal, snapshot);

    expect(result.success).toBe(true);
    expect(result.executionStatus).toBe('EXECUTED_UNVERIFIED');
    expect(result.code).toBeUndefined();
    expect(clicked).toBe(true);
    expect(result.message).toContain('Clicked element #');
  });

  it('pauses consequential action with AWAITING_CONFIRMATION unless userConfirmed is true', async () => {
    const { dom, snapshot } = setupTestDom(`
      <button id="btn-delete">Delete Account</button>
    `);

    const button = dom.window.document.getElementById('btn-delete') as HTMLButtonElement;
    let deleted = false;
    button.addEventListener('click', () => {
      deleted = true;
    });

    const btnSnap = snapshot.elements.find((e) => e.label === 'Delete Account')!;

    const proposal: ActionProposal = {
      action_id: 'act-delete-1',
      action: 'click',
      element_id: btnSnap.id,
      confidence: 1.0,
      reason: 'Delete account permanently',
    };

    // 1. Without user confirmation: must pause
    const unconfirmedRes = await ActionExecutor.executeAction(proposal, snapshot, {
      userConfirmed: false,
    });
    expect(unconfirmedRes.success).toBe(false);
    expect(unconfirmedRes.executionStatus).toBe('AWAITING_CONFIRMATION');
    expect(unconfirmedRes.code).toBe('CONFIRMATION_REQUIRED');
    expect(unconfirmedRes.requiresUserConfirmation).toBe(true);
    expect(deleted).toBe(false);

    // 2. With user confirmation: must proceed and execute
    const confirmedRes = await ActionExecutor.executeAction(proposal, snapshot, {
      userConfirmed: true,
    });
    expect(confirmedRes.success).toBe(true);
    expect(confirmedRes.executionStatus).toBe('EXECUTED_UNVERIFIED');
    expect(deleted).toBe(true);
  });

  it('types into an authorized input with symbolic TokenVault resolution', async () => {
    const { dom, snapshot } = setupTestDom(`
      <input type="email" id="user-email" placeholder="Enter email" />
    `);

    const input = dom.window.document.getElementById('user-email') as HTMLInputElement;
    let inputEventFired = false;
    let changeEventFired = false;

    input.addEventListener('input', () => {
      inputEventFired = true;
    });
    input.addEventListener('change', () => {
      changeEventFired = true;
    });

    const inputSnap = snapshot.elements.find((e) => e.type === 'input')!;

    // Store real value inside TokenVault
    const token = TokenVault.getInstance().tokenize('EMAIL', 'engineer@visionagent.ai');
    expect(token).toBe('[EMAIL_1]');

    const proposal: ActionProposal = {
      action_id: 'act-type-1',
      action: 'type',
      element_id: inputSnap.id,
      value_ref: token,
      confidence: 0.95,
      reason: 'Type user email address',
    };

    const result = await ActionExecutor.executeAction(proposal, snapshot);

    expect(result.success).toBe(true);
    expect(result.executionStatus).toBe('EXECUTED_UNVERIFIED');
    expect(input.value).toBe('engineer@visionagent.ai');
    expect(inputEventFired).toBe(true);
    expect(changeEventFired).toBe(true);

    // Privacy guarantee: resolved secret never echoed in status message
    expect(result.message).not.toContain('engineer@visionagent.ai');
  });

  it('resolves symbolic reference from profileData option', async () => {
    const { dom, snapshot } = setupTestDom(`
      <input type="text" id="username" placeholder="Username" />
    `);

    const input = dom.window.document.getElementById('username') as HTMLInputElement;
    const inputSnap = snapshot.elements.find((e) => e.type === 'input')!;

    const proposal: ActionProposal = {
      action_id: 'act-type-profile',
      action: 'type',
      element_id: inputSnap.id,
      value_ref: 'profile.username',
      confidence: 0.98,
      reason: 'Type profile username',
    };

    const result = await ActionExecutor.executeAction(proposal, snapshot, {
      profileData: { 'profile.username': 'vision_user_42' },
    });

    expect(result.success).toBe(true);
    expect(input.value).toBe('vision_user_42');
  });

  it('blocks typing into password field without explicit user authorization', async () => {
    const { dom, snapshot } = setupTestDom(`
      <input type="password" id="user-password" placeholder="Password" />
    `);

    const input = dom.window.document.getElementById('user-password') as HTMLInputElement;
    const inputSnap = snapshot.elements.find((e) => e.attributes.domId === 'user-password')!;

    const proposal: ActionProposal = {
      action_id: 'act-type-pwd',
      action: 'type',
      element_id: inputSnap.id,
      value_ref: 'mySecretPass123!',
      confidence: 0.9,
      reason: 'Enter password',
    };

    // 1. Without authorization: blocked
    const unauthRes = await ActionExecutor.executeAction(proposal, snapshot, {
      userConfirmed: false,
    });
    expect(unauthRes.success).toBe(false);
    expect(unauthRes.executionStatus).toBe('AWAITING_CONFIRMATION');
    expect(unauthRes.code).toBe('CONFIRMATION_REQUIRED');
    expect(input.value).toBe('');

    // 2. With authorization: allowed
    const authRes = await ActionExecutor.executeAction(proposal, snapshot, {
      userConfirmed: true,
    });
    expect(authRes.success).toBe(true);
    expect(authRes.executionStatus).toBe('EXECUTED_UNVERIFIED');
    expect(input.value).toBe('mySecretPass123!');
  });

  it('selects an option in a <select> element by text or value', async () => {
    const { dom, snapshot } = setupTestDom(`
      <select id="country-select">
        <option value="us">United States</option>
        <option value="in">India</option>
        <option value="de">Germany</option>
      </select>
    `);

    const select = dom.window.document.getElementById('country-select') as HTMLSelectElement;
    let changed = false;
    select.addEventListener('change', () => {
      changed = true;
    });

    const selectSnap = snapshot.elements.find((e) => e.type === 'select')!;

    const proposal: ActionProposal = {
      action_id: 'act-sel-1',
      action: 'select',
      element_id: selectSnap.id,
      option: 'India',
      confidence: 1.0,
      reason: 'Select India from dropdown',
    };

    const result = await ActionExecutor.executeAction(proposal, snapshot);

    expect(result.success).toBe(true);
    expect(result.executionStatus).toBe('EXECUTED_UNVERIFIED');
    expect(select.value).toBe('in');
    expect(changed).toBe(true);
  });

  it('fails with OPTION_NOT_FOUND when select option is invalid', async () => {
    const { snapshot } = setupTestDom(`
      <select id="fruit-select">
        <option value="apple">Apple</option>
        <option value="banana">Banana</option>
      </select>
    `);

    const selectSnap = snapshot.elements.find((e) => e.type === 'select')!;

    const proposal: ActionProposal = {
      action_id: 'act-sel-bad',
      action: 'select',
      element_id: selectSnap.id,
      option: 'Dragonfruit',
      confidence: 0.9,
      reason: 'Select non-existent fruit',
    };

    const result = await ActionExecutor.executeAction(proposal, snapshot);

    expect(result.success).toBe(false);
    expect(result.executionStatus).toBe('FAILED');
    expect(result.code).toBe('OPTION_NOT_FOUND');
  });

  it('executes bounded scroll and rejects missing direction', async () => {
    const { snapshot } = setupTestDom(`<div>Scrollable Content</div>`);

    // Valid scroll
    const validProposal: ActionProposal = {
      action_id: 'act-scroll-1',
      action: 'scroll',
      direction: 'down',
      amount: 400,
      confidence: 1.0,
      reason: 'Scroll down to read more content',
    };

    const validRes = await ActionExecutor.executeAction(validProposal, snapshot);
    expect(validRes.success).toBe(true);
    expect(validRes.executionStatus).toBe('EXECUTED_UNVERIFIED');

    // Missing direction
    const invalidProposal: ActionProposal = {
      action_id: 'act-scroll-bad',
      action: 'scroll',
      confidence: 0.9,
      reason: 'Scroll without direction',
    };

    const invalidRes = await ActionExecutor.executeAction(invalidProposal, snapshot);
    expect(invalidRes.success).toBe(false);
    expect(invalidRes.executionStatus).toBe('REJECTED');
    expect(invalidRes.code).toBe('MISSING_SCROLL_DIRECTION');
  });

  it('executes bounded wait and supports AbortSignal cancellation', async () => {
    const { snapshot } = setupTestDom(`<div>Content</div>`);

    // 1. Valid wait
    const waitProposal: ActionProposal = {
      action_id: 'act-wait-1',
      action: 'wait',
      duration_ms: 100,
      confidence: 1.0,
      reason: 'Wait for dynamic content to render',
    };

    const waitRes = await ActionExecutor.executeAction(waitProposal, snapshot);
    expect(waitRes.success).toBe(true);
    expect(waitRes.executionStatus).toBe('EXECUTED_UNVERIFIED');

    // 2. Aborted wait
    const abortController = new AbortController();
    abortController.abort();

    const cancelledRes = await ActionExecutor.executeAction(waitProposal, snapshot, {
      signal: abortController.signal,
    });
    expect(cancelledRes.success).toBe(false);
    expect(cancelledRes.executionStatus).toBe('CANCELLED');
    expect(cancelledRes.code).toBe('CANCELLED');
  });

  it('rejects stale snapshot when active snapshot id does not match', async () => {
    const { dom, snapshot: staleSnapshot } = setupTestDom(`
      <button id="btn-next">Next Step</button>
    `);

    const btnSnap = staleSnapshot.elements.find((e) => e.label === 'Next Step')!;

    // Capture a new snapshot, making staleSnapshot obsolete
    DOMPerceiver.captureSnapshot(100, dom.window.document);

    const proposal: ActionProposal = {
      action_id: 'act-stale',
      action: 'click',
      element_id: btnSnap.id,
      confidence: 0.9,
      reason: 'Click next button on stale snapshot',
    };

    const result = await ActionExecutor.executeAction(proposal, staleSnapshot);

    expect(result.success).toBe(false);
    expect(result.executionStatus).toBe('REJECTED');
    expect(result.code).toBe('STALE_SNAPSHOT');
    expect(result.message).toContain('Stale perception snapshot');
  });

  it('rejects element when detached from the live page DOM', async () => {
    const { dom, snapshot } = setupTestDom(`
      <div id="container">
        <button id="btn-dynamic">Click Me</button>
      </div>
    `);

    const button = dom.window.document.getElementById('btn-dynamic')!;
    const btnSnap = snapshot.elements.find((e) => e.label === 'Click Me')!;

    // Detach button from DOM
    button.remove();

    const proposal: ActionProposal = {
      action_id: 'act-detached',
      action: 'click',
      element_id: btnSnap.id,
      confidence: 0.9,
      reason: 'Click detached button',
    };

    const result = await ActionExecutor.executeAction(proposal, snapshot);

    expect(result.success).toBe(false);
    expect(result.executionStatus).toBe('REJECTED');
    expect(result.code).toBe('STALE_ELEMENT');
    expect(result.message).toContain('detached or no longer connected');
  });

  it('rejects interaction with disabled elements', async () => {
    const { snapshot } = setupTestDom(`
      <button id="btn-disabled" disabled>Disabled Action</button>
    `);

    const btnSnap = snapshot.elements.find((e) => e.label === 'Disabled Action')!;

    const proposal: ActionProposal = {
      action_id: 'act-disabled',
      action: 'click',
      element_id: btnSnap.id,
      confidence: 0.9,
      reason: 'Click disabled button',
    };

    const result = await ActionExecutor.executeAction(proposal, snapshot);

    expect(result.success).toBe(false);
    expect(result.executionStatus).toBe('REJECTED');
    expect(result.code).toBe('DISABLED_ELEMENT');
    expect(result.message).toContain('currently disabled');
  });

  it('rejects typing into non-text elements (e.g. buttons)', async () => {
    const { snapshot } = setupTestDom(`
      <button id="btn-test">Clickable Button</button>
    `);

    const btnSnap = snapshot.elements.find((e) => e.label === 'Clickable Button')!;

    const proposal: ActionProposal = {
      action_id: 'act-incompatible',
      action: 'type',
      element_id: btnSnap.id,
      value_ref: 'some text',
      confidence: 0.8,
      reason: 'Try typing into a button',
    };

    const result = await ActionExecutor.executeAction(proposal, snapshot);

    expect(result.success).toBe(false);
    expect(result.executionStatus).toBe('REJECTED');
    expect(result.code).toBe('INCOMPATIBLE_TARGET_TYPE');
    expect(result.message).toContain('not a writable text input');
  });

  it('executes non-interactive actions truthfully (done, fail, ask_user)', async () => {
    const { snapshot } = setupTestDom(`<div>Done Page</div>`);

    const doneProposal: ActionProposal = {
      action_id: 'act-done',
      action: 'done',
      confidence: 1.0,
      reason: 'Workflow finished successfully',
    };

    const doneRes = await ActionExecutor.executeAction(doneProposal, snapshot);
    expect(doneRes.success).toBe(true);
    expect(doneRes.executionStatus).toBe('EXECUTED_UNVERIFIED');
    expect(doneRes.message).toBe('Workflow finished successfully');

    const askProposal: ActionProposal = {
      action_id: 'act-ask',
      action: 'ask_user',
      confidence: 0.95,
      reason: 'Please choose which shipping method you prefer',
    };

    const askRes = await ActionExecutor.executeAction(askProposal, snapshot);
    expect(askRes.success).toBe(true);
    expect(askRes.executionStatus).toBe('EXECUTED_UNVERIFIED');
    expect(askRes.message).toBe('Please choose which shipping method you prefer');
  });
});
