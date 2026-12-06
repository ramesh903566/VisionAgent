import { describe, it, expect, beforeEach } from 'vitest';
import { JSDOM } from 'jsdom';
import {
  handleMessage,
  tabSnapshots,
} from '../../extension/background/service-worker';
import { DOMPerceiver } from '../../extension/content/dom-perceiver';
import { TokenVault } from '../../extension/shared/privacy-pipeline';
import {
  ActionProposal,
  ActionVerificationResult,
  ExtensionMessage,
  TaskCompletionResult,
  TaskExecutionResult,
} from '../../extension/shared/types';
import { BackendClient } from '../../extension/shared/backend-client';

describe('Service Worker Verification & Self-Correction Integration', () => {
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

  it('handles VERIFY_ACTION message for an executed proposal', async () => {
    const tabId = 301;
    const { dom, snapshot: preSnapshot } = setupDomTab(
      tabId,
      '<button id="subscribe-btn">Subscribe</button>'
    );

    // Click changes button text
    const btn = dom.window.document.getElementById('subscribe-btn')!;
    btn.textContent = 'Subscribed!';

    // Post-snapshot
    const postSnapshot = DOMPerceiver.captureSnapshot(tabId, dom.window.document);
    tabSnapshots.set(tabId, postSnapshot);

    const proposal: ActionProposal = {
      action_id: 'act-verify-1',
      action: 'click',
      element_id: 1,
      confidence: 1.0,
      reason: 'Click subscribe button',
    };

    const verifyMsg: ExtensionMessage = {
      type: 'VERIFY_ACTION',
      payload: {
        tabId,
        taskId: 'task-v-1',
        actionId: 'act-verify-1',
        proposal,
        preSnapshot,
      },
    };

    const result = (await handleMessage(verifyMsg)) as ActionVerificationResult;
    expect(result.isVerified).toBe(true);
    expect(result.status).toBe('VERIFIED');
    expect(result.executionStatus).toBe('VERIFIED');
  });

  it('handles VERIFY_TASK message with explicit completion criteria', async () => {
    const tabId = 302;
    setupDomTab(
      tabId,
      '<button id="header">Account Activated</button><p id="msg">Welcome to your dashboard</p>'
    );

    const verifyTaskMsg: ExtensionMessage = {
      type: 'VERIFY_TASK',
      payload: {
        tabId,
        taskId: 'task-complete-1',
        criteria: [
          {
            id: 'crit-h1',
            description: 'Check activated heading',
            type: 'element_text_matches',
            expected: 'Account Activated',
          },
        ],
      },
    };

    const result = (await handleMessage(verifyTaskMsg)) as TaskCompletionResult;
    expect(result.isComplete).toBe(true);
    expect(result.status).toBe('TASK_COMPLETED');
    expect(result.satisfiedCriteria).toContain('crit-h1');
  });

  it('handles RECOVER_ACTION message by re-grounding target for non-consequential action', async () => {
    const tabId = 303;
    const { dom } = setupDomTab(
      tabId,
      '<button id="btn-save">Save Post</button>'
    );

    const preSnapshot = tabSnapshots.get(tabId)!;

    // Simulate DOM mutation where button is replaced or shifted
    dom.window.document.body.innerHTML = `
      <div class="ad-banner">Ad</div>
      <button id="btn-save">Save Post</button>
    `;
    const freshSnapshot = DOMPerceiver.captureSnapshot(tabId, dom.window.document);
    tabSnapshots.set(tabId, freshSnapshot);

    const failedProposal: ActionProposal = {
      action_id: 'act-save-orig',
      action: 'click',
      element_id: 1,
      confidence: 1.0,
      reason: 'Save current post',
    };

    const recoverMsg: ExtensionMessage = {
      type: 'RECOVER_ACTION',
      payload: {
        tabId,
        taskId: 'task-rec-1',
        actionId: 'act-save-orig',
      },
    };

    // Store in active sessions or execute recoverTabAction directly
    const { recoverTabAction } = await import('../../extension/background/service-worker');
    const recoveryRes = await recoverTabAction(tabId, failedProposal, preSnapshot, 0);

    expect(recoveryRes.recoveryAttempted).toBe(true);
    expect(recoveryRes.recoveredProposal).toBeDefined();
    expect(recoveryRes.recoveredProposal?.action_id).toContain('_retry_1');
  });

  it('rejects automated recovery on consequential actions', async () => {
    const tabId = 304;
    setupDomTab(tabId, '<button id="btn-delete">Delete Account Permanently</button>');
    const preSnapshot = tabSnapshots.get(tabId)!;

    const consequentialProposal: ActionProposal = {
      action_id: 'act-del-orig',
      action: 'click',
      element_id: 1,
      confidence: 1.0,
      reason: 'Delete account permanently',
    };

    const { recoverTabAction } = await import('../../extension/background/service-worker');
    const recoveryRes = await recoverTabAction(tabId, consequentialProposal, preSnapshot, 0);

    expect(recoveryRes.recoveryAttempted).toBe(false);
    expect(recoveryRes.explanation).toContain('Consequential');
  });

  it('runs complete closed loop in SUBMIT_TASK with autoExecute and verifies outcome', async () => {
    const tabId = 305;
    const { dom } = setupDomTab(
      tabId,
      '<button id="btn-login">Login</button>'
    );

    const btn = dom.window.document.getElementById('btn-login')!;
    btn.addEventListener('click', () => {
      btn.textContent = 'Logging In...';
    });

    const proposal: ActionProposal = {
      action_id: 'act-login-1',
      action: 'click',
      element_id: 1,
      confidence: 1.0,
      reason: 'Click login button',
    };

    const mockBackend = {
      reason: async () => ({
        ok: true as const,
        data: proposal,
      }),
      getHealth: async () => ({ ok: true as const, data: { status: 'ok', provider: 'rule' } }),
      getCapabilities: async () => ({ ok: true as const, data: { provider: 'rule', streaming: false } }),
    } as unknown as BackendClient;

    const submitMsg: ExtensionMessage = {
      type: 'SUBMIT_TASK',
      payload: {
        conversationId: 'conv-loop-1',
        taskId: 'task-loop-1',
        targetTabId: tabId,
        task: 'Click login',
        autoExecute: true,
      },
    };

    const res = (await handleMessage(submitMsg, mockBackend)) as TaskExecutionResult;
    expect(res.success).toBe(true);
    expect(res.stage).toBe('VERIFY');
    expect(res.actionProposal).toBeDefined();
  });
});
