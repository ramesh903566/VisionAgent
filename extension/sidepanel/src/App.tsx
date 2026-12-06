import React, { useState, useEffect, useCallback } from 'react';
import { Sidebar } from './components/Sidebar';
import { ChatCenter } from './components/ChatCenter';
import { RightPanel } from './components/RightPanel';
import { HistoryView } from './components/HistoryView';
import { TabsView } from './components/TabsView';
import { SettingsView } from './components/SettingsView';
import { readThemeMode } from '@/shared/theme';
import {
  ActionProposal,
  AgentPipelineStage,
  AgentStatus,
  BackendStatus,
  ChatMessage,
  HistoryTaskItem,
  NavigationTab,
  PinnedTab,
  TargetTab,
  TaskExecutionResult,
  TaskSubmissionOptions,
  ExecutionResult,
  OrchestrationProgressEvent,
  OrchestratorSession,
  ThemeMode,
  VoiceAgentSettings,
} from '@/shared/types';
import { BackendClient } from '@/shared/backend-client';
import { STORAGE_KEYS } from '@/shared/constants';
import { readVoiceAgentSettings } from '@/shared/voice-agent-settings';
import { ShieldCheck, X } from 'lucide-react';

function sanitizeHistoryText(input: string): string {
  return input
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[EMAIL_REDACTED]')
    .replace(/\b(?:\+?91[\s-]?)?[6-9]\d{9}\b/g, '[PHONE_REDACTED]')
    .replace(/\b(?:\+?1[\s-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/g, '[PHONE_REDACTED]')
    .replace(/\bsk-[A-Za-z0-9_-]{20,}\b/g, '[SECRET_REDACTED]')
    .replace(/\bAIza[0-9A-Za-z-_]{35}\b/g, '[SECRET_REDACTED]');
}

function sanitizeHistoryUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return rawUrl.split('?')[0];
  }
}

