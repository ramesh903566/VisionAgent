// @vitest-environment jsdom
import React from 'react';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clampMaxSteps,
  DEFAULT_AGENT_SETTINGS,
  matchesDomainRule,
  mergeAgentSettings,
  normalizeDomainInput,
  persistAgentSettings,
  readAgentSettings,
  readStoredAgentSettings,
} from '../../extension/shared/agent-settings';
import { ActionProposalValidator } from '../../extension/shared/action-validator';
import { STORAGE_KEYS } from '../../extension/shared/constants';
import { DEFAULT_VOICE_AGENT_SETTINGS } from '../../extension/shared/voice-agent-settings';
import { ActionProposal, ChatMessage, PerceptionSnapshot } from '../../extension/shared/types';
import { SettingsView } from '../../extension/sidepanel/src/components/SettingsView';
import { ChatCenter } from '../../extension/sidepanel/src/components/ChatCenter';
import { handleMessage } from '../../extension/background/service-worker';
import { AgentOrchestrator } from '../../extension/background/agent-orchestrator';
import { TabManager } from '../../extension/background/tab-manager';
import { BackendClient } from '../../extension/shared/backend-client';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('agent settings helpers, migration, and persistence', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('returns documented defaults when no saved settings exist', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {},
    });

    const loaded = readAgentSettings();
    expect(loaded).toEqual(DEFAULT_AGENT_SETTINGS);
    expect(loaded.actionPermissionLevel).toBe('smart_approval');
    expect(loaded.confirmations).toEqual({
      formSubmissionsAndLogins: true,
      financialAndCheckout: true,
      crossDomainNavigation: false,
    });
    expect(loaded.perceptionMode).toBe('hybrid_vision');
    expect(loaded.visualHighlightOverlay).toBe(true);
    expect(loaded.autoScrollBelowFold).toBe(true);
    expect(loaded.maxStepsPerTask).toBe(10);
    expect(loaded.reasoningVisibility).toBe('collapsed');
    expect(loaded.voiceLiveInterruptions).toBe(true);
    expect(loaded.siteRules).toEqual({ blockedDomains: [], allowedDomains: [] });
  });

  it('migrates legacy agent settings and clamps maxStepsPerTask between 3 and 25', () => {
    const carefulLegacy = mergeAgentSettings({
      mode: 'Careful',
      confirmBeforeActions: true,
      takeScreenshotsDuringTask: false,
      maxStepsPerTask: 99,
    });
    expect(carefulLegacy.actionPermissionLevel).toBe('ask_every');
    expect(carefulLegacy.perceptionMode).toBe('dom_only');
    expect(carefulLegacy.maxStepsPerTask).toBe(25);

    const lowClamped = mergeAgentSettings({ maxStepsPerTask: 1 });
    expect(lowClamped.maxStepsPerTask).toBe(3);
    expect(clampMaxSteps(NaN)).toBe(10);
  });

  it('normalizes and matches site-specific domains accurately', () => {
    expect(normalizeDomainInput('https://Mail.Google.com/mail/u/0/#inbox')).toBe('mail.google.com');
    expect(normalizeDomainInput('bank.com')).toBe('bank.com');
    expect(normalizeDomainInput('not a domain')).toBeNull();
    expect(normalizeDomainInput('localhost')).toBeNull();

    expect(matchesDomainRule('https://app.bank.com/transfer', ['bank.com'])).toBe('bank.com');
    expect(matchesDomainRule('https://mail.google.com/mail', ['mail.google.com'])).toBe(
      'mail.google.com'
    );
    expect(matchesDomainRule('https://docs.google.com/document', ['mail.google.com'])).toBeNull();
  });

  it('persists and reads back AgentSettings across localStorage and chrome.storage.local', async () => {
    const localStore = new Map<string, string>();
    const chromeStore: Record<string, unknown> = {};

    vi.stubGlobal('localStorage', {
      getItem: (key: string) => localStore.get(key) ?? null,
      setItem: (key: string, val: string) => localStore.set(key, val),
    });

    vi.stubGlobal('chrome', {
      storage: {
        local: {
          get: vi.fn((keys: string[]) => Promise.resolve({ [keys[0]]: chromeStore[keys[0]] })),
          set: vi.fn((items: Record<string, unknown>) => {
            Object.assign(chromeStore, items);
            return Promise.resolve();
          }),
        },
      },
    });

    const custom = mergeAgentSettings({
      actionPermissionLevel: 'autonomous',
      confirmations: {
        formSubmissionsAndLogins: false,
        financialAndCheckout: true,
        crossDomainNavigation: true,
      },
      perceptionMode: 'dom_only',
      visualHighlightOverlay: false,
      autoScrollBelowFold: false,
      maxStepsPerTask: 18,
      reasoningVisibility: 'expanded',
      voiceLiveInterruptions: false,
      siteRules: {
        blockedDomains: ['bank.com', 'https://mail.google.com/mail'],
        allowedDomains: ['github.com', 'bank.com'], // bank.com stays in blocked, deduplicated from allowed
      },
    });

    expect(persistAgentSettings(custom)).toBe(true);
    expect(readAgentSettings()).toEqual(custom);
    const asyncRead = await readStoredAgentSettings();
    expect(asyncRead).toEqual(custom);
    expect(asyncRead.siteRules.blockedDomains).toEqual(['bank.com', 'mail.google.com']);
    expect(asyncRead.siteRules.allowedDomains).toEqual(['github.com']);
    expect(chromeStore[STORAGE_KEYS.AGENT_SETTINGS]).toEqual(custom);
  });
});

