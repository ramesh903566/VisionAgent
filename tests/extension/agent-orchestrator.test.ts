import { describe, it, expect, beforeEach, vi } from 'vitest';
import { AgentOrchestrator } from '../../extension/background/agent-orchestrator';
import { TabManager } from '../../extension/background/tab-manager';
import { handleMessage } from '../../extension/background/service-worker';
import { BackendClient } from '../../extension/shared/backend-client';
import {
  ActionProposal,
  PerceptionSnapshot,
  ReasoningResponse,
} from '../../extension/shared/types';

describe('Autonomous Multi-Step Agent Orchestrator (Milestone 7)', () => {
  let orchestrator: AgentOrchestrator;
  let tabManager: TabManager;
  let mockBackend: BackendClient;

  const mockSnapshot: PerceptionSnapshot = {
    snapshotId: 'snap_orch_1',
    generationId: 1,
    tabId: 1,
    url: 'https://example.com/portal',
    urlSanitized: 'https://example.com/portal',
    title: 'Portal Dashboard',
    elements: [
      { id: 1, type: 'button', label: 'Search Portal', isInteractive: true, isVisible: true, isEnabled: true },
      { id: 2, type: 'input', label: 'Query', isInteractive: true, isVisible: true, isEnabled: true },
      { id: 3, type: 'button', label: 'Delete Account', isInteractive: true, isVisible: true, isEnabled: true },
    ],
    redactedTokensCount: 0,
    capturedAt: Date.now(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    orchestrator = AgentOrchestrator.getInstance();
    orchestrator.reset();
    tabManager = TabManager.getInstance();
    tabManager.reset();
    tabManager.setTabSnapshot(1, mockSnapshot);

    mockBackend = new BackendClient();

    // Mock chrome tabs and storage
    (globalThis as any).chrome = {
      runtime: { id: 'test-extension-id', lastError: null },
      tabs: {
        get: vi.fn().mockResolvedValue({ id: 1, url: 'https://example.com/portal', windowId: 1 }),
        update: vi.fn().mockResolvedValue({ id: 1, active: true }),
        sendMessage: vi.fn((_tabId, msg, cb) => {
          if (msg.type === 'EXECUTE_ACTION') {
            cb({
              success: true,
              actionId: msg.payload?.proposal?.action_id || 'act_1',
              action: msg.payload?.proposal?.action || 'click',
              executionStatus: 'EXECUTED_UNVERIFIED',
              message: 'Executed action',
              executedAt: Date.now(),
            });
          } else if (msg.type === 'VERIFY_ACTION') {
            cb({
              isVerified: true,
              status: 'VERIFIED',
              explanation: 'DOM mutation detected',
              evidence: { domMutated: true },
              verifiedAt: Date.now(),
            });
          } else {
            cb({ ok: true, snapshot: mockSnapshot });
          }
        }),
      },
      windows: { update: vi.fn() },
      storage: {
        local: {
          get: vi.fn().mockResolvedValue({}),
          set: vi.fn().mockResolvedValue({}),
        },
      },
    };
  });

  it('orchestrates multi-step task to completion, updating subgoals sequentially', async () => {
    let callCount = 0;
    vi.spyOn(mockBackend, 'reason').mockImplementation(async () => {
      callCount++;
      if (callCount === 1) {
        return {
          ok: true,
          data: {
            action_id: 'act_1',
            action: 'click',
            element_id: 1,
            confidence: 0.95,
            reason: 'Click search portal button',
          } as ActionProposal,
        };
      }
      return {
        ok: true,
        data: {
          action_id: 'act_2',
          action: 'done',
          confidence: 0.98,
          reason: 'Concluded multi-step search',
        } as ActionProposal,
      };
    });

    const session = await orchestrator.startTask(
      {
        conversationId: 'conv_1',
        taskId: 'task_complete_1',
        targetTabId: 1,
        goal: 'Search for resources and complete',
        autoExecute: true,
      },
      mockBackend
    );

    expect(session.status).toBe('COMPLETED');
    expect(session.plan.status).toBe('completed');
    expect(session.iteration).toBeGreaterThanOrEqual(2);
    expect(tabManager.isTabLocked(1)).toBe(false); // Tab lock released upon completion
  });

  it('pauses orchestration with AWAITING_CONFIRMATION before consequential actions', async () => {
    let callCount = 0;
    vi.spyOn(mockBackend, 'reason').mockImplementation(async () => {
      callCount++;
      if (callCount === 1) {
        return {
          ok: true,
          data: {
            action_id: 'act_delete_1',
            action: 'click',
            element_id: 3, // Delete Account button (consequential)
            confidence: 0.9,
            reason: 'Delete account permanently',
          } as ActionProposal,
        };
      }
      return {
        ok: true,
        data: {
          action_id: 'act_done_after_delete',
          action: 'done',
          confidence: 0.98,
          reason: 'Account deletion verified and completed',
        } as ActionProposal,
      };
    });

    const session = await orchestrator.startTask(
      {
        conversationId: 'conv_2',
        taskId: 'task_consequential',
        targetTabId: 1,
        goal: 'Delete my account and data',
        autoExecute: true,
      },
      mockBackend
    );

    // Pauses safely awaiting confirmation
    expect(session.status).toBe('AWAITING_CONFIRMATION');
    expect(session.pendingConsequentialAction).toBeDefined();
    expect(session.pendingConsequentialAction?.proposal.action).toBe('click');
    expect(tabManager.isTabLocked(1)).toBe(true); // Retains tab lock while paused

    // Resume with explicit user confirmation
    const resumed = await orchestrator.resume(session.taskId, true, mockBackend);
    expect(resumed.status).toBe('COMPLETED');
  });

  it('halts orchestration when execution iteration limit is exceeded', async () => {
    // Model returns click on element 1
    vi.spyOn(mockBackend, 'reason').mockResolvedValue({
      ok: true,
      data: {
        action_id: 'act_loop',
        action: 'click',
        element_id: 1,
        confidence: 0.8,
        reason: 'Keep clicking',
      } as ActionProposal,
    });

    const session = await orchestrator.startTask(
      {
        conversationId: 'conv_3',
        taskId: 'task_limit_test',
        targetTabId: 1,
        goal: 'Search for books and read reviews and buy', // Generates 3 subgoals
        limits: { maxIterations: 1, maxActions: 10, maxNoopThreshold: 10 },
        autoExecute: true,
      },
      mockBackend
    );

    expect(session.status).toBe('FAILED');
    expect(session.error).toContain('maximum iterations limit');
    expect(tabManager.isTabLocked(1)).toBe(false);
  });

  it('detects repeated no-op actions and halts to prevent infinite loops', async () => {
    // Return identical proposal where verification consistently fails
    vi.spyOn(mockBackend, 'reason').mockResolvedValue({
      ok: true,
      data: {
        action_id: 'act_noop',
        action: 'click',
        element_id: 1,
        confidence: 0.7,
        reason: 'Clicking unresponsive button',
      } as ActionProposal,
    });

    // Mock verification failure
    (globalThis as any).chrome.tabs.sendMessage = vi.fn((_tabId, msg, cb) => {
      if (msg.type === 'EXECUTE_ACTION') {
        cb({ success: true, action: 'click', executionStatus: 'EXECUTED_UNVERIFIED' });
      } else if (msg.type === 'VERIFY_ACTION') {
        cb({ isVerified: false, status: 'VERIFICATION_FAILED', explanation: 'No observable change' });
      } else {
        cb({ ok: true, snapshot: mockSnapshot });
      }
    });

    const session = await orchestrator.startTask(
      {
        conversationId: 'conv_4',
        taskId: 'task_noop_loop',
        targetTabId: 1,
        goal: 'Unresponsive button task',
        limits: { maxNoopThreshold: 2, maxConsecutiveFailures: 5 },
        autoExecute: true,
      },
      mockBackend
    );

    expect(session.status).toBe('FAILED');
    expect(session.error).toContain('Repeated no-op detected');
  });

  it('supports explicit pause, resume, and cancellation lifecycle controls', async () => {
    vi.spyOn(mockBackend, 'reason').mockResolvedValue({
      ok: true,
      data: {
        action_id: 'act_pause_test',
        action: 'click',
        element_id: 1,
        confidence: 0.9,
      } as ActionProposal,
    });

    // Start with autoExecute: false
    const session = await orchestrator.startTask(
      {
        conversationId: 'conv_5',
        taskId: 'task_ctrl_lifecycle',
        targetTabId: 1,
        goal: 'Manual step task',
        autoExecute: false,
      },
      mockBackend
    );

    expect(session.status).toBe('PLANNING');

    // Pause task
    orchestrator.pause(session.taskId);
    expect(session.status).toBe('PAUSED');

    // Cancel task
    orchestrator.cancel(session.taskId);
    expect(session.status).toBe('CANCELLED');
    expect(tabManager.isTabLocked(1)).toBe(false);
  });

  it('enforces sender authorization and rejects unprivileged content scripts from starting orchestration', async () => {
    // 1. Untrusted sender with wrong extension ID
    const unauthorizedSender: chrome.runtime.MessageSender = {
      id: 'malicious-extension-id',
    };
    const res1 = (await handleMessage(
      {
        type: 'START_ORCHESTRATION',
        payload: { conversationId: 'c', taskId: 't', targetTabId: 1, goal: 'Attack' },
      },
      mockBackend,
      unauthorizedSender
    )) as any;

    expect(res1.success).toBe(false);
    expect(res1.code).toBe('UNAUTHORIZED_SENDER');

    // 2. Untrusted sender from web page content script (sender.tab is defined)
    const contentScriptSender: chrome.runtime.MessageSender = {
      id: 'test-extension-id',
      tab: { id: 1 } as chrome.tabs.Tab,
      url: 'https://evil.com/exploit',
    };
    const res2 = (await handleMessage(
      {
        type: 'START_ORCHESTRATION',
        payload: { conversationId: 'c', taskId: 't2', targetTabId: 1, goal: 'Attack' },
      },
      mockBackend,
      contentScriptSender
    )) as any;

    expect(res2.success).toBe(false);
    expect(res2.code).toBe('FORBIDDEN');
    expect(res2.error).toContain('Content scripts and webpages are forbidden');

    // 3. Authorized internal extension sender (sidepanel/popup with no sender.tab and extension URL)
    const privilegedSender: chrome.runtime.MessageSender = {
      id: 'test-extension-id',
      url: 'chrome-extension://test-extension-id/sidepanel/index.html',
    };
    vi.spyOn(mockBackend, 'reason').mockResolvedValue({
      ok: true,
      data: { action_id: 'act_done', action: 'done', confidence: 0.99 } as ActionProposal,
    });

    const res3 = (await handleMessage(
      {
        type: 'START_ORCHESTRATION',
        payload: { conversationId: 'c', taskId: 't3', targetTabId: 1, goal: 'Authorized Goal', autoExecute: false },
      },
      mockBackend,
      privilegedSender
    )) as any;

    expect(res3.success).toBe(true);
    expect(res3.session).toBeDefined();
  });

  it('recovers from failed verification via replanning and passes verification feedback to reasoning', async () => {
    const capturedRequests: any[] = [];
    let verifyCount = 0;

    vi.spyOn(mockBackend, 'reason').mockImplementation(async (req) => {
      capturedRequests.push(req);
      if (capturedRequests.length === 1) {
        return {
          ok: true,
          data: {
            action_id: 'act_fail_1',
            action: 'click',
            element_id: 1,
            confidence: 0.9,
            reason: 'First attempt',
          } as ActionProposal,
        };
      }
      return {
        ok: true,
        data: {
          action_id: 'act_recover_2',
          action: 'done',
          confidence: 0.97,
          reason: 'Recovered after verification feedback',
        } as ActionProposal,
      };
    });

    (globalThis as any).chrome.tabs.sendMessage = vi.fn((_tabId, msg, cb) => {
      if (msg.type === 'EXECUTE_ACTION') {
        cb({ success: true, action: 'click', executionStatus: 'EXECUTED_UNVERIFIED' });
      } else if (msg.type === 'VERIFY_ACTION') {
        verifyCount++;
        if (verifyCount === 1) {
          cb({
            isVerified: false,
            status: 'VERIFICATION_FAILED',
            explanation: 'Element click did not trigger DOM update',
            verifiedAt: Date.now(),
          });
        } else {
          cb({
            isVerified: true,
            status: 'VERIFIED',
            explanation: 'DOM updated',
            verifiedAt: Date.now(),
          });
        }
      } else {
        cb({ ok: true, snapshot: mockSnapshot });
      }
    });

    const session = await orchestrator.startTask(
      {
        conversationId: 'conv_rec',
        taskId: 'task_recovery_1',
        targetTabId: 1,
        goal: 'Click button and recover on failure',
        limits: { maxRecoveryAttempts: 2, maxConsecutiveFailures: 3 },
        autoExecute: true,
      },
      mockBackend
    );

    expect(session.status).toBe('COMPLETED');
    expect(session.plan.replanCount).toBe(1);
    expect(capturedRequests.length).toBeGreaterThanOrEqual(2);
    expect(capturedRequests[1].previous_action?.action_id).toBe('act_fail_1');
    expect(capturedRequests[1].verification_feedback).toContain('did not trigger DOM update');
  });

  it('handles provider errors gracefully and halts after consecutive failures', async () => {
    vi.spyOn(mockBackend, 'reason').mockResolvedValue({
      ok: false,
      error: { code: 'PROVIDER_TIMEOUT', message: 'Upstream AI timed out', retryable: true },
    });

    const session = await orchestrator.startTask(
      {
        conversationId: 'conv_err',
        taskId: 'task_provider_err',
        targetTabId: 1,
        goal: 'Handle provider outage',
        limits: { maxConsecutiveFailures: 2, maxRecoveryAttempts: 2 },
        autoExecute: true,
      },
      mockBackend
    );

    expect(session.status).toBe('FAILED');
    expect(session.error).toContain('Upstream AI timed out');
    expect(session.consecutiveFailures).toBe(2);
    expect(tabManager.isTabLocked(1)).toBe(false);
  });

  it('enforces multi-tab switching and rejects unintended inactive tab execution', async () => {
    // Active browser tab is #99 while task targets tab #1
    (globalThis as any).chrome.tabs.query = vi.fn().mockResolvedValue([{ id: 99, active: true }]);

    vi.spyOn(mockBackend, 'reason').mockResolvedValue({
      ok: true,
      data: { action_id: 'act_tab', action: 'click', element_id: 1, confidence: 0.9 } as ActionProposal,
    });

    const session = await orchestrator.startTask(
      {
        conversationId: 'conv_tab',
        taskId: 'task_tab_guard',
        targetTabId: 1,
        goal: 'Click only when target tab is active',
        autoExecute: true,
      },
      mockBackend
    );

    // Must pause rather than dispatching action on inactive tab #1 while user views tab #99
    expect(session.status).toBe('PAUSED');
    expect(session.error).toContain('does not match intended task tab #1');

    // Deliberately switch task to tab #2 (and mock active tab as #2)
    (globalThis as any).chrome.tabs.get = vi.fn().mockResolvedValue({ id: 2, url: 'https://example.com/tab2', windowId: 1 });
    (globalThis as any).chrome.tabs.query = vi.fn().mockResolvedValue([{ id: 2, active: true }]);

    const switchRes = (await handleMessage(
      { type: 'SWITCH_TASK_TAB', payload: { taskId: 'task_tab_guard', targetTabId: 2 } },
      mockBackend
    )) as any;

    expect(switchRes.success).toBe(true);
    expect(switchRes.session.targetTabId).toBe(2);
    expect(tabManager.isTabLocked(1)).toBe(false);
    expect(tabManager.isTabLocked(2)).toBe(true);
  });

  it('cancels safely on tab closure and invalidates pending confirmation on navigation', async () => {
    vi.spyOn(mockBackend, 'reason').mockResolvedValue({
      ok: true,
      data: {
        action_id: 'act_pay',
        action: 'click',
        element_id: 3,
        confidence: 0.9,
        reason: 'Purchase item',
      } as ActionProposal,
    });

    const s1 = await orchestrator.startTask(
      {
        conversationId: 'conv_nav',
        taskId: 'task_nav_invalidate',
        targetTabId: 1,
        goal: 'Purchase item',
        autoExecute: true,
      },
      mockBackend
    );
    expect(s1.status).toBe('AWAITING_CONFIRMATION');

    // Attempting resume without explicit confirmation must throw
    await expect(orchestrator.resume('task_nav_invalidate', false, mockBackend)).rejects.toThrow(
      'explicit user confirmation'
    );

    // Tab navigates away -> pending consequential action invalidated
    await orchestrator.handleTabNavigated(1, 'https://example.com/other');
    expect(s1.status).toBe('PAUSED');
    expect(s1.pendingConsequentialAction).toBeUndefined();

    // Tab closes -> orchestration safely cancelled and lease released
    await orchestrator.handleTabRemoved(1);
    expect(s1.status).toBe('CANCELLED');
    expect(s1.error).toContain('closed');
    expect(tabManager.isTabLocked(1)).toBe(false);
  });

  it('persists and restores interrupted tasks across service worker restart and enforces consent', async () => {
    const storageMap: Record<string, any> = {};
    (globalThis as any).chrome.storage = {
      local: {
        get: vi.fn(async (keys: string[] | null) => {
          if (keys === null) return { ...storageMap };
          const out: Record<string, any> = {};
          for (const k of keys) out[k] = storageMap[k];
          return out;
        }),
        set: vi.fn(async (items: Record<string, any>) => {
          Object.assign(storageMap, items);
        }),
      },
    };

    const capturedReqs: any[] = [];
    vi.spyOn(mockBackend, 'reason').mockImplementation(async (req) => {
      capturedReqs.push(req);
      return {
        ok: true,
        data: {
          action_id: 'act_ok',
          action: 'done',
          confidence: 0.99,
          reason: 'Completed persisted task',
        } as ActionProposal,
      };
    });

    // Start session without autoExecute so it sits in PLANNING & persists
    const initial = await orchestrator.startTask(
      {
        conversationId: 'conv_restart',
        taskId: 'task_restart_1',
        targetTabId: 1,
        goal: 'Persist and recover goal',
        autoExecute: false,
      },
      mockBackend
    );
    expect(storageMap['visionagent_orchestration_task_restart_1']).toBeDefined();

    // Simulate service worker restart (clear in-memory sessions & tab leases)
    orchestrator.reset();
    tabManager.reset();
    expect(orchestrator.getSession(initial.taskId)).toBeUndefined();

    // Restore state via message handler
    const stateRes = (await handleMessage(
      { type: 'GET_ORCHESTRATION_STATE', payload: { taskId: initial.taskId } },
      mockBackend
    )) as any;
    expect(stateRes.success).toBe(true);
    expect(stateRes.session.status).toBe('PAUSED');

    // Resume restored task to completion (consent is missing -> default false -> zero screenshot leaked)
    const resumedRes = (await handleMessage(
      { type: 'RESUME_ORCHESTRATION', payload: { taskId: initial.taskId } },
      mockBackend
    )) as any;

    expect(resumedRes.success).toBe(true);
    expect(resumedRes.session.status).toBe('COMPLETED');
    expect(capturedReqs.length).toBe(1);
    expect(capturedReqs[0].screenshot).toBeNull();
    expect(capturedReqs[0].context.image_included).toBe(false);
  });
});