function generateUuid(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export const App: React.FC = () => {
  const [activeNav, setActiveNav] = useState<NavigationTab>('chat');
  const [chatTitle, setChatTitle] = useState('New Chat');
  const [status, setStatus] = useState<AgentStatus>('Ready');
  const [themeMode, setThemeMode] = useState<ThemeMode>(readThemeMode);
  const [systemTheme, setSystemTheme] = useState<'light' | 'dark'>(() =>
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: light)').matches
      ? 'light'
      : 'dark'
  );
  const [currentStage, setCurrentStage] = useState<AgentPipelineStage | undefined>(undefined);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [showPrivacyModal, setShowPrivacyModal] = useState(false);
  const [useLiveBackend, setUseLiveBackend] = useState<boolean>(true);
  const [multiStepMode, setMultiStepMode] = useState<boolean>(true);
  const [activeSession, setActiveSession] = useState<OrchestratorSession | null>(null);
  const [historyItems, setHistoryItems] = useState<HistoryTaskItem[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.CHAT_HISTORY);
      if (saved) return JSON.parse(saved) as HistoryTaskItem[];
    } catch {
      // ignore invalid storage
    }
    return [];
  });
  const [remoteVisionConsent, setRemoteVisionConsent] = useState<boolean>(false);
  const [voiceAgentSettings, setVoiceAgentSettings] =
    useState<VoiceAgentSettings>(readVoiceAgentSettings);

  useEffect(() => {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      chrome.storage.local.get(['visionagent_remote_vision_consent'], (items) => {
        setRemoteVisionConsent(items?.visionagent_remote_vision_consent === true);
      });
      const listener = (changes: { [key: string]: chrome.storage.StorageChange }, areaName: string) => {
        if (areaName === 'local' && changes['visionagent_remote_vision_consent']) {
          setRemoteVisionConsent(changes['visionagent_remote_vision_consent'].newValue === true);
        }
      };
      chrome.storage.onChanged.addListener(listener);
      return () => chrome.storage.onChanged.removeListener(listener);
    }
  }, []);

  // Restore unfinished orchestration sessions on mount & listen for real-time progress events
  useEffect(() => {
    if (typeof chrome === 'undefined' || !chrome.runtime) return;

    if (chrome.runtime.sendMessage) {
      chrome.runtime.sendMessage(
        { type: 'GET_ORCHESTRATION_STATE', payload: {} },
        (res?: { success?: boolean; sessions?: OrchestratorSession[] }) => {
          if (chrome.runtime.lastError) return;
          if (res?.success && Array.isArray(res.sessions) && res.sessions.length > 0) {
            const latest = [...res.sessions].sort((a, b) => b.updatedAt - a.updatedAt)[0];
            if (
              latest &&
              latest.status !== 'COMPLETED' &&
              latest.status !== 'FAILED' &&
              latest.status !== 'CANCELLED'
            ) {
              setActiveSession(latest);
            }
          }
        }
      );
    }

    if (chrome.storage?.local) {
      chrome.storage.local.get([STORAGE_KEYS.CHAT_HISTORY], (data) => {
        if (chrome.runtime.lastError) return;
        const stored = data?.[STORAGE_KEYS.CHAT_HISTORY];
        if (Array.isArray(stored)) {
          setHistoryItems(stored as HistoryTaskItem[]);
        }
      });
    }

    if (chrome.runtime.onMessage) {
      const progressListener = (msg: { type?: string; payload?: OrchestrationProgressEvent }) => {
        if (msg?.type === 'ORCHESTRATION_PROGRESS' && msg.payload) {
          const ev = msg.payload;
          setActiveSession((prev) =>
            prev && prev.taskId === ev.taskId
              ? {
                  ...prev,
                  status: ev.status,
                  plan: ev.plan,
                  currentAction: ev.currentAction,
                  lastVerification: ev.lastVerification,
                  iteration: ev.iteration,
                  actionCount: ev.actionCount,
                  updatedAt: Date.now(),
                }
              : prev
          );

          if (ev.status === 'PERCEIVING') {
            setStatus('Seeing');
            setCurrentStage('SEE');
          } else if (ev.status === 'REASONING' || ev.status === 'REPLANNING') {
            setStatus('Reasoning');
            setCurrentStage('REASON');
          } else if (ev.status === 'EXECUTING') {
            setStatus('Acting');
            setCurrentStage('ACT');
          } else if (ev.status === 'VERIFYING') {
            setStatus('Verifying');
            setCurrentStage('VERIFY');
          } else if (
            ev.status === 'COMPLETED' ||
            ev.status === 'FAILED' ||
            ev.status === 'CANCELLED' ||
            ev.status === 'PAUSED' ||
            ev.status === 'AWAITING_CONFIRMATION'
          ) {
            setStatus('Ready');
            setCurrentStage(undefined);
          }
        }
      };
      chrome.runtime.onMessage.addListener(progressListener);
      return () => chrome.runtime.onMessage.removeListener(progressListener);
    }
  }, []);
  const [backendStatus, setBackendStatus] = useState<BackendStatus>({
    available: false,
    provider: 'offline',
    providerConnected: false,
    error: 'Checking backend status...',
  });

  // Pinned tabs matching the reference image exactly
  const [pinnedTabs, setPinnedTabs] = useState<PinnedTab[]>([
    {
      id: 'tab-gh',
      title: 'GitHub',
      url: 'github.com',
      iconType: 'github',
      isActive: true,
    },
    {
      id: 'tab-yt',
      title: 'YouTube',
      url: 'youtube.com',
      iconType: 'youtube',
      isActive: false,
    },
    {
      id: 'tab-univ',
      title: 'College Portal',
      url: 'university.edu',
      iconType: 'portal',
      isActive: false,
    },
    {
      id: 'tab-custom',
      title: 'Custom Site',
      url: 'example.com',
      iconType: 'globe',
      isActive: false,
    },
  ]);

  // Target tabs (chrome.tabs fallback to realistic browser tabs)
  const [targetTabs, setTargetTabs] = useState<TargetTab[]>([
    {
      id: 1,
      title: 'GitHub - Issues & Pull Requests',
      url: 'https://github.com/issues',
      isLocked: false,
    },
    {
      id: 2,
      title: 'National Scholarship Portal - Application',
      url: 'https://scholarships.gov.in/apply',
      isLocked: false,
    },
    {
      id: 3,
      title: 'Flipkart - Electronics & Laptops',
      url: 'https://flipkart.com/laptops',
      isLocked: false,
    },
  ]);

  const [selectedTabId, setSelectedTabId] = useState<number | string | null>(1);

  // Poll or check backend health
  const checkHealth = useCallback(async () => {
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
      try {
        chrome.runtime.sendMessage({ type: 'CHECK_BACKEND_HEALTH' }, (response) => {
          if (chrome.runtime.lastError || !response) {
            checkDirectHealth();
            return;
          }
          if (response.success && response.data) {
            setBackendStatus({
              available: true,
              provider: response.data.provider,
              providerConnected: response.data.provider_connected,
              serviceVersion: response.data.version,
              lastChecked: new Date().toLocaleTimeString(),
            });
          } else {
            setBackendStatus({
              available: false,
              provider: 'offline',
              providerConnected: false,
              error: response.error || 'Backend unreachable',
              lastChecked: new Date().toLocaleTimeString(),
            });
          }
        });
        return;
      } catch {
        // Fallback to direct client
      }
    }
    await checkDirectHealth();
  }, []);

  const checkDirectHealth = async () => {
    try {
      const client = new BackendClient();
      const st = await client.getStatus();
      setBackendStatus(st);
    } catch {
      setBackendStatus({
        available: false,
        provider: 'offline',
        providerConnected: false,
        error: 'Backend connection refused (127.0.0.1:8000)',
        lastChecked: new Date().toLocaleTimeString(),
      });
    }
  };

  useEffect(() => {
    checkHealth();
    const interval = setInterval(checkHealth, 15000);
    return () => clearInterval(interval);
  }, [checkHealth]);

  useEffect(() => {
    const mediaQuery = window.matchMedia('(prefers-color-scheme: light)');
    const updateSystemTheme = (event: MediaQueryListEvent) => {
      setSystemTheme(event.matches ? 'light' : 'dark');
    };

    mediaQuery.addEventListener('change', updateSystemTheme);
    return () => mediaQuery.removeEventListener('change', updateSystemTheme);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme =
      themeMode === 'system' ? systemTheme : themeMode;
  }, [themeMode, systemTheme]);

  // Detect real Chrome tabs if running inside Chromium extension
  useEffect(() => {
    if (typeof chrome !== 'undefined' && chrome.tabs && chrome.tabs.query) {
      chrome.tabs.query({}, (tabs) => {
        if (tabs && tabs.length > 0) {
          const loadedTabs: TargetTab[] = tabs
            .filter((t) => t.id !== undefined && t.title)
            .map((t) => ({
              id: t.id!,
              title: t.title || 'Untitled Tab',
              url: t.url || '',
              favicon: t.favIconUrl,
              isLocked: false,
            }));
          if (loadedTabs.length > 0) {
            setTargetTabs(loadedTabs);
            setSelectedTabId(loadedTabs[0].id);
          }
        }
      });
    }
  }, []);

  const handleSelectPinnedTab = (tabId: string) => {
    setPinnedTabs((prev) =>
      prev.map((t) => ({
        ...t,
        isActive: t.id === tabId,
      }))
    );
  };

  const executeTaskViaExtension = (
    text: string,
    tabId?: number | string,
    options: TaskSubmissionOptions = {}
  ): Promise<TaskExecutionResult> => {
    const taskId = generateUuid();
    const conversationId = generateUuid();
    const targetTabId = tabId ?? selectedTabId ?? 1;

    if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) {
      return Promise.resolve({
        success: false,
        taskId,
        stage: 'SEE',
        message: 'Load VisionAgent in Chrome to inspect and act on browser tabs.',
        executionStatus: 'FAILED',
        error: 'EXTENSION_RUNTIME_UNAVAILABLE',
      });
    }

    return new Promise((resolve) => {
      chrome.runtime.sendMessage(
        {
          type: 'SUBMIT_TASK',
          payload: {
            conversationId,
            taskId,
            targetTabId,
            task: text,
            includeScreenshot: remoteVisionConsent,
            autoExecute: options.autoExecute,
          },
        },
        (response: TaskExecutionResult) => {
          if (chrome.runtime.lastError || !response) {
            resolve({
              success: false,
              taskId,
              stage: 'SEE',
              message:
                chrome.runtime.lastError?.message ||
                'The VisionAgent extension service worker did not respond.',
              executionStatus: 'FAILED',
              error: 'EXTENSION_RUNTIME_UNAVAILABLE',
            });
            return;
          }
          resolve(response);
        }
      );
    });
  };

  const handleSendMessage = async (
    text: string,
    options: TaskSubmissionOptions = {}
  ) => {
    if (status !== 'Ready' || !text.trim()) return;

    const userMsg: ChatMessage = {
      id: Date.now().toString(),
      sender: 'user',
      text,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };

    setMessages((prev) => [...prev, userMsg]);
    if (chatTitle === 'New Chat') {
      const generated = text.slice(0, 24) + (text.length > 24 ? '...' : '');
      setChatTitle(generated);
    }

    if (options.autoExecute && !useLiveBackend) {
      setMessages((prev) => [
        ...prev,
        {
          id: `${Date.now()}-voice-blocked`,
          sender: 'agent',
          text: 'Voice task execution requires Live Backend Mode. This task was not run.',
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          executionStatus: 'FAILED',
          error: 'LIVE_BACKEND_REQUIRED',
        },
      ]);
      return;
    }

    // Lock the selected target tab during execution
    if (selectedTabId) {
      setTargetTabs((prev) =>
        prev.map((t) => (t.id === selectedTabId ? { ...t, isLocked: true } : t))
      );
    }

    if (!useLiveBackend) {
      // Mock simulation mode
      setStatus('Seeing');
      setCurrentStage('SEE');

      setTimeout(() => {
        setStatus('Protecting');
        setCurrentStage('PROTECT');
      }, 600);

      setTimeout(() => {
        setStatus('Reasoning');
        setCurrentStage('REASON');
      }, 1200);

      setTimeout(() => {
        setStatus('Acting');
        setCurrentStage('ACT');
      }, 1800);

      setTimeout(() => {
        setStatus('Verifying');
        setCurrentStage('VERIFY');
      }, 2400);

      setTimeout(() => {
        setStatus('Ready');
        setCurrentStage(undefined);

        if (selectedTabId) {
          setTargetTabs((prev) =>
            prev.map((t) => (t.id === selectedTabId ? { ...t, isLocked: false } : t))
          );
        }

        const agentReply: ChatMessage = {
          id: (Date.now() + 1).toString(),
          sender: 'agent',
          text: `[Mock Mode] Completed workflow for: "${text}". Perception identified interactive controls, sensitive data was protected locally, and simulated actions completed.`,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          stage: 'VERIFY',
          isMock: true,
          confidence: 0.95,
          elementsFound: 8,
          piiRedacted: 1,
        };

        setMessages((prev) => [...prev, agentReply]);
      }, 3000);
      return;
    }

    // Multi-step Autonomous Orchestrator Path (Milestone 7)
    const shouldRunMultiStep =
      (options.multiStep !== undefined ? options.multiStep : multiStepMode) && !options.autoExecute;

    if (
      shouldRunMultiStep &&
      typeof chrome !== 'undefined' &&
      chrome.runtime?.sendMessage
    ) {
      const taskId = generateUuid();
      const conversationId = generateUuid();
      const targetTabId = selectedTabId ?? 1;

      setStatus('Reasoning');
      setCurrentStage('REASON');

      const res = await new Promise<{ success?: boolean; session?: OrchestratorSession; error?: string }>(
        (resolve) => {
          chrome.runtime.sendMessage(
            {
              type: 'START_ORCHESTRATION',
              payload: {
                conversationId,
                taskId,
                targetTabId,
                goal: text,
                limits: options.limits,
                autoExecute: true,
              },
            },
            (response) => {
              if (chrome.runtime.lastError || !response) {
                resolve({
                  success: false,
                  error:
                    chrome.runtime.lastError?.message ||
                    'Service worker did not respond to START_ORCHESTRATION.',
                });
                return;
              }
              resolve(response);
            }
          );
        }
      );

      setStatus('Ready');
      setCurrentStage(undefined);
      if (selectedTabId) {
        setTargetTabs((prev) =>
          prev.map((t) => (t.id === selectedTabId ? { ...t, isLocked: false } : t))
        );
      }

      if (res.success && res.session) {
        const s = res.session;
        setActiveSession(s);
        const completedCount = s.plan.subgoals.filter((sg) => sg.status === 'completed').length;
        const summaryText =
          s.status === 'COMPLETED'
            ? `Autonomous task completed (${completedCount}/${s.plan.subgoals.length} subgoals verified across ${s.iteration} iterations).`
            : s.status === 'AWAITING_CONFIRMATION'
              ? `Task paused before consequential action '${s.pendingConsequentialAction?.proposal.action}'. Please confirm or cancel in the plan panel.`
              : s.error || `Task stopped with status: ${s.status}`;

        setMessages((prev) => [
          ...prev,
          {
            id: (Date.now() + 1).toString(),
            sender: 'agent',
            text: summaryText,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            stage: s.status === 'COMPLETED' ? 'VERIFY' : 'ACT',
            isMock: false,
            actionProposal: s.currentAction,
            plan: s.plan,
            orchestrationStatus: s.status,
            executionStatus:
              s.status === 'COMPLETED'
                ? 'TASK_COMPLETED'
                : s.status === 'AWAITING_CONFIRMATION'
                  ? 'AWAITING_CONFIRMATION'
                  : s.status === 'CANCELLED'
                    ? 'CANCELLED'
                    : 'FAILED',
            verificationStatus: s.lastVerification?.status,
            verificationExplanation: s.lastVerification?.explanation,
            error: s.error,
          },
        ]);
        recordSanitizedTaskHistory({
          id: s.taskId,
          goal: s.goal,
          summary: summaryText,
          status:
            s.status === 'COMPLETED'
              ? 'Completed'
              : s.status === 'PAUSED' || s.status === 'AWAITING_CONFIRMATION'
                ? 'Paused'
                : 'Failed',
          tabId: s.targetTabId,
          durationMs: Date.now() - s.startTime,
        });
      } else {
        setMessages((prev) => [
          ...prev,
          {
            id: (Date.now() + 1).toString(),
            sender: 'agent',
            text: `Orchestration failed: ${res.error || 'Unknown error'}`,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            stage: 'REASON',
            isMock: false,
            executionStatus: 'FAILED',
            error: res.error,
          },
        ]);
      }
      return;
    }

    // Single-step Live Backend Mode: SEE -> PROTECT -> REASON -> ACT (Proposed)
    setStatus('Seeing');
    setCurrentStage('SEE');

    await new Promise((r) => setTimeout(r, 350));
    setStatus('Protecting');
    setCurrentStage('PROTECT');

    await new Promise((r) => setTimeout(r, 350));
    setStatus('Reasoning');
    setCurrentStage('REASON');

    const result = await executeTaskViaExtension(text, selectedTabId ?? 1, options);

    // Advance to ACT stage
    setStatus('Acting');
    setCurrentStage('ACT');
    await new Promise((r) => setTimeout(r, 400));

    // Finish
    setStatus('Ready');
    setCurrentStage(undefined);

    // Unlock tab
    if (selectedTabId) {
      setTargetTabs((prev) =>
        prev.map((t) => (t.id === selectedTabId ? { ...t, isLocked: false } : t))
      );
    }

    if (result.success && result.actionProposal) {
      const isVerified = result.details?.verified === true;
      const isFailedVerification = result.executionStatus === 'VERIFICATION_FAILED';
      const agentReply: ChatMessage = {
        id: (Date.now() + 1).toString(),
        sender: 'agent',
        text:
          result.message ||
          `Backend generated validated proposal: ${result.actionProposal.action}.`,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        stage: result.stage || 'ACT',
        isMock: false,
        confidence: result.confidence ?? 1.0,
        actionProposal: result.actionProposal,
        provider: result.provider,
        screenshotAttached: result.screenshotAttached,
        executionStatus: result.executionStatus || 'PROPOSED_NOT_EXECUTED',
        verificationStatus: isVerified ? 'VERIFIED' : isFailedVerification ? 'VERIFICATION_FAILED' : undefined,
        verificationExplanation: typeof result.details?.verificationExplanation === 'string' ? result.details.verificationExplanation : undefined,
        elementsFound:
          typeof result.details?.elementsCount === 'number'
            ? result.details.elementsCount
            : result.actionProposal?.element_id ? 1 : 2,
        piiRedacted:
          typeof result.details?.redactedTokensCount === 'number'
            ? result.details.redactedTokensCount
            : 0,
      };
      setMessages((prev) => [...prev, agentReply]);
      recordSanitizedTaskHistory({
        id: result.taskId,
        goal: text,
        summary: agentReply.text,
        status:
          result.executionStatus === 'AWAITING_CONFIRMATION'
            ? 'Paused'
            : result.success
              ? 'Completed'
              : 'Failed',
        tabId: selectedTabId ?? 1,
        piiRedacted: agentReply.piiRedacted,
        elementsCount: agentReply.elementsFound,
      });
    } else {
      const agentReply: ChatMessage = {
        id: (Date.now() + 1).toString(),
        sender: 'agent',
        text: `Request failed: ${result.message || result.error || 'Unknown reasoning failure'}`,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        stage: result.stage || 'REASON',
        isMock: false,
        provider: result.provider || 'unknown',
        executionStatus: result.executionStatus || 'FAILED',
        error: result.error,
      };
      setMessages((prev) => [...prev, agentReply]);
    }
  };

  const handleRetryAction = async (messageId: string, proposal: ActionProposal) => {
    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId ? { ...m, executionStatus: 'RETRY_PENDING' } : m
      )
    );

    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
      chrome.runtime.sendMessage(
        {
          type: 'RECOVER_ACTION',
          payload: {
            failedAction: proposal,
            tabId: selectedTabId ?? 1,
          },
        },
        (res?: { success: boolean; proposal?: ActionProposal; error?: string }) => {
          if (res?.success && res.proposal) {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === messageId
                  ? {
                      ...m,
                      executionStatus: 'EXECUTING',
                      actionProposal: res.proposal,
                      retryCount: (m.retryCount || 0) + 1,
                      text: `Recovered action with re-grounded target element #${res.proposal?.element_id}. Re-executing...`,
                    }
                  : m
              )
            );
          } else {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === messageId
                  ? {
                      ...m,
                      executionStatus: 'FAILED',
                      text: `Action recovery failed: ${res?.error || 'Unable to re-ground target element.'}`,
                    }
                  : m
              )
            );
          }
        }
      );
    } else {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? {
                ...m,
                executionStatus: 'FAILED',
                text: 'Retry requires the VisionAgent Chrome extension to re-ground the action on the target tab.',
              }
            : m
        )
      );
    }
  };

  const handleConfirmAction = async (messageId: string, proposal: ActionProposal) => {
    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId ? { ...m, executionStatus: 'EXECUTING' } : m
      )
    );

    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
      chrome.runtime.sendMessage(
        {
          type: 'CONFIRM_ACTION',
          payload: {
            actionId: proposal.action_id,
            tabId: selectedTabId ?? 1,
          },
        },
        (res?: ExecutionResult) => {
          const status = res?.executionStatus || (res?.success ? 'EXECUTED_UNVERIFIED' : 'FAILED');
          setMessages((prev) =>
            prev.map((m) =>
              m.id === messageId
                ? {
                    ...m,
                    executionStatus: status,
                    text:
                      res?.message ||
                      (res?.success
                        ? `Confirmed and executed action '${proposal.action}'.`
                        : `Action execution failed: ${res?.code || 'Unknown error'}`),
                  }
                : m
            )
          );
        }
      );
    } else {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId
            ? {
                ...m,
                executionStatus: 'FAILED',
                text: 'Confirmation requires the VisionAgent Chrome extension to execute against the target tab.',
              }
            : m
        )
      );
    }
  };

  const handleCancelAction = async (messageId: string, proposal: ActionProposal) => {
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
      chrome.runtime.sendMessage({
        type: 'CANCEL_ACTION',
        payload: {
          actionId: proposal.action_id,
          tabId: selectedTabId ?? 1,
        },
      });
    }
    setMessages((prev) =>
      prev.map((m) =>
        m.id === messageId
          ? {
              ...m,
              executionStatus: 'CANCELLED',
              text: `Action '${proposal.action}' was cancelled by user.`,
            }
          : m
      )
    );
  };

  const handleRunQuickAction = (actionType: 'capture' | 'summarize') => {
    if (status !== 'Ready') return;

    if (actionType === 'summarize') {
      handleSendMessage('Summarize key points on the active page without leaking sensitive data');
      return;
    }

    const addCaptureMessage = (text: string, success: boolean) => {
      setMessages((prev) => [
        ...prev,
        {
          id: generateUuid(),
          sender: 'agent',
          text,
          timestamp: new Date().toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          }),
          stage: 'SEE',
          screenshotAttached: success,
          executionStatus: success ? 'PROPOSED_NOT_EXECUTED' : 'FAILED',
          error: success ? undefined : 'SCREENSHOT_CAPTURE_FAILED',
        },
      ]);
    };

    if (
      typeof chrome === 'undefined' ||
      !chrome.runtime?.sendMessage ||
      typeof selectedTabId !== 'number'
    ) {
      addCaptureMessage(
        'Screenshot capture requires the VisionAgent Chrome extension and a selected browser tab.',
        false
      );
      return;
    }

    chrome.runtime.sendMessage(
      { type: 'CAPTURE_SCREENSHOT', payload: { tabId: selectedTabId } },
      (response?: { ok?: boolean; error?: string }) => {
        if (chrome.runtime.lastError) {
          addCaptureMessage(
            chrome.runtime.lastError.message ||
              'The screenshot could not be captured. Check the target tab and try again.',
            false
          );
          return;
        }
        addCaptureMessage(
          response?.ok
            ? 'The current page screenshot was captured and sanitized locally.'
            : response?.error ||
                'The screenshot could not be captured. Check the target tab and try again.',
          response?.ok === true
        );
      }
    );
  };

  const handlePauseOrchestration = (taskId: string) => {
    if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
      chrome.runtime.sendMessage(
        { type: 'PAUSE_ORCHESTRATION', payload: { taskId } },
        (res?: { success?: boolean; session?: OrchestratorSession }) => {
          if (res?.success && res.session) {
            setActiveSession(res.session);
            setStatus('Ready');
            setCurrentStage(undefined);
          }
        }
      );
    }
  };

  const handleResumeOrchestration = (taskId: string, userConfirmed = false) => {
    if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
      setStatus('Reasoning');
      setCurrentStage('REASON');
      chrome.runtime.sendMessage(
        { type: 'RESUME_ORCHESTRATION', payload: { taskId, userConfirmed } },
        (res?: { success?: boolean; session?: OrchestratorSession; error?: string }) => {
          setStatus('Ready');
          setCurrentStage(undefined);
          if (res?.success && res.session) {
            setActiveSession(res.session);
          }
        }
      );
    }
  };

  const handleCancelOrchestration = (taskId: string) => {
    if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
      chrome.runtime.sendMessage(
        { type: 'CANCEL_ORCHESTRATION', payload: { taskId } },
        (res?: { success?: boolean; session?: OrchestratorSession }) => {
          if (res?.success && res.session) {
            setActiveSession(res.session);
          }
          setStatus('Ready');
          setCurrentStage(undefined);
          if (selectedTabId) {
            setTargetTabs((prev) =>
              prev.map((t) => (t.id === selectedTabId ? { ...t, isLocked: false } : t))
            );
          }
        }
      );
    }
  };

  const persistHistory = useCallback((next: HistoryTaskItem[]) => {
    setHistoryItems(next);
    try {
      localStorage.setItem(STORAGE_KEYS.CHAT_HISTORY, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
    if (typeof chrome !== 'undefined' && chrome.storage?.local) {
      chrome.storage.local.set({ [STORAGE_KEYS.CHAT_HISTORY]: next });
    }
  }, []);

  const recordSanitizedTaskHistory = useCallback(
    (entry: {
      id: string;
      goal: string;
      summary: string;
      status: 'Completed' | 'Failed' | 'Paused';
      tabId: number | string;
      durationMs?: number;
      piiRedacted?: number;
      elementsCount?: number;
    }) => {
      const targetTab = targetTabs.find((t) => t.id === entry.tabId);
      const safeGoal = sanitizeHistoryText(entry.goal);
      const safeSummary = sanitizeHistoryText(entry.summary);
      const safeUrl = targetTab?.url
        ? sanitizeHistoryUrl(targetTab.url)
        : `tab://${entry.tabId}`;
      const siteType: HistoryTaskItem['siteType'] = safeUrl.includes('github.com')
        ? 'github'
        : safeUrl.includes('youtube.com')
          ? 'youtube'
          : safeUrl.includes('.edu')
            ? 'portal'
            : safeUrl.includes('doc')
              ? 'doc'
              : 'globe';
      const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      const elapsedSec = entry.durationMs ? `${Math.max(1, Math.round(entry.durationMs / 1000))}s` : '1s';

      const newItem: HistoryTaskItem = {
        id: entry.id,
        title: safeGoal.slice(0, 60) + (safeGoal.length > 60 ? '...' : ''),
        url: safeUrl,
        siteType,
        status: entry.status,
        time: nowTime,
        dateGroup: 'Today',
        fullTimestamp: `Today, ${nowTime}`,
        summary: safeSummary,
        metrics: {
          issuesFound: entry.elementsCount ?? 0,
          highSeverity: entry.status === 'Failed' ? 1 : 0,
          completionTime: elapsedSec,
          taskSuccess: entry.status === 'Completed' ? '100%' : entry.status,
          piiRedacted: entry.piiRedacted ?? 0,
        },
        keyResults: [
          {
            id: `${entry.id}-res`,
            title: safeSummary.slice(0, 120),
            tags: [entry.status.toLowerCase()],
            severity: entry.status === 'Failed' ? 'High' : 'Low',
          },
        ],
        targetTab: {
          title: targetTab?.title || `Tab #${entry.tabId}`,
          url: safeUrl,
        },
        conversationSnippets: [
          { role: 'user', text: safeGoal, time: nowTime },
          { role: 'agent', text: safeSummary, time: nowTime },
        ],
      };

      setHistoryItems((prev) => {
        const filtered = prev.filter((i) => i.id !== entry.id);
        const next = [newItem, ...filtered].slice(0, 50);
        try {
          localStorage.setItem(STORAGE_KEYS.CHAT_HISTORY, JSON.stringify(next));
        } catch {
          // ignore
        }
        if (typeof chrome !== 'undefined' && chrome.storage?.local) {
          chrome.storage.local.set({ [STORAGE_KEYS.CHAT_HISTORY]: next });
        }
        return next;
      });
    },
    [targetTabs]
  );

  const handleResetChat = () => {
    setMessages([]);
    setActiveSession(null);
    setChatTitle('New Chat');
    setStatus('Ready');
    setCurrentStage(undefined);
  };

  const handleClearAllHistory = () => {
    persistHistory([]);
    handleResetChat();
  };

  return (
    <div className="app-shell flex h-screen w-screen overflow-hidden bg-obsidian-950 font-sans text-ivory-100 antialiased">
      {/* 1. Left Sidebar */}
      <Sidebar
        activeNav={activeNav}
        onSelectNav={setActiveNav}
        pinnedTabs={pinnedTabs}
        onSelectPinnedTab={handleSelectPinnedTab}
        onOpenPrivacyModal={() => setShowPrivacyModal(true)}
        onAddPinnedTab={() => {
          const newPinned: PinnedTab = {
            id: 'tab-' + Date.now(),
            title: 'New Page',
            url: 'example.org',
            iconType: 'globe',
            isActive: false,
          };
          setPinnedTabs([...pinnedTabs, newPinned]);
        }}
      />

      {/* 2. Main Content Area */}
      {activeNav === 'history' ? (
        <HistoryView
          historyItems={historyItems}
          onDeleteHistoryItem={(id) => persistHistory(historyItems.filter((item) => item.id !== id))}
          onClearAllHistory={handleClearAllHistory}
        />
      ) : activeNav === 'tabs' ? (
        <TabsView
          selectedTargetTabId={selectedTabId}
          onSelectTargetTab={(tabId) => setSelectedTabId(tabId)}
          targetTabs={targetTabs}
          lockedTabIds={
            activeSession &&
            activeSession.status !== 'COMPLETED' &&
            activeSession.status !== 'FAILED' &&
            activeSession.status !== 'CANCELLED'
              ? [activeSession.targetTabId]
              : []
          }
        />
      ) : activeNav === 'settings' ? (
        <SettingsView
          onClearHistory={handleClearAllHistory}
          onThemeChange={setThemeMode}
          voiceAgentSettings={voiceAgentSettings}
          onVoiceAgentSettingsChange={setVoiceAgentSettings}
          backendStatus={backendStatus}
        />
      ) : (
        <>
          <ChatCenter
            chatTitle={chatTitle}
            onRenameTitle={setChatTitle}
            status={status}
            currentStage={currentStage}
            messages={messages}
            onSendMessage={handleSendMessage}
            voiceExecutionEnabled={useLiveBackend}
            voiceAgentSettings={voiceAgentSettings}
            onResetChat={handleResetChat}
            onConfirmAction={handleConfirmAction}
            onCancelAction={handleCancelAction}
            onRetryAction={handleRetryAction}
            onCapturePage={() => handleRunQuickAction('capture')}
            activeSession={activeSession}
            onPauseOrchestration={handlePauseOrchestration}
            onResumeOrchestration={handleResumeOrchestration}
            onCancelOrchestration={handleCancelOrchestration}
            isBusy={status !== 'Ready'}
          />
          <RightPanel
            className="app-right-panel"
            status={status}
            currentStage={currentStage}
            targetTabs={targetTabs}
            selectedTabId={selectedTabId}
            onSelectTargetTab={setSelectedTabId}
            onRunQuickAction={handleRunQuickAction}
            backendStatus={backendStatus}
            useLiveBackend={useLiveBackend}
            onToggleLiveBackend={setUseLiveBackend}
            multiStepMode={multiStepMode}
            onToggleMultiStepMode={setMultiStepMode}
          />
        </>
      )}

      {/* Privacy Guarantee Modal */}
      {showPrivacyModal && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-[#121622] border border-white/10 rounded-3xl p-6 shadow-2xl relative">
            <button
              onClick={() => setShowPrivacyModal(false)}
              className="absolute top-5 right-5 text-ivory-muted hover:text-white"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 rounded-2xl bg-gold/15 border border-gold/30 flex items-center justify-center text-gold-light">
                <ShieldCheck className="w-6 h-6 text-ivory-200" />
              </div>
              <div>
                <h3 className="text-base font-semibold text-ivory-100">Privacy Boundary Guarantee</h3>
                <p className="text-xs text-ivory-muted/70">Local-first on-device enforcement</p>
              </div>
            </div>

            <div className="space-y-3 text-xs text-ivory-200 leading-relaxed mb-6">
              <div className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.06]">
                <strong className="text-white block mb-1">Local Perception & Redaction:</strong>
                Screenshots, DOM metadata, OCR tokens, and sensitive values (passwords, emails, phone numbers) are processed 100% locally on your machine.
              </div>
              <div className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.06]">
                <strong className="text-white block mb-1">Independent Leak Scanner:</strong>
                Before anything crosses the network boundary, an independent sanitizer verifies zero raw PII is present. Only abstract schema context is transmitted.
              </div>
              <div className="p-3 rounded-xl bg-white/[0.03] border border-white/[0.06]">
                <strong className="text-white block mb-1">Local Credential Store:</strong>
                Real values remain in your browser storage; the reasoner only manipulates references like <code>[EMAIL_1]</code>.
              </div>
            </div>

            <button
              onClick={() => setShowPrivacyModal(false)}
              className="w-full py-2.5 rounded-xl bg-[#f4efe6] text-black font-medium text-xs hover:bg-white transition-all shadow-md"
            >
              Got it, keep my session safe
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default App;