describe('ActionProposalValidator guardrails with AgentSettings', () => {
  const snapshot: PerceptionSnapshot = {
    snapshotId: 'snap_1',
    generationId: 1,
    tabId: 1,
    url: 'https://shop.example.com/cart',
    urlSanitized: 'https://shop.example.com/cart',
    title: 'Cart',
    elements: [
      { id: 1, type: 'button', label: 'Filter Results', isInteractive: true, isVisible: true, isEnabled: true },
      { id: 2, type: 'button', label: 'Submit Login', isInteractive: true, isVisible: true, isEnabled: true },
      { id: 3, type: 'link', label: 'Visit https://partner.other.org', isInteractive: true, isVisible: true, isEnabled: true },
    ],
    redactedTokensCount: 0,
    capturedAt: Date.now(),
  };

  it('requires confirmation on every click/type/select in ask_every mode', () => {
    const filterClick: ActionProposal = {
      action_id: 'a1',
      action: 'click',
      element_id: 1,
      confidence: 0.9,
      reason: 'Apply search filter',
    };
    const res = ActionProposalValidator.validate(filterClick, undefined, snapshot, {
      agentSettings: { ...DEFAULT_AGENT_SETTINGS, actionPermissionLevel: 'ask_every' },
    });
    expect(res.valid).toBe(true);
    expect(res.requiresUserConfirmation).toBe(true);
  });

  it('auto-allows safe actions and enforces high-risk toggles in smart_approval mode', () => {
    const filterClick: ActionProposal = {
      action_id: 'a2',
      action: 'click',
      element_id: 1,
      confidence: 0.95,
      reason: 'Filter results by price',
    };
    const safeRes = ActionProposalValidator.validate(filterClick, undefined, snapshot, {
      agentSettings: DEFAULT_AGENT_SETTINGS,
    });
    expect(safeRes.requiresUserConfirmation).toBe(false);

    const loginClick: ActionProposal = {
      action_id: 'a3',
      action: 'click',
      element_id: 2,
      confidence: 0.95,
      reason: 'Click login button',
    };
    const loginPaused = ActionProposalValidator.validate(loginClick, undefined, snapshot, {
      agentSettings: DEFAULT_AGENT_SETTINGS,
    });
    expect(loginPaused.requiresUserConfirmation).toBe(true);

    const loginBypassedWhenToggleOff = ActionProposalValidator.validate(loginClick, undefined, snapshot, {
      agentSettings: {
        ...DEFAULT_AGENT_SETTINGS,
        confirmations: { ...DEFAULT_AGENT_SETTINGS.confirmations, formSubmissionsAndLogins: false },
      },
    });
    expect(loginBypassedWhenToggleOff.requiresUserConfirmation).toBe(false);

    const crossDomainClick: ActionProposal = {
      action_id: 'a4',
      action: 'click',
      element_id: 3,
      confidence: 0.9,
      reason: 'Open https://partner.other.org',
    };
    expect(
      ActionProposalValidator.validate(crossDomainClick, undefined, snapshot, {
        agentSettings: DEFAULT_AGENT_SETTINGS,
      }).requiresUserConfirmation
    ).toBe(false);
    expect(
      ActionProposalValidator.validate(crossDomainClick, undefined, snapshot, {
        agentSettings: {
          ...DEFAULT_AGENT_SETTINGS,
          confirmations: { ...DEFAULT_AGENT_SETTINGS.confirmations, crossDomainNavigation: true },
        },
      }).requiresUserConfirmation
    ).toBe(true);
  });

  it('never auto-acts on blocked domains even in autonomous mode', () => {
    const scrollAction: ActionProposal = {
      action_id: 'a5',
      action: 'scroll',
      direction: 'down',
      amount: 400,
      confidence: 0.99,
      reason: 'Scroll down page',
    };

    const res = ActionProposalValidator.validate(scrollAction, undefined, snapshot, {
      currentUrl: 'https://online.bank.com/dashboard',
      agentSettings: {
        ...DEFAULT_AGENT_SETTINGS,
        actionPermissionLevel: 'autonomous',
        siteRules: { blockedDomains: ['bank.com'], allowedDomains: [] },
      },
    });
    expect(res.valid).toBe(true);
    expect(res.requiresUserConfirmation).toBe(true);
    expect(res.blockedByDomainRule).toBe('bank.com');
  });
});

