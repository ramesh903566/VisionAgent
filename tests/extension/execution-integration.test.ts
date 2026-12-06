import { describe, it, expect, beforeEach } from 'vitest';
import { JSDOM } from 'jsdom';
import { handleMessage, tabSnapshots } from '../../extension/background/service-worker';
import { DOMPerceiver } from '../../extension/content/dom-perceiver';
import { TokenVault } from '../../extension/shared/privacy-pipeline';
import {
  ActionProposal,
  ExecutionResult,
  ExtensionMessage,
  TaskExecutionResult,
} from '../../extension/shared/types';
import { BackendClient } from '../../extension/shared/backend-client';

describe('Service Worker Action Execution Integration', () => {
  beforeEach(() => {
    TokenVault.getInstance().clear();
    DOMPerceiver.clearLiveElements();
    tabSnapshots.clear();
  });

  const setupDomTab = (tabId: number, bodyHtml: string) => {
    const fullHtml = `
      <!DOCTYPE html>
      <html>
        <head><title>Tab Page</title></head>
        <body>${bodyHtml}</body>
      </html>
    `;
    const dom = new JSDOM(fullHtml, { url: `https://example.com/tab/${tabId}` });
    const snapshot = DOMPerceiver.captureSnapshot(tabId, dom.window.document);
    tabSnapshots.set(tabId, snapshot);
    return { dom, snapshot };
  };

  it('rejects EXECUTE_ACTION when no snapshot exists for target tab', async () => {
    const proposal: ActionProposal = {
      action_id: 'act-no-snap',
      action: 'click',
      element_id: 1,
      confidence: 1.0,
      reason: 'Click element',
    };

    const message: ExtensionMessage = {
      type: 'EXECUTE_ACTION',
      payload: {
        tabId: 9999, // Uninspected tab
        taskId: 'task-no-snap',
        proposal,
        snapshotId: 'snap-fake',
        generationId: 1,
      },
    };

    const result = (await handleMessage(message)) as ExecutionResult;
    expect(result.success).toBe(false);
    expect(result.executionStatus).toBe('REJECTED');
    expect(result.code).toBe('NO_SNAPSHOT');
  });

  it('handles CONFIRM_ACTION by executing paused proposal with user authorization', async () => {
    const tabId = 201;
    const { dom, snapshot } = setupDomTab(
      tabId,
      '<button id="btn-del">Delete Workspace</button>'
    );

    const btn = dom.window.document.getElementById('btn-del')!;
    let clicked = false;
    btn.addEventListener('click', () => {
      clicked = true;
      btn.textContent = 'Workspace Deleted';
    });

    const btnSnap = snapshot.elements.find((e) => e.label === 'Delete Workspace')!;

    const proposal: ActionProposal = {
      action_id: 'consequential-act-1',
      action: 'click',
      element_id: btnSnap.id,
      confidence: 1.0,
      reason: 'Delete workspace permanently',
    };

    // Mock backend returning this proposal
    const mockBackend = {
      reason: async () => ({
        ok: true as const,
        data: proposal,
      }),
      getHealth: async () => ({ ok: true as const, data: { status: 'ok', provider: 'rule' } }),
      getCapabilities: async () => ({ ok: true as const, data: { provider: 'rule', streaming: false } }),
    } as unknown as BackendClient;

    // 1. Submit task with autoExecute: true -> pauses with AWAITING_CONFIRMATION
    const submitMsg: ExtensionMessage = {
      type: 'SUBMIT_TASK',
      payload: {
        conversationId: 'conv-test-1',
        taskId: 'task-del-1',
        targetTabId: tabId,
        task: 'Delete workspace',
        autoExecute: true,
      },
    };

    const submitRes = (await handleMessage(submitMsg, mockBackend)) as TaskExecutionResult;
    expect(submitRes.executionStatus).toBe('AWAITING_CONFIRMATION');
    expect(clicked).toBe(false);

    // 2. User confirms action via CONFIRM_ACTION (executes & verifies in Milestone 6)
    const confirmMsg: ExtensionMessage = {
      type: 'CONFIRM_ACTION',
      payload: {
        actionId: 'consequential-act-1',
        tabId,
      },
    };

    const confirmRes = (await handleMessage(confirmMsg, mockBackend)) as ExecutionResult;
    expect(confirmRes.success).toBe(true);
    expect(confirmRes.executionStatus).toBe('EXECUTED_UNVERIFIED');
    expect(clicked).toBe(true);
  });

  it('handles CANCEL_ACTION by aborting pending consequential action', async () => {
    const tabId = 202;
    const { dom, snapshot } = setupDomTab(
      tabId,
      '<button id="btn-pay">Pay $50.00</button>'
    );

    const btn = dom.window.document.getElementById('btn-pay')!;
    let paid = false;
    btn.addEventListener('click', () => {
      paid = true;
    });

    const btnSnap = snapshot.elements.find((e) => e.label === 'Pay $50.00')!;

    const proposal: ActionProposal = {
      action_id: 'payment-act-2',
      action: 'click',
      element_id: btnSnap.id,
      confidence: 1.0,
      reason: 'Pay invoice $50.00',
    };

    const mockBackend = {
      reason: async () => ({
        ok: true as const,
        data: proposal,
      }),
      getHealth: async () => ({ ok: true as const, data: { status: 'ok', provider: 'rule' } }),
      getCapabilities: async () => ({ ok: true as const, data: { provider: 'rule', streaming: false } }),
    } as unknown as BackendClient;

    // 1. Submit consequential task
    const submitMsg: ExtensionMessage = {
      type: 'SUBMIT_TASK',
      payload: {
        conversationId: 'conv-pay-1',
        taskId: 'task-pay-1',
        targetTabId: tabId,
        task: 'Pay $50 invoice',
        autoExecute: true,
      },
    };

    const submitRes = (await handleMessage(submitMsg, mockBackend)) as TaskExecutionResult;
    expect(submitRes.executionStatus).toBe('AWAITING_CONFIRMATION');
    expect(paid).toBe(false);

    // 2. User cancels action via CANCEL_ACTION
    const cancelMsg: ExtensionMessage = {
      type: 'CANCEL_ACTION',
      payload: {
        actionId: 'payment-act-2',
        tabId,
      },
    };

    const cancelRes = (await handleMessage(cancelMsg, mockBackend)) as ExecutionResult;
    expect(cancelRes.success).toBe(false);
    expect(cancelRes.executionStatus).toBe('CANCELLED');
    expect(cancelRes.code).toBe('USER_CANCELLED');
    expect(paid).toBe(false);

    // 3. Trying to confirm an already cancelled action fails
    const reConfirmMsg: ExtensionMessage = {
      type: 'CONFIRM_ACTION',
      payload: {
        actionId: 'payment-act-2',
        tabId,
      },
    };

    const reConfirmRes = (await handleMessage(reConfirmMsg, mockBackend)) as ExecutionResult;
    expect(reConfirmRes.success).toBe(false);
    expect(reConfirmRes.code).toBe('PROPOSAL_NOT_FOUND');
  });
});