describe('Settings -> Agent UI & ChatCenter Reasoning Visibility', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.unstubAllGlobals();
  });

  it('renders the four clean scannable sections and hides technical model jargon by default', () => {
    const html = renderToStaticMarkup(
      React.createElement(SettingsView, {
        initialCategory: 'agent',
        voiceAgentSettings: DEFAULT_VOICE_AGENT_SETTINGS,
        onVoiceAgentSettingsChange: () => {},
      })
    );

    expect(html).toContain('Autonomy &amp; Action Guardrails');
    expect(html).toContain('Ask Before Every Action');
    expect(html).toContain('Smart Approval');
    expect(html).toContain('Autonomous');
    expect(html).toContain('Confirm before form submissions &amp; logins');
    expect(html).toContain('Confirm before financial or checkout actions');
    expect(html).toContain('Confirm before cross-domain navigation');

    expect(html).toContain('Vision &amp; Page Grounding');
    expect(html).toContain('DOM + Accessibility Tree');
    expect(html).toContain('Hybrid Vision + DOM');
    expect(html).toContain('Visual Highlighting Overlay');
    expect(html).toContain('Scroll &amp; Multi-Page Reading');

    expect(html).toContain('Execution &amp; Reasoning Behavior');
    expect(html).toContain('Max Steps per Task');
    expect(html).toContain('Prevents infinite loops on complex pages.');
    expect(html).toContain('Reasoning Visibility in Chat');
    expect(html).toContain('Collapsed step pill');
    expect(html).toContain('Expanded live steps');
    expect(html).toContain('Hidden');
    expect(html).toContain('Voice Live Interruptions');
    expect(html).toContain('Pause agent actions immediately when I speak.');

    expect(html).toContain('Site-Specific Rules');
    expect(html).toContain('Voice Mode &amp; Engine Details');
    expect(html).not.toContain('LLM / VLM Model');
  });

  it('allows interactive configuration of guardrails, steps, site rules, and expandable details', async () => {
    const onAgentSettingsChange = vi.fn();

    await act(async () => {
      root.render(
        React.createElement(SettingsView, {
          initialCategory: 'agent',
          agentSettings: DEFAULT_AGENT_SETTINGS,
          onAgentSettingsChange,
          voiceAgentSettings: DEFAULT_VOICE_AGENT_SETTINGS,
          onVoiceAgentSettingsChange: () => {},
        })
      );
    });

    // Click Ask Before Every Action
    const askBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Ask Before Every Action')
    );
    expect(askBtn).toBeTruthy();
    await act(async () => {
      askBtn!.click();
    });
    expect(onAgentSettingsChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ actionPermissionLevel: 'ask_every', mode: 'Careful' })
    );

    // Increment max steps
    const plusBtn = container.querySelector('button[aria-label="Increase max steps"]') as HTMLButtonElement;
    await act(async () => {
      plusBtn.click();
    });
    expect(onAgentSettingsChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ maxStepsPerTask: 11 })
    );

    // Expand Site-Specific Rules and add blocked domain
    const siteRulesBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Site-Specific Rules')
    );
    await act(async () => {
      siteRulesBtn!.click();
    });
    const blockedInput = container.querySelector(
      'input[aria-label="Add blocked domain"]'
    ) as HTMLInputElement;
    expect(blockedInput).toBeTruthy();

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
      setter?.call(blockedInput, 'https://bank.com/login');
      blockedInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const blockBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Block'
    );
    await act(async () => {
      blockBtn!.click();
    });
    expect(onAgentSettingsChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        siteRules: { blockedDomains: ['bank.com'], allowedDomains: [] },
      })
    );

    // Expand Voice Mode & Engine Details to reveal LLM / VLM Model
    const detailsBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Voice Mode & Engine Details')
    );
    await act(async () => {
      detailsBtn!.click();
    });
    expect(container.textContent).toContain('LLM / VLM Model');
  });

  it('respects reasoningVisibility (collapsed, expanded, hidden) in ChatCenter', () => {
    const sampleMessages: ChatMessage[] = [
      {
        id: 'm1',
        sender: 'agent',
        text: 'Clicked the search button.',
        timestamp: '10:00 AM',
        stage: 'VERIFY',
        elementsFound: 14,
        confidence: 0.92,
        actionProposal: {
          action_id: 'act-1',
          action: 'click',
          element_id: 2,
          confidence: 0.92,
          reason: 'Click Search',
        },
      },
    ];

    const baseProps = {
      chatTitle: 'Test',
      onRenameTitle: () => {},
      status: 'Ready' as const,
      messages: sampleMessages,
      onSendMessage: () => {},
      onResetChat: () => {},
      onSwitchToVoice: () => {},
      onOpenLeftDrawer: () => {},
      onOpenInspector: () => {},
    };

    const collapsedHtml = renderToStaticMarkup(
      React.createElement(ChatCenter, { ...baseProps, reasoningVisibility: 'collapsed' })
    );
    expect(collapsedHtml).toContain('See · Protect · Reason · Act · Verify');
    expect(collapsedHtml).not.toContain('PII leaks: 0');

    const expandedHtml = renderToStaticMarkup(
      React.createElement(ChatCenter, { ...baseProps, reasoningVisibility: 'expanded' })
    );
    expect(expandedHtml).toContain('See · Protect · Reason · Act · Verify');
    expect(expandedHtml).toContain('PII leaks: 0');
    expect(expandedHtml).toContain('Elements: 14');

    const hiddenHtml = renderToStaticMarkup(
      React.createElement(ChatCenter, { ...baseProps, reasoningVisibility: 'hidden' })
    );
    expect(hiddenHtml).not.toContain('See · Protect · Reason · Act · Verify');
    expect(hiddenHtml).toContain('Clicked the search button.');
  });
});

describe('Service Worker & Orchestrator runtime enforcement of AgentSettings', () => {
  afterEach(() => {
    AgentOrchestrator.getInstance().reset();
    TabManager.getInstance().reset();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('enforces blockedDomains, visualHighlightOverlay=false, and maxStepsPerTask in runtime', async () => {
    const sentTabMessages: Array<{ type: string; payload?: unknown }> = [];
    const mockSnapshot: PerceptionSnapshot = {
      snapshotId: 'snap_rt_1',
      generationId: 1,
      tabId: 1,
      url: 'https://online.bank.com/accounts',
      urlSanitized: 'https://online.bank.com/accounts',
      title: 'Bank Accounts',
      elements: [
        { id: 1, type: 'button', label: 'View Statement', isInteractive: true, isVisible: true, isEnabled: true },
      ],
      redactedTokensCount: 0,
      capturedAt: Date.now(),
    };

    TabManager.getInstance().setTabSnapshot(1, mockSnapshot);

    vi.stubGlobal('chrome', {
      runtime: { id: 'ext-test-id', lastError: null },
      tabs: {
        get: vi.fn().mockResolvedValue({ id: 1, url: 'https://online.bank.com/accounts', windowId: 1 }),
        sendMessage: vi.fn((_tabId: number, msg: { type: string; payload?: unknown }, cb?: (res: unknown) => void) => {
          sentTabMessages.push(msg);
          if (msg.type === 'INSPECT_PAGE') {
            cb?.({ ok: true, snapshot: mockSnapshot });
          } else {
            cb?.({ success: true });
          }
        }),
      },
      storage: {
        local: {
          get: vi.fn().mockResolvedValue({}),
          set: vi.fn().mockResolvedValue(undefined),
        },
      },
    });

    const mockBackend = {
      reason: vi.fn().mockResolvedValue({
        ok: true,
        data: {
          action_id: 'act_bank_1',
          action: 'click',
          element_id: 1,
          confidence: 0.95,
          reason: 'Open statement',
        } as ActionProposal,
      }),
      getHealth: vi.fn().mockResolvedValue({ ok: true, data: { status: 'ok', provider: 'rule' } }),
      getCapabilities: vi.fn().mockResolvedValue({ ok: true, data: { provider: 'rule' } }),
    } as unknown as BackendClient;

    const res = (await handleMessage(
      {
        type: 'SUBMIT_TASK',
        payload: {
          conversationId: 'conv_rt_1',
          taskId: 'task_rt_1',
          targetTabId: 1,
          task: 'View my statement',
          autoExecute: true,
          agentSettings: {
            ...DEFAULT_AGENT_SETTINGS,
            actionPermissionLevel: 'autonomous',
            visualHighlightOverlay: false,
            perceptionMode: 'dom_only',
            siteRules: { blockedDomains: ['bank.com'], allowedDomains: [] },
          },
        },
      },
      mockBackend,
      { id: 'ext-test-id' } as chrome.runtime.MessageSender
    )) as { executionStatus?: string; message?: string };

    expect(res.executionStatus).toBe('AWAITING_CONFIRMATION');
    expect(res.message).toContain('bank.com');
    expect(sentTabMessages.some((m) => m.type === 'HIGHLIGHT_ELEMENT')).toBe(false);
    expect(sentTabMessages.some((m) => m.type === 'CLEAR_OVERLAY')).toBe(true);

    // Verify maxStepsPerTask propagates to AgentOrchestrator limits
    const session = await AgentOrchestrator.getInstance().startTask(
      {
        conversationId: 'conv_rt_2',
        taskId: 'task_rt_2',
        targetTabId: 1,
        goal: 'Inspect page',
        autoExecute: false,
        agentSettings: { ...DEFAULT_AGENT_SETTINGS, maxStepsPerTask: 7 },
      },
      mockBackend
    );
    expect(session.limits.maxIterations).toBe(7);
    expect(session.limits.maxActions).toBe(7);
  });
});
